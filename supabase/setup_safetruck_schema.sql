-- Safe Truck no schema "safetruck", ao lado de outro sistema que usa "public" no mesmo projeto.
-- Gerado a partir de supabase/migrations/*.sql trocando public. por safetruck. (não editar à mão).
-- Rodar: npx supabase db query --remote=<ref> -f supabase/setup_safetruck_schema.sql
BEGIN;
-- roda uma vez só, num banco sem o Safe Truck
DO $$ BEGIN
  IF to_regclass('safetruck.companies') IS NOT NULL THEN
    RAISE EXCEPTION 'O Safe Truck já está instalado neste banco (schema safetruck). Não precisa rodar este arquivo de novo.';
  END IF;
END $$;
CREATE SCHEMA IF NOT EXISTS safetruck;
-- nomes sem schema nas migrações caem no safetruck, nunca nas tabelas do outro sistema
SET LOCAL search_path = safetruck, public, extensions;
GRANT USAGE ON SCHEMA safetruck TO anon, authenticated, service_role;
-- mesmos privilégios padrão que o Supabase dá ao public; as migrações fazem os REVOKE que precisam
ALTER DEFAULT PRIVILEGES IN SCHEMA safetruck GRANT ALL ON TABLES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA safetruck GRANT ALL ON SEQUENCES TO anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA safetruck GRANT ALL ON ROUTINES TO anon, authenticated, service_role;

-- ===== 0001_core_multitenant_rbac.sql =====
-- ============================================================================
-- SAFE TRUCK ERP — Migration 0001: Core Multiempresa, Auth, RBAC e Auditoria
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Função utilitária de updated_at
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.set_updated_at()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.updated_at = now();
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Tabelas Core
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS safetruck.companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  legal_name text NOT NULL,
  trade_name text NOT NULL,
  cnpj text NOT NULL,
  state_registration text,
  municipal_registration text,
  email text,
  phone text,
  address_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  logo_url text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_companies_cnpj UNIQUE (cnpj)
);

CREATE TABLE IF NOT EXISTS safetruck.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  email text NOT NULL,
  phone text,
  avatar_url text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS safetruck.departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  cost_center_code text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_departments_company_name UNIQUE (company_id, name)
);

CREATE TABLE IF NOT EXISTS safetruck.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_system_code
  ON safetruck.roles (code)
  WHERE company_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_company_code
  ON safetruck.roles (company_id, code)
  WHERE company_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS safetruck.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module text NOT NULL,
  action text NOT NULL,
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_permissions_module_action UNIQUE (module, action)
);

CREATE TABLE IF NOT EXISTS safetruck.role_permissions (
  role_id uuid NOT NULL REFERENCES safetruck.roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES safetruck.permissions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS safetruck.company_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES safetruck.profiles(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES safetruck.roles(id) ON DELETE RESTRICT,
  department_id uuid REFERENCES safetruck.departments(id) ON DELETE SET NULL,
  expense_monthly_limit numeric(12, 2) NOT NULL DEFAULT 0 CHECK (expense_monthly_limit >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_company_memberships_user_company UNIQUE (user_id, company_id)
);

CREATE TABLE IF NOT EXISTS safetruck.company_sequences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('quote', 'purchase_order', 'purchase')),
  prefix text NOT NULL DEFAULT '',
  current_number bigint NOT NULL DEFAULT 0 CHECK (current_number >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_company_sequences_entity UNIQUE (company_id, entity_type)
);

CREATE TABLE IF NOT EXISTS safetruck.company_settings (
  company_id uuid PRIMARY KEY REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  default_quote_validity_days integer NOT NULL DEFAULT 15 CHECK (default_quote_validity_days > 0),
  require_expense_receipt boolean NOT NULL DEFAULT true,
  allow_negative_stock boolean NOT NULL DEFAULT false,
  fiscal_provider text NOT NULL DEFAULT 'external',
  fiscal_environment text NOT NULL DEFAULT 'homologation' CHECK (fiscal_environment IN ('homologation', 'production')),
  params_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS safetruck.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid REFERENCES safetruck.companies(id) ON DELETE SET NULL,
  user_id uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL,
  entity_type text NOT NULL,
  entity_id uuid,
  action text NOT NULL CHECK (action IN ('INSERT', 'UPDATE', 'DELETE', 'APPROVE', 'REJECT', 'CANCEL', 'LOGIN')),
  old_data jsonb,
  new_data jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 3. Índices de performance
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_departments_company ON safetruck.departments (company_id);
CREATE INDEX IF NOT EXISTS idx_memberships_user_active ON safetruck.company_memberships (user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_memberships_company_active ON safetruck.company_memberships (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_audit_logs_company_created ON safetruck.audit_logs (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON safetruck.audit_logs (entity_type, entity_id);

-- ----------------------------------------------------------------------------
-- 4. Triggers de updated_at e sincronização com auth.users
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_companies_updated_at
  BEFORE UPDATE ON safetruck.companies
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON safetruck.profiles
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_departments_updated_at
  BEFORE UPDATE ON safetruck.departments
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_roles_updated_at
  BEFORE UPDATE ON safetruck.roles
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_company_memberships_updated_at
  BEFORE UPDATE ON safetruck.company_memberships
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_company_settings_updated_at
  BEFORE UPDATE ON safetruck.company_settings
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

-- Criação automática de profile quando um usuário é registrado no Supabase Auth
CREATE OR REPLACE FUNCTION safetruck.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
BEGIN
  INSERT INTO safetruck.profiles (id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(NEW.email, '@', 1)),
    NEW.email
  )
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), safetruck.profiles.full_name);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS safetruck_on_auth_user_created ON auth.users;
CREATE TRIGGER safetruck_on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION safetruck.handle_new_auth_user();

-- ----------------------------------------------------------------------------
-- 5. Funções de Segurança Multiempresa e RBAC (SECURITY DEFINER)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.is_company_member(p_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM safetruck.company_memberships cm
    JOIN safetruck.profiles p ON p.id = cm.user_id
    JOIN safetruck.companies c ON c.id = cm.company_id
    WHERE cm.company_id = p_company_id
      AND cm.user_id = auth.uid()
      AND cm.is_active = true
      AND p.is_active = true
      AND c.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION safetruck.has_company_permission(
  p_company_id uuid,
  p_module text,
  p_action text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM safetruck.company_memberships cm
    JOIN safetruck.profiles p ON p.id = cm.user_id
    JOIN safetruck.companies c ON c.id = cm.company_id
    JOIN safetruck.roles r ON r.id = cm.role_id
    LEFT JOIN safetruck.role_permissions rp ON rp.role_id = r.id
    LEFT JOIN safetruck.permissions perm ON perm.id = rp.permission_id
    WHERE cm.company_id = p_company_id
      AND cm.user_id = auth.uid()
      AND cm.is_active = true
      AND p.is_active = true
      AND c.is_active = true
      AND (
        r.code = 'admin'
        OR (perm.module = p_module AND perm.action = p_action)
      )
  );
$$;

-- Validação de integridade cross-tenant para department_id em company_memberships
CREATE OR REPLACE FUNCTION safetruck.validate_membership_department()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.department_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM safetruck.departments d
      WHERE d.id = NEW.department_id
        AND d.company_id = NEW.company_id
    ) THEN
      RAISE EXCEPTION 'Departamento não pertence à empresa selecionada.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER trg_validate_membership_department
  BEFORE INSERT OR UPDATE ON safetruck.company_memberships
  FOR EACH ROW EXECUTE FUNCTION safetruck.validate_membership_department();

-- ----------------------------------------------------------------------------
-- 6. Numeração Sequencial Transacional por Empresa
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.next_company_sequence(
  p_company_id uuid,
  p_entity_type text,
  p_default_prefix text DEFAULT ''
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_next bigint;
  v_prefix text;
BEGIN
  IF NOT safetruck.is_company_member(p_company_id) THEN
    RAISE EXCEPTION 'Acesso negado para gerar sequência nesta empresa.';
  END IF;

  INSERT INTO safetruck.company_sequences (company_id, entity_type, prefix, current_number)
  VALUES (p_company_id, p_entity_type, p_default_prefix, 0)
  ON CONFLICT (company_id, entity_type) DO NOTHING;

  SELECT current_number + 1, prefix
    INTO v_next, v_prefix
    FROM safetruck.company_sequences
   WHERE company_id = p_company_id
     AND entity_type = p_entity_type
   FOR UPDATE;

  UPDATE safetruck.company_sequences
     SET current_number = v_next,
         updated_at = now()
   WHERE company_id = p_company_id
     AND entity_type = p_entity_type;

  RETURN v_prefix || lpad(v_next::text, 6, '0');
END;
$$;

-- ----------------------------------------------------------------------------
-- 7. Auditoria Imutável
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.write_audit_log(
  p_company_id uuid,
  p_entity_type text,
  p_entity_id uuid,
  p_action text,
  p_old_data jsonb DEFAULT NULL,
  p_new_data jsonb DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
BEGIN
  INSERT INTO safetruck.audit_logs (
    company_id,
    user_id,
    entity_type,
    entity_id,
    action,
    old_data,
    new_data
  )
  VALUES (
    p_company_id,
    auth.uid(),
    p_entity_type,
    p_entity_id,
    p_action,
    p_old_data,
    p_new_data
  );
END;
$$;

-- ----------------------------------------------------------------------------
-- 8. RPC de Criação de Empresa (Onboarding Inicial + Novas Empresas para Admins)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.create_company_with_admin(
  p_legal_name text,
  p_trade_name text,
  p_cnpj text,
  p_email text DEFAULT NULL,
  p_phone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_company_id uuid;
  v_admin_role_id uuid;
  v_has_any_membership boolean;
  v_can_create_company boolean;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuário não autenticado.';
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM safetruck.company_memberships WHERE user_id = v_user_id
  ) INTO v_has_any_membership;

  SELECT EXISTS (
    SELECT 1
    FROM safetruck.company_memberships cm
    JOIN safetruck.roles r ON r.id = cm.role_id
    WHERE cm.user_id = v_user_id
      AND cm.is_active = true
      AND r.code = 'admin'
  ) INTO v_can_create_company;

  -- Permite criar a primeira empresa (onboarding) OU novas empresas se já for admin
  IF v_has_any_membership AND NOT v_can_create_company THEN
    RAISE EXCEPTION 'Apenas administradores podem cadastrar novas empresas.';
  END IF;

  SELECT id INTO v_admin_role_id
  FROM safetruck.roles
  WHERE company_id IS NULL AND code = 'admin'
  LIMIT 1;

  IF v_admin_role_id IS NULL THEN
    RAISE EXCEPTION 'Perfil padrão admin não encontrado. Execute o seed.sql primeiro.';
  END IF;

  INSERT INTO safetruck.companies (legal_name, trade_name, cnpj, email, phone)
  VALUES (trim(p_legal_name), trim(p_trade_name), regexp_replace(p_cnpj, '\D', '', 'g'), p_email, p_phone)
  RETURNING id INTO v_company_id;

  INSERT INTO safetruck.company_settings (company_id) VALUES (v_company_id);

  INSERT INTO safetruck.company_sequences (company_id, entity_type, prefix, current_number)
  VALUES
    (v_company_id, 'quote', 'ORC-', 0),
    (v_company_id, 'purchase_order', 'PC-', 0),
    (v_company_id, 'purchase', 'CMP-', 0);

  INSERT INTO safetruck.company_memberships (user_id, company_id, role_id, is_active)
  VALUES (v_user_id, v_company_id, v_admin_role_id, true);

  PERFORM safetruck.write_audit_log(
    v_company_id,
    'companies',
    v_company_id,
    'INSERT',
    NULL,
    jsonb_build_object('legal_name', p_legal_name, 'trade_name', p_trade_name, 'cnpj', p_cnpj)
  );

  RETURN v_company_id;
END;
$$;

-- ----------------------------------------------------------------------------
-- 9. Row Level Security (RLS) — Políticas Granulares
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.company_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.company_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.audit_logs ENABLE ROW LEVEL SECURITY;

-- companies
CREATE POLICY companies_select ON safetruck.companies
  FOR SELECT TO authenticated
  USING (safetruck.is_company_member(id));

CREATE POLICY companies_update ON safetruck.companies
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(id, 'settings', 'update'))
  WITH CHECK (safetruck.has_company_permission(id, 'settings', 'update'));

-- profiles (próprio perfil ou colegas da mesma empresa)
CREATE POLICY profiles_select ON safetruck.profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM safetruck.company_memberships cm_target
      WHERE cm_target.user_id = profiles.id
        AND safetruck.is_company_member(cm_target.company_id)
    )
  );

CREATE POLICY profiles_update_self ON safetruck.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- departments
CREATE POLICY departments_select ON safetruck.departments
  FOR SELECT TO authenticated
  USING (safetruck.is_company_member(company_id));

CREATE POLICY departments_insert ON safetruck.departments
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY departments_update ON safetruck.departments
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY departments_delete ON safetruck.departments
  FOR DELETE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'delete'));

-- roles
CREATE POLICY roles_select ON safetruck.roles
  FOR SELECT TO authenticated
  USING (company_id IS NULL OR safetruck.is_company_member(company_id));

CREATE POLICY roles_insert ON safetruck.roles
  FOR INSERT TO authenticated
  WITH CHECK (company_id IS NOT NULL AND safetruck.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY roles_update ON safetruck.roles
  FOR UPDATE TO authenticated
  USING (company_id IS NOT NULL AND is_system = false AND safetruck.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (company_id IS NOT NULL AND is_system = false AND safetruck.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY roles_delete ON safetruck.roles
  FOR DELETE TO authenticated
  USING (company_id IS NOT NULL AND is_system = false AND safetruck.has_company_permission(company_id, 'settings', 'delete'));

-- permissions (catálogo global somente leitura)
CREATE POLICY permissions_select ON safetruck.permissions
  FOR SELECT TO authenticated
  USING (true);

-- role_permissions
CREATE POLICY role_permissions_select ON safetruck.role_permissions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM safetruck.roles r
      WHERE r.id = role_permissions.role_id
        AND (r.company_id IS NULL OR safetruck.is_company_member(r.company_id))
    )
  );

CREATE POLICY role_permissions_insert ON safetruck.role_permissions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM safetruck.roles r
      WHERE r.id = role_permissions.role_id
        AND r.company_id IS NOT NULL
        AND r.is_system = false
        AND safetruck.has_company_permission(r.company_id, 'settings', 'update')
    )
  );

CREATE POLICY role_permissions_delete ON safetruck.role_permissions
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM safetruck.roles r
      WHERE r.id = role_permissions.role_id
        AND r.company_id IS NOT NULL
        AND r.is_system = false
        AND safetruck.has_company_permission(r.company_id, 'settings', 'update')
    )
  );

-- company_memberships
CREATE POLICY memberships_select ON safetruck.company_memberships
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR safetruck.is_company_member(company_id));

CREATE POLICY memberships_insert ON safetruck.company_memberships
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY memberships_update ON safetruck.company_memberships
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY memberships_delete ON safetruck.company_memberships
  FOR DELETE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'delete'));

-- company_sequences (somente leitura direta; escrita via RPC next_company_sequence)
CREATE POLICY sequences_select ON safetruck.company_sequences
  FOR SELECT TO authenticated
  USING (safetruck.is_company_member(company_id));

-- company_settings
CREATE POLICY settings_select ON safetruck.company_settings
  FOR SELECT TO authenticated
  USING (safetruck.is_company_member(company_id));

CREATE POLICY settings_update ON safetruck.company_settings
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'update'));

-- audit_logs (imutável: apenas leitura por quem tem permissão settings:read)
CREATE POLICY audit_logs_select ON safetruck.audit_logs
  FOR SELECT TO authenticated
  USING (company_id IS NOT NULL AND safetruck.has_company_permission(company_id, 'settings', 'read'));

-- ----------------------------------------------------------------------------
-- 10. Buckets Privados no Supabase Storage com Isolamento por company_id
-- ----------------------------------------------------------------------------
INSERT INTO storage.buckets (id, name, public)
VALUES
  ('receipts', 'receipts', false),
  ('fleet-docs', 'fleet-docs', false),
  ('fiscal-docs', 'fiscal-docs', false),
  ('company-assets', 'company-assets', false)
ON CONFLICT (id) DO NOTHING;

CREATE POLICY storage_company_select ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id IN ('receipts', 'fleet-docs', 'fiscal-docs', 'company-assets')
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND safetruck.is_company_member(((storage.foldername(name))[1])::uuid)
  );

CREATE POLICY storage_company_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('receipts', 'fleet-docs', 'fiscal-docs', 'company-assets')
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND safetruck.is_company_member(((storage.foldername(name))[1])::uuid)
  );

CREATE POLICY storage_company_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id IN ('receipts', 'fleet-docs', 'fiscal-docs', 'company-assets')
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND safetruck.has_company_permission(((storage.foldername(name))[1])::uuid, 'settings', 'delete')
  );

-- ===== 0002_master_data_and_two_companies.sql =====
-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0002:
-- Cadastros Mestres (Clientes, Fornecedores, Categorias Financeiras),
-- Triggers de Auditoria e Bootstrap das 2 Empresas do Grupo
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas de Cadastros Mestres
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS safetruck.customers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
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

CREATE TABLE IF NOT EXISTS safetruck.suppliers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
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

CREATE TABLE IF NOT EXISTS safetruck.financial_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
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
CREATE INDEX IF NOT EXISTS idx_customers_company_active ON safetruck.customers (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_customers_company_name ON safetruck.customers (company_id, name);
CREATE INDEX IF NOT EXISTS idx_suppliers_company_active ON safetruck.suppliers (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_suppliers_company_name ON safetruck.suppliers (company_id, name);
CREATE INDEX IF NOT EXISTS idx_fin_categories_company_type ON safetruck.financial_categories (company_id, type, is_active);

-- ----------------------------------------------------------------------------
-- 3. Triggers de updated_at
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_customers_updated_at
  BEFORE UPDATE ON safetruck.customers
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_suppliers_updated_at
  BEFORE UPDATE ON safetruck.suppliers
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_financial_categories_updated_at
  BEFORE UPDATE ON safetruck.financial_categories
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

-- ----------------------------------------------------------------------------
-- 4. Trigger Genérico de Auditoria para Tabelas Operacionais
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.audit_table_changes()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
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
    PERFORM safetruck.write_audit_log(v_company_id, TG_TABLE_NAME, v_entity_id, 'INSERT', NULL, v_new);
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    v_old := to_jsonb(OLD);
    v_new := to_jsonb(NEW);
    v_company_id := COALESCE((v_new ->> 'company_id')::uuid, (v_new ->> 'id')::uuid);
    v_entity_id := (v_new ->> 'id')::uuid;
    PERFORM safetruck.write_audit_log(v_company_id, TG_TABLE_NAME, v_entity_id, 'UPDATE', v_old, v_new);
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    v_old := to_jsonb(OLD);
    v_company_id := COALESCE((v_old ->> 'company_id')::uuid, (v_old ->> 'id')::uuid);
    v_entity_id := (v_old ->> 'id')::uuid;
    PERFORM safetruck.write_audit_log(v_company_id, TG_TABLE_NAME, v_entity_id, 'DELETE', v_old, NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

CREATE TRIGGER trg_audit_companies
  AFTER UPDATE ON safetruck.companies
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

CREATE TRIGGER trg_audit_departments
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.departments
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

CREATE TRIGGER trg_audit_customers
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.customers
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

CREATE TRIGGER trg_audit_suppliers
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.suppliers
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

CREATE TRIGGER trg_audit_financial_categories
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.financial_categories
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

CREATE TRIGGER trg_audit_memberships
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.company_memberships
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

CREATE TRIGGER trg_audit_company_settings
  AFTER UPDATE ON safetruck.company_settings
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. RLS Granular para Cadastros Mestres
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.customers ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.suppliers ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.financial_categories ENABLE ROW LEVEL SECURITY;

-- customers
CREATE POLICY customers_select ON safetruck.customers
  FOR SELECT TO authenticated
  USING (safetruck.is_company_member(company_id));

CREATE POLICY customers_insert ON safetruck.customers
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY customers_update ON safetruck.customers
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY customers_delete ON safetruck.customers
  FOR DELETE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'delete'));

-- suppliers
CREATE POLICY suppliers_select ON safetruck.suppliers
  FOR SELECT TO authenticated
  USING (safetruck.is_company_member(company_id));

CREATE POLICY suppliers_insert ON safetruck.suppliers
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY suppliers_update ON safetruck.suppliers
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY suppliers_delete ON safetruck.suppliers
  FOR DELETE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'delete'));

-- financial_categories
CREATE POLICY financial_categories_select ON safetruck.financial_categories
  FOR SELECT TO authenticated
  USING (safetruck.is_company_member(company_id));

CREATE POLICY financial_categories_insert ON safetruck.financial_categories
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY financial_categories_update ON safetruck.financial_categories
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY financial_categories_delete ON safetruck.financial_categories
  FOR DELETE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'delete'));

-- ----------------------------------------------------------------------------
-- 6. RPC de Bootstrap das 2 Empresas do Grupo (Eleva Truck & Safe Truck)
--    O sistema é dedicado exclusivamente a estas 2 empresas.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.bootstrap_group_companies(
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
SET search_path = safetruck, public, extensions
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

  SELECT count(*) INTO v_existing_count FROM safetruck.companies;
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
  FROM safetruck.roles
  WHERE company_id IS NULL AND code = 'admin'
  LIMIT 1;

  IF v_admin_role_id IS NULL THEN
    RAISE EXCEPTION 'Perfil padrão admin não encontrado. Execute o seed.sql antes de continuar.';
  END IF;

  -- 1. Eleva Truck
  INSERT INTO safetruck.companies (legal_name, trade_name, cnpj, email, logo_url)
  VALUES (trim(p_eleva_legal_name), 'Eleva Truck', v_eleva_doc, p_eleva_email, '/logo-eleva-truck.jpg')
  RETURNING id INTO v_eleva_id;

  -- 2. Safe Truck
  INSERT INTO safetruck.companies (legal_name, trade_name, cnpj, email, logo_url)
  VALUES (trim(p_safe_legal_name), 'Safe Truck', v_safe_doc, p_safe_email, '/logo-safe-truck.jpg')
  RETURNING id INTO v_safe_id;

  -- Configurações, sequências, categorias financeiras padrão e vínculo admin para ambas
  INSERT INTO safetruck.company_settings (company_id) VALUES (v_eleva_id), (v_safe_id);

  INSERT INTO safetruck.company_sequences (company_id, entity_type, prefix, current_number)
  VALUES
    (v_eleva_id, 'quote', 'ET-ORC-', 0),
    (v_eleva_id, 'purchase_order', 'ET-PC-', 0),
    (v_eleva_id, 'purchase', 'ET-CMP-', 0),
    (v_safe_id, 'quote', 'ST-ORC-', 0),
    (v_safe_id, 'purchase_order', 'ST-PC-', 0),
    (v_safe_id, 'purchase', 'ST-CMP-', 0);

  INSERT INTO safetruck.company_memberships (user_id, company_id, role_id, is_active)
  VALUES
    (v_user_id, v_eleva_id, v_admin_role_id, true),
    (v_user_id, v_safe_id, v_admin_role_id, true);

  INSERT INTO safetruck.financial_categories (company_id, code, name, type)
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

-- ===== 0003_quotes.sql =====
-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0003:
-- Módulo de Orçamentos: catálogo de produtos/serviços, orçamentos, itens,
-- histórico legível de alterações, regras de status e RLS por empresa.
-- Espelha src/modules/quotes (types.ts, quoteMath.ts, quotesService.ts).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS safetruck.catalog_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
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

CREATE TABLE IF NOT EXISTS safetruck.quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  number text NOT NULL,
  customer_id uuid REFERENCES safetruck.customers(id) ON DELETE RESTRICT,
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
  created_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_quotes_company_number UNIQUE (company_id, number),
  CONSTRAINT ck_quotes_rejection_reason CHECK (status <> 'rejected' OR length(trim(rejection_reason)) > 0)
);

CREATE TABLE IF NOT EXISTS safetruck.quote_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES safetruck.quotes(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  catalog_item_id uuid REFERENCES safetruck.catalog_items(id) ON DELETE SET NULL,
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
CREATE TABLE IF NOT EXISTS safetruck.quote_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES safetruck.quotes(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  user_id uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  action text NOT NULL CHECK (action IN ('created', 'updated', 'status', 'sent')),
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. Índices
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_catalog_items_company_active ON safetruck.catalog_items (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_quotes_company_status ON safetruck.quotes (company_id, status);
CREATE INDEX IF NOT EXISTS idx_quotes_company_created ON safetruck.quotes (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_quotes_customer ON safetruck.quotes (customer_id);
CREATE INDEX IF NOT EXISTS idx_quote_items_quote ON safetruck.quote_items (quote_id, position);
CREATE INDEX IF NOT EXISTS idx_quote_events_quote ON safetruck.quote_events (quote_id, created_at);

-- ----------------------------------------------------------------------------
-- 3. Regras de negócio no banco
-- ----------------------------------------------------------------------------

-- Número sequencial por empresa (ORC-000001), gerado na inserção.
CREATE OR REPLACE FUNCTION safetruck.quotes_assign_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
AS $$
BEGIN
  IF NEW.number IS NULL OR NEW.number = '' THEN
    NEW.number := safetruck.next_company_sequence(NEW.company_id, 'quote', 'ORC-');
  END IF;
  RETURN NEW;
END;
$$;

-- Transições permitidas (mesma tabela de STATUS_TRANSITIONS em types.ts) e
-- bloqueio de edição fora do rascunho.
CREATE OR REPLACE FUNCTION safetruck.quotes_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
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
       AND NOT safetruck.has_company_permission(NEW.company_id, 'quotes', 'approve') THEN
      RAISE EXCEPTION 'Sem permissão para registrar a decisão do cliente.';
    END IF;
    IF NEW.status = 'cancelled'
       AND NOT safetruck.has_company_permission(NEW.company_id, 'quotes', 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para cancelar orçamentos.';
    END IF;
    IF NEW.status IN ('sent', 'draft')
       AND NOT safetruck.has_company_permission(NEW.company_id, 'quotes', 'update') THEN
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
  ELSIF NOT safetruck.has_company_permission(NEW.company_id, 'quotes', 'update') THEN
    -- A política de UPDATE também deixa passar quem só aprova/cancela; conteúdo exige 'update'.
    RAISE EXCEPTION 'Sem permissão para editar orçamentos.';
  END IF;

  RETURN NEW;
END;
$$;

-- Itens só mudam com o orçamento em rascunho e sempre na mesma empresa do orçamento.
CREATE OR REPLACE FUNCTION safetruck.quote_items_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_quote safetruck.quotes%ROWTYPE;
BEGIN
  SELECT * INTO v_quote
    FROM safetruck.quotes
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
      SELECT 1 FROM safetruck.catalog_items ci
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
CREATE OR REPLACE VIEW safetruck.quote_totals
WITH (security_invoker = true) AS
WITH lines AS (
  SELECT
    qi.quote_id,
    round(qi.quantity * qi.unit_price, 2) AS gross,
    round(round(qi.quantity * qi.unit_price, 2) * qi.discount_pct / 100, 2) AS discount,
    round(qi.quantity * qi.unit_cost, 2) AS cost
  FROM safetruck.quote_items qi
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
  FROM safetruck.quotes q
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
  BEFORE UPDATE ON safetruck.catalog_items
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_quotes_updated_at
  BEFORE UPDATE ON safetruck.quotes
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_quote_items_updated_at
  BEFORE UPDATE ON safetruck.quote_items
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_quotes_assign_number
  BEFORE INSERT ON safetruck.quotes
  FOR EACH ROW EXECUTE FUNCTION safetruck.quotes_assign_number();

CREATE TRIGGER trg_quotes_guard_update
  BEFORE UPDATE ON safetruck.quotes
  FOR EACH ROW EXECUTE FUNCTION safetruck.quotes_guard_update();

CREATE TRIGGER trg_quote_items_guard
  BEFORE INSERT OR UPDATE OR DELETE ON safetruck.quote_items
  FOR EACH ROW EXECUTE FUNCTION safetruck.quote_items_guard();

CREATE TRIGGER trg_audit_catalog_items
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.catalog_items
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

CREATE TRIGGER trg_audit_quotes
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.quotes
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

CREATE TRIGGER trg_audit_quote_items
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.quote_items
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.catalog_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.quotes ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.quote_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.quote_events ENABLE ROW LEVEL SECURITY;

-- catalog_items
CREATE POLICY catalog_items_select ON safetruck.catalog_items
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'read'));

CREATE POLICY catalog_items_insert ON safetruck.catalog_items
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'quotes', 'create'));

CREATE POLICY catalog_items_update ON safetruck.catalog_items
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'quotes', 'update'));

-- quotes (cancelar é UPDATE de status; não há DELETE físico)
CREATE POLICY quotes_select ON safetruck.quotes
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'read'));

CREATE POLICY quotes_insert ON safetruck.quotes
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'quotes', 'create'));

CREATE POLICY quotes_update ON safetruck.quotes
  FOR UPDATE TO authenticated
  USING (
    safetruck.has_company_permission(company_id, 'quotes', 'update')
    OR safetruck.has_company_permission(company_id, 'quotes', 'approve')
    OR safetruck.has_company_permission(company_id, 'quotes', 'delete')
  )
  WITH CHECK (safetruck.is_company_member(company_id));

-- quote_items
CREATE POLICY quote_items_select ON safetruck.quote_items
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'read'));

CREATE POLICY quote_items_insert ON safetruck.quote_items
  FOR INSERT TO authenticated
  WITH CHECK (
    safetruck.has_company_permission(company_id, 'quotes', 'create')
    OR safetruck.has_company_permission(company_id, 'quotes', 'update')
  );

CREATE POLICY quote_items_update ON safetruck.quote_items
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'quotes', 'update'));

CREATE POLICY quote_items_delete ON safetruck.quote_items
  FOR DELETE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'update'));

-- quote_events: só leitura e inclusão (histórico imutável)
CREATE POLICY quote_events_select ON safetruck.quote_events
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'read'));

CREATE POLICY quote_events_insert ON safetruck.quote_events
  FOR INSERT TO authenticated
  WITH CHECK (
    safetruck.is_company_member(company_id)
    AND user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM safetruck.quotes q WHERE q.id = quote_id AND q.company_id = quote_events.company_id)
  );

-- ===== 0004_inventory.sql =====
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
CREATE TABLE IF NOT EXISTS safetruck.stock_categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(trim(name)) >= 2),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_stock_categories_company_name
  ON safetruck.stock_categories (company_id, lower(name));

CREATE TABLE IF NOT EXISTS safetruck.stock_products (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  category_id uuid REFERENCES safetruck.stock_categories(id) ON DELETE SET NULL,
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

CREATE TABLE IF NOT EXISTS safetruck.stock_movements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES safetruck.stock_products(id) ON DELETE RESTRICT,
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
  user_id uuid NOT NULL REFERENCES safetruck.profiles(id) ON DELETE RESTRICT DEFAULT auth.uid(),
  user_name text NOT NULL DEFAULT '',
  -- Vínculos opcionais com outros módulos (rastreabilidade da origem).
  quote_id uuid REFERENCES safetruck.quotes(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_stock_products_company_active ON safetruck.stock_products (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_stock_products_category ON safetruck.stock_products (category_id);
CREATE INDEX IF NOT EXISTS idx_stock_movements_product ON safetruck.stock_movements (product_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_stock_movements_company_created ON safetruck.stock_movements (company_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Regras de movimentação
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.stock_movements_apply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_product safetruck.stock_products%ROWTYPE;
  v_allow_negative boolean;
  v_delta numeric(14, 3);
BEGIN
  IF auth.uid() IS NULL OR NEW.user_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Movimentação deve ser registrada pelo próprio usuário autenticado.';
  END IF;

  -- Trava a linha do produto: movimentações simultâneas não leem o mesmo saldo.
  SELECT * INTO v_product FROM safetruck.stock_products WHERE id = NEW.product_id FOR UPDATE;
  IF NOT FOUND OR v_product.company_id <> NEW.company_id THEN
    RAISE EXCEPTION 'Produto não pertence a esta empresa.';
  END IF;
  IF NOT v_product.is_active THEN
    RAISE EXCEPTION 'Produto inativo não recebe movimentações.';
  END IF;
  IF NEW.movement_date > current_date THEN
    RAISE EXCEPTION 'A data não pode ser futura.';
  END IF;
  IF NEW.type = 'adjust' AND NOT safetruck.has_company_permission(NEW.company_id, 'inventory', 'update') THEN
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
  FROM safetruck.company_settings WHERE company_id = NEW.company_id;
  IF NEW.type = 'out' AND NOT COALESCE(v_allow_negative, false) AND v_product.balance + v_delta < 0 THEN
    RAISE EXCEPTION 'Saldo insuficiente: disponível %.', v_product.balance;
  END IF;

  NEW.quantity := v_delta;
  NEW.balance_after := v_product.balance + v_delta;
  NEW.reason := trim(NEW.reason);
  NEW.reference := trim(NEW.reference);
  NEW.created_at := now();
  NEW.user_name := COALESCE((SELECT full_name FROM safetruck.profiles WHERE id = NEW.user_id), '');

  UPDATE safetruck.stock_products SET balance = NEW.balance_after WHERE id = NEW.product_id;
  RETURN NEW;
END;
$$;

-- Saldo só muda via movimentação; produto não troca de empresa.
CREATE OR REPLACE FUNCTION safetruck.stock_products_guard()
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
  BEFORE UPDATE ON safetruck.stock_categories
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_stock_products_updated_at
  BEFORE UPDATE ON safetruck.stock_products
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_stock_products_guard
  BEFORE INSERT OR UPDATE ON safetruck.stock_products
  FOR EACH ROW EXECUTE FUNCTION safetruck.stock_products_guard();

CREATE TRIGGER trg_stock_movements_apply
  BEFORE INSERT ON safetruck.stock_movements
  FOR EACH ROW EXECUTE FUNCTION safetruck.stock_movements_apply();

CREATE TRIGGER trg_audit_stock_categories
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.stock_categories
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

CREATE TRIGGER trg_audit_stock_products
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.stock_products
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security
--    Movimentações são somente inclusão: sem UPDATE/DELETE (correção = novo ajuste).
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.stock_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.stock_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.stock_movements ENABLE ROW LEVEL SECURITY;

CREATE POLICY stock_categories_select ON safetruck.stock_categories
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'inventory', 'read'));
CREATE POLICY stock_categories_insert ON safetruck.stock_categories
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'inventory', 'create'));
CREATE POLICY stock_categories_update ON safetruck.stock_categories
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'inventory', 'create'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'inventory', 'create'));

CREATE POLICY stock_products_select ON safetruck.stock_products
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'inventory', 'read'));
CREATE POLICY stock_products_insert ON safetruck.stock_products
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'inventory', 'create'));
CREATE POLICY stock_products_update ON safetruck.stock_products
  FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'inventory', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'inventory', 'update'));

CREATE POLICY stock_movements_select ON safetruck.stock_movements
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'inventory', 'read'));
CREATE POLICY stock_movements_insert ON safetruck.stock_movements
  FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'inventory', 'create'));

-- ===== 0005_purchase_orders.sql =====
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
CREATE TABLE IF NOT EXISTS safetruck.purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE RESTRICT,
  number text NOT NULL,
  quote_id uuid NOT NULL REFERENCES safetruck.quotes(id) ON DELETE RESTRICT,
  quote_number text NOT NULL,
  quote_title text NOT NULL,
  customer_id uuid REFERENCES safetruck.customers(id) ON DELETE RESTRICT,
  customer_name text NOT NULL,
  customer_email text,
  payment_terms text NOT NULL DEFAULT '',
  delivery_terms text NOT NULL DEFAULT '',
  gross numeric(14, 2) NOT NULL,
  discounts numeric(14, 2) NOT NULL,
  total numeric(14, 2) NOT NULL,
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'cancelled')),
  cancel_reason text,
  created_by uuid NOT NULL REFERENCES safetruck.profiles(id) ON DELETE RESTRICT,
  created_by_name text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_purchase_orders_company_number UNIQUE (company_id, number),
  CONSTRAINT ck_purchase_orders_cancel_reason CHECK (status <> 'cancelled' OR length(trim(cancel_reason)) >= 3)
);

-- Impede duplicidade: no máximo um pedido ativo por orçamento.
CREATE UNIQUE INDEX IF NOT EXISTS uq_purchase_orders_active_quote
  ON safetruck.purchase_orders (quote_id) WHERE status <> 'cancelled';
CREATE INDEX IF NOT EXISTS idx_purchase_orders_company_created
  ON safetruck.purchase_orders (company_id, created_at DESC);

CREATE TABLE IF NOT EXISTS safetruck.purchase_order_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES safetruck.purchase_orders(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE RESTRICT,
  quote_item_id uuid REFERENCES safetruck.quote_items(id) ON DELETE SET NULL,
  position integer NOT NULL DEFAULT 0,
  kind text NOT NULL CHECK (kind IN ('product', 'service')),
  description text NOT NULL,
  unit text NOT NULL,
  quantity numeric(14, 3) NOT NULL CHECK (quantity > 0),
  unit_price numeric(14, 2) NOT NULL,
  discount_pct numeric(5, 2) NOT NULL,
  total numeric(14, 2) NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_purchase_order_items_order ON safetruck.purchase_order_items (purchase_order_id, position);

CREATE TABLE IF NOT EXISTS safetruck.purchase_order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_order_id uuid NOT NULL REFERENCES safetruck.purchase_orders(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE RESTRICT,
  user_id uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  action text NOT NULL CHECK (action IN ('created', 'cancelled')),
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_purchase_order_events_order ON safetruck.purchase_order_events (purchase_order_id, created_at);

-- O histórico do orçamento passa a registrar eventos de pedido.
ALTER TABLE safetruck.quote_events DROP CONSTRAINT IF EXISTS quote_events_action_check;
ALTER TABLE safetruck.quote_events
  ADD CONSTRAINT quote_events_action_check CHECK (action IN ('created', 'updated', 'status', 'sent', 'order'));

-- ----------------------------------------------------------------------------
-- 2. Geração (única porta de entrada: sem INSERT direto pelas policies)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.generate_purchase_order(p_quote_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_quote safetruck.quotes%ROWTYPE;
  v_totals record;
  v_order_id uuid;
  v_number text;
  v_user_name text;
  v_existing text;
BEGIN
  -- Trava o orçamento: duas gerações simultâneas esperam uma pela outra.
  SELECT * INTO v_quote FROM safetruck.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orçamento não encontrado.';
  END IF;
  IF NOT safetruck.has_company_permission(v_quote.company_id, 'purchase_orders', 'create') THEN
    RAISE EXCEPTION 'Sem permissão para gerar pedidos de compra.';
  END IF;
  IF v_quote.status <> 'approved' THEN
    RAISE EXCEPTION 'Só é possível gerar pedido de orçamento aprovado.';
  END IF;

  SELECT number INTO v_existing FROM safetruck.purchase_orders
  WHERE quote_id = p_quote_id AND status <> 'cancelled';
  IF FOUND THEN
    RAISE EXCEPTION 'Este orçamento já gerou o pedido %.', v_existing;
  END IF;

  SELECT * INTO v_totals FROM safetruck.quote_totals WHERE quote_id = p_quote_id;
  IF NOT EXISTS (SELECT 1 FROM safetruck.quote_items WHERE quote_id = p_quote_id) THEN
    RAISE EXCEPTION 'O orçamento não tem itens.';
  END IF;

  v_number := safetruck.next_company_sequence(v_quote.company_id, 'purchase_order', 'PED-');
  v_user_name := COALESCE((SELECT full_name FROM safetruck.profiles WHERE id = auth.uid()), '');

  INSERT INTO safetruck.purchase_orders (
    company_id, number, quote_id, quote_number, quote_title, customer_id, customer_name, customer_email,
    payment_terms, delivery_terms, gross, discounts, total, created_by, created_by_name
  ) VALUES (
    v_quote.company_id, v_number, v_quote.id, v_quote.number, v_quote.title, v_quote.customer_id,
    v_quote.customer_name, v_quote.customer_email, v_quote.payment_terms, v_quote.delivery_terms,
    v_totals.gross, v_totals.item_discounts + v_totals.global_discount, v_totals.total, auth.uid(), v_user_name
  ) RETURNING id INTO v_order_id;

  INSERT INTO safetruck.purchase_order_items (
    purchase_order_id, company_id, quote_item_id, position, kind, description, unit, quantity, unit_price, discount_pct, total
  )
  SELECT
    v_order_id, qi.company_id, qi.id, qi.position, qi.kind, qi.description, qi.unit, qi.quantity, qi.unit_price, qi.discount_pct,
    round(qi.quantity * qi.unit_price, 2) - round(round(qi.quantity * qi.unit_price, 2) * qi.discount_pct / 100, 2)
  FROM safetruck.quote_items qi
  WHERE qi.quote_id = p_quote_id;

  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (v_order_id, v_quote.company_id, 'created', 'Pedido gerado a partir do orçamento ' || v_quote.number,
          jsonb_build_array('Total: ' || v_totals.total));

  INSERT INTO safetruck.quote_events (quote_id, company_id, action, summary, details)
  VALUES (v_quote.id, v_quote.company_id, 'order', 'Pedido de compra ' || v_number || ' gerado',
          jsonb_build_array('Total: ' || v_totals.total));

  RETURN v_order_id;
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.cancel_purchase_order(p_order_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_order safetruck.purchase_orders%ROWTYPE;
BEGIN
  SELECT * INTO v_order FROM safetruck.purchase_orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Pedido não encontrado.';
  END IF;
  IF NOT safetruck.has_company_permission(v_order.company_id, 'purchase_orders', 'delete') THEN
    RAISE EXCEPTION 'Sem permissão para cancelar pedidos.';
  END IF;
  IF v_order.status = 'cancelled' THEN
    RAISE EXCEPTION 'O pedido já está cancelado.';
  END IF;
  IF length(trim(COALESCE(p_reason, ''))) < 3 THEN
    RAISE EXCEPTION 'Informe o motivo do cancelamento.';
  END IF;

  UPDATE safetruck.purchase_orders SET status = 'cancelled', cancel_reason = trim(p_reason) WHERE id = p_order_id;
  INSERT INTO safetruck.purchase_order_events (purchase_order_id, company_id, action, summary, details)
  VALUES (p_order_id, v_order.company_id, 'cancelled', 'Pedido cancelado', jsonb_build_array(trim(p_reason)));
  INSERT INTO safetruck.quote_events (quote_id, company_id, action, summary, details)
  VALUES (v_order.quote_id, v_order.company_id, 'order', 'Pedido de compra ' || v_order.number || ' cancelado',
          jsonb_build_array(trim(p_reason)));
END;
$$;

REVOKE ALL ON FUNCTION safetruck.generate_purchase_order(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION safetruck.cancel_purchase_order(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION safetruck.generate_purchase_order(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION safetruck.cancel_purchase_order(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_purchase_orders_updated_at
  BEFORE UPDATE ON safetruck.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();

CREATE TRIGGER trg_audit_purchase_orders
  AFTER INSERT OR UPDATE OR DELETE ON safetruck.purchase_orders
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security: leitura por permissão; escrita só pelas funções acima.
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.purchase_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.purchase_order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.purchase_order_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY purchase_orders_select ON safetruck.purchase_orders
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchase_orders', 'read'));

CREATE POLICY purchase_order_items_select ON safetruck.purchase_order_items
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchase_orders', 'read'));

CREATE POLICY purchase_order_events_select ON safetruck.purchase_order_events
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchase_orders', 'read'));

-- ===== 0006_quote_client_approval.sql =====
-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0006:
-- Aprovação do orçamento pelo próprio cliente via link (WhatsApp/e-mail),
-- sem login, com nome, CPF e foto do rosto tirada na hora como evidência.
-- Espelha src/modules/quotes (approval.ts, quotesService.ts: createApprovalLink,
-- getByApprovalToken, respondByToken).
--
-- O cliente não tem conta: tudo passa por 3 funções SECURITY DEFINER. O token
-- (uuid aleatório, uso único, expira com a validade do orçamento) é a única
-- credencial do link. Nenhuma tabela fica aberta ao papel anon.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Estrutura
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.quotes
  ADD COLUMN IF NOT EXISTS approval_token uuid UNIQUE,
  ADD COLUMN IF NOT EXISTS approval_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_used_at timestamptz;

CREATE TABLE IF NOT EXISTS safetruck.quote_client_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES safetruck.quotes(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  decision text NOT NULL CHECK (decision IN ('approved', 'rejected')),
  signer_name text NOT NULL,
  signer_cpf text,
  -- JPEG ~40 KB; dado pessoal sensível (biometria, LGPD art. 11): leitura só com permissão de orçamentos.
  selfie_jpeg bytea,
  note text NOT NULL DEFAULT '',
  consent_text text,
  user_agent text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_quote_client_responses_approved CHECK (
    decision <> 'approved' OR (signer_cpf IS NOT NULL AND selfie_jpeg IS NOT NULL AND consent_text IS NOT NULL)
  )
);
CREATE INDEX IF NOT EXISTS idx_quote_client_responses_quote ON safetruck.quote_client_responses (quote_id, created_at DESC);

ALTER TABLE safetruck.quote_client_responses ENABLE ROW LEVEL SECURITY;
CREATE POLICY quote_client_responses_select ON safetruck.quote_client_responses
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'quotes', 'read'));
-- Sem INSERT/UPDATE/DELETE: só a função respond_quote_approval grava, e a evidência não se altera.

-- ----------------------------------------------------------------------------
-- 2. Validação de CPF (mesma regra de approval.ts)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.is_valid_cpf(p_cpf text)
RETURNS boolean
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  d text := regexp_replace(COALESCE(p_cpf, ''), '\D', '', 'g');
  s integer;
  t integer;
  i integer;
BEGIN
  IF length(d) <> 11 OR d ~ '^(\d)\1{10}$' THEN
    RETURN false;
  END IF;
  FOREACH t IN ARRAY ARRAY[9, 10] LOOP
    s := 0;
    FOR i IN 1..t LOOP
      s := s + substr(d, i, 1)::integer * (t + 2 - i);
    END LOOP;
    IF ((s * 10) % 11) % 10 <> substr(d, t + 1, 1)::integer THEN
      RETURN false;
    END IF;
  END LOOP;
  RETURN true;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Guarda de status: a decisão do cliente pelo link dispensa a permissão
--    'approve' (o cliente não é usuário). Só as funções deste arquivo
--    ligam a marca app.client_approval, e apenas dentro da própria transação.
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION safetruck.quotes_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_allowed text[];
  v_client boolean := current_setting('app.client_approval', true) = 'on';
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.number <> OLD.number THEN
    RAISE EXCEPTION 'Empresa e número do orçamento não podem ser alterados.';
  END IF;

  -- As colunas do link só são gravadas pelas funções abaixo (que ligam a marca).
  IF NOT v_client AND (
       NEW.approval_token IS DISTINCT FROM OLD.approval_token
    OR NEW.approval_expires_at IS DISTINCT FROM OLD.approval_expires_at
    OR NEW.approval_used_at IS DISTINCT FROM OLD.approval_used_at) THEN
    RAISE EXCEPTION 'O link de aprovação só pode ser alterado pelo sistema.';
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
    IF NEW.status IN ('approved', 'rejected') AND NOT v_client
       AND NOT safetruck.has_company_permission(NEW.company_id, 'quotes', 'approve') THEN
      RAISE EXCEPTION 'Sem permissão para registrar a decisão do cliente.';
    END IF;
    IF NEW.status = 'cancelled'
       AND NOT safetruck.has_company_permission(NEW.company_id, 'quotes', 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para cancelar orçamentos.';
    END IF;
    IF NEW.status IN ('sent', 'draft')
       AND NOT safetruck.has_company_permission(NEW.company_id, 'quotes', 'update') THEN
      RAISE EXCEPTION 'Sem permissão para enviar ou reabrir orçamentos.';
    END IF;
    IF NEW.status = 'sent' THEN NEW.sent_at := now(); END IF;
    IF NEW.status IN ('approved', 'rejected') THEN NEW.decided_at := now(); END IF;
    IF NEW.status = 'draft' THEN
      NEW.decided_at := NULL;
      NEW.rejection_reason := NULL;
      NEW.approval_token := NULL;
      NEW.approval_expires_at := NULL;
      NEW.approval_used_at := NULL;
    ELSIF NEW.approval_token IS NOT NULL AND NEW.approval_used_at IS NULL THEN
      -- Decisão registrada pela equipe ou cancelamento: o link deixa de valer.
      NEW.approval_used_at := now();
    END IF;
  ELSIF v_client THEN
    -- Mudança só do link, feita pelas funções abaixo.
    NULL;
  ELSIF OLD.status <> 'draft' THEN
    RAISE EXCEPTION 'Só é possível editar orçamentos em rascunho.';
  ELSIF NOT safetruck.has_company_permission(NEW.company_id, 'quotes', 'update') THEN
    RAISE EXCEPTION 'Sem permissão para editar orçamentos.';
  END IF;

  RETURN NEW;
END;
$$;


-- ----------------------------------------------------------------------------
-- 4. Funções
-- ----------------------------------------------------------------------------

-- Equipe: gera (ou reaproveita) o link de um orçamento aguardando o cliente.
CREATE OR REPLACE FUNCTION safetruck.create_quote_approval_link(p_quote_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_quote safetruck.quotes%ROWTYPE;
  v_token uuid;
  v_expires timestamptz;
BEGIN
  SELECT * INTO v_quote FROM safetruck.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND OR NOT safetruck.has_company_permission(v_quote.company_id, 'quotes', 'update') THEN
    RAISE EXCEPTION 'Orçamento não encontrado.';
  END IF;
  IF v_quote.status <> 'sent' THEN
    RAISE EXCEPTION 'O link só pode ser gerado para orçamento aguardando o cliente.';
  END IF;
  IF v_quote.approval_token IS NOT NULL AND v_quote.approval_used_at IS NULL AND v_quote.approval_expires_at > now() THEN
    RETURN v_quote.approval_token;
  END IF;

  -- Fim do dia de validade, no fuso de Brasília.
  v_expires := ((v_quote.valid_until + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo');
  IF v_expires <= now() THEN
    RAISE EXCEPTION 'A validade do orçamento já passou. Reabra e ajuste a validade.';
  END IF;

  v_token := gen_random_uuid();
  PERFORM set_config('app.client_approval', 'on', true);
  UPDATE safetruck.quotes
     SET approval_token = v_token, approval_expires_at = v_expires, approval_used_at = NULL
   WHERE id = p_quote_id;
  PERFORM set_config('app.client_approval', 'off', true);
  INSERT INTO safetruck.quote_events (quote_id, company_id, action, summary, details)
  VALUES (p_quote_id, v_quote.company_id, 'sent', 'Link de aprovação gerado',
          jsonb_build_array('Válido até ' || to_char(v_quote.valid_until, 'DD/MM/YYYY')));
  RETURN v_token;
END;
$$;

-- Cliente (anon): lê a proposta pelo token. Nunca devolve custo nem margem.
CREATE OR REPLACE FUNCTION safetruck.get_quote_for_approval(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_quote safetruck.quotes%ROWTYPE;
  v_state text;
BEGIN
  SELECT * INTO v_quote FROM safetruck.quotes WHERE approval_token = p_token;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Link inválido.';
  END IF;

  v_state := CASE
    WHEN v_quote.approval_used_at IS NOT NULL OR v_quote.status <> 'sent' THEN 'closed'
    WHEN v_quote.approval_expires_at <= now() THEN 'expired'
    ELSE 'open'
  END;

  RETURN jsonb_build_object(
    'state', v_state,
    'company', (SELECT jsonb_build_object('trade_name', c.trade_name, 'logo_url', c.logo_url) FROM safetruck.companies c WHERE c.id = v_quote.company_id),
    'response', (
      SELECT jsonb_build_object('decision', r.decision, 'signer_name', r.signer_name, 'created_at', r.created_at)
        FROM safetruck.quote_client_responses r WHERE r.quote_id = v_quote.id ORDER BY r.created_at DESC LIMIT 1
    ),
    'quote', CASE WHEN v_state <> 'open' THEN NULL ELSE jsonb_build_object(
      'number', v_quote.number,
      'title', v_quote.title,
      'customer_name', v_quote.customer_name,
      'valid_until', v_quote.valid_until,
      'payment_terms', v_quote.payment_terms,
      'delivery_terms', v_quote.delivery_terms,
      'notes', v_quote.notes,
      'global_discount_pct', v_quote.global_discount_pct,
      'totals', (SELECT jsonb_build_object('gross', t.gross, 'global_discount', t.global_discount, 'total', t.total)
                   FROM safetruck.quote_totals t WHERE t.quote_id = v_quote.id),
      'items', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                  'description', qi.description, 'unit', qi.unit, 'quantity', qi.quantity,
                  'unit_price', qi.unit_price, 'discount_pct', qi.discount_pct) ORDER BY qi.position), '[]'::jsonb)
                  FROM safetruck.quote_items qi WHERE qi.quote_id = v_quote.id)
    ) END
  );
END;
$$;

-- Cliente (anon): aprova (nome, CPF, foto, consentimento) ou recusa (nome, motivo). Uso único.
CREATE OR REPLACE FUNCTION safetruck.respond_quote_approval(
  p_token uuid,
  p_decision text,
  p_signer_name text,
  p_signer_cpf text,
  p_note text,
  p_selfie_base64 text,
  p_consent boolean,
  p_user_agent text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_quote safetruck.quotes%ROWTYPE;
  v_name text := regexp_replace(trim(COALESCE(p_signer_name, '')), '\s+', ' ', 'g');
  v_cpf text := regexp_replace(COALESCE(p_signer_cpf, ''), '\D', '', 'g');
  v_selfie bytea;
BEGIN
  -- Trava: duas respostas simultâneas pelo mesmo link não passam.
  SELECT * INTO v_quote FROM safetruck.quotes WHERE approval_token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Link inválido.';
  END IF;
  IF v_quote.approval_used_at IS NOT NULL OR v_quote.status <> 'sent' THEN
    RAISE EXCEPTION 'Esta proposta já foi respondida ou não está mais disponível.';
  END IF;
  IF v_quote.approval_expires_at <= now() THEN
    RAISE EXCEPTION 'O prazo para responder esta proposta terminou.';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Resposta inválida.';
  END IF;
  IF array_length(string_to_array(v_name, ' '), 1) < 2 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'Informe seu nome completo.';
  END IF;

  IF p_decision = 'approved' THEN
    IF NOT safetruck.is_valid_cpf(v_cpf) THEN RAISE EXCEPTION 'CPF inválido.'; END IF;
    IF NOT COALESCE(p_consent, false) THEN RAISE EXCEPTION 'É preciso autorizar o registro da foto para aprovar.'; END IF;
    IF p_selfie_base64 IS NULL OR length(p_selfie_base64) > 400000 THEN
      RAISE EXCEPTION 'Tire a foto do rosto para confirmar a aprovação.';
    END IF;
    v_selfie := decode(regexp_replace(p_selfie_base64, '^data:image/jpeg;base64,', ''), 'base64');
    IF substr(v_selfie, 1, 3) <> '\xffd8ff'::bytea THEN
      RAISE EXCEPTION 'A foto precisa ser tirada pela câmera.';
    END IF;
  ELSIF length(trim(COALESCE(p_note, ''))) < 3 THEN
    RAISE EXCEPTION 'Conte o motivo da recusa.';
  END IF;

  INSERT INTO safetruck.quote_client_responses (
    quote_id, company_id, decision, signer_name, signer_cpf, selfie_jpeg, note, consent_text, user_agent
  ) VALUES (
    v_quote.id, v_quote.company_id, p_decision, v_name,
    CASE WHEN p_decision = 'approved' THEN v_cpf END,
    v_selfie,
    trim(COALESCE(p_note, '')),
    CASE WHEN p_decision = 'approved' THEN
      'Autorizo o registro da minha foto, nome e CPF exclusivamente como comprovação desta aprovação, '
      || 'conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018).' END,
    left(COALESCE(p_user_agent, ''), 400)
  );

  PERFORM set_config('app.client_approval', 'on', true);
  UPDATE safetruck.quotes
     SET status = p_decision,
         rejection_reason = CASE WHEN p_decision = 'rejected' THEN trim(p_note) END,
         approval_used_at = now()
   WHERE id = v_quote.id;
  PERFORM set_config('app.client_approval', 'off', true);

  INSERT INTO safetruck.quote_events (quote_id, company_id, user_id, action, summary, details)
  VALUES (
    v_quote.id, v_quote.company_id, NULL, 'status',
    CASE WHEN p_decision = 'approved' THEN 'Aprovado pelo cliente pelo link' ELSE 'Recusado pelo cliente pelo link' END,
    CASE WHEN p_decision = 'approved'
      THEN jsonb_build_array('Assinado por ' || v_name || ' · CPF ***.' || substr(v_cpf, 4, 3) || '.' || substr(v_cpf, 7, 3) || '-**',
                             'Foto do rosto registrada')
      ELSE jsonb_build_array(trim(p_note)) END
  );
END;
$$;

REVOKE ALL ON FUNCTION safetruck.create_quote_approval_link(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION safetruck.get_quote_for_approval(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION safetruck.respond_quote_approval(uuid, text, text, text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION safetruck.create_quote_approval_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION safetruck.get_quote_for_approval(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION safetruck.respond_quote_approval(uuid, text, text, text, text, text, boolean, text) TO anon, authenticated;

-- ===== 0007_financial.sql =====
-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0007:
-- Módulo Financeiro: contas a pagar/receber com baixa e estorno, faturamento (NF-e/NFS-e emitidas
-- pelo provedor fiscal ou registradas de fora) e histórico legível.
-- Espelha src/modules/financial (types.ts, financeMath.ts, financialService.ts).
-- Fornecedores/clientes/categorias = suppliers/customers/financial_categories (0002).
-- "Vencido" não é gravado: é status 'open' com due_date < current_date (relatórios calculam).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS safetruck.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('api', 'external')),
  model text NOT NULL CHECK (model IN ('nfe', 'nfse')),
  number text NOT NULL DEFAULT '',
  series text NOT NULL DEFAULT '',
  customer_id uuid NOT NULL REFERENCES safetruck.customers(id) ON DELETE RESTRICT,
  customer_name text NOT NULL,
  description text NOT NULL CHECK (length(trim(description)) > 0),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  issue_date date NOT NULL,
  due_date date NOT NULL CHECK (due_date >= issue_date),
  access_key text NOT NULL DEFAULT '' CHECK (access_key = '' OR access_key ~ '^[0-9]{44}$'),
  protocol text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'authorized', 'rejected', 'cancelled')),
  status_reason text NOT NULL DEFAULT '',
  -- Id da nota no provedor (Focus NFe, PlugNotas…), para consulta e webhook.
  provider_ref text,
  created_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_invoices_external_number CHECK (source = 'api' OR number <> '')
);

-- Mesma nota não pode ser registrada duas vezes (canceladas liberam o número).
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_number
  ON safetruck.invoices (company_id, model, series, number) WHERE number <> '' AND status <> 'cancelled';

CREATE TABLE IF NOT EXISTS safetruck.financial_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('payable', 'receivable')),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  supplier_id uuid REFERENCES safetruck.suppliers(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES safetruck.customers(id) ON DELETE RESTRICT,
  party_name text NOT NULL,
  category_id uuid NOT NULL REFERENCES safetruck.financial_categories(id) ON DELETE RESTRICT,
  document text NOT NULL DEFAULT '',
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  issue_date date NOT NULL,
  due_date date NOT NULL CHECK (due_date >= issue_date),
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  settled_at date,
  settled_amount numeric(14, 2) CHECK (settled_amount > 0),
  payment_method text,
  invoice_id uuid REFERENCES safetruck.invoices(id) ON DELETE SET NULL,
  created_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- A pagar tem fornecedor; a receber tem cliente.
  CONSTRAINT ck_fin_entries_party CHECK (
    (kind = 'payable' AND supplier_id IS NOT NULL AND customer_id IS NULL)
    OR (kind = 'receivable' AND customer_id IS NOT NULL AND supplier_id IS NULL)
  ),
  -- Baixa completa só quando pago.
  CONSTRAINT ck_fin_entries_settlement CHECK (
    (status = 'paid') = (settled_at IS NOT NULL AND settled_amount IS NOT NULL AND payment_method IS NOT NULL)
  )
);

-- Histórico legível de títulos e notas (o audit_logs genérico continua com o JSON bruto).
CREATE TABLE IF NOT EXISTS safetruck.financial_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  entry_id uuid REFERENCES safetruck.financial_entries(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES safetruck.invoices(id) ON DELETE CASCADE,
  user_id uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_fin_events_target CHECK ((entry_id IS NULL) <> (invoice_id IS NULL))
);

-- ----------------------------------------------------------------------------
-- 2. Índices
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_fin_entries_company_kind_due ON safetruck.financial_entries (company_id, kind, status, due_date);
CREATE INDEX IF NOT EXISTS idx_fin_entries_company_settled ON safetruck.financial_entries (company_id, settled_at) WHERE status = 'paid';
CREATE INDEX IF NOT EXISTS idx_fin_entries_category ON safetruck.financial_entries (category_id);
CREATE INDEX IF NOT EXISTS idx_fin_entries_invoice ON safetruck.financial_entries (invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoices_company_issue ON safetruck.invoices (company_id, issue_date DESC);
CREATE INDEX IF NOT EXISTS idx_fin_events_entry ON safetruck.financial_events (entry_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fin_events_invoice ON safetruck.financial_events (invoice_id, created_at);

-- ----------------------------------------------------------------------------
-- 3. Regras de negócio
-- ----------------------------------------------------------------------------

-- Fornecedor, cliente, categoria e nota da mesma empresa; categoria compatível com o tipo.
CREATE OR REPLACE FUNCTION safetruck.financial_entries_validate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
AS $$
BEGIN
  IF NEW.supplier_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM safetruck.suppliers s WHERE s.id = NEW.supplier_id AND s.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Fornecedor de outra empresa.';
  END IF;
  IF NEW.customer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM safetruck.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Cliente de outra empresa.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM safetruck.financial_categories fc
     WHERE fc.id = NEW.category_id AND fc.company_id = NEW.company_id AND fc.type IN (NEW.kind, 'both')
  ) THEN
    RAISE EXCEPTION 'Categoria inválida para este tipo de lançamento.';
  END IF;
  IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM safetruck.invoices i WHERE i.id = NEW.invoice_id AND i.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Nota fiscal de outra empresa.';
  END IF;
  RETURN NEW;
END;
$$;

-- Transições: open → paid (baixa) | paid → open (estorno) | open → cancelled. Só edita em aberto.
CREATE OR REPLACE FUNCTION safetruck.financial_entries_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_cascade boolean := coalesce(current_setting('app.invoice_cancelling', true), '') = 'on';
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'Empresa e tipo do lançamento não podem ser alterados.';
  END IF;

  IF NEW.status <> OLD.status THEN
    IF OLD.status = 'open' AND NEW.status = 'paid' THEN
      IF NOT safetruck.has_company_permission(NEW.company_id, 'financial', 'update') THEN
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

-- Notas: dados fiscais imutáveis depois de autorizadas; cancelar exige justificativa (SEFAZ: 15+
-- caracteres) e leva junto a conta a receber em aberto. Recebida → bloqueia (estornar antes).
-- processing → authorized/rejected chega pela Edge Function do provedor (service role, sem auth.uid()).
-- SECURITY DEFINER: o cancelamento em cascata precisa valer para quem só tem billing:delete.
CREATE OR REPLACE FUNCTION safetruck.invoices_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.source <> OLD.source OR NEW.model <> OLD.model
     OR NEW.amount <> OLD.amount OR NEW.customer_id <> OLD.customer_id THEN
    RAISE EXCEPTION 'Os dados fiscais da nota não podem ser alterados.';
  END IF;
  IF NEW.status = OLD.status THEN
    RETURN NEW;
  END IF;

  IF NEW.status = 'cancelled' THEN
    IF auth.uid() IS NOT NULL AND NOT safetruck.has_company_permission(NEW.company_id, 'billing', 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para cancelar notas.';
    END IF;
    IF length(trim(NEW.status_reason)) < 15 THEN
      RAISE EXCEPTION 'A justificativa do cancelamento precisa de pelo menos 15 caracteres.';
    END IF;
    IF EXISTS (SELECT 1 FROM safetruck.financial_entries WHERE invoice_id = NEW.id AND status = 'paid') THEN
      RAISE EXCEPTION 'A conta a receber desta nota já foi baixada; estorne o recebimento antes.';
    END IF;
    PERFORM set_config('app.invoice_cancelling', 'on', true);
    UPDATE safetruck.financial_entries SET status = 'cancelled' WHERE invoice_id = NEW.id AND status = 'open';
    PERFORM set_config('app.invoice_cancelling', '', true);
    RETURN NEW;
  END IF;

  IF OLD.status = 'processing' AND NEW.status IN ('authorized', 'rejected') AND (auth.uid() IS NULL OR NEW.source = 'external') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Transição de status inválida: % -> %', OLD.status, NEW.status;
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.invoices_validate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM safetruck.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Cliente de outra empresa.';
  END IF;
  IF NEW.source = 'external' THEN
    NEW.status := 'authorized';
  ELSIF auth.uid() IS NOT NULL THEN
    NEW.status := 'processing'; -- quem autoriza é o provedor
  END IF;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_fin_entries_updated_at BEFORE UPDATE ON safetruck.financial_entries
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();
CREATE TRIGGER trg_invoices_updated_at BEFORE UPDATE ON safetruck.invoices
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();
CREATE TRIGGER trg_fin_entries_validate BEFORE INSERT OR UPDATE ON safetruck.financial_entries
  FOR EACH ROW EXECUTE FUNCTION safetruck.financial_entries_validate();
CREATE TRIGGER trg_fin_entries_guard_update BEFORE UPDATE ON safetruck.financial_entries
  FOR EACH ROW EXECUTE FUNCTION safetruck.financial_entries_guard_update();
CREATE TRIGGER trg_invoices_validate BEFORE INSERT ON safetruck.invoices
  FOR EACH ROW EXECUTE FUNCTION safetruck.invoices_validate();
CREATE TRIGGER trg_invoices_guard_update BEFORE UPDATE ON safetruck.invoices
  FOR EACH ROW EXECUTE FUNCTION safetruck.invoices_guard_update();

CREATE TRIGGER trg_audit_fin_entries AFTER INSERT OR UPDATE OR DELETE ON safetruck.financial_entries
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();
CREATE TRIGGER trg_audit_invoices AFTER INSERT OR UPDATE OR DELETE ON safetruck.invoices
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (cancelar é UPDATE de status; não há DELETE físico)
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.financial_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.financial_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY fin_entries_select ON safetruck.financial_entries FOR SELECT TO authenticated
  USING (
    safetruck.has_company_permission(company_id, 'financial', 'read')
    -- O faturamento mostra a situação da conta a receber de cada nota.
    OR (invoice_id IS NOT NULL AND safetruck.has_company_permission(company_id, 'billing', 'read'))
  );
CREATE POLICY fin_entries_insert ON safetruck.financial_entries FOR INSERT TO authenticated
  WITH CHECK (
    safetruck.has_company_permission(company_id, 'financial', 'create')
    -- Conta a receber gerada ao emitir/registrar nota.
    OR (kind = 'receivable' AND invoice_id IS NOT NULL AND safetruck.has_company_permission(company_id, 'billing', 'create'))
  );
CREATE POLICY fin_entries_update ON safetruck.financial_entries FOR UPDATE TO authenticated
  USING (
    safetruck.has_company_permission(company_id, 'financial', 'update')
    OR safetruck.has_company_permission(company_id, 'financial', 'delete')
  )
  WITH CHECK (safetruck.is_company_member(company_id));

CREATE POLICY invoices_select ON safetruck.invoices FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'billing', 'read') OR safetruck.has_company_permission(company_id, 'financial', 'read'));
CREATE POLICY invoices_insert ON safetruck.invoices FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'billing', 'create'));
CREATE POLICY invoices_update ON safetruck.invoices FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'billing', 'update') OR safetruck.has_company_permission(company_id, 'billing', 'delete'))
  WITH CHECK (safetruck.is_company_member(company_id));

CREATE POLICY fin_events_select ON safetruck.financial_events FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'financial', 'read') OR safetruck.has_company_permission(company_id, 'billing', 'read'));
CREATE POLICY fin_events_insert ON safetruck.financial_events FOR INSERT TO authenticated
  WITH CHECK (
    safetruck.is_company_member(company_id)
    AND user_id = auth.uid()
    AND (
      EXISTS (SELECT 1 FROM safetruck.financial_entries e WHERE e.id = entry_id AND e.company_id = financial_events.company_id)
      OR EXISTS (SELECT 1 FROM safetruck.invoices i WHERE i.id = invoice_id AND i.company_id = financial_events.company_id)
    )
  );

-- ===== 0008_quote_client_signature.sql =====
-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0008:
-- Assinatura desenhada na aprovação do orçamento pelo cliente (além da foto do rosto).
-- Espelha src/modules/quotes (approval.ts, quotesService.respondByToken).
-- Respostas anteriores ficam sem assinatura; novas aprovações passam a exigi-la.
-- ============================================================================

ALTER TABLE safetruck.quote_client_responses ADD COLUMN IF NOT EXISTS signature_png bytea;

-- A função ganha p_signature_base64: troca de assinatura = remover a antiga (senão vira sobrecarga).
DROP FUNCTION IF EXISTS safetruck.respond_quote_approval(uuid, text, text, text, text, text, boolean, text);

CREATE OR REPLACE FUNCTION safetruck.respond_quote_approval(
  p_token uuid,
  p_decision text,
  p_signer_name text,
  p_signer_cpf text,
  p_note text,
  p_selfie_base64 text,
  p_signature_base64 text,
  p_consent boolean,
  p_user_agent text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_quote safetruck.quotes%ROWTYPE;
  v_name text := regexp_replace(trim(COALESCE(p_signer_name, '')), '\s+', ' ', 'g');
  v_cpf text := regexp_replace(COALESCE(p_signer_cpf, ''), '\D', '', 'g');
  v_selfie bytea;
  v_signature bytea;
BEGIN
  -- Trava: duas respostas simultâneas pelo mesmo link não passam.
  SELECT * INTO v_quote FROM safetruck.quotes WHERE approval_token = p_token FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Link inválido.';
  END IF;
  IF v_quote.approval_used_at IS NOT NULL OR v_quote.status <> 'sent' THEN
    RAISE EXCEPTION 'Esta proposta já foi respondida ou não está mais disponível.';
  END IF;
  IF v_quote.approval_expires_at <= now() THEN
    RAISE EXCEPTION 'O prazo para responder esta proposta terminou.';
  END IF;
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Resposta inválida.';
  END IF;
  IF array_length(string_to_array(v_name, ' '), 1) < 2 OR length(v_name) > 120 THEN
    RAISE EXCEPTION 'Informe seu nome completo.';
  END IF;

  IF p_decision = 'approved' THEN
    IF NOT safetruck.is_valid_cpf(v_cpf) THEN RAISE EXCEPTION 'CPF inválido.'; END IF;
    IF p_selfie_base64 IS NULL OR length(p_selfie_base64) > 400000 THEN
      RAISE EXCEPTION 'Tire a foto do rosto para confirmar a aprovação.';
    END IF;
    v_selfie := decode(regexp_replace(p_selfie_base64, '^data:image/jpeg;base64,', ''), 'base64');
    IF substr(v_selfie, 1, 3) <> '\xffd8ff'::bytea THEN
      RAISE EXCEPTION 'A foto precisa ser tirada pela câmera.';
    END IF;
    IF p_signature_base64 IS NULL OR length(p_signature_base64) > 400000 THEN
      RAISE EXCEPTION 'Assine no quadro para confirmar a aprovação.';
    END IF;
    v_signature := decode(regexp_replace(p_signature_base64, '^data:image/png;base64,', ''), 'base64');
    IF substr(v_signature, 1, 8) <> '\x89504e470d0a1a0a'::bytea THEN
      RAISE EXCEPTION 'Assinatura inválida.';
    END IF;
    IF NOT COALESCE(p_consent, false) THEN RAISE EXCEPTION 'É preciso autorizar o registro da foto para aprovar.'; END IF;
  ELSIF length(trim(COALESCE(p_note, ''))) < 3 THEN
    RAISE EXCEPTION 'Conte o motivo da recusa.';
  END IF;

  INSERT INTO safetruck.quote_client_responses (
    quote_id, company_id, decision, signer_name, signer_cpf, selfie_jpeg, signature_png, note, consent_text, user_agent
  ) VALUES (
    v_quote.id, v_quote.company_id, p_decision, v_name,
    CASE WHEN p_decision = 'approved' THEN v_cpf END,
    v_selfie,
    v_signature,
    trim(COALESCE(p_note, '')),
    CASE WHEN p_decision = 'approved' THEN
      'Autorizo o registro da minha foto, assinatura, nome e CPF exclusivamente como comprovação desta aprovação, '
      || 'conforme a Lei Geral de Proteção de Dados (Lei 13.709/2018).' END,
    left(COALESCE(p_user_agent, ''), 400)
  );

  PERFORM set_config('app.client_approval', 'on', true);
  UPDATE safetruck.quotes
     SET status = p_decision,
         rejection_reason = CASE WHEN p_decision = 'rejected' THEN trim(p_note) END,
         approval_used_at = now()
   WHERE id = v_quote.id;
  PERFORM set_config('app.client_approval', 'off', true);

  INSERT INTO safetruck.quote_events (quote_id, company_id, user_id, action, summary, details)
  VALUES (
    v_quote.id, v_quote.company_id, NULL, 'status',
    CASE WHEN p_decision = 'approved' THEN 'Aprovado pelo cliente pelo link' ELSE 'Recusado pelo cliente pelo link' END,
    CASE WHEN p_decision = 'approved'
      THEN jsonb_build_array('Assinado por ' || v_name || ' · CPF ***.' || substr(v_cpf, 4, 3) || '.' || substr(v_cpf, 7, 3) || '-**',
                             'Foto do rosto e assinatura registradas')
      ELSE jsonb_build_array(trim(p_note)) END
  );
END;
$$;

REVOKE ALL ON FUNCTION safetruck.respond_quote_approval(uuid, text, text, text, text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION safetruck.respond_quote_approval(uuid, text, text, text, text, text, text, boolean, text) TO anon, authenticated;

-- Novas aprovações exigem assinatura; NOT VALID não confere as antigas (sem ela), que não são alteradas.
ALTER TABLE safetruck.quote_client_responses
  ADD CONSTRAINT ck_quote_client_responses_signature
  CHECK (decision <> 'approved' OR signature_png IS NOT NULL) NOT VALID;

-- ===== 0009_fleet.sql =====
-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0009:
-- Controle de Frotas: veículos e lançamentos operacionais (abastecimento, manutenção preventiva e
-- corretiva, pneus, pedágios, multas, seguros e documentação), com histórico por veículo.
-- Espelha src/modules/fleet (types.ts, fleetMath.ts, fleetService.ts). Indicadores (custo/km,
-- consumo, gastos mensais, pendências e vencimentos) são calculados a partir destas tabelas.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS safetruck.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  -- Sem hífen, maiúsculas: antiga (ABC1234) ou Mercosul (ABC1D23).
  plate text NOT NULL CHECK (plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$'),
  brand text NOT NULL CHECK (length(trim(brand)) > 0),
  model text NOT NULL CHECK (length(trim(model)) > 0),
  year text NOT NULL CHECK (year ~ '^[0-9]{4}(/[0-9]{4})?$'),
  odometer integer NOT NULL DEFAULT 0 CHECK (odometer >= 0),
  driver_name text NOT NULL DEFAULT '',
  renavam text NOT NULL DEFAULT '' CHECK (renavam = '' OR renavam ~ '^[0-9]{11}$'),
  chassis text NOT NULL DEFAULT '' CHECK (chassis = '' OR length(chassis) = 17),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'maintenance', 'inactive')),
  notes text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_vehicles_company_plate UNIQUE (company_id, plate)
);

CREATE TABLE IF NOT EXISTS safetruck.fleet_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES safetruck.vehicles(id) ON DELETE RESTRICT,
  kind text NOT NULL CHECK (kind IN ('fuel', 'maintenance', 'tire', 'toll', 'fine', 'insurance', 'document')),
  date date NOT NULL,
  amount numeric(14, 2) NOT NULL DEFAULT 0 CHECK (amount >= 0),
  odometer integer CHECK (odometer >= 0),
  description text NOT NULL DEFAULT '',
  provider text NOT NULL DEFAULT '',
  reference text NOT NULL DEFAULT '',
  liters numeric(10, 3) CHECK (liters > 0),
  maintenance_type text CHECK (maintenance_type IN ('preventive', 'corrective')),
  -- 'pending' = manutenção agendada ou multa a pagar.
  status text NOT NULL DEFAULT 'done' CHECK (status IN ('done', 'pending')),
  due_date date,
  due_km integer CHECK (due_km >= 0),
  notes text NOT NULL DEFAULT '',
  created_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  -- Mesmas regras de fleetService.validateRecord.
  CONSTRAINT ck_fleet_fuel CHECK (kind <> 'fuel' OR (odometer IS NOT NULL AND liters IS NOT NULL AND amount > 0)),
  CONSTRAINT ck_fleet_liters_only_fuel CHECK (kind = 'fuel' OR liters IS NULL),
  CONSTRAINT ck_fleet_maintenance CHECK (
    (kind = 'maintenance') = (maintenance_type IS NOT NULL)
    AND (kind <> 'maintenance' OR status = 'done' OR due_date IS NOT NULL OR due_km IS NOT NULL)
  ),
  CONSTRAINT ck_fleet_pending_kinds CHECK (status = 'done' OR kind IN ('maintenance', 'fine')),
  CONSTRAINT ck_fleet_due_kinds CHECK (
    (kind NOT IN ('insurance', 'document') OR (due_date IS NOT NULL AND length(trim(description)) > 0))
    AND (kind <> 'fine' OR status = 'done' OR due_date IS NOT NULL)
  )
);

-- ----------------------------------------------------------------------------
-- 2. Índices
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_vehicles_company_status ON safetruck.vehicles (company_id, status);
CREATE INDEX IF NOT EXISTS idx_fleet_records_vehicle_date ON safetruck.fleet_records (vehicle_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_fleet_records_company_date ON safetruck.fleet_records (company_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_fleet_records_pending ON safetruck.fleet_records (company_id, kind) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_fleet_records_due ON safetruck.fleet_records (company_id, due_date) WHERE due_date IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Regras de negócio
-- ----------------------------------------------------------------------------

-- Lançamento na empresa do veículo; o hodômetro do veículo acompanha o maior km lançado.
-- SECURITY DEFINER: quem só tem fleet:create também atualiza o km (sem isso o RLS ignoraria o UPDATE).
CREATE OR REPLACE FUNCTION safetruck.fleet_records_apply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM safetruck.vehicles v WHERE v.id = NEW.vehicle_id AND v.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Veículo de outra empresa.';
  END IF;
  IF NEW.status = 'done' AND NEW.date > current_date THEN
    RAISE EXCEPTION 'A data não pode ser futura para um lançamento já realizado.';
  END IF;
  IF NEW.odometer IS NOT NULL THEN
    UPDATE safetruck.vehicles SET odometer = NEW.odometer WHERE id = NEW.vehicle_id AND odometer < NEW.odometer;
  END IF;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_vehicles_updated_at BEFORE UPDATE ON safetruck.vehicles
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();
CREATE TRIGGER trg_fleet_records_updated_at BEFORE UPDATE ON safetruck.fleet_records
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();
CREATE TRIGGER trg_fleet_records_apply BEFORE INSERT OR UPDATE ON safetruck.fleet_records
  FOR EACH ROW EXECUTE FUNCTION safetruck.fleet_records_apply();

CREATE TRIGGER trg_audit_vehicles AFTER INSERT OR UPDATE OR DELETE ON safetruck.vehicles
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();
CREATE TRIGGER trg_audit_fleet_records AFTER INSERT OR UPDATE OR DELETE ON safetruck.fleet_records
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (veículo não é apagado: inativa-se; lançamento pode ser excluído)
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.fleet_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY vehicles_select ON safetruck.vehicles FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'fleet', 'read'));
CREATE POLICY vehicles_insert ON safetruck.vehicles FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'fleet', 'create'));
CREATE POLICY vehicles_update ON safetruck.vehicles FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'fleet', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'fleet', 'update'));

CREATE POLICY fleet_records_select ON safetruck.fleet_records FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'fleet', 'read'));
CREATE POLICY fleet_records_insert ON safetruck.fleet_records FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'fleet', 'create'));
CREATE POLICY fleet_records_update ON safetruck.fleet_records FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'fleet', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'fleet', 'update'));
CREATE POLICY fleet_records_delete ON safetruck.fleet_records FOR DELETE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'fleet', 'delete'));

-- ===== 0010_employee_expenses.sql =====
-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0010:
-- Despesas de Funcionários (PWA): o funcionário lança a despesa com foto do comprovante, o gestor
-- aprova/reprova e a aprovação gera o reembolso como conta a pagar no Financeiro (0007).
-- Espelha src/modules/expenses (types.ts, expenseMath.ts, expensesService.ts).
-- Fotos: bucket privado "receipts" (0001), caminho <company_id>/expenses/<user_id>/<arquivo>.jpg.
-- "Reembolsada" = aprovada + título pago; paid_at é mantido pelo trigger do Financeiro.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabela
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS safetruck.employee_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES safetruck.profiles(id) ON DELETE RESTRICT DEFAULT auth.uid(),
  user_name text NOT NULL,
  expense_date date NOT NULL,
  category text NOT NULL CHECK (category IN ('food', 'lodging', 'fuel', 'toll', 'transport', 'parking', 'other')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  trip text NOT NULL DEFAULT '',
  receipt_path text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL,
  decided_by_name text,
  decided_at timestamptz,
  reject_reason text NOT NULL DEFAULT '',
  paid_at date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_expenses_decision CHECK ((status = 'pending') = (decided_at IS NULL)),
  CONSTRAINT ck_expenses_reject_reason CHECK (status <> 'rejected' OR length(trim(reject_reason)) > 0)
);

CREATE INDEX IF NOT EXISTS ix_expenses_company_status ON safetruck.employee_expenses (company_id, status, expense_date DESC);
CREATE INDEX IF NOT EXISTS ix_expenses_user_month ON safetruck.employee_expenses (company_id, user_id, expense_date);

-- Reembolso no Financeiro: título a pagar ao funcionário (sem fornecedor), um por despesa.
ALTER TABLE safetruck.financial_entries
  ADD COLUMN IF NOT EXISTS expense_id uuid UNIQUE REFERENCES safetruck.employee_expenses(id) ON DELETE RESTRICT;
ALTER TABLE safetruck.financial_entries DROP CONSTRAINT IF EXISTS ck_fin_entries_party;
ALTER TABLE safetruck.financial_entries ADD CONSTRAINT ck_fin_entries_party CHECK (
  (kind = 'payable' AND customer_id IS NULL AND (supplier_id IS NOT NULL) <> (expense_id IS NOT NULL))
  OR (kind = 'receivable' AND customer_id IS NOT NULL AND supplier_id IS NULL AND expense_id IS NULL)
);

-- ----------------------------------------------------------------------------
-- 2. Regras de negócio
-- ----------------------------------------------------------------------------

-- Lançar/corrigir: data não futura, comprovante quando a empresa exige, só o próprio e só pendente.
-- Status só muda pelas funções approve/reject abaixo (que ligam app.expense_decision).
CREATE OR REPLACE FUNCTION safetruck.employee_expenses_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_deciding boolean := coalesce(current_setting('app.expense_decision', true), '') = 'on';
  v_paying boolean := coalesce(current_setting('app.expense_paying', true), '') = 'on';
BEGIN
  IF TG_OP = 'UPDATE' AND (v_deciding OR v_paying) THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.status <> 'pending' THEN
      RAISE EXCEPTION 'Despesa já analisada não pode ser alterada.';
    END IF;
    IF NEW.status <> OLD.status OR NEW.user_id <> OLD.user_id OR NEW.company_id <> OLD.company_id
       OR NEW.paid_at IS DISTINCT FROM OLD.paid_at OR NEW.decided_at IS DISTINCT FROM OLD.decided_at THEN
      RAISE EXCEPTION 'Aprovação e reembolso não são alterados por aqui.';
    END IF;
  ELSE
    IF NEW.status <> 'pending' OR NEW.paid_at IS NOT NULL OR NEW.decided_at IS NOT NULL THEN
      RAISE EXCEPTION 'Despesa nova entra como aguardando aprovação.';
    END IF;
  END IF;
  IF NEW.expense_date > current_date THEN
    RAISE EXCEPTION 'A data não pode ser futura.';
  END IF;
  IF NEW.receipt_path IS NULL AND coalesce(
       (SELECT cs.require_expense_receipt FROM safetruck.company_settings cs WHERE cs.company_id = NEW.company_id), true) THEN
    RAISE EXCEPTION 'Tire ou anexe a foto do comprovante.';
  END IF;
  IF NEW.receipt_path IS NOT NULL AND NEW.receipt_path NOT LIKE NEW.company_id::text || '/expenses/' || NEW.user_id::text || '/%' THEN
    RAISE EXCEPTION 'Comprovante fora da pasta do funcionário.';
  END IF;
  RETURN NEW;
END;
$$;

-- Aprovar: gera o reembolso no Financeiro (categoria 2.03 / "Despesas de Funcionários").
-- SECURITY DEFINER: o aprovador não precisa de financial:create para lançar o reembolso.
CREATE OR REPLACE FUNCTION safetruck.approve_employee_expense(p_expense_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_exp safetruck.employee_expenses%ROWTYPE;
  v_category uuid;
  v_name text;
  v_entry uuid;
BEGIN
  SELECT * INTO v_exp FROM safetruck.employee_expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Despesa não encontrada.';
  END IF;
  IF NOT safetruck.has_company_permission(v_exp.company_id, 'expenses', 'approve') THEN
    RAISE EXCEPTION 'Sem permissão para aprovar despesas.';
  END IF;
  IF v_exp.status <> 'pending' THEN
    RAISE EXCEPTION 'Esta despesa já foi analisada.';
  END IF;
  IF v_exp.user_id = auth.uid() THEN
    RAISE EXCEPTION 'Você não pode aprovar a própria despesa.';
  END IF;

  SELECT fc.id INTO v_category FROM safetruck.financial_categories fc
   WHERE fc.company_id = v_exp.company_id AND fc.is_active AND fc.type IN ('payable', 'both')
     AND (fc.code = '2.03' OR fc.name ILIKE '%funcion%')
   ORDER BY (fc.code = '2.03') DESC NULLS LAST
   LIMIT 1;
  IF v_category IS NULL THEN
    RAISE EXCEPTION 'Cadastre a categoria financeira "Despesas de Funcionários" em Configurações.';
  END IF;
  SELECT full_name INTO v_name FROM safetruck.profiles WHERE id = auth.uid();

  INSERT INTO safetruck.financial_entries (
    company_id, kind, description, party_name, category_id, document, amount, issue_date, due_date, notes, expense_id
  ) VALUES (
    v_exp.company_id, 'payable', 'Reembolso: ' || v_exp.description, v_exp.user_name, v_category,
    'DESP-' || upper(left(v_exp.id::text, 8)), v_exp.amount, current_date, current_date + 7,
    concat_ws(' · ', 'Viagem/cliente: ' || nullif(v_exp.trip, ''), 'Data da despesa: ' || to_char(v_exp.expense_date, 'DD/MM/YYYY')),
    v_exp.id
  ) RETURNING id INTO v_entry;

  PERFORM set_config('app.expense_decision', 'on', true);
  UPDATE safetruck.employee_expenses
     SET status = 'approved', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now()
   WHERE id = p_expense_id;
  PERFORM set_config('app.expense_decision', '', true);
  RETURN v_entry;
END;
$$;

CREATE OR REPLACE FUNCTION safetruck.reject_employee_expense(p_expense_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
DECLARE
  v_exp safetruck.employee_expenses%ROWTYPE;
BEGIN
  SELECT * INTO v_exp FROM safetruck.employee_expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Despesa não encontrada.';
  END IF;
  IF NOT safetruck.has_company_permission(v_exp.company_id, 'expenses', 'approve') THEN
    RAISE EXCEPTION 'Sem permissão para reprovar despesas.';
  END IF;
  IF v_exp.status <> 'pending' THEN
    RAISE EXCEPTION 'Esta despesa já foi analisada.';
  END IF;
  IF v_exp.user_id = auth.uid() THEN
    RAISE EXCEPTION 'Você não pode reprovar a própria despesa.';
  END IF;
  IF length(trim(coalesce(p_reason, ''))) = 0 THEN
    RAISE EXCEPTION 'Informe o motivo da reprovação.';
  END IF;

  PERFORM set_config('app.expense_decision', 'on', true);
  UPDATE safetruck.employee_expenses
     SET status = 'rejected', decided_by = auth.uid(), decided_at = now(), reject_reason = trim(p_reason),
         decided_by_name = (SELECT full_name FROM safetruck.profiles WHERE id = auth.uid())
   WHERE id = p_expense_id;
  PERFORM set_config('app.expense_decision', '', true);
END;
$$;

-- Financeiro → Despesas: baixa do reembolso marca paid_at; estorno/cancelamento limpa.
-- Valor do reembolso não muda no Financeiro (vem da despesa aprovada).
CREATE OR REPLACE FUNCTION safetruck.financial_entries_sync_expense()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = safetruck, public, extensions
AS $$
BEGIN
  IF NEW.expense_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.amount <> OLD.amount THEN
    RAISE EXCEPTION 'Valor e funcionário vêm da despesa aprovada e não podem ser alterados aqui.';
  END IF;
  PERFORM set_config('app.expense_paying', 'on', true);
  UPDATE safetruck.employee_expenses
     SET paid_at = CASE WHEN NEW.status = 'paid' THEN NEW.settled_at END
   WHERE id = NEW.expense_id AND paid_at IS DISTINCT FROM (CASE WHEN NEW.status = 'paid' THEN NEW.settled_at END);
  PERFORM set_config('app.expense_paying', '', true);
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_expenses_updated_at BEFORE UPDATE ON safetruck.employee_expenses
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();
CREATE TRIGGER trg_expenses_guard BEFORE INSERT OR UPDATE ON safetruck.employee_expenses
  FOR EACH ROW EXECUTE FUNCTION safetruck.employee_expenses_guard();
CREATE TRIGGER trg_audit_expenses AFTER INSERT OR UPDATE OR DELETE ON safetruck.employee_expenses
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();
CREATE TRIGGER trg_fin_entries_sync_expense BEFORE UPDATE ON safetruck.financial_entries
  FOR EACH ROW EXECUTE FUNCTION safetruck.financial_entries_sync_expense();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security
-- Funcionário vê e mexe só nas próprias (pendentes); quem aprova vê todas da empresa.
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.employee_expenses ENABLE ROW LEVEL SECURITY;

CREATE POLICY expenses_select ON safetruck.employee_expenses FOR SELECT TO authenticated
  USING (
    (user_id = auth.uid() AND safetruck.has_company_permission(company_id, 'expenses', 'read'))
    OR safetruck.has_company_permission(company_id, 'expenses', 'approve')
  );
CREATE POLICY expenses_insert ON safetruck.employee_expenses FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND safetruck.has_company_permission(company_id, 'expenses', 'create'));
CREATE POLICY expenses_update ON safetruck.employee_expenses FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND status = 'pending' AND safetruck.has_company_permission(company_id, 'expenses', 'update'))
  WITH CHECK (user_id = auth.uid());
CREATE POLICY expenses_delete ON safetruck.employee_expenses FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND status = 'pending' AND safetruck.has_company_permission(company_id, 'expenses', 'delete'));

GRANT EXECUTE ON FUNCTION safetruck.approve_employee_expense(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION safetruck.reject_employee_expense(uuid, text) TO authenticated;

-- ===== 0011_purchases.sql =====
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
CREATE TABLE IF NOT EXISTS safetruck.purchases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  number text NOT NULL,
  supplier_id uuid NOT NULL REFERENCES safetruck.suppliers(id) ON DELETE RESTRICT,
  order_quote_id uuid REFERENCES safetruck.quotes(id) ON DELETE SET NULL,
  payment_terms text NOT NULL DEFAULT '',
  expected_delivery date NOT NULL,
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'approved', 'partial', 'received', 'cancelled')),
  approved_at timestamptz,
  created_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_purchases_company_number UNIQUE (company_id, number)
);

CREATE TABLE IF NOT EXISTS safetruck.purchase_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES safetruck.purchases(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  product_id uuid NOT NULL REFERENCES safetruck.stock_products(id) ON DELETE RESTRICT,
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
CREATE TABLE IF NOT EXISTS safetruck.purchase_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  purchase_id uuid NOT NULL REFERENCES safetruck.purchases(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  user_id uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  action text NOT NULL CHECK (action IN ('created', 'updated', 'status', 'received')),
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- ----------------------------------------------------------------------------
-- 2. Índices
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_purchases_company_status ON safetruck.purchases (company_id, status);
CREATE INDEX IF NOT EXISTS idx_purchases_company_created ON safetruck.purchases (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON safetruck.purchases (supplier_id);
CREATE INDEX IF NOT EXISTS idx_purchases_order ON safetruck.purchases (order_quote_id);
CREATE INDEX IF NOT EXISTS idx_purchase_items_purchase ON safetruck.purchase_items (purchase_id, position);
CREATE INDEX IF NOT EXISTS idx_purchase_events_purchase ON safetruck.purchase_events (purchase_id, created_at);

-- ----------------------------------------------------------------------------
-- 3. Regras de negócio
-- ----------------------------------------------------------------------------

-- Número sequencial por empresa (sequência 'purchase' já criada em 0001/0002).
CREATE OR REPLACE FUNCTION safetruck.purchases_assign_number()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
AS $$
BEGIN
  IF NEW.number IS NULL OR NEW.number = '' THEN
    NEW.number := safetruck.next_company_sequence(NEW.company_id, 'purchase', 'CMP-');
  END IF;
  IF NOT EXISTS (SELECT 1 FROM safetruck.suppliers s WHERE s.id = NEW.supplier_id AND s.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Fornecedor de outra empresa.';
  END IF;
  IF NEW.order_quote_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM safetruck.quotes q WHERE q.id = NEW.order_quote_id AND q.company_id = NEW.company_id AND q.status = 'approved'
  ) THEN
    RAISE EXCEPTION 'O pedido vinculado deve ser um orçamento aprovado da mesma empresa.';
  END IF;
  RETURN NEW;
END;
$$;

-- Transições manuais iguais a PURCHASE_TRANSITIONS (types.ts). 'partial'/'received' só pela
-- RPC receive_purchase, que marca a transação com app.purchase_receiving.
CREATE OR REPLACE FUNCTION safetruck.purchases_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = safetruck, public, extensions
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
    IF NEW.status = 'approved' AND NOT safetruck.has_company_permission(NEW.company_id, 'purchases', 'approve') THEN
      RAISE EXCEPTION 'Sem permissão para aprovar compras.';
    END IF;
    IF NEW.status = 'cancelled' AND NOT safetruck.has_company_permission(NEW.company_id, 'purchases', 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para cancelar compras.';
    END IF;
    IF NEW.status = 'draft' AND NOT safetruck.has_company_permission(NEW.company_id, 'purchases', 'update') THEN
      RAISE EXCEPTION 'Sem permissão para reabrir compras.';
    END IF;
    NEW.approved_at := CASE WHEN NEW.status = 'approved' THEN now() WHEN NEW.status = 'draft' THEN NULL ELSE NEW.approved_at END;
  ELSIF OLD.status <> 'draft' AND NOT v_receiving THEN
    RAISE EXCEPTION 'Só é possível editar compras em rascunho.';
  ELSIF NOT safetruck.has_company_permission(NEW.company_id, 'purchases', 'update') THEN
    RAISE EXCEPTION 'Sem permissão para editar compras.';
  END IF;
  RETURN NEW;
END;
$$;

-- Itens só mudam em rascunho (exceto received_qty, pela RPC) e sempre na empresa da compra.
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
      SELECT 1 FROM safetruck.stock_products sp WHERE sp.id = NEW.product_id AND sp.company_id = v_purchase.company_id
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
    VALUES (v_purchase.company_id, v_item.product_id, 'in', 'purchase', v_purchase.number, v_qty,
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

REVOKE ALL ON FUNCTION safetruck.receive_purchase(uuid, jsonb, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION safetruck.receive_purchase(uuid, jsonb, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_purchases_updated_at BEFORE UPDATE ON safetruck.purchases
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();
CREATE TRIGGER trg_purchase_items_updated_at BEFORE UPDATE ON safetruck.purchase_items
  FOR EACH ROW EXECUTE FUNCTION safetruck.set_updated_at();
CREATE TRIGGER trg_purchases_assign_number BEFORE INSERT ON safetruck.purchases
  FOR EACH ROW EXECUTE FUNCTION safetruck.purchases_assign_number();
CREATE TRIGGER trg_purchases_guard_update BEFORE UPDATE ON safetruck.purchases
  FOR EACH ROW EXECUTE FUNCTION safetruck.purchases_guard_update();
CREATE TRIGGER trg_purchase_items_guard BEFORE INSERT OR UPDATE OR DELETE ON safetruck.purchase_items
  FOR EACH ROW EXECUTE FUNCTION safetruck.purchase_items_guard();

CREATE TRIGGER trg_audit_purchases AFTER INSERT OR UPDATE OR DELETE ON safetruck.purchases
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();
CREATE TRIGGER trg_audit_purchase_items AFTER INSERT OR UPDATE OR DELETE ON safetruck.purchase_items
  FOR EACH ROW EXECUTE FUNCTION safetruck.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security
-- ----------------------------------------------------------------------------
ALTER TABLE safetruck.purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.purchase_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE safetruck.purchase_events ENABLE ROW LEVEL SECURITY;

-- purchases (cancelar é UPDATE de status; não há DELETE físico)
CREATE POLICY purchases_select ON safetruck.purchases FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchases', 'read'));
CREATE POLICY purchases_insert ON safetruck.purchases FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'purchases', 'create'));
CREATE POLICY purchases_update ON safetruck.purchases FOR UPDATE TO authenticated
  USING (
    safetruck.has_company_permission(company_id, 'purchases', 'update')
    OR safetruck.has_company_permission(company_id, 'purchases', 'approve')
    OR safetruck.has_company_permission(company_id, 'purchases', 'delete')
  )
  WITH CHECK (safetruck.is_company_member(company_id));

CREATE POLICY purchase_items_select ON safetruck.purchase_items FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchases', 'read'));
CREATE POLICY purchase_items_insert ON safetruck.purchase_items FOR INSERT TO authenticated
  WITH CHECK (safetruck.has_company_permission(company_id, 'purchases', 'create') OR safetruck.has_company_permission(company_id, 'purchases', 'update'));
CREATE POLICY purchase_items_update ON safetruck.purchase_items FOR UPDATE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchases', 'update'))
  WITH CHECK (safetruck.has_company_permission(company_id, 'purchases', 'update'));
CREATE POLICY purchase_items_delete ON safetruck.purchase_items FOR DELETE TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchases', 'update'));

CREATE POLICY purchase_events_select ON safetruck.purchase_events FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchases', 'read'));
CREATE POLICY purchase_events_insert ON safetruck.purchase_events FOR INSERT TO authenticated
  WITH CHECK (
    safetruck.is_company_member(company_id)
    AND user_id = auth.uid()
    AND EXISTS (SELECT 1 FROM safetruck.purchases p WHERE p.id = purchase_id AND p.company_id = purchase_events.company_id)
  );

-- Consulta automática de estoque na compra: quem vê compras lê os produtos e saldos.
CREATE POLICY stock_products_select_purchases ON safetruck.stock_products FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'purchases', 'read'));

-- ===== 0012_fiscal_settings.sql =====
-- ============================================================================
-- SAFE TRUCK ERP — Migration 0012: Configuração fiscal por empresa (NF-e / NFS-e)
-- Dados fiscais em company_settings e certificado A1 numa tabela trancada:
-- o .pfx e a senha ficam criptografados (AES-GCM, chave FISCAL_CERT_KEY só nas funções do servidor)
-- e nenhum usuário lê essas colunas; a tela só vê titular, CNPJ e validade.
-- ============================================================================

ALTER TABLE safetruck.company_settings
  ADD COLUMN IF NOT EXISTS tax_regime text CHECK (tax_regime IN ('mei', 'simples_nacional', 'normal')),
  ADD COLUMN IF NOT EXISTS city_ibge_code text CHECK (city_ibge_code ~ '^\d{7}$'),
  -- NFS-e padrão nacional: código de tributação com 6 dígitos (nacional) ou 9 (nacional + municipal)
  ADD COLUMN IF NOT EXISTS nfse_service_code text CHECK (nfse_service_code ~ '^(\d{6}|\d{9})$'),
  ADD COLUMN IF NOT EXISTS nfse_iss_rate numeric(5, 2) CHECK (nfse_iss_rate BETWEEN 0 AND 100),
  -- ME/EPP do Simples: percentual de tributos do DAS que sai na nota
  ADD COLUMN IF NOT EXISTS nfse_simples_rate numeric(5, 2) CHECK (nfse_simples_rate BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS nfse_series integer NOT NULL DEFAULT 1 CHECK (nfse_series > 0),
  ADD COLUMN IF NOT EXISTS nfse_next_number integer NOT NULL DEFAULT 1 CHECK (nfse_next_number > 0),
  ADD COLUMN IF NOT EXISTS nfse_note_text text,
  ADD COLUMN IF NOT EXISTS nfe_series integer NOT NULL DEFAULT 1 CHECK (nfe_series > 0),
  ADD COLUMN IF NOT EXISTS nfe_next_number integer NOT NULL DEFAULT 1 CHECK (nfe_next_number > 0);

CREATE TABLE IF NOT EXISTS safetruck.company_fiscal_certificates (
  company_id uuid PRIMARY KEY REFERENCES safetruck.companies(id) ON DELETE CASCADE,
  subject_name text NOT NULL,
  cert_cnpj text,
  valid_from timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  pfx_encrypted text NOT NULL,
  password_encrypted text NOT NULL,
  uploaded_by uuid REFERENCES safetruck.profiles(id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE safetruck.company_fiscal_certificates ENABLE ROW LEVEL SECURITY;

-- só leitura dos dados públicos do certificado; gravação apenas pela função fiscal-certificate (service_role)
REVOKE ALL ON safetruck.company_fiscal_certificates FROM anon, authenticated;
GRANT SELECT (company_id, subject_name, cert_cnpj, valid_from, valid_until, uploaded_at)
  ON safetruck.company_fiscal_certificates TO authenticated;

CREATE POLICY company_fiscal_certificates_select ON safetruck.company_fiscal_certificates
  FOR SELECT TO authenticated
  USING (safetruck.has_company_permission(company_id, 'settings', 'read'));


-- ===== seed.sql =====
-- ============================================================================
-- SAFE TRUCK ERP — Seed Inicial: Catálogo de Permissões e Perfis Padrão (RBAC)
-- ============================================================================

INSERT INTO safetruck.permissions (module, action, description) VALUES
  -- Dashboard
  ('dashboard', 'read', 'Visualizar dashboard gerencial'),
  -- Orçamentos
  ('quotes', 'read', 'Visualizar orçamentos'),
  ('quotes', 'create', 'Criar orçamentos'),
  ('quotes', 'update', 'Editar orçamentos'),
  ('quotes', 'delete', 'Cancelar/excluir orçamentos'),
  ('quotes', 'approve', 'Aprovar/reprovar orçamentos e gerar pedido de compra'),
  ('quotes', 'export', 'Exportar orçamentos'),
  -- Pedidos de Compra
  ('purchase_orders', 'read', 'Visualizar pedidos de compra'),
  ('purchase_orders', 'create', 'Criar pedidos de compra'),
  ('purchase_orders', 'update', 'Editar pedidos de compra'),
  ('purchase_orders', 'delete', 'Cancelar pedidos de compra'),
  ('purchase_orders', 'export', 'Exportar pedidos de compra'),
  -- Compras
  ('purchases', 'read', 'Visualizar compras'),
  ('purchases', 'create', 'Registrar novas compras'),
  ('purchases', 'update', 'Editar compras e conferir recebimentos'),
  ('purchases', 'delete', 'Cancelar compras'),
  ('purchases', 'approve', 'Aprovar compras'),
  ('purchases', 'export', 'Exportar compras'),
  -- Estoque
  ('inventory', 'read', 'Visualizar produtos, saldos e movimentações'),
  ('inventory', 'create', 'Cadastrar produtos/categorias e lançar movimentações'),
  ('inventory', 'update', 'Editar produtos e ajustar inventário'),
  ('inventory', 'delete', 'Inativar produtos/categorias'),
  ('inventory', 'export', 'Exportar relatórios de estoque'),
  -- Financeiro
  ('financial', 'read', 'Visualizar contas a pagar, receber e fluxo de caixa'),
  ('financial', 'create', 'Lançar contas a pagar e receber'),
  ('financial', 'update', 'Editar títulos e realizar baixas'),
  ('financial', 'delete', 'Cancelar lançamentos financeiros'),
  ('financial', 'export', 'Exportar relatórios financeiros em Excel'),
  -- Faturamento e Notas Fiscais
  ('billing', 'read', 'Visualizar faturamento e notas fiscais'),
  ('billing', 'create', 'Emitir ou registrar notas fiscais'),
  ('billing', 'update', 'Atualizar situação de notas fiscais'),
  ('billing', 'delete', 'Cancelar notas fiscais'),
  ('billing', 'export', 'Exportar faturamento'),
  -- Controle de Frotas
  ('fleet', 'read', 'Visualizar veículos, abastecimentos, manutenções e custos'),
  ('fleet', 'create', 'Cadastrar veículos e lançar eventos de frota'),
  ('fleet', 'update', 'Editar veículos e concluir manutenções'),
  ('fleet', 'delete', 'Inativar veículos e remover lançamentos'),
  ('fleet', 'export', 'Exportar indicadores de frota'),
  -- Despesas de Funcionários (PWA + Admin)
  ('expenses', 'read', 'Visualizar despesas de funcionários'),
  ('expenses', 'create', 'Lançar despesas próprias no aplicativo'),
  ('expenses', 'update', 'Editar despesas pendentes'),
  ('expenses', 'delete', 'Cancelar despesas pendentes'),
  ('expenses', 'approve', 'Aprovar, reprovar e integrar despesas ao financeiro'),
  ('expenses', 'export', 'Exportar relatórios de despesas'),
  -- Configurações e Cadastros
  ('settings', 'read', 'Visualizar empresas, usuários, clientes, fornecedores e auditoria'),
  ('settings', 'create', 'Cadastrar clientes, fornecedores, usuários e parâmetros'),
  ('settings', 'update', 'Editar cadastros, permissões e configurações da empresa'),
  ('settings', 'delete', 'Inativar cadastros e remover vínculos')
ON CONFLICT (module, action) DO NOTHING;

-- Perfis de sistema (company_id IS NULL)
INSERT INTO safetruck.roles (company_id, code, name, description, is_system) VALUES
  (NULL, 'admin', 'Administrador', 'Acesso irrestrito a todos os módulos, configurações e auditoria da empresa.', true),
  (NULL, 'manager', 'Gerente', 'Visão gerencial completa, aprovações e exportação de relatórios.', true),
  (NULL, 'commercial', 'Comercial', 'Gestão de clientes, orçamentos, aprovação e geração de pedidos de compra.', true),
  (NULL, 'purchasing', 'Compras e Estoque', 'Gestão de fornecedores, pedidos de compra, compras e movimentações de estoque.', true),
  (NULL, 'financial', 'Financeiro', 'Gestão de contas a pagar/receber, fluxo de caixa, faturamento e relatórios.', true),
  (NULL, 'fleet_manager', 'Gestor de Frota', 'Controle de veículos, abastecimentos, manutenções, documentos e custos.', true),
  (NULL, 'employee', 'Funcionário (App Despesas)', 'Acesso restrito ao aplicativo PWA para envio e acompanhamento de despesas.', true)
ON CONFLICT DO NOTHING;

-- Mapeamento de permissões por perfil de sistema
-- Admin recebe todas as permissões
INSERT INTO safetruck.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM safetruck.roles r
CROSS JOIN safetruck.permissions p
WHERE r.company_id IS NULL AND r.code = 'admin'
ON CONFLICT DO NOTHING;

-- Manager recebe tudo exceto exclusão em settings
INSERT INTO safetruck.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM safetruck.roles r
JOIN safetruck.permissions p ON NOT (p.module = 'settings' AND p.action = 'delete')
WHERE r.company_id IS NULL AND r.code = 'manager'
ON CONFLICT DO NOTHING;

-- Commercial
INSERT INTO safetruck.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM safetruck.roles r
JOIN safetruck.permissions p ON (
  (p.module = 'dashboard' AND p.action = 'read')
  OR p.module IN ('quotes', 'purchase_orders')
  OR (p.module = 'inventory' AND p.action = 'read')
  OR (p.module = 'settings' AND p.action IN ('read', 'create', 'update'))
)
WHERE r.company_id IS NULL AND r.code = 'commercial'
ON CONFLICT DO NOTHING;

-- Purchasing
INSERT INTO safetruck.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM safetruck.roles r
JOIN safetruck.permissions p ON (
  (p.module = 'dashboard' AND p.action = 'read')
  OR p.module IN ('purchase_orders', 'purchases', 'inventory')
  OR (p.module = 'settings' AND p.action IN ('read', 'create', 'update'))
)
WHERE r.company_id IS NULL AND r.code = 'purchasing'
ON CONFLICT DO NOTHING;

-- Financial
INSERT INTO safetruck.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM safetruck.roles r
JOIN safetruck.permissions p ON (
  (p.module = 'dashboard' AND p.action = 'read')
  OR p.module IN ('financial', 'billing')
  OR (p.module = 'expenses' AND p.action IN ('read', 'approve', 'export'))
  OR (p.module = 'settings' AND p.action IN ('read', 'create', 'update'))
)
WHERE r.company_id IS NULL AND r.code = 'financial'
ON CONFLICT DO NOTHING;

-- Fleet Manager
INSERT INTO safetruck.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM safetruck.roles r
JOIN safetruck.permissions p ON (
  (p.module = 'dashboard' AND p.action = 'read')
  OR p.module = 'fleet'
  OR (p.module = 'inventory' AND p.action = 'read')
)
WHERE r.company_id IS NULL AND r.code = 'fleet_manager'
ON CONFLICT DO NOTHING;

-- Employee (PWA Despesas)
INSERT INTO safetruck.role_permissions (role_id, permission_id)
SELECT r.id, p.id
FROM safetruck.roles r
JOIN safetruck.permissions p ON (
  p.module = 'expenses' AND p.action IN ('read', 'create', 'update', 'delete')
)
WHERE r.company_id IS NULL AND r.code = 'employee'
ON CONFLICT DO NOTHING;


-- usuários que já existiam no Auth antes do Safe Truck também ganham profile
INSERT INTO safetruck.profiles (id, full_name, email)
SELECT id, COALESCE(raw_user_meta_data ->> 'full_name', split_part(email, '@', 1)), email FROM auth.users
ON CONFLICT (id) DO NOTHING;

COMMIT;
NOTIFY pgrst, 'reload schema';
