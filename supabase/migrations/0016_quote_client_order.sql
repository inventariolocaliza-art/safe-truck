-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0016:
-- Número do pedido de compra do cliente no orçamento (ex.: pedido Localiza importado do PDF).
-- Espelha src/modules/quotes (types.ts: clientOrder; localizaOrder.ts).
-- No projeto compartilhado aplicar com public. → safetruck. (ver memória do projeto).
-- ============================================================================

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS client_order text NOT NULL DEFAULT '';

-- Evita importar o mesmo pedido duas vezes na mesma empresa.
CREATE UNIQUE INDEX IF NOT EXISTS uq_quotes_client_order
  ON public.quotes (company_id, client_order) WHERE client_order <> '';

-- Com pedido de compra do cliente (client_order), o rascunho pode ser aprovado direto, sem enviar ao cliente.
-- Espelha canTransition em src/modules/quotes/types.ts. Resto igual à 0006.
CREATE OR REPLACE FUNCTION public.quotes_guard_update()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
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
      WHEN 'draft' THEN CASE WHEN NEW.client_order <> '' THEN ARRAY['sent', 'cancelled', 'approved'] ELSE ARRAY['sent', 'cancelled'] END
      WHEN 'sent' THEN ARRAY['approved', 'rejected', 'draft', 'cancelled']
      WHEN 'rejected' THEN ARRAY['draft']
      ELSE ARRAY[]::text[]
    END;
    IF NOT NEW.status = ANY (v_allowed) THEN
      RAISE EXCEPTION 'Transição de status inválida: % -> %', OLD.status, NEW.status;
    END IF;
    IF NEW.status IN ('approved', 'rejected') AND NOT v_client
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
  ELSIF NOT public.has_company_permission(NEW.company_id, 'quotes', 'update') THEN
    RAISE EXCEPTION 'Sem permissão para editar orçamentos.';
  END IF;

  RETURN NEW;
END;
$$;
