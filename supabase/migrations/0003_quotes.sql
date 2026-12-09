-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0003:
-- Módulo de Orçamentos: catálogo de produtos/serviços, orçamentos, itens,
-- histórico legível de alterações, regras de status e RLS por empresa.
-- Espelha src/modules/quotes (types.ts, quoteMath.ts, quotesService.ts).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.catalog_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  kind text NOT NULL CHECK (kind IN ('product', 'service')),
  unit text NOT NULL DEFAULT 'un',
  unit_cost numeric(14, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  unit_price numeric(14, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_catalog_items_company_code UNIQUE (company_id, code)
);

CREATE TABLE IF NOT EXISTS public.quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  number text NOT NULL,
  customer_id uuid REFERENCES public.customers(id) ON DELETE RESTRICT,
  customer_name text NOT NULL,
  customer_email text,
  title text NOT NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sent', 'approved', 'rejected', 'cancelled')),
  valid_until date NOT NULL,
  payment_terms text NOT NULL DEFAULT '',
  delivery_terms text NOT NULL DEFAULT '',
  notes text NOT NULL DEFAULT '',
  global_discount_pct numeric(5, 2) NOT NULL DEFAULT 0
    CHECK (global_discount_pct BETWEEN 0 AND 100),
  rejection_reason text,
  sent_at timestamptz,
  decided_at timestamptz,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_quotes_company_number UNIQUE (company_id, number),
  CONSTRAINT ck_quotes_rejection_reason CHECK (status <> 'rejected' OR length(trim(rejection_reason)) > 0)
);

CREATE TABLE IF NOT EXISTS public.quote_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  catalog_item_id uuid REFERENCES public.catalog_items(id) ON DELETE SET NULL,
  position integer NOT NULL DEFAULT 0,
  kind text NOT NULL CHECK (kind IN ('product', 'service')),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  unit text NOT NULL DEFAULT 'un',
  quantity numeric(14, 3) NOT NULL CHECK (quantity > 0),
  unit_cost numeric(14, 2) NOT NULL DEFAULT 0 CHECK (unit_cost >= 0),
  unit_price numeric(14, 2) NOT NULL DEFAULT 0 CHECK (unit_price >= 0),
  discount_pct numeric(5, 2) NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Histórico legível exibido na tela (o audit_logs genérico continua registrando o JSON bruto).
CREATE TABLE IF NOT EXISTS public.quote_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  action text NOT NULL CHECK (action IN ('created', 'updated', 'status', 'sent')),
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. Índices
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_catalog_items_company_active ON public.catalog_items (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_quotes_company_status ON public.quotes (company_id, status);
CREATE INDEX IF NOT EXISTS idx_quotes_company_created ON public.quotes (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_customer ON public.quotes (customer_id);
CREATE INDEX IF NOT EXISTS idx_quote_items_quote ON public.quote_items (quote_id, position);
CREATE INDEX IF NOT EXISTS idx_quote_events_quote ON public.quote_events (quote_id, created_at);

-- ----------------------------------------------------------------------------
-- 3. Regras de negócio no banco
-- ----------------------------------------------------------------------------

-- Número sequencial por empresa (ORC-000001), gerado na inserção.
CREATE OR REPLACE FUNCTION public.quotes_assign_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.number IS NULL OR NEW.number = '' THEN
    NEW.number := public.next_company_sequence(NEW.company_id, 'quote', 'ORC-');
  END IF;
  RETURN NEW;
END;
$$;

-- Transições permitidas (mesma tabela de STATUS_TRANSITIONS em types.ts) e
-- bloqueio de edição fora do rascunho.
CREATE OR REPLACE FUNCTION public.quotes_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_allowed text[];
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.number <> OLD.number THEN
    RAISE EXCEPTION 'Empresa e número do orçamento não podem ser alterados.';
  END IF;

  IF NEW.status <> OLD.status THEN
    v_allowed := CASE OLD.status
      WHEN 'draft' THEN ARRAY['sent', 'cancelled']
      WHEN 'sent' THEN ARRAY['approved', 'rejected', 'draft', 'cancelled']
      WHEN 'rejected' THEN ARRAY['draft']
      ELSE ARRAY[]::text[]
    END;
    IF NOT NEW.status = ANY (v_allowed) THEN
      RAISE EXCEPTION 'Transição de status inválida: % -> %', OLD.status, NEW.status;
    END IF;
    IF NEW.status IN ('approved', 'rejected')
       AND NOT public.has_company_permission(NEW.company_id, 'quotes', 'approve') THEN
      RAISE EXCEPTION 'Sem permissão para registrar a decisão do cliente.';
    END IF;
    IF NEW.status = 'cancelled'
       AND NOT public.has_company_permission(NEW.company_id, 'quotes', 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para cancelar orçamentos.';
    END IF;
    IF NEW.status IN ('sent', 'draft')
       AND NOT public.has_company_permission(NEW.company_id, 'quotes', 'update') THEN
      RAISE EXCEPTION 'Sem permissão para enviar ou reabrir orçamentos.';
    END IF;
    IF NEW.status = 'sent' THEN NEW.sent_at := now(); END IF;
    IF NEW.status IN ('approved', 'rejected') THEN NEW.decided_at := now(); END IF;
    IF NEW.status = 'draft' THEN
      NEW.decided_at := NULL;
      NEW.rejection_reason := NULL;
    END IF;
  ELSIF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'Só é possível editar orçamentos em rascunho.';
  ELSIF NOT public.has_company_permission(NEW.company_id, 'quotes', 'update') THEN
    -- A política de UPDATE também deixa passar quem só aprova/cancela; conteúdo exige 'update'.
    RAISE EXCEPTION 'Sem permissão para editar orçamentos.';
  END IF;

  RETURN NEW;
END;
$$;

-- Itens só mudam com o orçamento em rascunho e sempre na mesma empresa do orçamento.
CREATE OR REPLACE FUNCTION public.quote_items_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
BEGIN
  SELECT * INTO v_quote
    FROM public.quotes
   WHERE id = COALESCE(NEW.quote_id, OLD.quote_id);

  -- Exclusão em cascata do próprio orçamento.
  IF NOT FOUND AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF v_quote.status <> 'draft' THEN
    RAISE EXCEPTION 'Os itens só podem ser alterados com o orçamento em rascunho.';
  END IF;

  IF TG_OP <> 'DELETE' THEN
    IF NEW.company_id <> v_quote.company_id THEN
      RAISE EXCEPTION 'Item e orçamento devem pertencer à mesma empresa.';
    END IF;
    IF NEW.catalog_item_id IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.catalog_items ci
       WHERE ci.id = NEW.catalog_item_id AND ci.company_id = v_quote.company_id
    ) THEN
      RAISE EXCEPTION 'Item de catálogo de outra empresa.';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;

-- Totais calculados no banco (mesma fórmula de quoteMath.ts), para relatórios e Dashboard.
CREATE OR REPLACE VIEW public.quote_totals
WITH (security_invoker = true) AS
WITH lines AS (
  SELECT
    qi.quote_id,
    round(qi.quantity * qi.unit_price, 2) AS gross,
    round(round(qi.quantity * qi.unit_price, 2) * qi.discount_pct / 100, 2) AS discount,
    round(qi.quantity * qi.unit_cost, 2) AS cost
  FROM public.quote_items qi
),
sums AS (
  SELECT
    q.id AS quote_id,
    q.company_id,
    q.global_discount_pct,
    COALESCE(sum(l.gross), 0) AS gross,
    COALESCE(sum(l.discount), 0) AS item_discounts,
    COALESCE(sum(l.gross - l.discount), 0) AS subtotal,
    COALESCE(sum(l.cost), 0) AS cost
  FROM public.quotes q
  LEFT JOIN lines l ON l.quote_id = q.id
  GROUP BY q.id, q.company_id, q.global_discount_pct
)
SELECT
  quote_id,
  company_id,
  gross,
  item_discounts,
  subtotal,
  round(subtotal * global_discount_pct / 100, 2) AS global_discount,
  subtotal - round(subtotal * global_discount_pct / 100, 2) AS total,
  cost,
  subtotal - round(subtotal * global_discount_pct / 100, 2) - cost AS margin,
  CASE
    WHEN subtotal - round(subtotal * global_discount_pct / 100, 2) > 0
      THEN (subtotal - round(subtotal * global_discount_pct / 100, 2) - cost)
           / (subtotal - round(subtotal * global_discount_pct / 100, 2)) * 100
    ELSE 0
  END AS margin_pct
FROM sums;

-- ----------------------------------------------------------------------------
-- 4. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_catalog_items_updated_at
  BEFORE UPDATE ON public.catalog_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_quotes_updated_at
  BEFORE UPDATE ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_quote_items_updated_at
  BEFORE UPDATE ON public.quote_items
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_quotes_assign_number
  BEFORE INSERT ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.quotes_assign_number();

CREATE TRIGGER trg_quotes_guard_update
  BEFORE UPDATE ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.quotes_guard_update();

CREATE TRIGGER trg_quote_items_guard
  BEFORE INSERT OR UPDATE OR DELETE ON public.quote_items
  FOR EACH ROW EXECUTE FUNCTION public.quote_items_guard();

CREATE TRIGGER trg_audit_catalog_items
  AFTER INSERT OR UPDATE OR DELETE ON public.catalog_items
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE TRIGGER trg_audit_quotes
  AFTER INSERT OR UPDATE OR DELETE ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE TRIGGER trg_audit_quote_items
  AFTER INSERT OR UPDATE OR DELETE ON public.quote_items
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security
-- ----------------------------------------------------------------------------
ALTER TABLE public.catalog_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.quote_events ENABLE ROW LEVEL SECURITY;

-- catalog_items
CREATE POLICY catalog_items_select ON public.catalog_items
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'quotes', 'read'));

CREATE POLICY catalog_items_insert ON public.catalog_items
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'quotes', 'create'));

CREATE POLICY catalog_items_update ON public.catalog_items
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'quotes', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'quotes', 'update'));

-- quotes (cancelar é UPDATE de status; não há DELETE físico)
CREATE POLICY quotes_select ON public.quotes
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'quotes', 'read'));

CREATE POLICY quotes_insert ON public.quotes
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'quotes', 'create'));

CREATE POLICY quotes_update ON public.quotes
  FOR UPDATE TO authenticated
  USING (
    public.has_company_permission(company_id, 'quotes', 'update')
    OR public.has_company_permission(company_id, 'quotes', 'approve')
    OR public.has_company_permission(company_id, 'quotes', 'delete')
  )
  WITH CHECK (public.is_company_member(company_id));

-- quote_items
CREATE POLICY quote_items_select ON public.quote_items
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'quotes', 'read'));

CREATE POLICY quote_items_insert ON public.quote_items
  FOR INSERT TO authenticated
  WITH CHECK (
    public.has_company_permission(company_id, 'quotes', 'create')
    OR public.has_company_permission(company_id, 'quotes', 'update')
  );

CREATE POLICY quote_items_update ON public.quote_items
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'quotes', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'quotes', 'update'));

CREATE POLICY quote_items_delete ON public.quote_items
  FOR DELETE TO authenticated
  USING (public.has_company_permission(company_id, 'quotes', 'update'));

-- quote_events: só leitura e inclusão (histórico imutável)
CREATE POLICY quote_events_select ON public.quote_events
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'quotes', 'read'));

CREATE POLICY quote_events_insert ON public.quote_events
  FOR INSERT TO authenticated
  WITH CHECK (
    public.is_company_member(company_id)
    AND user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM public.quotes q WHERE q.id = quote_id AND q.company_id = quote_events.company_id)
  );
