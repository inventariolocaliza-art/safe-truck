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

-- 0029: estoque compartilhado entre Eleva e Safe.
-- Estoque compartilhado: a empresa com stock_company_id usa o estoque daquela empresa (Safe usa o da Eleva).
ALTER TABLE safetruck.companies ADD COLUMN IF NOT EXISTS stock_company_id uuid REFERENCES safetruck.companies(id);

CREATE OR REPLACE FUNCTION safetruck.stock_owner(p_company_id uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path = safetruck
AS $$ SELECT coalesce(stock_company_id, id) FROM safetruck.companies WHERE id = p_company_id $$;

-- Safe Truck (62.009.538/0001-14) passa a usar o estoque da Eleva Truck (68.819.635/0001-59).
UPDATE safetruck.companies s SET stock_company_id = e.id
  FROM safetruck.companies e
 WHERE regexp_replace(s.cnpj, '\D', '', 'g') = '62009538000114'
   AND regexp_replace(e.cnpj, '\D', '', 'g') = '68819635000159';

-- Compras da Safe usam produtos e lançam a entrada no estoque compartilhado.
CREATE OR REPLACE FUNCTION safetruck.purchase_items_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_purchase safetruck.purchases%ROWTYPE;
BEGIN
  SELECT * INTO v_purchase FROM safetruck.purchases WHERE id = COALESCE(NEW.purchase_id, OLD.purchase_id);
  IF NOT FOUND AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF v_purchase.status <> 'draft' AND coalesce(current_setting('app.purchase_receiving', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Os itens só podem ser alterados com a compra em rascunho.';
  END IF;

  IF TG_OP <> 'DELETE' THEN
    IF NEW.company_id <> v_purchase.company_id THEN
      RAISE EXCEPTION 'Item e compra devem pertencer à mesma empresa.';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM safetruck.stock_products sp WHERE sp.id = NEW.product_id AND sp.company_id = safetruck.stock_owner(v_purchase.company_id)
    ) THEN
      RAISE EXCEPTION 'O item deve ser um produto do estoque da empresa.';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.receive_purchase(p_purchase_id uuid, p_lines jsonb, p_note text DEFAULT '')
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_purchase safetruck.purchases%ROWTYPE;
  v_item safetruck.purchase_items%ROWTYPE;
  v_qty numeric;
  v_any boolean := false;
  v_details jsonb := '[]'::jsonb;
  v_status text;
BEGIN
  SELECT * INTO v_purchase FROM safetruck.purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND OR NOT safetruck.has_company_permission(v_purchase.company_id, 'purchases', 'update') THEN
    RAISE EXCEPTION 'Compra não encontrada ou sem permissão para conferir recebimentos.';
  END IF;
  IF v_purchase.status NOT IN ('approved', 'partial') THEN
    RAISE EXCEPTION 'Só é possível receber compras aprovadas.';
  END IF;

  PERFORM set_config('app.purchase_receiving', 'on', true);

  FOR v_item IN SELECT * FROM safetruck.purchase_items WHERE purchase_id = p_purchase_id ORDER BY position FOR UPDATE LOOP
    SELECT coalesce((l->>'quantity')::numeric, 0) INTO v_qty
      FROM jsonb_array_elements(p_lines) l WHERE (l->>'item_id')::uuid = v_item.id;
    v_qty := coalesce(v_qty, 0);
    IF v_qty < 0 OR v_qty > v_item.quantity - v_item.received_qty THEN
      RAISE EXCEPTION 'Quantidade conferida inválida para o item %.', v_item.id;
    END IF;
    CONTINUE WHEN v_qty = 0;
    v_any := true;

    UPDATE safetruck.purchase_items SET received_qty = received_qty + v_qty WHERE id = v_item.id;

    INSERT INTO safetruck.stock_movements (company_id, product_id, type, origin, reference, input_quantity, reason)
    VALUES (safetruck.stock_owner(v_purchase.company_id), v_item.product_id, 'in', 'purchase', v_purchase.number, v_qty,
            concat_ws(' · ', 'Recebimento da compra ' || v_purchase.number, nullif(trim(p_note), '')));

    v_details := v_details || to_jsonb(format('%s: entrada de %s no estoque',
      (SELECT name FROM safetruck.stock_products WHERE id = v_item.product_id), v_qty));
  END LOOP;

  IF NOT v_any THEN
    RAISE EXCEPTION 'Informe a quantidade conferida de pelo menos um item.';
  END IF;

  v_status := CASE WHEN EXISTS (
    SELECT 1 FROM safetruck.purchase_items WHERE purchase_id = p_purchase_id AND received_qty < quantity
  ) THEN 'partial' ELSE 'received' END;
  UPDATE safetruck.purchases SET status = v_status WHERE id = p_purchase_id;

  IF coalesce(trim(p_note), '') <> '' THEN v_details := v_details || to_jsonb('Obs.: ' || trim(p_note)); END IF;
  INSERT INTO safetruck.purchase_events (purchase_id, company_id, action, summary, details)
  VALUES (p_purchase_id, v_purchase.company_id, 'received',
          CASE v_status WHEN 'received' THEN 'Recebimento conferido — compra concluída' ELSE 'Recebimento parcial conferido' END,
          v_details);
  RETURN v_status;
END;
$$;

NOTIFY pgrst, 'reload schema';

-- 0030: chassi do veículo no checklist e no orçamento.
-- Chassi do veículo no checklist do atendimento e no orçamento (opcional; 17 letras e números).
ALTER TABLE safetruck.service_tickets ADD COLUMN IF NOT EXISTS vehicle_chassis text NOT NULL DEFAULT ''
  CHECK (vehicle_chassis = '' OR vehicle_chassis ~ '^[A-Z0-9]{17}$');
ALTER TABLE safetruck.quotes ADD COLUMN IF NOT EXISTS chassis text NOT NULL DEFAULT ''
  CHECK (chassis = '' OR chassis ~ '^[A-Z0-9]{17}$');

NOTIFY pgrst, 'reload schema';

-- 0031: finalizar a OS gera a conta a receber.
-- Finalizar a OS gera a conta a receber (e o valor entra no faturamento do painel).
-- "Gerar cobrança" do atendimento aproveita essa mesma conta, e a nota pode apontar para a OS: nada soma duas vezes.
BEGIN;

ALTER TABLE safetruck.purchase_orders
  ADD COLUMN IF NOT EXISTS receivable_id uuid UNIQUE REFERENCES safetruck.financial_entries(id) ON DELETE SET NULL;
ALTER TABLE safetruck.invoices
  ADD COLUMN IF NOT EXISTS purchase_order_id uuid REFERENCES safetruck.purchase_orders(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_invoices_purchase_order ON safetruck.invoices (purchase_order_id);

-- Orçamento pode ter cliente só digitado (sem cadastro): a cobrança da OS sai com o nome dele.
ALTER TABLE safetruck.financial_entries DROP CONSTRAINT IF EXISTS ck_fin_entries_party;
ALTER TABLE safetruck.financial_entries ADD CONSTRAINT ck_fin_entries_party CHECK (
  (kind = 'payable' AND customer_id IS NULL AND (supplier_id IS NOT NULL) <> (expense_id IS NOT NULL))
  OR (kind = 'receivable' AND supplier_id IS NULL AND expense_id IS NULL)
);

-- Mesma trava da 0022, com a exceção das funções da OS (quem finaliza pode não ter acesso ao financeiro).
CREATE OR REPLACE FUNCTION safetruck.financial_entries_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck
AS $$
DECLARE
  v_os boolean := coalesce(current_setting('app.os_billing', true), '') = 'on';
  v_cascade boolean := v_os OR coalesce(current_setting('app.invoice_cancelling', true), '') = 'on';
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
  IF NOT v_os AND NOT safetruck.has_company_permission(NEW.company_id, 'financial', 'update') THEN
    RAISE EXCEPTION 'Sem permissão para editar lançamentos.';
  END IF;
  RETURN NEW;
END;
$$;

-- Cria (ou atualiza, se a OS voltou do teste e foi finalizada de novo) a conta a receber da OS.
CREATE OR REPLACE FUNCTION safetruck.os_bill(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE
  o safetruck.purchase_orders%ROWTYPE;
  r safetruck.financial_entries%ROWTYPE;
  v_total numeric;
  v_category uuid;
  v_entry uuid;
  v_date date;
BEGIN
  SELECT * INTO o FROM safetruck.purchase_orders WHERE id = p_order_id FOR UPDATE;
  SELECT o.total + COALESCE(sum(amount), 0) INTO v_total
    FROM safetruck.purchase_order_additionals WHERE purchase_order_id = o.id AND status = 'approved';

  SELECT * INTO r FROM safetruck.financial_entries WHERE id = o.receivable_id FOR UPDATE;
  IF FOUND AND r.status = 'paid' THEN RETURN; END IF;
  IF FOUND AND r.status = 'open' AND v_total > 0 THEN
    IF r.amount <> v_total THEN
      PERFORM set_config('app.os_billing', 'on', true);
      UPDATE safetruck.financial_entries SET amount = v_total WHERE id = r.id;
      PERFORM set_config('app.os_billing', '', true);
      INSERT INTO safetruck.financial_events (company_id, entry_id, summary, details)
      VALUES (o.company_id, r.id, 'Valor atualizado pela OS', jsonb_build_array('Valor: R$ ' || r.amount || ' → R$ ' || v_total));
    END IF;
    RETURN;
  END IF;
  IF v_total <= 0 THEN RETURN; END IF; -- cortesia/garantia: nada a cobrar

  SELECT id INTO v_category FROM safetruck.financial_categories
   WHERE company_id = o.company_id AND is_active AND type IN ('receivable', 'both')
   ORDER BY type = 'receivable' DESC, code NULLS LAST, name LIMIT 1;
  IF v_category IS NULL THEN RAISE EXCEPTION 'Cadastre uma categoria de receita em Configurações para gerar a conta a receber.'; END IF;

  v_date := (COALESCE(o.finished_at, now()) AT TIME ZONE 'America/Sao_Paulo')::date;
  -- shortcut: vencimento fixo em 30 dias (condição de pagamento é texto livre), ajustável no Financeiro.
  INSERT INTO safetruck.financial_entries (company_id, kind, description, customer_id, party_name, category_id, document, amount, issue_date, due_date, notes)
  VALUES (o.company_id, 'receivable', o.number || ' — ' || COALESCE(NULLIF(trim(o.quote_title), ''), 'Orçamento ' || o.quote_number),
          o.customer_id, o.customer_name, v_category, o.number, v_total, v_date, v_date + 30,
          COALESCE('Condições de pagamento: ' || NULLIF(trim(o.payment_terms), ''), ''))
  RETURNING id INTO v_entry;
  INSERT INTO safetruck.financial_events (company_id, entry_id, summary, details)
  VALUES (o.company_id, v_entry, 'Lançamento criado', jsonb_build_array('Origem: ' || o.number || ' finalizada', 'Valor: R$ ' || v_total));
  UPDATE safetruck.purchase_orders SET receivable_id = v_entry WHERE id = o.id;
END;
$$;

-- OS cancelada ou apagada leva junto a cobrança em aberto; recebida, bloqueia.
CREATE OR REPLACE FUNCTION safetruck.os_cancel_bill(p_order_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE r safetruck.financial_entries%ROWTYPE;
BEGIN
  SELECT e.* INTO r FROM safetruck.financial_entries e JOIN safetruck.purchase_orders o ON o.receivable_id = e.id
   WHERE o.id = p_order_id FOR UPDATE OF e;
  IF NOT FOUND OR r.status = 'cancelled' THEN RETURN; END IF;
  IF r.status = 'paid' THEN RAISE EXCEPTION 'A cobrança desta OS já foi recebida; estorne o recebimento no Financeiro antes.'; END IF;
  PERFORM set_config('app.os_billing', 'on', true);
  UPDATE safetruck.financial_entries SET status = 'cancelled' WHERE id = r.id;
  PERFORM set_config('app.os_billing', '', true);
  INSERT INTO safetruck.financial_events (company_id, entry_id, summary, details)
  VALUES (r.company_id, r.id, 'Lançamento cancelado', jsonb_build_array('Motivo: ' || p_reason));
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.os_finish(p_order_id uuid, p_final_notes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE
  v_order safetruck.purchase_orders%ROWTYPE := safetruck.os_lock(p_order_id, 'update');
  v_final numeric;
BEGIN
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'Só é possível finalizar um serviço em execução.'; END IF;
  IF EXISTS (SELECT 1 FROM safetruck.purchase_order_additionals WHERE purchase_order_id = p_order_id AND status = 'pending') THEN
    RAISE EXCEPTION 'Há adicionais aguardando a 2ª aprovação.';
  END IF;
  IF length(trim(COALESCE(p_final_notes, ''))) < 3 THEN RAISE EXCEPTION 'Informe a nota fiscal e a conferência final.'; END IF;
  SELECT v_order.total + COALESCE(sum(amount), 0) INTO v_final
    FROM safetruck.purchase_order_additionals WHERE purchase_order_id = p_order_id AND status = 'approved';
  UPDATE safetruck.purchase_orders
     SET status = 'finished', finished_at = now(), finished_by_name = safetruck.os_user_name(), final_notes = trim(p_final_notes)
   WHERE id = p_order_id;
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'finished', 'Serviço concluído e OS encerrada',
          jsonb_build_array('Total final: R$ ' || v_final, trim(p_final_notes)));
  PERFORM safetruck.os_bill(p_order_id);
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.cancel_purchase_order(p_order_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v_order safetruck.purchase_orders%ROWTYPE := safetruck.os_lock(p_order_id, 'delete');
BEGIN
  IF v_order.status = 'cancelled' THEN RAISE EXCEPTION 'A OS já está cancelada.'; END IF;
  IF v_order.status = 'finished' THEN RAISE EXCEPTION 'Serviço concluído não pode ser cancelado.'; END IF;
  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo do cancelamento.'; END IF;
  PERFORM safetruck.os_cancel_bill(p_order_id, v_order.number || ' cancelada: ' || trim(p_reason));
  UPDATE safetruck.purchase_orders SET status = 'cancelled', cancel_reason = trim(p_reason) WHERE id = p_order_id;
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'cancelled', 'OS cancelada', jsonb_build_array(trim(p_reason)));
  INSERT INTO safetruck.quote_events (quote_id, company_id, action, summary, details)
  VALUES (v_order.quote_id, v_order.company_id, 'order', v_order.number || ' cancelada', jsonb_build_array(trim(p_reason)));
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.delete_purchase_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
BEGIN
  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'ricardoluz@lynustech.com.br' THEN
    RAISE EXCEPTION 'Sem permissão para apagar OS.';
  END IF;
  PERFORM safetruck.os_cancel_bill(p_order_id, 'OS apagada');
  PERFORM set_config('app.ticket_flow', 'on', true);
  DELETE FROM safetruck.purchase_orders WHERE id = p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'OS não encontrada.'; END IF;
END;
$$;

-- "Gerar cobrança" do atendimento: usa a conta criada na finalização, ajustando categoria e vencimento.
CREATE OR REPLACE FUNCTION safetruck.ticket_send_to_finance(p_ticket_id uuid, p_category_id uuid, p_due_date date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE
  v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'financial', 'create');
  v_os safetruck.purchase_orders%ROWTYPE;
  r safetruck.financial_entries%ROWTYPE;
BEGIN
  IF v.released_at IS NULL THEN RAISE EXCEPTION 'Libere o veículo antes de enviar ao financeiro.'; END IF;
  IF v.receivable_id IS NOT NULL THEN RAISE EXCEPTION 'A cobrança deste atendimento já foi gerada.'; END IF;
  IF p_due_date IS NULL OR p_due_date < current_date THEN RAISE EXCEPTION 'Informe o vencimento (hoje ou depois).'; END IF;

  PERFORM safetruck.os_bill(v.purchase_order_id);
  SELECT * INTO v_os FROM safetruck.purchase_orders WHERE id = v.purchase_order_id;
  SELECT * INTO r FROM safetruck.financial_entries WHERE id = v_os.receivable_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'A OS não tem valor a cobrar.'; END IF;
  IF COALESCE(r.customer_id, v_os.customer_id) IS NULL THEN
    RAISE EXCEPTION 'Selecione um cliente cadastrado na conta a receber da % (Financeiro) antes de gerar a cobrança.', v_os.number;
  END IF;
  IF r.status = 'open' THEN
    PERFORM set_config('app.os_billing', 'on', true);
    UPDATE safetruck.financial_entries
       SET category_id = p_category_id, due_date = p_due_date,
           description = 'Atendimento ' || v.number || ' — ' || v_os.number || ' · ' || v.vehicle_plate
     WHERE id = r.id;
    PERFORM set_config('app.os_billing', '', true);
    INSERT INTO safetruck.financial_events (company_id, entry_id, summary, details)
    VALUES (v.company_id, r.id, 'Cobrança do atendimento ' || v.number, jsonb_build_array('Vencimento: ' || to_char(p_due_date, 'DD/MM/YYYY')));
  END IF;

  UPDATE safetruck.service_tickets SET receivable_id = r.id, final_amount = r.amount WHERE id = v.id;
  PERFORM safetruck.ticket_event(v, 'Cobrança gerada no financeiro', jsonb_build_array('Valor final: R$ ' || r.amount, 'Vencimento: ' || to_char(CASE WHEN r.status = 'open' THEN p_due_date ELSE r.due_date END, 'DD/MM/YYYY')));
  RETURN r.id;
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.ticket_link_invoice(p_ticket_id uuid, p_invoice_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'financial', 'update'); inv safetruck.invoices%ROWTYPE;
BEGIN
  IF v.receivable_id IS NULL THEN RAISE EXCEPTION 'Gere a cobrança antes de vincular a nota.'; END IF;
  IF v.invoice_id IS NOT NULL THEN RAISE EXCEPTION 'Este atendimento já tem nota fiscal.'; END IF;
  SELECT * INTO inv FROM safetruck.invoices WHERE id = p_invoice_id AND company_id = v.company_id;
  IF NOT FOUND OR inv.status <> 'authorized' THEN RAISE EXCEPTION 'Selecione uma nota autorizada desta empresa.'; END IF;
  IF EXISTS (SELECT 1 FROM safetruck.service_tickets WHERE invoice_id = p_invoice_id) THEN RAISE EXCEPTION 'Esta nota já está vinculada a outro atendimento.'; END IF;
  UPDATE safetruck.service_tickets SET invoice_id = p_invoice_id WHERE id = v.id;
  UPDATE safetruck.invoices SET purchase_order_id = v.purchase_order_id WHERE id = p_invoice_id;
  PERFORM safetruck.ticket_event(v, 'Nota fiscal vinculada', jsonb_build_array(upper(inv.model) || ' ' || inv.number || ' série ' || inv.series || ' · R$ ' || inv.amount));
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.ticket_cancel(p_ticket_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'quotes', 'delete');
BEGIN
  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo do cancelamento.'; END IF;
  IF v.receivable_id IS NOT NULL OR EXISTS (
    SELECT 1 FROM safetruck.purchase_orders o JOIN safetruck.financial_entries e ON e.id = o.receivable_id
     WHERE o.id = v.purchase_order_id AND e.status <> 'cancelled'
  ) THEN RAISE EXCEPTION 'Já há cobrança gerada: cancele-a no financeiro antes.'; END IF;
  UPDATE safetruck.service_tickets SET cancelled_at = now(), cancel_reason = trim(p_reason) WHERE id = v.id;
  PERFORM safetruck.ticket_event(v, 'Atendimento cancelado', jsonb_build_array(trim(p_reason)));
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.invoices_validate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM safetruck.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Cliente de outra empresa.';
  END IF;
  IF NEW.purchase_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM safetruck.purchase_orders o WHERE o.id = NEW.purchase_order_id AND o.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'OS de outra empresa.';
  END IF;
  IF NEW.source = 'external' THEN
    NEW.status := 'authorized';
  ELSIF auth.uid() IS NOT NULL THEN
    NEW.status := 'processing'; -- quem autoriza é o provedor
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION safetruck.os_bill(uuid) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION safetruck.os_cancel_bill(uuid, text) FROM PUBLIC, anon, authenticated;

-- O que já existe: liga cobranças e notas dos atendimentos e gera a conta das OS já finalizadas sem cobrança.
UPDATE safetruck.purchase_orders o SET receivable_id = t.receivable_id
  FROM safetruck.service_tickets t WHERE t.purchase_order_id = o.id AND t.receivable_id IS NOT NULL AND o.receivable_id IS NULL;
UPDATE safetruck.invoices i SET purchase_order_id = t.purchase_order_id
  FROM safetruck.service_tickets t WHERE t.invoice_id = i.id AND i.purchase_order_id IS NULL;
SELECT safetruck.os_bill(id) FROM safetruck.purchase_orders WHERE status = 'finished' AND receivable_id IS NULL;

COMMIT;
NOTIFY pgrst, 'reload schema';

-- 0032: tipo de manutenção no checklist (preventiva dispensa fotos e inspeção).
-- Tipo de manutenção no checklist de entrada. Preventiva dispensa as fotos da entrada e a inspeção:
-- registra só as avarias, se houver. Atendimentos existentes ficam como corretiva.
ALTER TABLE safetruck.service_tickets ADD COLUMN IF NOT EXISTS service_type text NOT NULL DEFAULT 'corrective'
  CHECK (service_type IN ('corrective', 'preventive'));

CREATE OR REPLACE FUNCTION safetruck.service_tickets_entry_check()
RETURNS trigger LANGUAGE plpgsql SET search_path = safetruck
AS $$
DECLARE
  k text;
  missing text[] := '{}';
BEGIN
  IF length(trim(NEW.damages)) > 0 AND cardinality(NEW.photo_paths) = 0 THEN
    RAISE EXCEPTION 'Avarias descritas: anexe as fotos das avarias.';
  END IF;
  IF NEW.service_type = 'preventive' THEN RETURN NEW; END IF;

  FOREACH k IN ARRAY ARRAY['placa', 'odometro', 'horimetro', 'frente', 'lado_esquerdo', 'lado_direito', 'traseira'] LOOP
    IF coalesce(trim(NEW.entry_photos ->> k), '') = '' THEN missing := missing || k; END IF;
  END LOOP;
  IF cardinality(missing) > 0 THEN
    RAISE EXCEPTION 'Fotos obrigatórias do checklist faltando: %.', array_to_string(missing, ', ');
  END IF;
  IF jsonb_typeof(NEW.inspection) <> 'array' OR jsonb_array_length(NEW.inspection) = 0 THEN
    RAISE EXCEPTION 'Preencha a inspeção de entrada.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.inspection) e
    WHERE coalesce(e ->> 'result', '') NOT IN ('conforme', 'nao_conforme') OR coalesce(trim(e ->> 'activity'), '') = ''
  ) THEN
    RAISE EXCEPTION 'Marque Conforme ou Não conforme em todos os itens da inspeção.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_service_tickets_entry_check ON safetruck.service_tickets;
CREATE TRIGGER trg_service_tickets_entry_check
  BEFORE INSERT OR UPDATE OF service_type, entry_photos, inspection, photo_paths, damages ON safetruck.service_tickets
  FOR EACH ROW EXECUTE FUNCTION safetruck.service_tickets_entry_check();

NOTIFY pgrst, 'reload schema';
