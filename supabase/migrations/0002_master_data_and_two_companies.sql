-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0002:
-- Cadastros Mestres (Clientes, Fornecedores, Categorias Financeiras),
-- Triggers de Auditoria e Bootstrap das 2 Empresas do Grupo
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas de Cadastros Mestres
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  person_type text NOT NULL DEFAULT 'PJ' CHECK (person_type IN ('PF', 'PJ')),
  name text NOT NULL,
  trade_name text,
  document text NOT NULL,
  email text,
  phone text,
  address_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  credit_limit numeric(14, 2) NOT NULL DEFAULT 0 CHECK (credit_limit >= 0),
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_customers_company_document UNIQUE (company_id, document)
);

CREATE TABLE IF NOT EXISTS public.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  trade_name text,
  document text NOT NULL,
  email text,
  phone text,
  default_payment_terms text,
  bank_info_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_suppliers_company_document UNIQUE (company_id, document)
);

CREATE TABLE IF NOT EXISTS public.financial_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  code text,
  name text NOT NULL,
  type text NOT NULL CHECK (type IN ('payable', 'receivable', 'both')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_financial_categories_company_name UNIQUE (company_id, name)
);

-- ----------------------------------------------------------------------------
-- 2. Índices de performance
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_customers_company_active ON public.customers (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_customers_company_name ON public.customers (company_id, name);
CREATE INDEX IF NOT EXISTS idx_suppliers_company_active ON public.suppliers (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_suppliers_company_name ON public.suppliers (company_id, name);
CREATE INDEX IF NOT EXISTS idx_fin_categories_company_type ON public.financial_categories (company_id, type, is_active);

-- ----------------------------------------------------------------------------
-- 3. Triggers de updated_at
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_suppliers_updated_at
  BEFORE UPDATE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_financial_categories_updated_at
  BEFORE UPDATE ON public.financial_categories
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Trigger Genérico de Auditoria para Tabelas Operacionais
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.audit_table_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_company_id uuid;
  v_entity_id uuid;
  v_old jsonb;
  v_new jsonb;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_new := to_jsonb(NEW);
    v_company_id := COALESCE((v_new ->> 'company_id')::uuid, (v_new ->> 'id')::uuid);
    v_entity_id := (v_new ->> 'id')::uuid;
    PERFORM public.write_audit_log(v_company_id, TG_TABLE_NAME, v_entity_id, 'INSERT', NULL, v_new);
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    v_company_id := COALESCE((v_new ->> 'company_id')::uuid, (v_new ->> 'id')::uuid);
    v_entity_id := (v_new ->> 'id')::uuid;
    PERFORM public.write_audit_log(v_company_id, TG_TABLE_NAME, v_entity_id, 'UPDATE', v_old, v_new);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    v_old := to_jsonb(OLD);
    v_company_id := COALESCE((v_old ->> 'company_id')::uuid, (v_old ->> 'id')::uuid);
    v_entity_id := (v_old ->> 'id')::uuid;
    PERFORM public.write_audit_log(v_company_id, TG_TABLE_NAME, v_entity_id, 'DELETE', v_old, NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_audit_companies
  AFTER UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE TRIGGER trg_audit_departments
  AFTER INSERT OR UPDATE OR DELETE ON public.departments
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE TRIGGER trg_audit_customers
  AFTER INSERT OR UPDATE OR DELETE ON public.customers
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE TRIGGER trg_audit_suppliers
  AFTER INSERT OR UPDATE OR DELETE ON public.suppliers
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE TRIGGER trg_audit_financial_categories
  AFTER INSERT OR UPDATE OR DELETE ON public.financial_categories
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE TRIGGER trg_audit_memberships
  AFTER INSERT OR UPDATE OR DELETE ON public.company_memberships
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

CREATE TRIGGER trg_audit_company_settings
  AFTER UPDATE ON public.company_settings
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. RLS Granular para Cadastros Mestres
-- ----------------------------------------------------------------------------
ALTER TABLE public.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_categories ENABLE ROW LEVEL SECURITY;

-- customers
CREATE POLICY customers_select ON public.customers
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

CREATE POLICY customers_insert ON public.customers
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY customers_update ON public.customers
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY customers_delete ON public.customers
  FOR DELETE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'delete'));

-- suppliers
CREATE POLICY suppliers_select ON public.suppliers
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

CREATE POLICY suppliers_insert ON public.suppliers
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY suppliers_update ON public.suppliers
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY suppliers_delete ON public.suppliers
  FOR DELETE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'delete'));

-- financial_categories
CREATE POLICY financial_categories_select ON public.financial_categories
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

CREATE POLICY financial_categories_insert ON public.financial_categories
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY financial_categories_update ON public.financial_categories
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY financial_categories_delete ON public.financial_categories
  FOR DELETE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'delete'));

-- ----------------------------------------------------------------------------
-- 6. RPC de Bootstrap das 2 Empresas do Grupo (Eleva Truck & Safe Truck)
--    O sistema é dedicado exclusivamente a estas 2 empresas.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.bootstrap_group_companies(
  p_eleva_legal_name text,
  p_eleva_cnpj text,
  p_safe_legal_name text,
  p_safe_cnpj text,
  p_eleva_email text DEFAULT NULL,
  p_safe_email text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_admin_role_id uuid;
  v_existing_count integer;
  v_eleva_id uuid;
  v_safe_id uuid;
  v_eleva_doc text := regexp_replace(p_eleva_cnpj, '\D', '', 'g');
  v_safe_doc text := regexp_replace(p_safe_cnpj, '\D', '', 'g');
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  SELECT count(*) INTO v_existing_count FROM public.companies;
  IF v_existing_count >= 2 THEN
    RAISE EXCEPTION 'As duas empresas do grupo (Eleva Truck e Safe Truck) já estão cadastradas.';
  END IF;

  IF length(v_eleva_doc) <> 14 OR length(v_safe_doc) <> 14 THEN
    RAISE EXCEPTION 'Informe CNPJs válidos (14 dígitos) para Eleva Truck e Safe Truck.';
  END IF;

  IF v_eleva_doc = v_safe_doc THEN
    RAISE EXCEPTION 'Os CNPJs de Eleva Truck e Safe Truck devem ser diferentes.';
  END IF;

  SELECT id INTO v_admin_role_id
  FROM public.roles
  WHERE company_id IS NULL AND code = 'admin'
  LIMIT 1;

  IF v_admin_role_id IS NULL THEN
    RAISE EXCEPTION 'Perfil padrão admin não encontrado. Execute o seed.sql antes de continuar.';
  END IF;

  -- 1. Eleva Truck
  INSERT INTO public.companies (legal_name, trade_name, cnpj, email, logo_url)
  VALUES (trim(p_eleva_legal_name), 'Eleva Truck', v_eleva_doc, p_eleva_email, '/logo-eleva-truck.jpg')
  RETURNING id INTO v_eleva_id;

  -- 2. Safe Truck
  INSERT INTO public.companies (legal_name, trade_name, cnpj, email, logo_url)
  VALUES (trim(p_safe_legal_name), 'Safe Truck', v_safe_doc, p_safe_email, '/logo-safe-truck.jpg')
  RETURNING id INTO v_safe_id;

  -- Configurações, sequências, categorias financeiras padrão e vínculo admin para ambas
  INSERT INTO public.company_settings (company_id) VALUES (v_eleva_id), (v_safe_id);

  INSERT INTO public.company_sequences (company_id, entity_type, prefix, current_number)
  VALUES
    (v_eleva_id, 'quote', 'ET-ORC-', 0),
    (v_eleva_id, 'purchase_order', 'ET-PC-', 0),
    (v_eleva_id, 'purchase', 'ET-CMP-', 0),
    (v_safe_id, 'quote', 'ST-ORC-', 0),
    (v_safe_id, 'purchase_order', 'ST-PC-', 0),
    (v_safe_id, 'purchase', 'ST-CMP-', 0);

  INSERT INTO public.company_memberships (user_id, company_id, role_id, is_active)
  VALUES
    (v_user_id, v_eleva_id, v_admin_role_id, true),
    (v_user_id, v_safe_id, v_admin_role_id, true);

  INSERT INTO public.financial_categories (company_id, code, name, type)
  VALUES
    (v_eleva_id, '1.01', 'Prestação de Serviços / Vendas', 'receivable'),
    (v_eleva_id, '2.01', 'Compra de Materiais e Peças', 'payable'),
    (v_eleva_id, '2.02', 'Combustível e Frota', 'payable'),
    (v_eleva_id, '2.03', 'Despesas de Funcionários', 'payable'),
    (v_eleva_id, '2.04', 'Despesas Administrativas', 'payable'),
    (v_safe_id, '1.01', 'Prestação de Serviços / Vendas', 'receivable'),
    (v_safe_id, '2.01', 'Compra de Materiais e Peças', 'payable'),
    (v_safe_id, '2.02', 'Combustível e Frota', 'payable'),
    (v_safe_id, '2.03', 'Despesas de Funcionários', 'payable'),
    (v_safe_id, '2.04', 'Despesas Administrativas', 'payable');

  RETURN jsonb_build_object(
    'eleva_company_id', v_eleva_id,
    'safe_company_id', v_safe_id
  );
END;
$$;
