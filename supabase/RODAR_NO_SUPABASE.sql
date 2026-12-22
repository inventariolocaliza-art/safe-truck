-- Boleto com Pix pelo C6 Bank (API v2 /bank_slips). O app chama a função da Vercel api/c6-boleto,
-- que confere o usuário por ticket_c6_context e grava o resultado com a service role (ticket_c6_store).
-- O pagamento chega pelo webhook api/c6-webhook, que confirma no C6 antes de chamar ticket_c6_paid.

ALTER TABLE safetruck.service_tickets
  ADD COLUMN IF NOT EXISTS boleto_provider text CHECK (boleto_provider IN ('manual', 'c6')),
  ADD COLUMN IF NOT EXISTS boleto_external_id text UNIQUE,
  ADD COLUMN IF NOT EXISTS boleto_c6_id text,
  ADD COLUMN IF NOT EXISTS boleto_line text,
  ADD COLUMN IF NOT EXISTS boleto_pix text,
  ADD COLUMN IF NOT EXISTS boleto_status text;

-- Dados do boleto só mudam pelas funções do fluxo.
CREATE OR REPLACE FUNCTION safetruck.service_tickets_boleto_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = safetruck
AS $$
BEGIN
  IF coalesce(current_setting('app.ticket_flow', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Dados do boleto só mudam pelas ações do fluxo.';
  END IF;
  RETURN NEW;
END;
$$;
DROP TRIGGER IF EXISTS trg_service_tickets_boleto_guard ON safetruck.service_tickets;
CREATE TRIGGER trg_service_tickets_boleto_guard
  BEFORE UPDATE OF boleto_provider, boleto_external_id, boleto_c6_id, boleto_line, boleto_pix, boleto_status ON safetruck.service_tickets
  FOR EACH ROW EXECUTE FUNCTION safetruck.service_tickets_boleto_guard();

-- Mesma trava de 0007, com a exceção da baixa automática pelo banco.
CREATE OR REPLACE FUNCTION safetruck.financial_entries_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck
AS $$
DECLARE
  v_cascade boolean := coalesce(current_setting('app.invoice_cancelling', true), '') = 'on';
  -- Baixa automática do boleto C6 (servidor, sem usuário logado), só por ticket_c6_paid.
  v_bank boolean := coalesce(current_setting('app.bank_settling', true), '') = 'on';
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'Empresa e tipo do lançamento não podem ser alterados.';
  END IF;

  IF NEW.status <> OLD.status THEN
    IF OLD.status = 'open' AND NEW.status = 'paid' THEN
      IF NOT v_bank AND NOT safetruck.has_company_permission(NEW.company_id, 'financial', 'update') THEN
        RAISE EXCEPTION 'Sem permissão para baixar lançamentos.';
      END IF;
      IF NEW.settled_at > current_date THEN
        RAISE EXCEPTION 'A data da baixa não pode ser futura.';
      END IF;
    ELSIF OLD.status = 'paid' AND NEW.status = 'open' THEN
      IF NOT safetruck.has_company_permission(NEW.company_id, 'financial', 'update') THEN
        RAISE EXCEPTION 'Sem permissão para estornar baixas.';
      END IF;
    ELSIF OLD.status = 'open' AND NEW.status = 'cancelled' THEN
      IF NOT v_cascade AND NOT safetruck.has_company_permission(NEW.company_id, 'financial', 'delete') THEN
        RAISE EXCEPTION 'Sem permissão para cancelar lançamentos.';
      END IF;
    ELSE
      RAISE EXCEPTION 'Transição de status inválida: % -> %', OLD.status, NEW.status;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status <> 'open' THEN
    RAISE EXCEPTION 'Só é possível editar lançamentos em aberto.';
  END IF;
  IF OLD.invoice_id IS NOT NULL AND (NEW.amount <> OLD.amount OR NEW.customer_id IS DISTINCT FROM OLD.customer_id) THEN
    RAISE EXCEPTION 'Valor e cliente vêm da nota fiscal; cancele a nota para alterar.';
  END IF;
  IF NOT safetruck.has_company_permission(NEW.company_id, 'financial', 'update') THEN
    RAISE EXCEPTION 'Sem permissão para editar lançamentos.';
  END IF;
  RETURN NEW;
END;
$$;

-- O que a função da Vercel precisa para emitir, baixar PDF ou cancelar. Confere a permissão de quem pediu.
CREATE OR REPLACE FUNCTION safetruck.ticket_c6_context(p_ticket_id uuid, p_action text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE
  v safetruck.service_tickets%ROWTYPE;
  r safetruck.financial_entries%ROWTYPE;
  c safetruck.customers%ROWTYPE;
  a jsonb;
  doc text;
BEGIN
  IF p_action = 'pdf' THEN
    SELECT * INTO v FROM safetruck.service_tickets WHERE id = p_ticket_id;
    IF NOT FOUND OR NOT safetruck.has_company_permission(v.company_id, 'financial', 'read') THEN
      RAISE EXCEPTION 'Atendimento não encontrado ou sem permissão.';
    END IF;
    IF v.boleto_provider IS DISTINCT FROM 'c6' THEN RAISE EXCEPTION 'Este atendimento não tem boleto do C6.'; END IF;
    RETURN jsonb_build_object('company_id', v.company_id, 'external_id', v.boleto_external_id, 'number', v.number);
  END IF;

  v := safetruck.ticket_lock(p_ticket_id, 'financial', 'update');
  IF p_action = 'cancel' THEN
    IF v.boleto_provider IS DISTINCT FROM 'c6' THEN RAISE EXCEPTION 'Este atendimento não tem boleto do C6.'; END IF;
    IF v.boleto_status = 'PAID' THEN RAISE EXCEPTION 'Boleto já pago não pode ser cancelado.'; END IF;
    RETURN jsonb_build_object('company_id', v.company_id, 'external_id', v.boleto_external_id, 'number', v.number);
  END IF;
  IF p_action <> 'issue' THEN RAISE EXCEPTION 'Ação inválida.'; END IF;

  IF v.receivable_id IS NULL THEN RAISE EXCEPTION 'Gere a cobrança antes do boleto.'; END IF;
  IF v.boleto_number IS NOT NULL THEN RAISE EXCEPTION 'Boleto já registrado para este atendimento.'; END IF;
  SELECT * INTO r FROM safetruck.financial_entries WHERE id = v.receivable_id;
  IF r.status <> 'open' THEN RAISE EXCEPTION 'A cobrança não está em aberto.'; END IF;
  SELECT * INTO c FROM safetruck.customers WHERE id = r.customer_id;
  doc := regexp_replace(coalesce(c.document, ''), '\D', '', 'g');
  a := coalesce(c.address_json, '{}'::jsonb);
  IF length(doc) NOT IN (11, 14) THEN RAISE EXCEPTION 'Cadastre o CPF/CNPJ do cliente % antes de emitir o boleto.', r.party_name; END IF;
  IF coalesce(a ->> 'street', '') = '' OR coalesce(a ->> 'city', '') = '' OR coalesce(a ->> 'state', '') = ''
     OR coalesce(a ->> 'district', '') = '' OR length(regexp_replace(coalesce(a ->> 'zip', ''), '\D', '', 'g')) <> 8 THEN
    RAISE EXCEPTION 'Complete o endereço do cliente % (rua, bairro, cidade, UF e CEP) antes de emitir o boleto.', r.party_name;
  END IF;
  -- Identificador nosso, 26 caracteres [A-Z0-9]; mantido entre tentativas para não emitir duas vezes.
  IF v.boleto_external_id IS NULL THEN
    v.boleto_external_id := upper(substr(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 1, 26));
    UPDATE safetruck.service_tickets SET boleto_external_id = v.boleto_external_id WHERE id = v.id;
  END IF;
  RETURN jsonb_build_object(
    'company_id', v.company_id, 'external_id', v.boleto_external_id, 'number', v.number,
    'amount', r.amount, 'due_date', GREATEST(r.due_date, current_date),
    'description', left('Atendimento ' || v.number || ' - ' || v.vehicle_plate, 100),
    'payer', jsonb_strip_nulls(jsonb_build_object(
      'name', left(c.name, 40), 'tax_id', doc, 'email', nullif(c.email, ''),
      'address', jsonb_build_object(
        'address', left(trim(concat_ws(', ', a ->> 'street', nullif(a ->> 'number', ''))), 40),
        'neighborhood', left(a ->> 'district', 40), 'city', left(a ->> 'city', 40),
        'state', upper(left(a ->> 'state', 2)), 'zip_code', regexp_replace(a ->> 'zip', '\D', '', 'g')))));
END;
$$;

-- Gravado pela função da Vercel depois que o C6 emitiu.
CREATE OR REPLACE FUNCTION safetruck.ticket_c6_store(p_external_id text, p_c6_id text, p_our_number text, p_line text, p_pix text, p_due date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE;
BEGIN
  SELECT * INTO v FROM safetruck.service_tickets WHERE boleto_external_id = p_external_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Atendimento do boleto não encontrado.'; END IF;
  IF v.boleto_number IS NOT NULL THEN RETURN; END IF;
  PERFORM set_config('app.ticket_flow', 'on', true);
  UPDATE safetruck.service_tickets
     SET boleto_bank = 'C6 Bank', boleto_number = p_our_number, boleto_due = p_due, boleto_provider = 'c6',
         boleto_c6_id = p_c6_id, boleto_line = p_line, boleto_pix = p_pix, boleto_status = 'CREATED'
   WHERE id = v.id;
  UPDATE safetruck.financial_entries SET document = p_our_number, due_date = GREATEST(p_due, issue_date) WHERE id = v.receivable_id AND status = 'open';
  PERFORM safetruck.ticket_event(v, 'Boleto C6 emitido', jsonb_build_array('Nosso número ' || p_our_number, 'Vencimento: ' || to_char(p_due, 'DD/MM/YYYY')));
END;
$$;

-- Pagamento confirmado no C6: baixa a cobrança (idempotente).
CREATE OR REPLACE FUNCTION safetruck.ticket_c6_paid(p_external_id text, p_paid_on date, p_amount numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE; d date := LEAST(coalesce(p_paid_on, current_date), current_date);
BEGIN
  SELECT * INTO v FROM safetruck.service_tickets WHERE boleto_external_id = p_external_id FOR UPDATE;
  IF NOT FOUND OR v.boleto_status = 'PAID' THEN RETURN; END IF;
  PERFORM set_config('app.ticket_flow', 'on', true);
  PERFORM set_config('app.bank_settling', 'on', true);
  UPDATE safetruck.service_tickets SET boleto_status = 'PAID' WHERE id = v.id;
  UPDATE safetruck.financial_entries SET status = 'paid', settled_at = d, settled_amount = p_amount, payment_method = 'Boleto'
   WHERE id = v.receivable_id AND status = 'open';
  IF FOUND THEN
    INSERT INTO safetruck.financial_events (company_id, entry_id, summary, details)
    VALUES (v.company_id, v.receivable_id, 'Recebimento baixado pelo C6 Bank',
            jsonb_build_array('Boleto ' || v.boleto_number || ' pago em ' || to_char(d, 'DD/MM/YYYY'), 'Valor: R$ ' || p_amount));
  END IF;
  PERFORM safetruck.ticket_event(v, 'Boleto C6 pago', jsonb_build_array('Pago em ' || to_char(d, 'DD/MM/YYYY') || ' · R$ ' || p_amount));
END;
$$;

-- Cancelado no C6: limpa o boleto para permitir emitir outro.
CREATE OR REPLACE FUNCTION safetruck.ticket_c6_cancelled(p_external_id text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE;
BEGIN
  SELECT * INTO v FROM safetruck.service_tickets WHERE boleto_external_id = p_external_id FOR UPDATE;
  IF NOT FOUND OR v.boleto_status = 'PAID' THEN RETURN; END IF;
  PERFORM set_config('app.ticket_flow', 'on', true);
  UPDATE safetruck.service_tickets
     SET boleto_bank = NULL, boleto_number = NULL, boleto_due = NULL, boleto_provider = NULL, boleto_external_id = NULL,
         boleto_c6_id = NULL, boleto_line = NULL, boleto_pix = NULL, boleto_status = NULL
   WHERE id = v.id;
  UPDATE safetruck.financial_entries SET document = '' WHERE id = v.receivable_id AND status = 'open';
  PERFORM safetruck.ticket_event(v, 'Boleto C6 cancelado', jsonb_build_array('Nosso número ' || coalesce(v.boleto_number, '—')));
END;
$$;

REVOKE ALL ON FUNCTION safetruck.ticket_c6_context(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION safetruck.ticket_c6_context(uuid, text) TO authenticated;
REVOKE ALL ON FUNCTION safetruck.ticket_c6_store(text, text, text, text, text, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION safetruck.ticket_c6_paid(text, date, numeric) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION safetruck.ticket_c6_cancelled(text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION safetruck.ticket_c6_store(text, text, text, text, text, date) TO service_role;
GRANT EXECUTE ON FUNCTION safetruck.ticket_c6_paid(text, date, numeric) TO service_role;
GRANT EXECUTE ON FUNCTION safetruck.ticket_c6_cancelled(text) TO service_role;
GRANT USAGE ON SCHEMA safetruck TO service_role;

NOTIFY pgrst, 'reload schema';

-- 0023: placa opcional no atendimento (a foto da placa já é obrigatória).
ALTER TABLE safetruck.service_tickets DROP CONSTRAINT IF EXISTS service_tickets_vehicle_plate_check;
ALTER TABLE safetruck.service_tickets ALTER COLUMN vehicle_plate SET DEFAULT '';
ALTER TABLE safetruck.service_tickets ADD CONSTRAINT service_tickets_vehicle_plate_check
  CHECK (vehicle_plate = '' OR vehicle_plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$');

-- 0024: relato do cliente opcional (campo saiu do checklist).
ALTER TABLE safetruck.service_tickets DROP CONSTRAINT IF EXISTS service_tickets_customer_report_check;
ALTER TABLE safetruck.service_tickets ALTER COLUMN customer_report SET DEFAULT '';

-- 0025: apagar orçamento/OS que está ligado a um atendimento.
-- Apagar orçamento/OS ligado a atendimento: o FK (ON DELETE SET NULL) limpa o vínculo no atendimento,
-- e a trava de etapas recusava. Libera a trava só dentro destas exclusões.
CREATE OR REPLACE FUNCTION safetruck.delete_quote(p_quote_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
BEGIN
  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'ricardoluz@lynustech.com.br' THEN
    RAISE EXCEPTION 'Sem permissão para apagar orçamentos.';
  END IF;
  PERFORM set_config('app.ticket_flow', 'on', true);
  DELETE FROM safetruck.quotes WHERE id = p_quote_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orçamento não encontrado.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.delete_purchase_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
BEGIN
  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'ricardoluz@lynustech.com.br' THEN
    RAISE EXCEPTION 'Sem permissão para apagar OS.';
  END IF;
  PERFORM set_config('app.ticket_flow', 'on', true);
  DELETE FROM safetruck.purchase_orders WHERE id = p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'OS não encontrada.'; END IF;
END;
$$;

-- 0026: emissão de NFS-e Nacional pelo sistema.
-- NFS-e Nacional emitida pelo sistema (api/nfse.js): chave de 50 dígitos, ambiente da nota e número do DPS.
ALTER TABLE safetruck.invoices DROP CONSTRAINT IF EXISTS invoices_access_key_check;
ALTER TABLE safetruck.invoices ADD CONSTRAINT invoices_access_key_check
  CHECK (access_key = '' OR access_key ~ '^[0-9]{44}$' OR access_key ~ '^[0-9]{50}$');
ALTER TABLE safetruck.invoices
  ADD COLUMN IF NOT EXISTS environment text CHECK (environment IN ('homologation', 'production')),
  ADD COLUMN IF NOT EXISTS dps_number integer;

-- Reserva o próximo número de DPS da empresa (atômico: dois envios ao mesmo tempo não repetem número).
-- Só o servidor chama (service role), depois de conferir a permissão do usuário.
CREATE OR REPLACE FUNCTION safetruck.nfse_reserve_dps(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v_number integer; v_series integer;
BEGIN
  UPDATE safetruck.company_settings SET nfse_next_number = nfse_next_number + 1
   WHERE company_id = p_company_id
  RETURNING nfse_next_number - 1, nfse_series INTO v_number, v_series;
  IF v_number IS NULL THEN RAISE EXCEPTION 'Configuração fiscal da empresa não encontrada.'; END IF;
  RETURN jsonb_build_object('number', v_number, 'series', v_series);
END;
$$;
REVOKE ALL ON FUNCTION safetruck.nfse_reserve_dps(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION safetruck.nfse_reserve_dps(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';

-- 0027: dados fiscais das peças (NF-e).
-- Dados fiscais da peça para a NF-e (NCM, CFOP, origem, CSOSN/CST e CEST). Vazios em serviço.
ALTER TABLE safetruck.catalog_items
  ADD COLUMN IF NOT EXISTS ncm text CHECK (ncm ~ '^[0-9]{8}$'),
  ADD COLUMN IF NOT EXISTS cfop text CHECK (cfop ~ '^[0-9]{4}$'),
  ADD COLUMN IF NOT EXISTS origin text CHECK (origin ~ '^[0-8]$'),
  ADD COLUMN IF NOT EXISTS icms_code text CHECK (icms_code ~ '^[0-9]{2,3}$'),
  ADD COLUMN IF NOT EXISTS cest text CHECK (cest ~ '^[0-9]{7}$');

NOTIFY pgrst, 'reload schema';

-- 0028: foto do produto do estoque.
-- Caminho no bucket "receipts" (<company_id>/products/<arquivo>.jpg).
ALTER TABLE safetruck.stock_products ADD COLUMN IF NOT EXISTS photo_path text;

NOTIFY pgrst, 'reload schema';
