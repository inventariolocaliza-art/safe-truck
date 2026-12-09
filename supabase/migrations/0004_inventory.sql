-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0004:
-- Módulo de Estoque (centralizado por empresa): categorias, produtos, saldo,
-- estoque mínimo e movimentações (entrada, saída, ajuste) imutáveis, com
-- usuário, data, quantidade, motivo e origem.
-- Espelha src/modules/inventory (types.ts, stockMath.ts, inventoryService.ts).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.stock_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) >= 2),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_categories_company_name
  ON public.stock_categories (company_id, lower(name));

CREATE TABLE IF NOT EXISTS public.stock_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  category_id uuid REFERENCES public.stock_categories(id) ON DELETE SET NULL,
  code text NOT NULL CHECK (code = upper(trim(code)) AND length(code) > 0),
  name text NOT NULL CHECK (length(trim(name)) >= 2),
  unit text NOT NULL DEFAULT 'un',
  min_stock numeric(14, 3) NOT NULL DEFAULT 0 CHECK (min_stock >= 0),
  unit_cost numeric(14, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  location text NOT NULL DEFAULT '',
  -- Mantido somente pelo trigger de movimentações (ver stock_products_guard).
  balance numeric(14, 3) NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_stock_products_company_code UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS public.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES public.stock_products(id) ON DELETE RESTRICT,
  type text NOT NULL CHECK (type IN ('in', 'out', 'adjust')),
  origin text NOT NULL CHECK (
    (type = 'in' AND origin IN ('purchase', 'return', 'initial', 'other'))
    OR (type = 'out' AND origin IN ('service', 'fleet', 'consumption', 'loss', 'other'))
    OR (type = 'adjust' AND origin IN ('inventory', 'loss', 'other'))
  ),
  reference text NOT NULL DEFAULT '',
  -- Entrada/saída: quantidade movimentada. Ajuste: quantidade contada.
  input_quantity numeric(14, 3) NOT NULL,
  -- Calculados pelo trigger: variação com sinal e saldo resultante.
  quantity numeric(14, 3) NOT NULL DEFAULT 0,
  balance_after numeric(14, 3) NOT NULL DEFAULT 0,
  movement_date date NOT NULL DEFAULT current_date,
  reason text NOT NULL CHECK (length(trim(reason)) >= 3),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT DEFAULT auth.uid(),
  user_name text NOT NULL DEFAULT '',
  -- Vínculos opcionais com outros módulos (rastreabilidade da origem).
  quote_id uuid REFERENCES public.quotes(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_products_company_active ON public.stock_products (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_stock_products_category ON public.stock_products (category_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON public.stock_movements (product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_company_created ON public.stock_movements (company_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Regras de movimentação
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.stock_movements_apply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_product public.stock_products%ROWTYPE;
  v_allow_negative boolean;
  v_delta numeric(14, 3);
BEGIN
  IF auth.uid() IS NULL OR NEW.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Movimentação deve ser registrada pelo próprio usuário autenticado.';
  END IF;

  -- Trava a linha do produto: movimentações simultâneas não leem o mesmo saldo.
  SELECT * INTO v_product FROM public.stock_products WHERE id = NEW.product_id FOR UPDATE;
  IF NOT FOUND OR v_product.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'Produto não pertence a esta empresa.';
  END IF;
  IF NOT v_product.is_active THEN
    RAISE EXCEPTION 'Produto inativo não recebe movimentações.';
  END IF;
  IF NEW.movement_date > current_date THEN
    RAISE EXCEPTION 'A data não pode ser futura.';
  END IF;
  IF NEW.type = 'adjust' AND NOT public.has_company_permission(NEW.company_id, 'inventory', 'update') THEN
    RAISE EXCEPTION 'Sem permissão para ajustar inventário.';
  END IF;

  IF NEW.type = 'adjust' THEN
    IF NEW.input_quantity < 0 THEN RAISE EXCEPTION 'A quantidade contada não pode ser negativa.'; END IF;
    v_delta := NEW.input_quantity - v_product.balance;
    IF v_delta = 0 THEN RAISE EXCEPTION 'A contagem é igual ao saldo atual; não há o que ajustar.'; END IF;
  ELSE
    IF NEW.input_quantity <= 0 THEN RAISE EXCEPTION 'A quantidade deve ser maior que zero.'; END IF;
    v_delta := CASE WHEN NEW.type = 'in' THEN NEW.input_quantity ELSE -NEW.input_quantity END;
  END IF;

  SELECT COALESCE(allow_negative_stock, false) INTO v_allow_negative
  FROM public.company_settings WHERE company_id = NEW.company_id;
  IF NEW.type = 'out' AND NOT COALESCE(v_allow_negative, false) AND v_product.balance + v_delta < 0 THEN
    RAISE EXCEPTION 'Saldo insuficiente: disponível %.', v_product.balance;
  END IF;

  NEW.quantity := v_delta;
  NEW.balance_after := v_product.balance + v_delta;
  NEW.reason := trim(NEW.reason);
  NEW.reference := trim(NEW.reference);
  NEW.created_at := now();
  NEW.user_name := COALESCE((SELECT full_name FROM public.profiles WHERE id = NEW.user_id), '');

  UPDATE public.stock_products SET balance = NEW.balance_after WHERE id = NEW.product_id;
  RETURN NEW;
END;
$$;

-- Saldo só muda via movimentação; produto não troca de empresa.
CREATE OR REPLACE FUNCTION public.stock_products_guard()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.balance := 0;
    RETURN NEW;
  END IF;
  IF NEW.company_id <> OLD.company_id THEN
    RAISE EXCEPTION 'Não é permitido trocar a empresa do produto.';
  END IF;
  IF NEW.balance <> OLD.balance AND pg_trigger_depth() < 2 THEN
    RAISE EXCEPTION 'O saldo só pode ser alterado por entrada, saída ou ajuste de inventário.';
  END IF;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_stock_categories_updated_at
  BEFORE UPDATE ON public.stock_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_stock_products_updated_at
  BEFORE UPDATE ON public.stock_products
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_stock_products_guard
  BEFORE INSERT OR UPDATE ON public.stock_products
  FOR EACH ROW EXECUTE FUNCTION public.stock_products_guard();

CREATE TRIGGER trg_stock_movements_apply
  BEFORE INSERT ON public.stock_movements
  FOR EACH ROW EXECUTE FUNCTION public.stock_movements_apply();

CREATE TRIGGER trg_audit_stock_categories
  AFTER INSERT OR UPDATE OR DELETE ON public.stock_categories
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE TRIGGER trg_audit_stock_products
  AFTER INSERT OR UPDATE OR DELETE ON public.stock_products
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security
--    Movimentações são somente inclusão: sem UPDATE/DELETE (correção = novo ajuste).
-- ----------------------------------------------------------------------------
ALTER TABLE public.stock_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.stock_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY stock_categories_select ON public.stock_categories
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'inventory', 'read'));
CREATE POLICY stock_categories_insert ON public.stock_categories
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'inventory', 'create'));
CREATE POLICY stock_categories_update ON public.stock_categories
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'inventory', 'create'))
  WITH CHECK (public.has_company_permission(company_id, 'inventory', 'create'));

CREATE POLICY stock_products_select ON public.stock_products
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'inventory', 'read'));
CREATE POLICY stock_products_insert ON public.stock_products
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'inventory', 'create'));
CREATE POLICY stock_products_update ON public.stock_products
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'inventory', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'inventory', 'update'));

CREATE POLICY stock_movements_select ON public.stock_movements
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'inventory', 'read'));
CREATE POLICY stock_movements_insert ON public.stock_movements
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'inventory', 'create'));
