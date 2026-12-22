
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
