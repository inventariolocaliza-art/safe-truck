-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0019:
-- Pedido de compra vira Ordem de Serviço (OS): execução com apontamentos, adicionais com
-- 2ª aprovação, finalização com conferência/NF. Toda mudança passa pelas funções abaixo
-- (SECURITY DEFINER), que conferem status e permissão; não há escrita direta pelas policies.
-- No projeto compartilhado aplicar com safetruck. → safetruck. (ver memória do projeto).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Estrutura
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_status_check;
ALTER TABLE safetruck.purchase_orders
  ADD CONSTRAINT purchase_orders_status_check CHECK (status IN ('open', 'in_progress', 'finished', 'cancelled'));
ALTER TABLE safetruck.purchase_orders
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_by_name text,
  ADD COLUMN IF NOT EXISTS final_notes text;

ALTER TABLE safetruck.purchase_order_events DROP CONSTRAINT IF EXISTS purchase_order_events_action_check;
ALTER TABLE safetruck.purchase_order_events ADD CONSTRAINT purchase_order_events_action_check
  CHECK (action IN ('created', 'cancelled', 'started', 'note', 'additional', 'decision', 'finished'));

CREATE TABLE IF NOT EXISTS safetruck.purchase_order_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES safetruck.purchase_orders(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE RESTRICT,
  user_id uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  user_name text NOT NULL DEFAULT '',
  text text NOT NULL CHECK (length(trim(text)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_po_notes_order ON safetruck.purchase_order_notes (purchase_order_id, created_at);

-- Adicional só soma no total da OS depois de aprovado (2ª aprovação); o orçamento original não muda.
CREATE TABLE IF NOT EXISTS safetruck.purchase_order_additionals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES safetruck.purchase_orders(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE RESTRICT,
  description text NOT NULL CHECK (length(trim(description)) > 0),
  justification text NOT NULL CHECK (length(trim(justification)) >= 3),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  requested_by_name text NOT NULL DEFAULT '',
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text,
  CONSTRAINT ck_po_additional_reject_note CHECK (status <> 'rejected' OR length(trim(decision_note)) >= 3)
);
CREATE INDEX IF NOT EXISTS idx_po_additionals_order ON safetruck.purchase_order_additionals (purchase_order_id, requested_at);

ALTER TABLE safetruck.purchase_order_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.purchase_order_additionals ENABLE ROW LEVEL SECURITY;
CREATE POLICY po_notes_select ON safetruck.purchase_order_notes FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchase_orders', 'read'));
CREATE POLICY po_additionals_select ON safetruck.purchase_order_additionals FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchase_orders', 'read'));

-- ----------------------------------------------------------------------------
-- 2. Funções do ciclo da OS
-- ----------------------------------------------------------------------------

-- Trava a OS, confere a permissão e devolve a linha.
CREATE OR REPLACE FUNCTION safetruck.os_lock(p_order_id uuid, p_action text)
RETURNS safetruck.purchase_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck
AS $$
DECLARE
  v_order safetruck.purchase_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM safetruck.purchase_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT safetruck.has_company_permission(v_order.company_id, 'purchase_orders', p_action) THEN
    RAISE EXCEPTION 'OS não encontrada ou sem permissão.';
  END IF;
  RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.os_user_name()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = safetruck
AS $$ SELECT COALESCE((SELECT full_name FROM safetruck.profiles WHERE id = auth.uid()), '') $$;

CREATE OR REPLACE FUNCTION safetruck.os_start(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v_order safetruck.purchase_orders%ROWTYPE := safetruck.os_lock(p_order_id, 'update');
BEGIN
  IF v_order.status <> 'open' THEN RAISE EXCEPTION 'Só é possível iniciar uma OS em aberto.'; END IF;
  UPDATE safetruck.purchase_orders SET status = 'in_progress', started_at = now() WHERE id = p_order_id;
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary)
  VALUES (p_order_id, v_order.company_id, 'started', 'Serviço em execução');
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.os_add_note(p_order_id uuid, p_text text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v_order safetruck.purchase_orders%ROWTYPE := safetruck.os_lock(p_order_id, 'update');
BEGIN
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'Apontamentos só com o serviço em execução.'; END IF;
  IF length(trim(COALESCE(p_text, ''))) = 0 THEN RAISE EXCEPTION 'Escreva o apontamento.'; END IF;
  INSERT INTO safetruck.purchase_order_notes (purchase_order_id, company_id, user_name, text)
  VALUES (p_order_id, v_order.company_id, safetruck.os_user_name(), trim(p_text));
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'note', 'Apontamento registrado', jsonb_build_array(trim(p_text)));
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.os_request_additional(p_order_id uuid, p_description text, p_justification text, p_amount numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v_order safetruck.purchase_orders%ROWTYPE := safetruck.os_lock(p_order_id, 'update');
BEGIN
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'Adicionais só com o serviço em execução.'; END IF;
  IF length(trim(COALESCE(p_description, ''))) = 0 THEN RAISE EXCEPTION 'Descreva o adicional.'; END IF;
  IF length(trim(COALESCE(p_justification, ''))) < 3 THEN RAISE EXCEPTION 'Informe a justificativa do adicional.'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Informe o valor do adicional.'; END IF;
  INSERT INTO safetruck.purchase_order_additionals (purchase_order_id, company_id, description, justification, amount, requested_by_name)
  VALUES (p_order_id, v_order.company_id, trim(p_description), trim(p_justification), round(p_amount, 2), safetruck.os_user_name());
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'additional', 'Adicional enviado para 2ª aprovação',
          jsonb_build_array(trim(p_description) || ': R$ ' || round(p_amount, 2), trim(p_justification)));
END;
$$;

-- 2ª aprovação: exige purchase_orders:approve.
CREATE OR REPLACE FUNCTION safetruck.os_decide_additional(p_additional_id uuid, p_approve boolean, p_note text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE
  v_add safetruck.purchase_order_additionals%ROWTYPE;
  v_order safetruck.purchase_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_add FROM safetruck.purchase_order_additionals WHERE id = p_additional_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Adicional não encontrado.'; END IF;
  v_order := safetruck.os_lock(v_add.purchase_order_id, 'approve');
  IF v_add.status <> 'pending' THEN RAISE EXCEPTION 'Este adicional já foi decidido.'; END IF;
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'A OS não está em execução.'; END IF;
  IF NOT p_approve AND length(trim(COALESCE(p_note, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo da reprovação.'; END IF;
  UPDATE safetruck.purchase_order_additionals
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = auth.uid(), decided_by_name = safetruck.os_user_name(), decided_at = now(),
         decision_note = NULLIF(trim(COALESCE(p_note, '')), '')
   WHERE id = p_additional_id;
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (v_order.id, v_order.company_id, 'decision',
          'Adicional ' || CASE WHEN p_approve THEN 'aprovado' ELSE 'reprovado' END || ' (2ª aprovação)',
          jsonb_build_array(v_add.description || ': R$ ' || v_add.amount) ||
          CASE WHEN length(trim(COALESCE(p_note, ''))) > 0 THEN jsonb_build_array(trim(p_note)) ELSE '[]'::jsonb END);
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
END;
$$;

-- Cancelar: agora também em execução; concluída não cancela.
CREATE OR REPLACE FUNCTION safetruck.cancel_purchase_order(p_order_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v_order safetruck.purchase_orders%ROWTYPE := safetruck.os_lock(p_order_id, 'delete');
BEGIN
  IF v_order.status = 'cancelled' THEN RAISE EXCEPTION 'A OS já está cancelada.'; END IF;
  IF v_order.status = 'finished' THEN RAISE EXCEPTION 'Serviço concluído não pode ser cancelado.'; END IF;
  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo do cancelamento.'; END IF;
  UPDATE safetruck.purchase_orders SET status = 'cancelled', cancel_reason = trim(p_reason) WHERE id = p_order_id;
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'cancelled', 'OS cancelada', jsonb_build_array(trim(p_reason)));
  INSERT INTO safetruck.quote_events (quote_id, company_id, action, summary, details)
  VALUES (v_order.quote_id, v_order.company_id, 'order', v_order.number || ' cancelada', jsonb_build_array(trim(p_reason)));
END;
$$;

-- Exclusão definitiva: só o usuário autorizado (mesma regra de delete_quote).
CREATE OR REPLACE FUNCTION safetruck.delete_purchase_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
BEGIN
  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'ricardoluz@lynustech.com.br' THEN
    RAISE EXCEPTION 'Sem permissão para apagar OS.';
  END IF;
  DELETE FROM safetruck.purchase_orders WHERE id = p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'OS não encontrada.'; END IF;
END;
$$;

-- Numeração nova OS-000001 (as já geradas mantêm o número). Resto igual à 0005.
CREATE OR REPLACE FUNCTION safetruck.generate_purchase_order(p_quote_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE
  v_quote safetruck.quotes%ROWTYPE;
  v_totals record;
  v_order_id uuid;
  v_number text;
  v_existing text;
BEGIN
  SELECT * INTO v_quote FROM safetruck.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orçamento não encontrado.'; END IF;
  IF NOT safetruck.has_company_permission(v_quote.company_id, 'purchase_orders', 'create') THEN
    RAISE EXCEPTION 'Sem permissão para gerar OS.';
  END IF;
  IF v_quote.status <> 'approved' THEN RAISE EXCEPTION 'Só é possível gerar OS de orçamento aprovado.'; END IF;
  SELECT number INTO v_existing FROM safetruck.purchase_orders WHERE quote_id = p_quote_id AND status <> 'cancelled';
  IF FOUND THEN RAISE EXCEPTION 'Este orçamento já gerou a %.', v_existing; END IF;
  SELECT * INTO v_totals FROM safetruck.quote_totals WHERE quote_id = p_quote_id;
  IF NOT EXISTS (SELECT 1 FROM safetruck.quote_items WHERE quote_id = p_quote_id) THEN
    RAISE EXCEPTION 'O orçamento não tem itens.';
  END IF;

  v_number := safetruck.next_company_sequence(v_quote.company_id, 'purchase_order', 'OS-');
  INSERT INTO safetruck.purchase_orders (
    company_id, number, quote_id, quote_number, quote_title, customer_id, customer_name, customer_email,
    payment_terms, delivery_terms, gross, discounts, total, created_by, created_by_name
  ) VALUES (
    v_quote.company_id, v_number, v_quote.id, v_quote.number, v_quote.title, v_quote.customer_id,
    v_quote.customer_name, v_quote.customer_email, v_quote.payment_terms, v_quote.delivery_terms,
    v_totals.gross, v_totals.item_discounts + v_totals.global_discount, v_totals.total, auth.uid(), safetruck.os_user_name()
  ) RETURNING id INTO v_order_id;

  INSERT INTO safetruck.purchase_order_items (
    purchase_order_id, company_id, quote_item_id, position, kind, description, unit, quantity, unit_price, discount_pct, total
  )
  SELECT v_order_id, qi.company_id, qi.id, qi.position, qi.kind, qi.description, qi.unit, qi.quantity, qi.unit_price, qi.discount_pct,
         round(qi.quantity * qi.unit_price, 2) - round(round(qi.quantity * qi.unit_price, 2) * qi.discount_pct / 100, 2)
    FROM safetruck.quote_items qi WHERE qi.quote_id = p_quote_id;

  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (v_order_id, v_quote.company_id, 'created', 'OS gerada a partir do orçamento ' || v_quote.number,
          jsonb_build_array('Total: R$ ' || v_totals.total));
  INSERT INTO safetruck.quote_events (quote_id, company_id, action, summary, details)
  VALUES (v_quote.id, v_quote.company_id, 'order', v_number || ' gerada', jsonb_build_array('Total: R$ ' || v_totals.total));
  RETURN v_order_id;
END;
$$;

REVOKE ALL ON FUNCTION safetruck.os_lock(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION safetruck.os_user_name() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION safetruck.os_start(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION safetruck.os_add_note(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION safetruck.os_request_additional(uuid, text, text, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION safetruck.os_decide_additional(uuid, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION safetruck.os_finish(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION safetruck.delete_purchase_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION safetruck.os_start(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION safetruck.os_add_note(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION safetruck.os_request_additional(uuid, text, text, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION safetruck.os_decide_additional(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION safetruck.os_finish(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION safetruck.delete_purchase_order(uuid) TO authenticated;

-- delete_quote (versão final)
-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0018:
-- Exclusão definitiva de orçamento, restrita a um único usuário (qualquer status).
-- No projeto compartilhado aplicar com safetruck. → safetruck. (ver memória do projeto).
-- ============================================================================

-- quotes não tem política de DELETE: só esta função apaga, e só para o e-mail abaixo.
-- Itens, histórico e respostas do cliente saem em cascata. Pedidos de compra ainda ficam no
-- navegador (localStorage): o app recusa apagar orçamento com pedido ativo.
CREATE OR REPLACE FUNCTION safetruck.delete_quote(p_quote_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck
AS $$
BEGIN
  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'ricardoluz@lynustech.com.br' THEN
    RAISE EXCEPTION 'Sem permissão para apagar orçamentos.';
  END IF;

  DELETE FROM safetruck.quotes WHERE id = p_quote_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orçamento não encontrado.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION safetruck.delete_quote(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION safetruck.delete_quote(uuid) TO authenticated;

NOTIFY pgrst, 'reload schema';
-- Fase 2-6: atendimentos (0020) — rodar DEPOIS de fase1_rodar_no_supabase.sql
-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0020:
-- Atendimento (fluxo operacional completo): checklist de entrada → orçamento/cotação →
-- aprovação do cliente → compras → OS → adicionais aprovados pelo cliente (link) → teste →
-- liberação → financeiro (conta a receber consolidada) → boleto/NF → encerramento.
-- Cada etapa é uma função SECURITY DEFINER que confere pré-requisitos e permissão; o
-- checklist é editado direto (RLS), mas as colunas do fluxo só mudam pelas funções.
-- Requer 0019. No projeto compartilhado aplicar com safetruck. → safetruck.
-- ============================================================================

ALTER TABLE safetruck.company_sequences DROP CONSTRAINT IF EXISTS company_sequences_entity_type_check;
ALTER TABLE safetruck.company_sequences ADD CONSTRAINT company_sequences_entity_type_check
  CHECK (entity_type IN ('quote', 'purchase_order', 'purchase', 'service_ticket'));

-- ----------------------------------------------------------------------------
-- 1. Tabelas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS safetruck.service_tickets (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE RESTRICT,
  number text NOT NULL DEFAULT '',
  -- Checklist de entrada
  customer_id uuid REFERENCES safetruck.customers(id) ON DELETE RESTRICT,
  customer_name text NOT NULL CHECK (length(trim(customer_name)) >= 2),
  customer_phone text NOT NULL DEFAULT '',
  customer_email text NOT NULL DEFAULT '',
  vehicle_plate text NOT NULL CHECK (vehicle_plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
  vehicle_brand text NOT NULL DEFAULT '',
  vehicle_model text NOT NULL DEFAULT '',
  vehicle_year text NOT NULL DEFAULT '',
  odometer integer NOT NULL CHECK (odometer >= 0),
  fuel_level text NOT NULL CHECK (fuel_level IN ('reserva', '1/4', '1/2', '3/4', 'cheio')),
  general_condition text NOT NULL DEFAULT '',
  damages text NOT NULL DEFAULT '',
  customer_report text NOT NULL CHECK (length(trim(customer_report)) >= 3),
  photo_paths text[] NOT NULL DEFAULT '{}' CHECK (cardinality(photo_paths) <= 12),
  received_by_name text NOT NULL DEFAULT '',
  received_at timestamptz NOT NULL DEFAULT now(),
  -- Vínculos (rastreabilidade): um orçamento e uma OS por atendimento
  quote_id uuid UNIQUE REFERENCES safetruck.quotes(id) ON DELETE SET NULL,
  purchase_order_id uuid UNIQUE REFERENCES safetruck.purchase_orders(id) ON DELETE SET NULL,
  technician_name text NOT NULL DEFAULT '',
  due_date date,
  -- Teste e liberação
  test_result text CHECK (test_result IN ('approved', 'failed')),
  test_checklist jsonb NOT NULL DEFAULT '[]'::jsonb,
  test_odometer integer,
  test_notes text NOT NULL DEFAULT '',
  tested_by_name text,
  tested_at timestamptz,
  released_at timestamptz,
  released_by_name text,
  -- Financeiro (uma cobrança e uma nota por atendimento)
  receivable_id uuid UNIQUE REFERENCES safetruck.financial_entries(id) ON DELETE SET NULL,
  final_amount numeric(14, 2),
  boleto_bank text,
  boleto_number text,
  boleto_due date,
  invoice_id uuid UNIQUE REFERENCES safetruck.invoices(id) ON DELETE SET NULL,
  finished_at timestamptz,
  cancelled_at timestamptz,
  cancel_reason text,
  created_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_service_tickets_number UNIQUE (company_id, number)
);
CREATE INDEX IF NOT EXISTS idx_service_tickets_company_created ON safetruck.service_tickets (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_service_tickets_plate ON safetruck.service_tickets (company_id, vehicle_plate);

CREATE TABLE IF NOT EXISTS safetruck.service_ticket_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES safetruck.service_tickets(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE RESTRICT,
  user_id uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  user_name text NOT NULL DEFAULT '',
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_events_ticket ON safetruck.service_ticket_events (ticket_id, created_at);

-- Cotação comparativa: várias ofertas por item; uma escolhida por item.
CREATE TABLE IF NOT EXISTS safetruck.service_ticket_quotations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ticket_id uuid NOT NULL REFERENCES safetruck.service_tickets(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE RESTRICT,
  item text NOT NULL CHECK (length(trim(item)) > 0),
  supplier_id uuid NOT NULL REFERENCES safetruck.suppliers(id) ON DELETE RESTRICT,
  quantity numeric(14, 3) NOT NULL CHECK (quantity > 0),
  unit_price numeric(14, 2) NOT NULL CHECK (unit_price >= 0),
  lead_time_days integer NOT NULL DEFAULT 0 CHECK (lead_time_days >= 0),
  conditions text NOT NULL DEFAULT '',
  selected boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_ticket_quotations_ticket ON safetruck.service_ticket_quotations (ticket_id, item);

-- Adicionais: aprovação do cliente pelo link (nome, IP, data/hora).
ALTER TABLE safetruck.purchase_order_additionals
  ADD COLUMN IF NOT EXISTS approval_token uuid UNIQUE DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS client_name text,
  ADD COLUMN IF NOT EXISTS client_ip text,
  ADD COLUMN IF NOT EXISTS decided_via text CHECK (decided_via IN ('client_link', 'team'));

-- OS pode voltar para execução quando o teste reprova.
ALTER TABLE safetruck.purchase_order_events DROP CONSTRAINT IF EXISTS purchase_order_events_action_check;
ALTER TABLE safetruck.purchase_order_events ADD CONSTRAINT purchase_order_events_action_check
  CHECK (action IN ('created', 'cancelled', 'started', 'note', 'additional', 'decision', 'finished', 'reopened'));

-- ----------------------------------------------------------------------------
-- 2. Número, empresa e colunas protegidas
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.service_tickets_guard()
RETURNS trigger LANGUAGE plpgsql SET search_path = safetruck
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.number := safetruck.next_company_sequence(NEW.company_id, 'service_ticket', 'ATD-');
    NEW.received_by_name := COALESCE((SELECT full_name FROM safetruck.profiles WHERE id = auth.uid()), '');
    NEW.received_at := now();
    IF NEW.customer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM safetruck.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
      RAISE EXCEPTION 'Cliente de outra empresa.';
    END IF;
    -- Nada do fluxo nasce preenchido.
    NEW.quote_id := NULL; NEW.purchase_order_id := NULL; NEW.test_result := NULL; NEW.released_at := NULL;
    NEW.receivable_id := NULL; NEW.invoice_id := NULL; NEW.finished_at := NULL; NEW.cancelled_at := NULL;
    RETURN NEW;
  END IF;

  IF NEW.company_id <> OLD.company_id OR NEW.number <> OLD.number THEN
    RAISE EXCEPTION 'Empresa e número do atendimento não podem ser alterados.';
  END IF;
  IF coalesce(current_setting('app.ticket_flow', true), '') = 'on' THEN
    RETURN NEW;
  END IF;
  IF OLD.finished_at IS NOT NULL OR OLD.cancelled_at IS NOT NULL THEN
    RAISE EXCEPTION 'Atendimento encerrado ou cancelado não pode ser alterado.';
  END IF;
  IF NEW.quote_id IS DISTINCT FROM OLD.quote_id OR NEW.purchase_order_id IS DISTINCT FROM OLD.purchase_order_id
     OR NEW.test_result IS DISTINCT FROM OLD.test_result OR NEW.released_at IS DISTINCT FROM OLD.released_at
     OR NEW.receivable_id IS DISTINCT FROM OLD.receivable_id OR NEW.invoice_id IS DISTINCT FROM OLD.invoice_id
     OR NEW.boleto_number IS DISTINCT FROM OLD.boleto_number OR NEW.final_amount IS DISTINCT FROM OLD.final_amount
     OR NEW.finished_at IS DISTINCT FROM OLD.finished_at OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
     OR NEW.received_at IS DISTINCT FROM OLD.received_at OR NEW.received_by_name IS DISTINCT FROM OLD.received_by_name
     OR NEW.tested_at IS DISTINCT FROM OLD.tested_at THEN
    RAISE EXCEPTION 'Etapas do atendimento só avançam pelas ações do fluxo.';
  END IF;
  IF NEW.customer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM safetruck.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Cliente de outra empresa.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_service_tickets_guard BEFORE INSERT OR UPDATE ON safetruck.service_tickets
  FOR EACH ROW EXECUTE FUNCTION safetruck.service_tickets_guard();
CREATE TRIGGER trg_service_tickets_updated_at BEFORE UPDATE ON safetruck.service_tickets
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();
CREATE TRIGGER trg_audit_service_tickets AFTER INSERT OR UPDATE OR DELETE ON safetruck.service_tickets
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 3. RLS: leitura por permissão; checklist editável; sem DELETE (cancela-se)
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.service_tickets ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.service_ticket_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.service_ticket_quotations ENABLE ROW LEVEL SECURITY;

CREATE POLICY service_tickets_select ON safetruck.service_tickets FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'read') OR safetruck.has_company_permission(company_id, 'purchase_orders', 'read')
         OR safetruck.has_company_permission(company_id, 'financial', 'read'));
CREATE POLICY service_tickets_insert ON safetruck.service_tickets FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'quotes', 'create'));
CREATE POLICY service_tickets_update ON safetruck.service_tickets FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'quotes', 'update'));

CREATE POLICY ticket_events_select ON safetruck.service_ticket_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM safetruck.service_tickets t WHERE t.id = ticket_id));
CREATE POLICY ticket_events_insert ON safetruck.service_ticket_events FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND EXISTS (SELECT 1 FROM safetruck.service_tickets t WHERE t.id = ticket_id AND t.company_id = service_ticket_events.company_id));

CREATE POLICY ticket_quotations_select ON safetruck.service_ticket_quotations FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'read'));
CREATE POLICY ticket_quotations_insert ON safetruck.service_ticket_quotations FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'quotes', 'update')
              AND EXISTS (SELECT 1 FROM safetruck.suppliers s WHERE s.id = supplier_id AND s.company_id = service_ticket_quotations.company_id)
              AND EXISTS (SELECT 1 FROM safetruck.service_tickets t WHERE t.id = ticket_id AND t.company_id = service_ticket_quotations.company_id));
CREATE POLICY ticket_quotations_delete ON safetruck.service_ticket_quotations FOR DELETE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'update') AND NOT selected);

-- ----------------------------------------------------------------------------
-- 4. Funções do fluxo
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.ticket_lock(p_ticket_id uuid, p_module text, p_action text)
RETURNS safetruck.service_tickets LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE;
BEGIN
  SELECT * INTO v FROM safetruck.service_tickets WHERE id = p_ticket_id FOR UPDATE;
  IF NOT FOUND OR NOT safetruck.has_company_permission(v.company_id, p_module, p_action) THEN
    RAISE EXCEPTION 'Atendimento não encontrado ou sem permissão.';
  END IF;
  IF v.cancelled_at IS NOT NULL THEN RAISE EXCEPTION 'Atendimento cancelado.'; END IF;
  IF v.finished_at IS NOT NULL THEN RAISE EXCEPTION 'Atendimento já encerrado.'; END IF;
  PERFORM set_config('app.ticket_flow', 'on', true);
  RETURN v;
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.ticket_event(p_ticket safetruck.service_tickets, p_summary text, p_details jsonb DEFAULT '[]'::jsonb)
RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = safetruck
AS $$
  INSERT INTO safetruck.service_ticket_events (ticket_id, company_id, user_name, summary, details)
  VALUES (p_ticket.id, p_ticket.company_id, COALESCE((SELECT full_name FROM safetruck.profiles WHERE id = auth.uid()), ''), p_summary, p_details);
$$;

-- Orçamento do atendimento (criado no app com os dados do checklist).
CREATE OR REPLACE FUNCTION safetruck.ticket_link_quote(p_ticket_id uuid, p_quote_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'quotes', 'update'); v_number text;
BEGIN
  IF v.quote_id IS NOT NULL THEN RAISE EXCEPTION 'Este atendimento já tem orçamento.'; END IF;
  SELECT number INTO v_number FROM safetruck.quotes WHERE id = p_quote_id AND company_id = v.company_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orçamento não encontrado nesta empresa.'; END IF;
  UPDATE safetruck.service_tickets SET quote_id = p_quote_id WHERE id = v.id;
  PERFORM safetruck.ticket_event(v, 'Orçamento ' || v_number || ' vinculado');
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.ticket_select_quotation(p_quotation_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE q safetruck.service_ticket_quotations%ROWTYPE; v safetruck.service_tickets%ROWTYPE; v_supplier text;
BEGIN
  SELECT * INTO q FROM safetruck.service_ticket_quotations WHERE id = p_quotation_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Cotação não encontrada.'; END IF;
  v := safetruck.ticket_lock(q.ticket_id, 'quotes', 'update');
  UPDATE safetruck.service_ticket_quotations SET selected = (id = q.id) WHERE ticket_id = q.ticket_id AND lower(item) = lower(q.item);
  SELECT COALESCE(NULLIF(trade_name, ''), name) INTO v_supplier FROM safetruck.suppliers WHERE id = q.supplier_id;
  PERFORM safetruck.ticket_event(v, 'Cotação escolhida: ' || q.item,
    jsonb_build_array(v_supplier || ' · R$ ' || q.unit_price || ' × ' || q.quantity || ' · prazo ' || q.lead_time_days || ' dia(s)'));
END;
$$;

-- OS só nasce de orçamento aprovado pelo cliente (generate_purchase_order confere).
CREATE OR REPLACE FUNCTION safetruck.ticket_generate_os(p_ticket_id uuid, p_technician text, p_due_date date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'purchase_orders', 'create'); v_os uuid; v_number text;
BEGIN
  IF v.quote_id IS NULL THEN RAISE EXCEPTION 'Crie e aprove o orçamento antes de gerar a OS.'; END IF;
  IF v.purchase_order_id IS NOT NULL THEN RAISE EXCEPTION 'Este atendimento já tem OS.'; END IF;
  IF length(trim(COALESCE(p_technician, ''))) < 2 THEN RAISE EXCEPTION 'Informe o mecânico/técnico responsável.'; END IF;
  IF p_due_date IS NULL OR p_due_date < current_date THEN RAISE EXCEPTION 'Informe o prazo previsto (hoje ou depois).'; END IF;
  v_os := safetruck.generate_purchase_order(v.quote_id);
  PERFORM set_config('app.ticket_flow', 'on', true);
  UPDATE safetruck.service_tickets SET purchase_order_id = v_os, technician_name = trim(p_technician), due_date = p_due_date WHERE id = v.id;
  SELECT number INTO v_number FROM safetruck.purchase_orders WHERE id = v_os;
  PERFORM safetruck.ticket_event(v, v_number || ' gerada', jsonb_build_array('Técnico: ' || trim(p_technician), 'Prazo: ' || to_char(p_due_date, 'DD/MM/YYYY')));
  RETURN v_os;
END;
$$;

-- Teste/inspeção final: obrigatório antes da liberação. Reprovado → OS volta para execução.
CREATE OR REPLACE FUNCTION safetruck.ticket_record_test(p_ticket_id uuid, p_checklist jsonb, p_odometer integer, p_approved boolean, p_notes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'purchase_orders', 'update'); v_os safetruck.purchase_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_os FROM safetruck.purchase_orders WHERE id = v.purchase_order_id FOR UPDATE;
  IF NOT FOUND OR v_os.status <> 'finished' THEN RAISE EXCEPTION 'O teste só acontece com a OS concluída.'; END IF;
  IF v.released_at IS NOT NULL THEN RAISE EXCEPTION 'Veículo já liberado.'; END IF;
  IF p_odometer IS NULL OR p_odometer < v.odometer THEN RAISE EXCEPTION 'Km do teste não pode ser menor que o km de entrada (%).', v.odometer; END IF;
  IF jsonb_typeof(p_checklist) <> 'array' OR jsonb_array_length(p_checklist) = 0 THEN RAISE EXCEPTION 'Preencha o checklist de teste.'; END IF;
  IF NOT p_approved AND length(trim(COALESCE(p_notes, ''))) < 3 THEN RAISE EXCEPTION 'Descreva as pendências encontradas no teste.'; END IF;
  IF p_approved AND EXISTS (SELECT 1 FROM jsonb_array_elements(p_checklist) e WHERE NOT COALESCE((e->>'ok')::boolean, false)) THEN
    RAISE EXCEPTION 'Para aprovar, todos os itens do checklist de teste devem estar OK.';
  END IF;

  UPDATE safetruck.service_tickets
     SET test_result = CASE WHEN p_approved THEN 'approved' ELSE 'failed' END, test_checklist = p_checklist, test_odometer = p_odometer,
         test_notes = trim(COALESCE(p_notes, '')), tested_at = now(),
         tested_by_name = COALESCE((SELECT full_name FROM safetruck.profiles WHERE id = auth.uid()), '')
   WHERE id = v.id;

  IF NOT p_approved THEN
    UPDATE safetruck.purchase_orders SET status = 'in_progress', finished_at = NULL, finished_by_name = NULL WHERE id = v_os.id;
    INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
    VALUES (v_os.id, v_os.company_id, 'reopened', 'Teste reprovado — OS voltou para execução', jsonb_build_array(trim(p_notes)));
  END IF;
  PERFORM safetruck.ticket_event(v, CASE WHEN p_approved THEN 'Teste aprovado' ELSE 'Teste reprovado — retorno para execução' END,
    jsonb_build_array('Km no teste: ' || p_odometer) || CASE WHEN length(trim(COALESCE(p_notes, ''))) > 0 THEN jsonb_build_array(trim(p_notes)) ELSE '[]'::jsonb END
    || (SELECT COALESCE(jsonb_agg((e->>'item') || ': ' || CASE WHEN COALESCE((e->>'ok')::boolean, false) THEN 'OK' ELSE 'pendente' END), '[]'::jsonb) FROM jsonb_array_elements(p_checklist) e));
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.ticket_release(p_ticket_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'purchase_orders', 'update');
BEGIN
  IF v.test_result IS DISTINCT FROM 'approved' THEN RAISE EXCEPTION 'A liberação exige o teste aprovado.'; END IF;
  IF v.released_at IS NOT NULL THEN RAISE EXCEPTION 'Veículo já liberado.'; END IF;
  UPDATE safetruck.service_tickets SET released_at = now(), released_by_name = COALESCE((SELECT full_name FROM safetruck.profiles WHERE id = auth.uid()), '') WHERE id = v.id;
  PERFORM safetruck.ticket_event(v, 'Veículo liberado — encaminhado ao financeiro');
END;
$$;

-- Conta a receber consolidada: OS (orçamento aprovado) + adicionais aprovados. Uma por atendimento.
CREATE OR REPLACE FUNCTION safetruck.ticket_send_to_finance(p_ticket_id uuid, p_category_id uuid, p_due_date date)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE
  v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'financial', 'create');
  v_os safetruck.purchase_orders%ROWTYPE;
  v_extra numeric;
  v_total numeric;
  v_entry uuid;
BEGIN
  IF v.released_at IS NULL THEN RAISE EXCEPTION 'Libere o veículo antes de enviar ao financeiro.'; END IF;
  IF v.receivable_id IS NOT NULL THEN RAISE EXCEPTION 'A cobrança deste atendimento já foi gerada.'; END IF;
  IF p_due_date IS NULL OR p_due_date < current_date THEN RAISE EXCEPTION 'Informe o vencimento (hoje ou depois).'; END IF;
  SELECT * INTO v_os FROM safetruck.purchase_orders WHERE id = v.purchase_order_id;
  IF v_os.customer_id IS NULL THEN RAISE EXCEPTION 'O orçamento precisa de um cliente cadastrado para gerar a cobrança.'; END IF;
  SELECT COALESCE(sum(amount), 0) INTO v_extra FROM safetruck.purchase_order_additionals WHERE purchase_order_id = v_os.id AND status = 'approved';
  v_total := v_os.total + v_extra;

  INSERT INTO safetruck.financial_entries (company_id, kind, description, customer_id, party_name, category_id, document, amount, issue_date, due_date, notes)
  VALUES (v.company_id, 'receivable', 'Atendimento ' || v.number || ' — ' || v_os.number || ' · ' || v.vehicle_plate,
          v_os.customer_id, v_os.customer_name, p_category_id, v_os.number, v_total, current_date, p_due_date,
          'Orçamento ' || v_os.quote_number || ': R$ ' || v_os.total || CASE WHEN v_extra > 0 THEN ' + adicionais aprovados: R$ ' || v_extra ELSE '' END)
  RETURNING id INTO v_entry;
  INSERT INTO safetruck.financial_events (company_id, entry_id, summary, details)
  VALUES (v.company_id, v_entry, 'Lançamento criado', jsonb_build_array('Origem: atendimento ' || v.number, 'Valor: R$ ' || v_total));

  UPDATE safetruck.service_tickets SET receivable_id = v_entry, final_amount = v_total WHERE id = v.id;
  PERFORM safetruck.ticket_event(v, 'Cobrança gerada no financeiro', jsonb_build_array('Valor final: R$ ' || v_total, 'Vencimento: ' || to_char(p_due_date, 'DD/MM/YYYY')));
  RETURN v_entry;
END;
$$;

-- shortcut: boleto registrado à mão (banco, nosso número, vencimento) até integrar o provedor bancário (Fase 7).
CREATE OR REPLACE FUNCTION safetruck.ticket_register_boleto(p_ticket_id uuid, p_bank text, p_number text, p_due date)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'financial', 'update');
BEGIN
  IF v.receivable_id IS NULL THEN RAISE EXCEPTION 'Gere a cobrança antes do boleto.'; END IF;
  IF v.boleto_number IS NOT NULL THEN RAISE EXCEPTION 'Boleto já registrado para este atendimento.'; END IF;
  IF length(trim(COALESCE(p_bank, ''))) < 2 OR length(trim(COALESCE(p_number, ''))) < 3 OR p_due IS NULL THEN
    RAISE EXCEPTION 'Informe banco, nosso número e vencimento do boleto.';
  END IF;
  UPDATE safetruck.service_tickets SET boleto_bank = trim(p_bank), boleto_number = trim(p_number), boleto_due = p_due WHERE id = v.id;
  UPDATE safetruck.financial_entries SET document = trim(p_number), due_date = GREATEST(p_due, issue_date) WHERE id = v.receivable_id AND status = 'open';
  PERFORM safetruck.ticket_event(v, 'Boleto emitido', jsonb_build_array(trim(p_bank) || ' · nosso número ' || trim(p_number), 'Vencimento: ' || to_char(p_due, 'DD/MM/YYYY')));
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
  PERFORM safetruck.ticket_event(v, 'Nota fiscal vinculada', jsonb_build_array(upper(inv.model) || ' ' || inv.number || ' série ' || inv.series || ' · R$ ' || inv.amount));
END;
$$;

-- Encerramento: cobrança recebida e nota fiscal emitida.
CREATE OR REPLACE FUNCTION safetruck.ticket_finish(p_ticket_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'financial', 'update');
BEGIN
  IF v.invoice_id IS NULL THEN RAISE EXCEPTION 'Vincule a nota fiscal antes de encerrar.'; END IF;
  IF NOT EXISTS (SELECT 1 FROM safetruck.financial_entries WHERE id = v.receivable_id AND status = 'paid') THEN
    RAISE EXCEPTION 'A cobrança ainda não foi recebida (baixe no financeiro).';
  END IF;
  UPDATE safetruck.service_tickets SET finished_at = now() WHERE id = v.id;
  PERFORM safetruck.ticket_event(v, 'Atendimento finalizado');
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.ticket_cancel(p_ticket_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE v safetruck.service_tickets%ROWTYPE := safetruck.ticket_lock(p_ticket_id, 'quotes', 'delete');
BEGIN
  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo do cancelamento.'; END IF;
  IF v.receivable_id IS NOT NULL THEN RAISE EXCEPTION 'Já há cobrança gerada: cancele-a no financeiro antes.'; END IF;
  UPDATE safetruck.service_tickets SET cancelled_at = now(), cancel_reason = trim(p_reason) WHERE id = v.id;
  PERFORM safetruck.ticket_event(v, 'Atendimento cancelado', jsonb_build_array(trim(p_reason)));
END;
$$;

-- ----------------------------------------------------------------------------
-- 5. Adicional: aprovação expressa do cliente pelo link público
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.get_additional_for_approval(p_token uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path = safetruck
AS $$
  SELECT jsonb_build_object(
    'description', a.description, 'justification', a.justification, 'amount', a.amount, 'status', a.status,
    'requested_at', a.requested_at, 'client_name', a.client_name, 'decided_at', a.decided_at,
    'os_number', o.number, 'os_total', o.total, 'customer_name', o.customer_name, 'quote_number', o.quote_number,
    'plate', (SELECT vehicle_plate FROM safetruck.service_tickets t WHERE t.purchase_order_id = o.id),
    'company', (SELECT COALESCE(NULLIF(c.trade_name, ''), c.legal_name) FROM safetruck.companies c WHERE c.id = o.company_id))
  FROM safetruck.purchase_order_additionals a JOIN safetruck.purchase_orders o ON o.id = a.purchase_order_id
  WHERE a.approval_token = p_token;
$$;

CREATE OR REPLACE FUNCTION safetruck.respond_additional(p_token uuid, p_approve boolean, p_name text, p_note text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE
  a safetruck.purchase_order_additionals%ROWTYPE;
  o safetruck.purchase_orders%ROWTYPE;
  v_ip text := split_part(COALESCE(current_setting('request.headers', true)::json->>'x-forwarded-for', ''), ',', 1);
BEGIN
  SELECT * INTO a FROM safetruck.purchase_order_additionals WHERE approval_token = p_token FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Link inválido.'; END IF;
  IF a.status <> 'pending' THEN RAISE EXCEPTION 'Este adicional já foi respondido.'; END IF;
  SELECT * INTO o FROM safetruck.purchase_orders WHERE id = a.purchase_order_id;
  IF o.status <> 'in_progress' THEN RAISE EXCEPTION 'A OS não está mais em execução.'; END IF;
  IF length(trim(COALESCE(p_name, ''))) < 5 OR position(' ' IN trim(p_name)) = 0 THEN RAISE EXCEPTION 'Informe seu nome completo.'; END IF;
  IF NOT p_approve AND length(trim(COALESCE(p_note, ''))) < 3 THEN RAISE EXCEPTION 'Conte o motivo da recusa.'; END IF;
  UPDATE safetruck.purchase_order_additionals
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END, decided_at = now(),
         decided_by_name = 'Cliente: ' || trim(p_name), client_name = trim(p_name), client_ip = NULLIF(trim(v_ip), ''),
         decision_note = NULLIF(trim(COALESCE(p_note, '')), ''), decided_via = 'client_link'
   WHERE id = a.id;
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, user_id, action, summary, details)
  VALUES (o.id, o.company_id, NULL, 'decision',
          'Adicional ' || CASE WHEN p_approve THEN 'aprovado' ELSE 'reprovado' END || ' pelo cliente (link)',
          jsonb_build_array(a.description || ': R$ ' || a.amount, 'Cliente: ' || trim(p_name), 'IP: ' || COALESCE(NULLIF(trim(v_ip), ''), 'não informado'))
          || CASE WHEN length(trim(COALESCE(p_note, ''))) > 0 THEN jsonb_build_array(trim(p_note)) ELSE '[]'::jsonb END);
END;
$$;

-- Decisão pela equipe passa a registrar a origem (cliente por telefone/presencial).
CREATE OR REPLACE FUNCTION safetruck.os_decide_additional(p_additional_id uuid, p_approve boolean, p_note text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = safetruck
AS $$
DECLARE
  v_add safetruck.purchase_order_additionals%ROWTYPE;
  v_order safetruck.purchase_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_add FROM safetruck.purchase_order_additionals WHERE id = p_additional_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Adicional não encontrado.'; END IF;
  v_order := safetruck.os_lock(v_add.purchase_order_id, 'approve');
  IF v_add.status <> 'pending' THEN RAISE EXCEPTION 'Este adicional já foi decidido.'; END IF;
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'A OS não está em execução.'; END IF;
  IF length(trim(COALESCE(p_note, ''))) < 3 THEN RAISE EXCEPTION 'Informe como o cliente autorizou ou recusou (ex.: por telefone com Fulano).'; END IF;
  UPDATE safetruck.purchase_order_additionals
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = auth.uid(), decided_by_name = safetruck.os_user_name(), decided_at = now(),
         decision_note = trim(p_note), decided_via = 'team'
   WHERE id = p_additional_id;
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (v_order.id, v_order.company_id, 'decision',
          'Decisão do cliente registrada pela equipe: adicional ' || CASE WHEN p_approve THEN 'aprovado' ELSE 'reprovado' END,
          jsonb_build_array(v_add.description || ': R$ ' || v_add.amount, trim(p_note)));
END;
$$;

REVOKE ALL ON FUNCTION safetruck.ticket_lock(uuid, text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION safetruck.ticket_event(safetruck.service_tickets, text, jsonb) FROM PUBLIC, anon, authenticated;
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'ticket_link_quote(uuid, uuid)', 'ticket_select_quotation(uuid)', 'ticket_generate_os(uuid, text, date)',
    'ticket_record_test(uuid, jsonb, integer, boolean, text)', 'ticket_release(uuid)', 'ticket_send_to_finance(uuid, uuid, date)',
    'ticket_register_boleto(uuid, text, text, date)', 'ticket_link_invoice(uuid, uuid)', 'ticket_finish(uuid)', 'ticket_cancel(uuid, text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION safetruck.%s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION safetruck.%s TO authenticated', f);
  END LOOP;
END $$;
REVOKE ALL ON FUNCTION safetruck.get_additional_for_approval(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION safetruck.respond_additional(uuid, boolean, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION safetruck.get_additional_for_approval(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION safetruck.respond_additional(uuid, boolean, text, text) TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
