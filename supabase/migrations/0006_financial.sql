-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0006:
-- Módulo Financeiro: contas a pagar/receber com baixa e estorno, faturamento (NF-e/NFS-e emitidas
-- pelo provedor fiscal ou registradas de fora) e histórico legível.
-- Espelha src/modules/financial (types.ts, financeMath.ts, financialService.ts).
-- Fornecedores/clientes/categorias = suppliers/customers/financial_categories (0002).
-- "Vencido" não é gravado: é status 'open' com due_date < current_date (relatórios calculam).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Tabelas
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  source text NOT NULL CHECK (source IN ('api', 'external')),
  model text NOT NULL CHECK (model IN ('nfe', 'nfse')),
  number text NOT NULL DEFAULT '',
  series text NOT NULL DEFAULT '',
  customer_id uuid NOT NULL REFERENCES public.customers(id) ON DELETE RESTRICT,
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
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_invoices_external_number CHECK (source = 'api' OR number <> '')
);

-- Mesma nota não pode ser registrada duas vezes (canceladas liberam o número).
CREATE UNIQUE INDEX IF NOT EXISTS uq_invoices_number
  ON public.invoices (company_id, model, series, number) WHERE number <> '' AND status <> 'cancelled';

CREATE TABLE IF NOT EXISTS public.financial_entries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  kind text NOT NULL CHECK (kind IN ('payable', 'receivable')),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  supplier_id uuid REFERENCES public.suppliers(id) ON DELETE RESTRICT,
  customer_id uuid REFERENCES public.customers(id) ON DELETE RESTRICT,
  party_name text NOT NULL,
  category_id uuid NOT NULL REFERENCES public.financial_categories(id) ON DELETE RESTRICT,
  document text NOT NULL DEFAULT '',
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  issue_date date NOT NULL,
  due_date date NOT NULL CHECK (due_date >= issue_date),
  notes text NOT NULL DEFAULT '',
  status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'paid', 'cancelled')),
  settled_at date,
  settled_amount numeric(14, 2) CHECK (settled_amount > 0),
  payment_method text,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE SET NULL,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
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
CREATE TABLE IF NOT EXISTS public.financial_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  entry_id uuid REFERENCES public.financial_entries(id) ON DELETE CASCADE,
  invoice_id uuid REFERENCES public.invoices(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL DEFAULT auth.uid(),
  summary text NOT NULL,
  details jsonb NOT NULL DEFAULT '[]'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_fin_events_target CHECK ((entry_id IS NULL) <> (invoice_id IS NULL))
);

-- ----------------------------------------------------------------------------
-- 2. Índices
-- ----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_fin_entries_company_kind_due ON public.financial_entries (company_id, kind, status, due_date);
CREATE INDEX IF NOT EXISTS idx_fin_entries_company_settled ON public.financial_entries (company_id, settled_at) WHERE status = 'paid';
CREATE INDEX IF NOT EXISTS idx_fin_entries_category ON public.financial_entries (category_id);
CREATE INDEX IF NOT EXISTS idx_fin_entries_invoice ON public.financial_entries (invoice_id);
CREATE INDEX IF NOT EXISTS idx_invoices_company_issue ON public.invoices (company_id, issue_date DESC);
CREATE INDEX IF NOT EXISTS idx_fin_events_entry ON public.financial_events (entry_id, created_at);
CREATE INDEX IF NOT EXISTS idx_fin_events_invoice ON public.financial_events (invoice_id, created_at);

-- ----------------------------------------------------------------------------
-- 3. Regras de negócio
-- ----------------------------------------------------------------------------

-- Fornecedor, cliente, categoria e nota da mesma empresa; categoria compatível com o tipo.
CREATE OR REPLACE FUNCTION public.financial_entries_validate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NEW.supplier_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.suppliers s WHERE s.id = NEW.supplier_id AND s.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Fornecedor de outra empresa.';
  END IF;
  IF NEW.customer_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Cliente de outra empresa.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.financial_categories fc
     WHERE fc.id = NEW.category_id AND fc.company_id = NEW.company_id AND fc.type IN (NEW.kind, 'both')
  ) THEN
    RAISE EXCEPTION 'Categoria inválida para este tipo de lançamento.';
  END IF;
  IF NEW.invoice_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = NEW.invoice_id AND i.company_id = NEW.company_id) THEN
    RAISE EXCEPTION 'Nota fiscal de outra empresa.';
  END IF;
  RETURN NEW;
END;
$$;

-- Transições: open → paid (baixa) | paid → open (estorno) | open → cancelled. Só edita em aberto.
CREATE OR REPLACE FUNCTION public.financial_entries_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_cascade boolean := coalesce(current_setting('app.invoice_cancelling', true), '') = 'on';
BEGIN
  IF NEW.company_id <> OLD.company_id OR NEW.kind <> OLD.kind THEN
    RAISE EXCEPTION 'Empresa e tipo do lançamento não podem ser alterados.';
  END IF;

  IF NEW.status <> OLD.status THEN
    IF OLD.status = 'open' AND NEW.status = 'paid' THEN
      IF NOT public.has_company_permission(NEW.company_id, 'financial', 'update') THEN
        RAISE EXCEPTION 'Sem permissão para baixar lançamentos.';
      END IF;
      IF NEW.settled_at > current_date THEN
        RAISE EXCEPTION 'A data da baixa não pode ser futura.';
      END IF;
    ELSIF OLD.status = 'paid' AND NEW.status = 'open' THEN
      IF NOT public.has_company_permission(NEW.company_id, 'financial', 'update') THEN
        RAISE EXCEPTION 'Sem permissão para estornar baixas.';
      END IF;
    ELSIF OLD.status = 'open' AND NEW.status = 'cancelled' THEN
      IF NOT v_cascade AND NOT public.has_company_permission(NEW.company_id, 'financial', 'delete') THEN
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
  IF NOT public.has_company_permission(NEW.company_id, 'financial', 'update') THEN
    RAISE EXCEPTION 'Sem permissão para editar lançamentos.';
  END IF;
  RETURN NEW;
END;
$$;

-- Notas: dados fiscais imutáveis depois de autorizadas; cancelar exige justificativa (SEFAZ: 15+
-- caracteres) e leva junto a conta a receber em aberto. Recebida → bloqueia (estornar antes).
-- processing → authorized/rejected chega pela Edge Function do provedor (service role, sem auth.uid()).
-- SECURITY DEFINER: o cancelamento em cascata precisa valer para quem só tem billing:delete.
CREATE OR REPLACE FUNCTION public.invoices_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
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
    IF auth.uid() IS NOT NULL AND NOT public.has_company_permission(NEW.company_id, 'billing', 'delete') THEN
      RAISE EXCEPTION 'Sem permissão para cancelar notas.';
    END IF;
    IF length(trim(NEW.status_reason)) < 15 THEN
      RAISE EXCEPTION 'A justificativa do cancelamento precisa de pelo menos 15 caracteres.';
    END IF;
    IF EXISTS (SELECT 1 FROM public.financial_entries WHERE invoice_id = NEW.id AND status = 'paid') THEN
      RAISE EXCEPTION 'A conta a receber desta nota já foi baixada; estorne o recebimento antes.';
    END IF;
    PERFORM set_config('app.invoice_cancelling', 'on', true);
    UPDATE public.financial_entries SET status = 'cancelled' WHERE invoice_id = NEW.id AND status = 'open';
    PERFORM set_config('app.invoice_cancelling', '', true);
    RETURN NEW;
  END IF;

  IF OLD.status = 'processing' AND NEW.status IN ('authorized', 'rejected') AND (auth.uid() IS NULL OR NEW.source = 'external') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Transição de status inválida: % -> %', OLD.status, NEW.status;
END;
$$;

CREATE OR REPLACE FUNCTION public.invoices_validate()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.customers c WHERE c.id = NEW.customer_id AND c.company_id = NEW.company_id) THEN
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
CREATE TRIGGER trg_fin_entries_updated_at BEFORE UPDATE ON public.financial_entries
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_invoices_updated_at BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_fin_entries_validate BEFORE INSERT OR UPDATE ON public.financial_entries
  FOR EACH ROW EXECUTE FUNCTION public.financial_entries_validate();
CREATE TRIGGER trg_fin_entries_guard_update BEFORE UPDATE ON public.financial_entries
  FOR EACH ROW EXECUTE FUNCTION public.financial_entries_guard_update();
CREATE TRIGGER trg_invoices_validate BEFORE INSERT ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.invoices_validate();
CREATE TRIGGER trg_invoices_guard_update BEFORE UPDATE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.invoices_guard_update();

CREATE TRIGGER trg_audit_fin_entries AFTER INSERT OR UPDATE OR DELETE ON public.financial_entries
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();
CREATE TRIGGER trg_audit_invoices AFTER INSERT OR UPDATE OR DELETE ON public.invoices
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();

-- ----------------------------------------------------------------------------
-- 5. Row Level Security (cancelar é UPDATE de status; não há DELETE físico)
-- ----------------------------------------------------------------------------
ALTER TABLE public.financial_entries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.financial_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY fin_entries_select ON public.financial_entries FOR SELECT TO authenticated
  USING (
    public.has_company_permission(company_id, 'financial', 'read')
    -- O faturamento mostra a situação da conta a receber de cada nota.
    OR (invoice_id IS NOT NULL AND public.has_company_permission(company_id, 'billing', 'read'))
  );
CREATE POLICY fin_entries_insert ON public.financial_entries FOR INSERT TO authenticated
  WITH CHECK (
    public.has_company_permission(company_id, 'financial', 'create')
    -- Conta a receber gerada ao emitir/registrar nota.
    OR (kind = 'receivable' AND invoice_id IS NOT NULL AND public.has_company_permission(company_id, 'billing', 'create'))
  );
CREATE POLICY fin_entries_update ON public.financial_entries FOR UPDATE TO authenticated
  USING (
    public.has_company_permission(company_id, 'financial', 'update')
    OR public.has_company_permission(company_id, 'financial', 'delete')
  )
  WITH CHECK (public.is_company_member(company_id));

CREATE POLICY invoices_select ON public.invoices FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'billing', 'read') OR public.has_company_permission(company_id, 'financial', 'read'));
CREATE POLICY invoices_insert ON public.invoices FOR INSERT TO authenticated
  WITH CHECK (public.has_company_permission(company_id, 'billing', 'create'));
CREATE POLICY invoices_update ON public.invoices FOR UPDATE TO authenticated
  USING (public.has_company_permission(company_id, 'billing', 'update') OR public.has_company_permission(company_id, 'billing', 'delete'))
  WITH CHECK (public.is_company_member(company_id));

CREATE POLICY fin_events_select ON public.financial_events FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'financial', 'read') OR public.has_company_permission(company_id, 'billing', 'read'));
CREATE POLICY fin_events_insert ON public.financial_events FOR INSERT TO authenticated
  WITH CHECK (
    public.is_company_member(company_id)
    AND user_id = auth.uid()
    AND (
      EXISTS (SELECT 1 FROM public.financial_entries e WHERE e.id = entry_id AND e.company_id = financial_events.company_id)
      OR EXISTS (SELECT 1 FROM public.invoices i WHERE i.id = invoice_id AND i.company_id = financial_events.company_id)
    )
  );
