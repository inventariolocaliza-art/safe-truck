-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0005:
-- Pedidos de compra gerados a partir de orçamentos aprovados.
-- Numeração sequencial por empresa (PED-), vínculo com o orçamento, cópia
-- congelada de cliente/itens/valores, um pedido ativo por orçamento e histórico.
-- Espelha src/modules/purchaseOrders (types.ts, purchaseOrdersService.ts).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  number text NOT NULL,
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE RESTRICT,
  quote_number text NOT NULL,
  quote_title text NOT NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE RESTRICT,
  customer_name text NOT NULL,
  customer_email text,
  payment_terms text NOT NULL DEFAULT '',
  delivery_terms text NOT NULL DEFAULT '',
  gross numeric(14, 2) NOT NULL,
  discounts numeric(14, 2) NOT NULL,
  total numeric(14, 2) NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled')),
  cancel_reason text,
  created_by uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_purchase_orders_company_number UNIQUE (company_id, number),
  CONSTRAINT ck_purchase_orders_cancel_reason CHECK (status <> 'cancelled' OR length(trim(cancel_reason)) >= 3)
);

-- Impede duplicidade: no máximo um pedido ativo por orçamento.
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_orders_active_quote
  ON public.purchase_orders (quote_id) WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_purchase_orders_company_created
  ON public.purchase_orders (company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS public.purchase_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  quote_item_id uuid REFERENCES public.quote_items(id) ON DELETE SET NULL,
  position integer NOT NULL DEFAULT 0,
  kind text NOT NULL CHECK (kind IN ('product', 'service')),
  description text NOT NULL,
  unit text NOT NULL,
  quantity numeric(14, 3) NOT NULL CHECK (quantity > 0),
  unit_price numeric(14, 2) NOT NULL,
  discount_pct numeric(5, 2) NOT NULL,
  total numeric(14, 2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_order ON public.purchase_order_items (purchase_order_id, position);

CREATE TABLE IF NOT EXISTS public.purchase_order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES public.purchase_orders(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  action text NOT NULL CHECK (action IN ('created', 'cancelled')),
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_purchase_order_events_order ON public.purchase_order_events (purchase_order_id, created_at);

-- O histórico do orçamento passa a registrar eventos de pedido.
ALTER TABLE public.quote_events DROP CONSTRAINT IF EXISTS quote_events_action_check;
ALTER TABLE public.quote_events
  ADD CONSTRAINT quote_events_action_check CHECK (action IN ('created', 'updated', 'status', 'sent', 'order'));

-- ----------------------------------------------------------------------------
-- 2. Geração (única porta de entrada: sem INSERT direto pelas policies)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.generate_purchase_order(p_quote_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_totals record;
  v_order_id uuid;
  v_number text;
  v_user_name text;
  v_existing text;
BEGIN
  -- Trava o orçamento: duas gerações simultâneas esperam uma pela outra.
  SELECT * INTO v_quote FROM public.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orçamento não encontrado.';
  END IF;
  IF NOT public.has_company_permission(v_quote.company_id, 'purchase_orders', 'create') THEN
    RAISE EXCEPTION 'Sem permissão para gerar pedidos de compra.';
  END IF;
  IF v_quote.status <> 'approved' THEN
    RAISE EXCEPTION 'Só é possível gerar pedido de orçamento aprovado.';
  END IF;

  SELECT number INTO v_existing FROM public.purchase_orders
  WHERE quote_id = p_quote_id AND status <> 'cancelled';
  IF FOUND THEN
    RAISE EXCEPTION 'Este orçamento já gerou o pedido %.', v_existing;
  END IF;

  SELECT * INTO v_totals FROM public.quote_totals WHERE quote_id = p_quote_id;
  IF NOT EXISTS (SELECT 1 FROM public.quote_items WHERE quote_id = p_quote_id) THEN
    RAISE EXCEPTION 'O orçamento não tem itens.';
  END IF;

  v_number := public.next_company_sequence(v_quote.company_id, 'purchase_order', 'PED-');
  v_user_name := COALESCE((SELECT full_name FROM public.profiles WHERE id = auth.uid()), '');

  INSERT INTO public.purchase_orders (
    company_id, number, quote_id, quote_number, quote_title, customer_id, customer_name, customer_email,
    payment_terms, delivery_terms, gross, discounts, total, created_by, created_by_name
  ) VALUES (
    v_quote.company_id, v_number, v_quote.id, v_quote.number, v_quote.title, v_quote.customer_id,
    v_quote.customer_name, v_quote.customer_email, v_quote.payment_terms, v_quote.delivery_terms,
    v_totals.gross, v_totals.item_discounts + v_totals.global_discount, v_totals.total, auth.uid(), v_user_name
  ) RETURNING id INTO v_order_id;

  INSERT INTO public.purchase_order_items (
    purchase_order_id, company_id, quote_item_id, position, kind, description, unit, quantity, unit_price, discount_pct, total
  )
  SELECT
    v_order_id, qi.company_id, qi.id, qi.position, qi.kind, qi.description, qi.unit, qi.quantity, qi.unit_price, qi.discount_pct,
    round(qi.quantity * qi.unit_price, 2) - round(round(qi.quantity * qi.unit_price, 2) * qi.discount_pct / 100, 2)
  FROM public.quote_items qi
  WHERE qi.quote_id = p_quote_id;

  INSERT INTO public.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (v_order_id, v_quote.company_id, 'created', 'Pedido gerado a partir do orçamento ' || v_quote.number,
          jsonb_build_array('Total: ' || v_totals.total));

  INSERT INTO public.quote_events (quote_id, company_id, action, summary, details)
  VALUES (v_quote.id, v_quote.company_id, 'order', 'Pedido de compra ' || v_number || ' gerado',
          jsonb_build_array('Total: ' || v_totals.total));

  RETURN v_order_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.cancel_purchase_order(p_order_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order public.purchase_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM public.purchase_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF NOT public.has_company_permission(v_order.company_id, 'purchase_orders', 'delete') THEN
    RAISE EXCEPTION 'Sem permissão para cancelar pedidos.';
  END IF;
  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'O pedido já está cancelado.';
  END IF;
  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Informe o motivo do cancelamento.';
  END IF;

  UPDATE public.purchase_orders SET status = 'cancelled', cancel_reason = trim(p_reason) WHERE id = p_order_id;
  INSERT INTO public.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'cancelled', 'Pedido cancelado', jsonb_build_array(trim(p_reason)));
  INSERT INTO public.quote_events (quote_id, company_id, action, summary, details)
  VALUES (v_order.quote_id, v_order.company_id, 'order', 'Pedido de compra ' || v_order.number || ' cancelado',
          jsonb_build_array(trim(p_reason)));
END;
$$;

REVOKE ALL ON FUNCTION public.generate_purchase_order(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.cancel_purchase_order(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.generate_purchase_order(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cancel_purchase_order(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_purchase_orders_updated_at
  BEFORE UPDATE ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_audit_purchase_orders
  AFTER INSERT OR UPDATE OR DELETE ON public.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security: leitura por permissão; escrita só pelas funções acima.
-- ----------------------------------------------------------------------------
ALTER TABLE public.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_order_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY purchase_orders_select ON public.purchase_orders
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'purchase_orders', 'read'));

CREATE POLICY purchase_order_items_select ON public.purchase_order_items
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'purchase_orders', 'read'));

CREATE POLICY purchase_order_events_select ON public.purchase_order_events
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'purchase_orders', 'read'));
