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
CREATE TABLE IF NOT EXISTS public.employee_expenses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT DEFAULT auth.uid(),
  user_name text NOT NULL,
  expense_date date NOT NULL,
  category text NOT NULL CHECK (category IN ('food', 'lodging', 'fuel', 'toll', 'transport', 'parking', 'other')),
  amount numeric(14, 2) NOT NULL CHECK (amount > 0),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  trip text NOT NULL DEFAULT '',
  receipt_path text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  decided_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  decided_by_name text,
  decided_at timestamptz,
  reject_reason text NOT NULL DEFAULT '',
  paid_at date,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ck_expenses_decision CHECK ((status = 'pending') = (decided_at IS NULL)),
  CONSTRAINT ck_expenses_reject_reason CHECK (status <> 'rejected' OR length(trim(reject_reason)) > 0)
);

CREATE INDEX IF NOT EXISTS ix_expenses_company_status ON public.employee_expenses (company_id, status, expense_date DESC);
CREATE INDEX IF NOT EXISTS ix_expenses_user_month ON public.employee_expenses (company_id, user_id, expense_date);

-- Reembolso no Financeiro: título a pagar ao funcionário (sem fornecedor), um por despesa.
ALTER TABLE public.financial_entries
  ADD COLUMN IF NOT EXISTS expense_id uuid UNIQUE REFERENCES public.employee_expenses(id) ON DELETE RESTRICT;
ALTER TABLE public.financial_entries DROP CONSTRAINT IF EXISTS ck_fin_entries_party;
ALTER TABLE public.financial_entries ADD CONSTRAINT ck_fin_entries_party CHECK (
  (kind = 'payable' AND customer_id IS NULL AND (supplier_id IS NOT NULL) <> (expense_id IS NOT NULL))
  OR (kind = 'receivable' AND customer_id IS NOT NULL AND supplier_id IS NULL AND expense_id IS NULL)
);

-- ----------------------------------------------------------------------------
-- 2. Regras de negócio
-- ----------------------------------------------------------------------------

-- Lançar/corrigir: data não futura, comprovante quando a empresa exige, só o próprio e só pendente.
-- Status só muda pelas funções approve/reject abaixo (que ligam app.expense_decision).
CREATE OR REPLACE FUNCTION public.employee_expenses_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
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
       (SELECT cs.require_expense_receipt FROM public.company_settings cs WHERE cs.company_id = NEW.company_id), true) THEN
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
CREATE OR REPLACE FUNCTION public.approve_employee_expense(p_expense_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exp public.employee_expenses%ROWTYPE;
  v_category uuid;
  v_name text;
  v_entry uuid;
BEGIN
  SELECT * INTO v_exp FROM public.employee_expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Despesa não encontrada.';
  END IF;
  IF NOT public.has_company_permission(v_exp.company_id, 'expenses', 'approve') THEN
    RAISE EXCEPTION 'Sem permissão para aprovar despesas.';
  END IF;
  IF v_exp.status <> 'pending' THEN
    RAISE EXCEPTION 'Esta despesa já foi analisada.';
  END IF;
  IF v_exp.user_id = auth.uid() THEN
    RAISE EXCEPTION 'Você não pode aprovar a própria despesa.';
  END IF;

  SELECT fc.id INTO v_category FROM public.financial_categories fc
   WHERE fc.company_id = v_exp.company_id AND fc.is_active AND fc.type IN ('payable', 'both')
     AND (fc.code = '2.03' OR fc.name ILIKE '%funcion%')
   ORDER BY (fc.code = '2.03') DESC NULLS LAST
   LIMIT 1;
  IF v_category IS NULL THEN
    RAISE EXCEPTION 'Cadastre a categoria financeira "Despesas de Funcionários" em Configurações.';
  END IF;
  SELECT full_name INTO v_name FROM public.profiles WHERE id = auth.uid();

  INSERT INTO public.financial_entries (
    company_id, kind, description, party_name, category_id, document, amount, issue_date, due_date, notes, expense_id
  ) VALUES (
    v_exp.company_id, 'payable', 'Reembolso: ' || v_exp.description, v_exp.user_name, v_category,
    'DESP-' || upper(left(v_exp.id::text, 8)), v_exp.amount, current_date, current_date + 7,
    concat_ws(' · ', 'Viagem/cliente: ' || nullif(v_exp.trip, ''), 'Data da despesa: ' || to_char(v_exp.expense_date, 'DD/MM/YYYY')),
    v_exp.id
  ) RETURNING id INTO v_entry;

  PERFORM set_config('app.expense_decision', 'on', true);
  UPDATE public.employee_expenses
     SET status = 'approved', decided_by = auth.uid(), decided_by_name = v_name, decided_at = now()
   WHERE id = p_expense_id;
  PERFORM set_config('app.expense_decision', '', true);
  RETURN v_entry;
END;
$$;

CREATE OR REPLACE FUNCTION public.reject_employee_expense(p_expense_id uuid, p_reason text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_exp public.employee_expenses%ROWTYPE;
BEGIN
  SELECT * INTO v_exp FROM public.employee_expenses WHERE id = p_expense_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Despesa não encontrada.';
  END IF;
  IF NOT public.has_company_permission(v_exp.company_id, 'expenses', 'approve') THEN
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
  UPDATE public.employee_expenses
     SET status = 'rejected', decided_by = auth.uid(), decided_at = now(), reject_reason = trim(p_reason),
         decided_by_name = (SELECT full_name FROM public.profiles WHERE id = auth.uid())
   WHERE id = p_expense_id;
  PERFORM set_config('app.expense_decision', '', true);
END;
$$;

-- Financeiro → Despesas: baixa do reembolso marca paid_at; estorno/cancelamento limpa.
-- Valor do reembolso não muda no Financeiro (vem da despesa aprovada).
CREATE OR REPLACE FUNCTION public.financial_entries_sync_expense()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.expense_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.amount <> OLD.amount THEN
    RAISE EXCEPTION 'Valor e funcionário vêm da despesa aprovada e não podem ser alterados aqui.';
  END IF;
  PERFORM set_config('app.expense_paying', 'on', true);
  UPDATE public.employee_expenses
     SET paid_at = CASE WHEN NEW.status = 'paid' THEN NEW.settled_at END
   WHERE id = NEW.expense_id AND paid_at IS DISTINCT FROM (CASE WHEN NEW.status = 'paid' THEN NEW.settled_at END);
  PERFORM set_config('app.expense_paying', '', true);
  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 3. Triggers
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_expenses_updated_at BEFORE UPDATE ON public.employee_expenses
  FOR EACH ROW EXECUTE FUNCTION public.set_updated_at();
CREATE TRIGGER trg_expenses_guard BEFORE INSERT OR UPDATE ON public.employee_expenses
  FOR EACH ROW EXECUTE FUNCTION public.employee_expenses_guard();
CREATE TRIGGER trg_audit_expenses AFTER INSERT OR UPDATE OR DELETE ON public.employee_expenses
  FOR EACH ROW EXECUTE FUNCTION public.audit_table_changes();
CREATE TRIGGER trg_fin_entries_sync_expense BEFORE UPDATE ON public.financial_entries
  FOR EACH ROW EXECUTE FUNCTION public.financial_entries_sync_expense();

-- ----------------------------------------------------------------------------
-- 4. Row Level Security
-- Funcionário vê e mexe só nas próprias (pendentes); quem aprova vê todas da empresa.
-- ----------------------------------------------------------------------------
ALTER TABLE public.employee_expenses ENABLE ROW LEVEL SECURITY;

CREATE POLICY expenses_select ON public.employee_expenses FOR SELECT TO authenticated
  USING (
    (user_id = auth.uid() AND public.has_company_permission(company_id, 'expenses', 'read'))
    OR public.has_company_permission(company_id, 'expenses', 'approve')
  );
CREATE POLICY expenses_insert ON public.employee_expenses FOR INSERT TO authenticated
  WITH CHECK (user_id = auth.uid() AND public.has_company_permission(company_id, 'expenses', 'create'));
CREATE POLICY expenses_update ON public.employee_expenses FOR UPDATE TO authenticated
  USING (user_id = auth.uid() AND status = 'pending' AND public.has_company_permission(company_id, 'expenses', 'update'))
  WITH CHECK (user_id = auth.uid());
CREATE POLICY expenses_delete ON public.employee_expenses FOR DELETE TO authenticated
  USING (user_id = auth.uid() AND status = 'pending' AND public.has_company_permission(company_id, 'expenses', 'delete'));

GRANT EXECUTE ON FUNCTION public.approve_employee_expense(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.reject_employee_expense(uuid, text) TO authenticated;
