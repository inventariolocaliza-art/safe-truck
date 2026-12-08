-- ============================================================================
-- SAFE TRUCK ERP — Migration 0001: Core Multiempresa, Auth, RBAC e Auditoria
-- ============================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Função utilitária de updated_at
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.set_updated_at()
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
CREATE TABLE IF NOT EXISTS public.companies (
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

CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  full_name text NOT NULL,
  email text NOT NULL,
  phone text,
  avatar_url text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.departments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  name text NOT NULL,
  cost_center_code text,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_departments_company_name UNIQUE (company_id, name)
);

CREATE TABLE IF NOT EXISTS public.roles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid REFERENCES public.companies(id) ON DELETE CASCADE,
  code text NOT NULL,
  name text NOT NULL,
  description text,
  is_system boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_system_code
  ON public.roles (code)
  WHERE company_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_company_code
  ON public.roles (company_id, code)
  WHERE company_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.permissions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  module text NOT NULL,
  action text NOT NULL,
  description text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_permissions_module_action UNIQUE (module, action)
);

CREATE TABLE IF NOT EXISTS public.role_permissions (
  role_id uuid NOT NULL REFERENCES public.roles(id) ON DELETE CASCADE,
  permission_id uuid NOT NULL REFERENCES public.permissions(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS public.company_memberships (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  role_id uuid NOT NULL REFERENCES public.roles(id) ON DELETE RESTRICT,
  department_id uuid REFERENCES public.departments(id) ON DELETE SET NULL,
  expense_monthly_limit numeric(12, 2) NOT NULL DEFAULT 0 CHECK (expense_monthly_limit >= 0),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_company_memberships_user_company UNIQUE (user_id, company_id)
);

CREATE TABLE IF NOT EXISTS public.company_sequences (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  entity_type text NOT NULL CHECK (entity_type IN ('quote', 'purchase_order', 'purchase')),
  prefix text NOT NULL DEFAULT '',
  current_number bigint NOT NULL DEFAULT 0 CHECK (current_number >= 0),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_company_sequences_entity UNIQUE (company_id, entity_type)
);

CREATE TABLE IF NOT EXISTS public.company_settings (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  default_quote_validity_days integer NOT NULL DEFAULT 15 CHECK (default_quote_validity_days > 0),
  require_expense_receipt boolean NOT NULL DEFAULT true,
  allow_negative_stock boolean NOT NULL DEFAULT false,
  fiscal_provider text NOT NULL DEFAULT 'external',
  fiscal_environment text NOT NULL DEFAULT 'homologation' CHECK (fiscal_environment IN ('homologation', 'production')),
  params_json jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid REFERENCES public.companies(id) ON DELETE SET NULL,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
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
CREATE INDEX IF NOT EXISTS idx_departments_company ON public.departments (company_id);
CREATE INDEX IF NOT EXISTS idx_memberships_user_active ON public.company_memberships (user_id, is_active);
CREATE INDEX IF NOT EXISTS idx_memberships_company_active ON public.company_memberships (company_id, is_active);
CREATE INDEX IF NOT EXISTS idx_audit_logs_company_created ON public.audit_logs (company_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON public.audit_logs (entity_type, entity_id);

-- ----------------------------------------------------------------------------
-- 4. Triggers de updated_at e sincronização com auth.users
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_companies_updated_at
  BEFORE UPDATE ON public.companies
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_departments_updated_at
  BEFORE UPDATE ON public.departments
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_roles_updated_at
  BEFORE UPDATE ON public.roles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_company_memberships_updated_at
  BEFORE UPDATE ON public.company_memberships
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

CREATE TRIGGER trg_company_settings_updated_at
  BEFORE UPDATE ON public.company_settings
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();

-- Criação automática de profile quando um usuário é registrado no Supabase Auth
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.profiles (id, full_name, email)
  VALUES (
    NEW.id,
    COALESCE(NEW.raw_user_meta_data ->> 'full_name', split_part(NEW.email, '@', 1)),
    NEW.email
  )
  ON CONFLICT (id) DO UPDATE
    SET email = EXCLUDED.email,
        full_name = COALESCE(NULLIF(EXCLUDED.full_name, ''), public.profiles.full_name);

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_auth_user();

-- ----------------------------------------------------------------------------
-- 5. Funções de Segurança Multiempresa e RBAC (SECURITY DEFINER)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_company_member(p_company_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.company_memberships cm
    JOIN public.profiles p ON p.id = cm.user_id
    JOIN public.companies c ON c.id = cm.company_id
    WHERE cm.company_id = p_company_id
      AND cm.user_id = auth.uid()
      AND cm.is_active = true
      AND p.is_active = true
      AND c.is_active = true
  );
$$;

CREATE OR REPLACE FUNCTION public.has_company_permission(
  p_company_id uuid,
  p_module text,
  p_action text
)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.company_memberships cm
    JOIN public.profiles p ON p.id = cm.user_id
    JOIN public.companies c ON c.id = cm.company_id
    JOIN public.roles r ON r.id = cm.role_id
    LEFT JOIN public.role_permissions rp ON rp.role_id = r.id
    LEFT JOIN public.permissions perm ON perm.id = rp.permission_id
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
CREATE OR REPLACE FUNCTION public.validate_membership_department()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.department_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.departments d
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
  BEFORE INSERT OR UPDATE ON public.company_memberships
  FOR EACH ROW EXECUTE FUNCTION public.validate_membership_department();

-- ----------------------------------------------------------------------------
-- 6. Numeração Sequencial Transacional por Empresa
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.next_company_sequence(
  p_company_id uuid,
  p_entity_type text,
  p_default_prefix text DEFAULT ''
)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_next bigint;
  v_prefix text;
BEGIN
  IF NOT public.is_company_member(p_company_id) THEN
    RAISE EXCEPTION 'Acesso negado para gerar sequência nesta empresa.';
  END IF;

  INSERT INTO public.company_sequences (company_id, entity_type, prefix, current_number)
  VALUES (p_company_id, p_entity_type, p_default_prefix, 0)
  ON CONFLICT (company_id, entity_type) DO NOTHING;

  SELECT current_number + 1, prefix
    INTO v_next, v_prefix
    FROM public.company_sequences
   WHERE company_id = p_company_id
     AND entity_type = p_entity_type
   FOR UPDATE;

  UPDATE public.company_sequences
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
CREATE OR REPLACE FUNCTION public.write_audit_log(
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
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.audit_logs (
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
CREATE OR REPLACE FUNCTION public.create_company_with_admin(
  p_legal_name text,
  p_trade_name text,
  p_cnpj text,
  p_email text DEFAULT NULL,
  p_phone text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
    SELECT 1 FROM public.company_memberships WHERE user_id = v_user_id
  ) INTO v_has_any_membership;

  SELECT EXISTS (
    SELECT 1
    FROM public.company_memberships cm
    JOIN public.roles r ON r.id = cm.role_id
    WHERE cm.user_id = v_user_id
      AND cm.is_active = true
      AND r.code = 'admin'
  ) INTO v_can_create_company;

  -- Permite criar a primeira empresa (onboarding) OU novas empresas se já for admin
  IF v_has_any_membership AND NOT v_can_create_company THEN
    RAISE EXCEPTION 'Apenas administradores podem cadastrar novas empresas.';
  END IF;

  SELECT id INTO v_admin_role_id
  FROM public.roles
  WHERE company_id IS NULL AND code = 'admin'
  LIMIT 1;

  IF v_admin_role_id IS NULL THEN
    RAISE EXCEPTION 'Perfil padrão admin não encontrado. Execute o seed.sql primeiro.';
  END IF;

  INSERT INTO public.companies (legal_name, trade_name, cnpj, email, phone)
  VALUES (trim(p_legal_name), trim(p_trade_name), regexp_replace(p_cnpj, '\D', '', 'g'), p_email, p_phone)
  RETURNING id INTO v_company_id;

  INSERT INTO public.company_settings (company_id) VALUES (v_company_id);

  INSERT INTO public.company_sequences (company_id, entity_type, prefix, current_number)
  VALUES
    (v_company_id, 'quote', 'ORC-', 0),
    (v_company_id, 'purchase_order', 'PC-', 0),
    (v_company_id, 'purchase', 'CMP-', 0);

  INSERT INTO public.company_memberships (user_id, company_id, role_id, is_active)
  VALUES (v_user_id, v_company_id, v_admin_role_id, true);

  PERFORM public.write_audit_log(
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
ALTER TABLE public.companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.role_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;

-- companies
CREATE POLICY companies_select ON public.companies
  FOR SELECT TO authenticated
  USING (public.is_company_member(id));

CREATE POLICY companies_update ON public.companies
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(id, 'settings', 'update'))
  WITH CHECK (public.has_company_permission(id, 'settings', 'update'));

-- profiles (próprio perfil ou colegas da mesma empresa)
CREATE POLICY profiles_select ON public.profiles
  FOR SELECT TO authenticated
  USING (
    id = auth.uid()
    OR EXISTS (
      SELECT 1
      FROM public.company_memberships cm_target
      WHERE cm_target.user_id = profiles.id
        AND public.is_company_member(cm_target.company_id)
    )
  );

CREATE POLICY profiles_update_self ON public.profiles
  FOR UPDATE TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- departments
CREATE POLICY departments_select ON public.departments
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

CREATE POLICY departments_insert ON public.departments
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY departments_update ON public.departments
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY departments_delete ON public.departments
  FOR DELETE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'delete'));

-- roles
CREATE POLICY roles_select ON public.roles
  FOR SELECT TO authenticated
  USING (company_id IS NULL OR public.is_company_member(company_id));

CREATE POLICY roles_insert ON public.roles
  FOR INSERT TO authenticated
  WITH CHECK (company_id IS NOT NULL AND public.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY roles_update ON public.roles
  FOR UPDATE TO authenticated
  USING (company_id IS NOT NULL AND is_system = false AND public.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (company_id IS NOT NULL AND is_system = false AND public.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY roles_delete ON public.roles
  FOR DELETE TO authenticated
  USING (company_id IS NOT NULL AND is_system = false AND public.has_company_permission(company_id, 'settings', 'delete'));

-- permissions (catálogo global somente leitura)
CREATE POLICY permissions_select ON public.permissions
  FOR SELECT TO authenticated
  USING (true);

-- role_permissions
CREATE POLICY role_permissions_select ON public.role_permissions
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.roles r
      WHERE r.id = role_permissions.role_id
        AND (r.company_id IS NULL OR public.is_company_member(r.company_id))
    )
  );

CREATE POLICY role_permissions_insert ON public.role_permissions
  FOR INSERT TO authenticated
  WITH CHECK (
    EXISTS (
      SELECT 1 FROM public.roles r
      WHERE r.id = role_permissions.role_id
        AND r.company_id IS NOT NULL
        AND r.is_system = false
        AND public.has_company_permission(r.company_id, 'settings', 'update')
    )
  );

CREATE POLICY role_permissions_delete ON public.role_permissions
  FOR DELETE TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.roles r
      WHERE r.id = role_permissions.role_id
        AND r.company_id IS NOT NULL
        AND r.is_system = false
        AND public.has_company_permission(r.company_id, 'settings', 'update')
    )
  );

-- company_memberships
CREATE POLICY memberships_select ON public.company_memberships
  FOR SELECT TO authenticated
  USING (user_id = auth.uid() OR public.is_company_member(company_id));

CREATE POLICY memberships_insert ON public.company_memberships
  FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'create'));

CREATE POLICY memberships_update ON public.company_memberships
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'update'));

CREATE POLICY memberships_delete ON public.company_memberships
  FOR DELETE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'delete'));

-- company_sequences (somente leitura direta; escrita via RPC next_company_sequence)
CREATE POLICY sequences_select ON public.company_sequences
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

-- company_settings
CREATE POLICY settings_select ON public.company_settings
  FOR SELECT TO authenticated
  USING (public.is_company_member(company_id));

CREATE POLICY settings_update ON public.company_settings
  FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'settings', 'update'));

-- audit_logs (imutável: apenas leitura por quem tem permissão settings:read)
CREATE POLICY audit_logs_select ON public.audit_logs
  FOR SELECT TO authenticated
  USING (company_id IS NOT NULL AND public.has_company_permission(company_id, 'settings', 'read'));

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
    AND public.is_company_member(((storage.foldername(name))[1])::uuid)
  );

CREATE POLICY storage_company_insert ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id IN ('receipts', 'fleet-docs', 'fiscal-docs', 'company-assets')
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.is_company_member(((storage.foldername(name))[1])::uuid)
  );

CREATE POLICY storage_company_delete ON storage.objects
  FOR DELETE TO authenticated
  USING (
    bucket_id IN ('receipts', 'fleet-docs', 'fiscal-docs', 'company-assets')
    AND (storage.foldername(name))[1] ~ '^[0-9a-fA-F-]{36}$'
    AND public.has_company_permission(((storage.foldername(name))[1])::uuid, 'settings', 'delete')
  );
