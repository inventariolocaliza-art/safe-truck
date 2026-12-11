-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0005:
-- Módulo de Compras: compras a fornecedores vinculadas a pedidos (orçamentos aprovados) e
-- conferência de recebimento com entrada automática no estoque.
-- Espelha src/modules/purchases (types.ts, purchaseMath.ts, purchasesService.ts).
-- Produtos e saldos = stock_products/stock_movements (0004_inventory); fornecedores = suppliers (0002).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  number text NOT NULL,
  supplier_id uuid NOT NULL REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  order_quote_id uuid REFERENCES public.quotes(id) ON DELETE SET NULL,
  payment_terms text NOT NULL DEFAULT '',
  expected_delivery date NOT NULL,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'partial', 'received', 'cancelled')),
  approved_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_purchases_company_number UNIQUE (company_id, number)
);

CREATE TABLE IF NOT EXISTS public.purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.stock_products(id) ON DELETE RESTRICT,
  position integer NOT NULL DEFAULT 0,
  needed_qty numeric(14, 3) NOT NULL DEFAULT 0 CHECK (needed_qty >= 0),
  quantity numeric(14, 3) NOT NULL CHECK (quantity > 0),
  unit_cost numeric(14, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  received_qty numeric(14, 3) NOT NULL DEFAULT 0 CHECK (received_qty >= 0 AND received_qty <= quantity),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_purchase_items_product UNIQUE (purchase_id, product_id)
);

-- Histórico legível (o audit_logs genérico continua com o JSON bruto).
CREATE TABLE IF NOT EXISTS public.purchase_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES public.purchases(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  action text NOT NULL CHECK (action IN ('created', 'updated', 'status', 'received')),
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. Índices
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_purchases_company_status ON public.purchases (company_id, status);
CREATE INDEX IF NOT EXISTS idx_purchases_company_created ON public.purchases (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON public.purchases (supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchases_order ON public.purchases (order_quote_id);
CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON public.purchase_items (purchase_id, position);
CREATE INDEX IF NOT EXISTS idx_purchase_events_purchase ON public.purchase_events (purchase_id, created_at);

-- ----------------------------------------------------------------------------
-- 3. Regras de negócio
-- ----------------------------------------------------------------------------

-- Número sequencial por empresa (sequência 'purchase' já criada em 0001/0002).
CREATE OR REPLACE FUNCTION public.purchases_assign_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.number IS NULL OR NEW.number = '' THEN
    NEW.number := public.next_company_sequence(NEW.company_id, 'purchase', 'CMP-');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = NEW.supplier_id AND s.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Fornecedor de outra empresa.';
  END IF;
  IF NEW.order_quote_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM public.quotes q WHERE q.id = NEW.order_quote_id AND q.company_id = NEW.company_id AND q.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'O pedido vinculado deve ser um orçamento aprovado da mesma empresa.';
  END IF;
  RETURN NEW;
END;
$$;

-- Transições manuais iguais a PURCHASE_TRANSITIONS (types.ts). 'partial'/'received' só pela
-- RPC receive_purchase, que marca a transação com app.purchase_receiving.
CREATE OR REPLACE FUNCTION public.purchases_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_allowed text[];
  v_receiving boolean := coalesce(current_setting('app.purchase_receiving', true), '') = 'on';
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.number <> OLD.number THEN
    RAISE EXCEPTION 'Empresa e número da compra não podem ser alterados.';
  END IF;

  IF NEW.status <> OLD.status THEN
    IF v_receiving AND OLD.status IN ('approved', 'partial') AND NEW.status IN ('partial', 'received') THEN
      RETURN NEW;
    END IF;
    v_allowed := CASE OLD.status
      WHEN 'draft' THEN ARRAY['approved', 'cancelled']
      WHEN 'approved' THEN ARRAY['draft', 'cancelled']
      ELSE ARRAY[]::text[]
    END;
    IF NOT NEW.status = ANY (v_allowed) THEN
      RAISE EXCEPTION 'Transição de status inválida: % -> %', OLD.status, NEW.status;
    END IF;
    IF NEW.status = 'approved' AND NOT public.has_company_permission(NEW.company_id, 'purchases', 'approve') THEN
      RAISE EXCEPTION 'Sem permissão para aprovar compras.';
    END IF;
    IF NEW.status = 'cancelled' AND NOT public.has_company_permission(NEW.company_id, 'purchases', 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para cancelar compras.';
    END IF;
    IF NEW.status = 'draft' AND NOT public.has_company_permission(NEW.company_id, 'purchases', 'update') THEN
      RAISE EXCEPTION 'Sem permissão para reabrir compras.';
    END IF;
    NEW.approved_at := CASE WHEN NEW.status = 'approved' THEN now() WHEN NEW.status = 'draft' THEN NULL ELSE NEW.approved_at END;
  ELSIF OLD.status <> 'draft' AND NOT v_receiving THEN
    RAISE EXCEPTION 'Só é possível editar compras em rascunho.';
  ELSIF NOT public.has_company_permission(NEW.company_id, 'purchases', 'update') THEN
    RAISE EXCEPTION 'Sem permissão para editar compras.';
  END IF;
  RETURN NEW;
END;
$$;

-- Itens só mudam em rascunho (exceto received_qty, pela RPC) e sempre na empresa da compra.
CREATE OR REPLACE FUNCTION public.purchase_items_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_purchase public.purchases%ROWTYPE;
BEGIN
  SELECT * INTO v_purchase FROM public.purchases WHERE id = COALESCE(NEW.purchase_id, OLD.purchase_id);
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
      SELECT 1 FROM public.stock_products sp WHERE sp.id = NEW.product_id AND sp.company_id = v_purchase.company_id
    ) THEN
      RAISE EXCEPTION 'O item deve ser um produto do estoque desta empresa.';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;

-- Conferência do recebimento: atômica (itens, movimentação, status e histórico juntos). O saldo é
-- atualizado pelo trigger stock_movements_apply (0004_inventory), que valida produto ativo e usuário.
-- p_lines = [{"item_id": "...", "quantity": 3}, ...]
CREATE OR REPLACE FUNCTION public.receive_purchase(p_purchase_id uuid, p_lines jsonb, p_note text DEFAULT '')
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_purchase public.purchases%ROWTYPE;
  v_item public.purchase_items%ROWTYPE;
  v_qty numeric;
  v_any boolean := false;
  v_details jsonb := '[]'::jsonb;
  v_status text;
BEGIN
  SELECT * INTO v_purchase FROM public.purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND OR NOT public.has_company_permission(v_purchase.company_id, 'purchases', 'update') THEN
    RAISE EXCEPTION 'Compra não encontrada ou sem permissão para conferir recebimentos.';
  END IF;
  IF v_purchase.status NOT IN ('approved', 'partial') THEN
    RAISE EXCEPTION 'Só é possível receber compras aprovadas.';
  END IF;

  PERFORM set_config('app.purchase_receiving', 'on', true);

  FOR v_item IN SELECT * FROM public.purchase_items WHERE purchase_id = p_purchase_id ORDER BY position FOR UPDATE LOOP
    SELECT coalesce((l->>'quantity')::numeric, 0) INTO v_qty
      FROM jsonb_array_elements(p_lines) l WHERE (l->>'item_id')::uuid = v_item.id;
    v_qty := coalesce(v_qty, 0);
    IF v_qty < 0 OR v_qty > v_item.quantity - v_item.received_qty THEN
      RAISE EXCEPTION 'Quantidade conferida inválida para o item %.', v_item.id;
    END IF;
    CONTINUE WHEN v_qty = 0;
    v_any := true;

    UPDATE public.purchase_items SET received_qty = received_qty + v_qty WHERE id = v_item.id;

    INSERT INTO public.stock_movements (company_id, product_id, type, origin, reference, input_quantity, reason)
    VALUES (v_purchase.company_id, v_item.product_id, 'in', 'purchase', v_purchase.number, v_qty,
            concat_ws(' · ', 'Recebimento da compra ' || v_purchase.number, nullif(trim(p_note), '')));

    v_details := v_details || to_jsonb(format('%s: entrada de %s no estoque',
      (SELECT name FROM public.stock_products WHERE id = v_item.product_id), v_qty));
  END LOOP;

  IF NOT v_any THEN
    RAISE EXCEPTION 'Informe a quantidade conferida de pelo menos um item.';
  END IF;

  v_status := CASE WHEN EXISTS (
    SELECT 1 FROM public.purchase_items WHERE purchase_id = p_purchase_id AND received_qty < quantity
  ) THEN 'partial' ELSE 'received' END;
  UPDATE public.purchases SET status = v_status WHERE id = p_purchase_id;

  IF coalesce(trim(p_note), '') <> '' THEN v_details := v_details || to_jsonb('Obs.: ' || trim(p_note)); END IF;
  INSERT INTO public.purchase_events (purchase_id, company_id, action, summary, details)
  VALUES (p_purchase_id, v_purchase.company_id, 'received',
          CASE v_status WHEN 'received' THEN 'Recebimento conferido — compra concluída' ELSE 'Recebimento parcial conferido' END,
          v_details);
  RETURN v_status;
END;
$$;

REVOKE ALL ON FUNCTION public.receive_purchase(uuid, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.receive_purchase(uuid, jsonb, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_purchases_updated_at BEFORE UPDATE ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_purchase_items_updated_at BEFORE UPDATE ON public.purchase_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_purchases_assign_number BEFORE INSERT ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.purchases_assign_number();
CREATE TRIGGER trg_purchases_guard_update BEFORE UPDATE ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.purchases_guard_update();
CREATE TRIGGER trg_purchase_items_guard BEFORE INSERT OR UPDATE OR DELETE ON public.purchase_items
  FOR EACH ROW EXECUTE FUNCTION public.purchase_items_guard();

CREATE TRIGGER trg_audit_purchases AFTER INSERT OR UPDATE OR DELETE ON public.purchases
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();
CREATE TRIGGER trg_audit_purchase_items AFTER INSERT OR UPDATE OR DELETE ON public.purchase_items
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security
-- ----------------------------------------------------------------------------
ALTER TABLE public.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.purchase_events ENABLE ROW LEVEL SECURITY;

-- purchases (cancelar é UPDATE de status; não há DELETE físico)
CREATE POLICY purchases_select ON public.purchases FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'purchases', 'read'));
CREATE POLICY purchases_insert ON public.purchases FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'purchases', 'create'));
CREATE POLICY purchases_update ON public.purchases FOR UPDATE TO authenticated
  USING (
    public.has_company_permission(company_id, 'purchases', 'update')
    OR public.has_company_permission(company_id, 'purchases', 'approve')
    OR public.has_company_permission(company_id, 'purchases', 'delete')
  )
  WITH CHECK (public.is_company_member(company_id));

CREATE POLICY purchase_items_select ON public.purchase_items FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'purchases', 'read'));
CREATE POLICY purchase_items_insert ON public.purchase_items FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'purchases', 'create') OR public.has_company_permission(company_id, 'purchases', 'update'));
CREATE POLICY purchase_items_update ON public.purchase_items FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'purchases', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'purchases', 'update'));
CREATE POLICY purchase_items_delete ON public.purchase_items FOR DELETE TO authenticated
  USING (public.has_company_permission(company_id, 'purchases', 'update'));

CREATE POLICY purchase_events_select ON public.purchase_events FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'purchases', 'read'));
CREATE POLICY purchase_events_insert ON public.purchase_events FOR INSERT TO authenticated
  WITH CHECK (
    public.is_company_member(company_id)
    AND user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.purchases p WHERE p.id = purchase_id AND p.company_id = purchase_events.company_id)
  );

-- Consulta automática de estoque na compra: quem vê compras lê os produtos e saldos.
CREATE POLICY stock_products_select_purchases ON public.stock_products FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'purchases', 'read'));
