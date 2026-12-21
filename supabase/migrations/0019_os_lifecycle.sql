-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0019:
-- Pedido de compra vira Ordem de Serviço (OS): execução com apontamentos, adicionais com
-- 2ª aprovação, finalização com conferência/NF. Toda mudança passa pelas funções abaixo
-- (SECURITY DEFINER), que conferem status e permissão; não há escrita direta pelas policies.
-- No projeto compartilhado aplicar com public. → safetruck. (ver memória do projeto).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Estrutura
-- ----------------------------------------------------------------------------
ALTER TABLE public.purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_status_check;
ALTER TABLE public.purchase_orders
  ADD CONSTRAINT purchase_orders_status_check CHECK (status IN ('open', 'in_progress', 'finished', 'cancelled'));
ALTER TABLE public.purchase_orders
  ADD COLUMN IF NOT EXISTS started_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_at timestamptz,
  ADD COLUMN IF NOT EXISTS finished_by_name text,
  ADD COLUMN IF NOT EXISTS final_notes text;

ALTER TABLE public.purchase_order_events DROP CONSTRAINT IF EXISTS purchase_order_events_action_check;
ALTER TABLE public.purchase_order_events ADD CONSTRAINT purchase_order_events_action_check
  CHECK (action IN ('created', 'cancelled', 'started', 'note', 'additional', 'decision', 'finished'));

CREATE TABLE IF NOT EXISTS public.purchase_order_notes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  user_name text NOT NULL DEFAULT '',
  text text NOT NULL CHECK (length(trim(text)) > 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_po_notes_order ON public.purchase_order_notes (purchase_order_id, created_at);

-- Adicional só soma no total da OS depois de aprovado (2ª aprovação); o orçamento original não muda.
CREATE TABLE IF NOT EXISTS public.purchase_order_additionals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  description text NOT NULL CHECK (length(trim(description)) > 0),
  justification text NOT NULL CHECK (length(trim(justification)) >= 3),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  requested_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  requested_by_name text NOT NULL DEFAULT '',
  requested_at timestamptz NOT NULL DEFAULT now(),
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_by_name text,
  decided_at timestamptz,
  decision_note text,
  CONSTRAINT ck_po_additional_reject_note CHECK (status <> 'rejected' OR length(trim(decision_note)) >= 3)
);
CREATE INDEX IF NOT EXISTS idx_po_additionals_order ON public.purchase_order_additionals (purchase_order_id, requested_at);

ALTER TABLE public.purchase_order_notes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_additionals ENABLE ROW LEVEL SECURITY;
CREATE POLICY po_notes_select ON public.purchase_order_notes FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'purchase_orders', 'read'));
CREATE POLICY po_additionals_select ON public.purchase_order_additionals FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'purchase_orders', 'read'));

-- ----------------------------------------------------------------------------
-- 2. Funções do ciclo da OS
-- ----------------------------------------------------------------------------

-- Trava a OS, confere a permissão e devolve a linha.
CREATE OR REPLACE FUNCTION public.os_lock(p_order_id uuid, p_action text)
RETURNS public.purchase_orders
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.purchase_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM public.purchase_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND OR NOT public.has_company_permission(v_order.company_id, 'purchase_orders', p_action) THEN
    RAISE EXCEPTION 'OS não encontrada ou sem permissão.';
  END IF;
  RETURN v_order;
END;
$$;

CREATE OR REPLACE FUNCTION public.os_user_name()
RETURNS text LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public
AS $$ SELECT COALESCE((SELECT full_name FROM public.profiles WHERE id = auth.uid()), '') $$;

CREATE OR REPLACE FUNCTION public.os_start(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_order public.purchase_orders%ROWTYPE := public.os_lock(p_order_id, 'update');
BEGIN
  IF v_order.status <> 'open' THEN RAISE EXCEPTION 'Só é possível iniciar uma OS em aberto.'; END IF;
  UPDATE public.purchase_orders SET status = 'in_progress', started_at = now() WHERE id = p_order_id;
  INSERT INTO public.purchase_order_events (purchase_order_id, company_id, action, summary)
  VALUES (p_order_id, v_order.company_id, 'started', 'Serviço em execução');
END;
$$;

CREATE OR REPLACE FUNCTION public.os_add_note(p_order_id uuid, p_text text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_order public.purchase_orders%ROWTYPE := public.os_lock(p_order_id, 'update');
BEGIN
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'Apontamentos só com o serviço em execução.'; END IF;
  IF length(trim(COALESCE(p_text, ''))) = 0 THEN RAISE EXCEPTION 'Escreva o apontamento.'; END IF;
  INSERT INTO public.purchase_order_notes (purchase_order_id, company_id, user_name, text)
  VALUES (p_order_id, v_order.company_id, public.os_user_name(), trim(p_text));
  INSERT INTO public.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'note', 'Apontamento registrado', jsonb_build_array(trim(p_text)));
END;
$$;

CREATE OR REPLACE FUNCTION public.os_request_additional(p_order_id uuid, p_description text, p_justification text, p_amount numeric)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_order public.purchase_orders%ROWTYPE := public.os_lock(p_order_id, 'update');
BEGIN
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'Adicionais só com o serviço em execução.'; END IF;
  IF length(trim(COALESCE(p_description, ''))) = 0 THEN RAISE EXCEPTION 'Descreva o adicional.'; END IF;
  IF length(trim(COALESCE(p_justification, ''))) < 3 THEN RAISE EXCEPTION 'Informe a justificativa do adicional.'; END IF;
  IF p_amount IS NULL OR p_amount <= 0 THEN RAISE EXCEPTION 'Informe o valor do adicional.'; END IF;
  INSERT INTO public.purchase_order_additionals (purchase_order_id, company_id, description, justification, amount, requested_by_name)
  VALUES (p_order_id, v_order.company_id, trim(p_description), trim(p_justification), round(p_amount, 2), public.os_user_name());
  INSERT INTO public.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'additional', 'Adicional enviado para 2ª aprovação',
          jsonb_build_array(trim(p_description) || ': R$ ' || round(p_amount, 2), trim(p_justification)));
END;
$$;

-- 2ª aprovação: exige purchase_orders:approve.
CREATE OR REPLACE FUNCTION public.os_decide_additional(p_additional_id uuid, p_approve boolean, p_note text DEFAULT '')
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_add public.purchase_order_additionals%ROWTYPE;
  v_order public.purchase_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_add FROM public.purchase_order_additionals WHERE id = p_additional_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Adicional não encontrado.'; END IF;
  v_order := public.os_lock(v_add.purchase_order_id, 'approve');
  IF v_add.status <> 'pending' THEN RAISE EXCEPTION 'Este adicional já foi decidido.'; END IF;
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'A OS não está em execução.'; END IF;
  IF NOT p_approve AND length(trim(COALESCE(p_note, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo da reprovação.'; END IF;
  UPDATE public.purchase_order_additionals
     SET status = CASE WHEN p_approve THEN 'approved' ELSE 'rejected' END,
         decided_by = auth.uid(), decided_by_name = public.os_user_name(), decided_at = now(),
         decision_note = NULLIF(trim(COALESCE(p_note, '')), '')
   WHERE id = p_additional_id;
  INSERT INTO public.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (v_order.id, v_order.company_id, 'decision',
          'Adicional ' || CASE WHEN p_approve THEN 'aprovado' ELSE 'reprovado' END || ' (2ª aprovação)',
          jsonb_build_array(v_add.description || ': R$ ' || v_add.amount) ||
          CASE WHEN length(trim(COALESCE(p_note, ''))) > 0 THEN jsonb_build_array(trim(p_note)) ELSE '[]'::jsonb END);
END;
$$;

CREATE OR REPLACE FUNCTION public.os_finish(p_order_id uuid, p_final_notes text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order public.purchase_orders%ROWTYPE := public.os_lock(p_order_id, 'update');
  v_final numeric;
BEGIN
  IF v_order.status <> 'in_progress' THEN RAISE EXCEPTION 'Só é possível finalizar um serviço em execução.'; END IF;
  IF EXISTS (SELECT 1 FROM public.purchase_order_additionals WHERE purchase_order_id = p_order_id AND status = 'pending') THEN
    RAISE EXCEPTION 'Há adicionais aguardando a 2ª aprovação.';
  END IF;
  IF length(trim(COALESCE(p_final_notes, ''))) < 3 THEN RAISE EXCEPTION 'Informe a nota fiscal e a conferência final.'; END IF;
  SELECT v_order.total + COALESCE(sum(amount), 0) INTO v_final
    FROM public.purchase_order_additionals WHERE purchase_order_id = p_order_id AND status = 'approved';
  UPDATE public.purchase_orders
     SET status = 'finished', finished_at = now(), finished_by_name = public.os_user_name(), final_notes = trim(p_final_notes)
   WHERE id = p_order_id;
  INSERT INTO public.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'finished', 'Serviço concluído e OS encerrada',
          jsonb_build_array('Total final: R$ ' || v_final, trim(p_final_notes)));
END;
$$;

-- Cancelar: agora também em execução; concluída não cancela.
CREATE OR REPLACE FUNCTION public.cancel_purchase_order(p_order_id uuid, p_reason text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_order public.purchase_orders%ROWTYPE := public.os_lock(p_order_id, 'delete');
BEGIN
  IF v_order.status = 'cancelled' THEN RAISE EXCEPTION 'A OS já está cancelada.'; END IF;
  IF v_order.status = 'finished' THEN RAISE EXCEPTION 'Serviço concluído não pode ser cancelado.'; END IF;
  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN RAISE EXCEPTION 'Informe o motivo do cancelamento.'; END IF;
  UPDATE public.purchase_orders SET status = 'cancelled', cancel_reason = trim(p_reason) WHERE id = p_order_id;
  INSERT INTO public.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'cancelled', 'OS cancelada', jsonb_build_array(trim(p_reason)));
  INSERT INTO public.quote_events (quote_id, company_id, action, summary, details)
  VALUES (v_order.quote_id, v_order.company_id, 'order', v_order.number || ' cancelada', jsonb_build_array(trim(p_reason)));
END;
$$;

-- Exclusão definitiva: só o usuário autorizado (mesma regra de delete_quote).
CREATE OR REPLACE FUNCTION public.delete_purchase_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'ricardoluz@lynustech.com.br' THEN
    RAISE EXCEPTION 'Sem permissão para apagar OS.';
  END IF;
  DELETE FROM public.purchase_orders WHERE id = p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'OS não encontrada.'; END IF;
END;
$$;

-- Numeração nova OS-000001 (as já geradas mantêm o número). Resto igual à 0005.
CREATE OR REPLACE FUNCTION public.generate_purchase_order(p_quote_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_totals record;
  v_order_id uuid;
  v_number text;
  v_existing text;
BEGIN
  SELECT * INTO v_quote FROM public.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Orçamento não encontrado.'; END IF;
  IF NOT public.has_company_permission(v_quote.company_id, 'purchase_orders', 'create') THEN
    RAISE EXCEPTION 'Sem permissão para gerar OS.';
  END IF;
  IF v_quote.status <> 'approved' THEN RAISE EXCEPTION 'Só é possível gerar OS de orçamento aprovado.'; END IF;
  SELECT number INTO v_existing FROM public.purchase_orders WHERE quote_id = p_quote_id AND status <> 'cancelled';
  IF FOUND THEN RAISE EXCEPTION 'Este orçamento já gerou a %.', v_existing; END IF;
  SELECT * INTO v_totals FROM public.quote_totals WHERE quote_id = p_quote_id;
  IF NOT EXISTS (SELECT 1 FROM public.quote_items WHERE quote_id = p_quote_id) THEN
    RAISE EXCEPTION 'O orçamento não tem itens.';
  END IF;

  v_number := public.next_company_sequence(v_quote.company_id, 'purchase_order', 'OS-');
  INSERT INTO public.purchase_orders (
    company_id, number, quote_id, quote_number, quote_title, customer_id, customer_name, customer_email,
    payment_terms, delivery_terms, gross, discounts, total, created_by, created_by_name
  ) VALUES (
    v_quote.company_id, v_number, v_quote.id, v_quote.number, v_quote.title, v_quote.customer_id,
    v_quote.customer_name, v_quote.customer_email, v_quote.payment_terms, v_quote.delivery_terms,
    v_totals.gross, v_totals.item_discounts + v_totals.global_discount, v_totals.total, auth.uid(), public.os_user_name()
  ) RETURNING id INTO v_order_id;

  INSERT INTO public.purchase_order_items (
    purchase_order_id, company_id, quote_item_id, position, kind, description, unit, quantity, unit_price, discount_pct, total
  )
  SELECT v_order_id, qi.company_id, qi.id, qi.position, qi.kind, qi.description, qi.unit, qi.quantity, qi.unit_price, qi.discount_pct,
         round(qi.quantity * qi.unit_price, 2) - round(round(qi.quantity * qi.unit_price, 2) * qi.discount_pct / 100, 2)
    FROM public.quote_items qi WHERE qi.quote_id = p_quote_id;

  INSERT INTO public.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (v_order_id, v_quote.company_id, 'created', 'OS gerada a partir do orçamento ' || v_quote.number,
          jsonb_build_array('Total: R$ ' || v_totals.total));
  INSERT INTO public.quote_events (quote_id, company_id, action, summary, details)
  VALUES (v_quote.id, v_quote.company_id, 'order', v_number || ' gerada', jsonb_build_array('Total: R$ ' || v_totals.total));
  RETURN v_order_id;
END;
$$;

REVOKE ALL ON FUNCTION public.os_lock(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.os_user_name() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.os_start(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.os_add_note(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.os_request_additional(uuid, text, text, numeric) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.os_decide_additional(uuid, boolean, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.os_finish(uuid, text) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.delete_purchase_order(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.os_start(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.os_add_note(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.os_request_additional(uuid, text, text, numeric) TO authenticated;
GRANT EXECUTE ON FUNCTION public.os_decide_additional(uuid, boolean, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.os_finish(uuid, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_purchase_order(uuid) TO authenticated;
