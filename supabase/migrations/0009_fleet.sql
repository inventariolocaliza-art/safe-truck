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
CREATE TABLE IF NOT EXISTS public.vehicles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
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

CREATE TABLE IF NOT EXISTS public.fleet_records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  vehicle_id uuid NOT NULL REFERENCES public.vehicles(id) ON DELETE RESTRICT,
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
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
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
CREATE INDEX IF NOT EXISTS idx_vehicles_company_status ON public.vehicles (company_id, status);
CREATE INDEX IF NOT EXISTS idx_fleet_records_vehicle_date ON public.fleet_records (vehicle_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_fleet_records_company_date ON public.fleet_records (company_id, date DESC);
CREATE INDEX IF NOT EXISTS idx_fleet_records_pending ON public.fleet_records (company_id, kind) WHERE status = 'pending';
CREATE INDEX IF NOT EXISTS idx_fleet_records_due ON public.fleet_records (company_id, due_date) WHERE due_date IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Regras de negócio
-- ----------------------------------------------------------------------------

-- Lançamento na empresa do veículo; o hodômetro do veículo acompanha o maior km lançado.
-- SECURITY DEFINER: quem só tem fleet:create também atualiza o km (sem isso o RLS ignoraria o UPDATE).
CREATE OR REPLACE FUNCTION public.fleet_records_apply()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.vehicles v WHERE v.id = NEW.vehicle_id AND v.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Veículo de outra empresa.';
  END IF;
  IF NEW.status = 'done' AND NEW.date > current_date THEN
    RAISE EXCEPTION 'A data não pode ser futura para um lançamento já realizado.';
  END IF;
  IF NEW.odometer IS NOT NULL THEN
    UPDATE public.vehicles SET odometer = NEW.odometer WHERE id = NEW.vehicle_id AND odometer < NEW.odometer;
  END IF;
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 4. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_vehicles_updated_at BEFORE UPDATE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_fleet_records_updated_at BEFORE UPDATE ON public.fleet_records
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_fleet_records_apply BEFORE INSERT OR UPDATE ON public.fleet_records
  FOR EACH ROW EXECUTE FUNCTION public.fleet_records_apply();

CREATE TRIGGER trg_audit_vehicles AFTER INSERT OR UPDATE OR DELETE ON public.vehicles
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();
CREATE TRIGGER trg_audit_fleet_records AFTER INSERT OR UPDATE OR DELETE ON public.fleet_records
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (veículo não é apagado: inativa-se; lançamento pode ser excluído)
-- ----------------------------------------------------------------------------
ALTER TABLE public.vehicles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.fleet_records ENABLE ROW LEVEL SECURITY;

CREATE POLICY vehicles_select ON public.vehicles FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'fleet', 'read'));
CREATE POLICY vehicles_insert ON public.vehicles FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'fleet', 'create'));
CREATE POLICY vehicles_update ON public.vehicles FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'fleet', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'fleet', 'update'));

CREATE POLICY fleet_records_select ON public.fleet_records FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'fleet', 'read'));
CREATE POLICY fleet_records_insert ON public.fleet_records FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'fleet', 'create'));
CREATE POLICY fleet_records_update ON public.fleet_records FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'fleet', 'update'))
  WITH CHECK (public.has_company_permission(company_id, 'fleet', 'update'));
CREATE POLICY fleet_records_delete ON public.fleet_records FOR DELETE TO authenticated
  USING (public.has_company_permission(company_id, 'fleet', 'delete'));
