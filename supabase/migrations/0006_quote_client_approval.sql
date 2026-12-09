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
ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS approval_token uuid UNIQUE,
  ADD COLUMN IF NOT EXISTS approval_expires_at timestamptz,
  ADD COLUMN IF NOT EXISTS approval_used_at timestamptz;

CREATE TABLE IF NOT EXISTS public.quote_client_responses (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  quote_id uuid NOT NULL REFERENCES public.quotes(id) ON DELETE CASCADE,
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE CASCADE,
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
CREATE INDEX IF NOT EXISTS idx_quote_client_responses_quote ON public.quote_client_responses (quote_id, created_at DESC);

ALTER TABLE public.quote_client_responses ENABLE ROW LEVEL SECURITY;
CREATE POLICY quote_client_responses_select ON public.quote_client_responses
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'quotes', 'read'));
-- Sem INSERT/UPDATE/DELETE: só a função respond_quote_approval grava, e a evidência não se altera.

-- ----------------------------------------------------------------------------
-- 2. Validação de CPF (mesma regra de approval.ts)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_valid_cpf(p_cpf text)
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
      WHEN 'draft' THEN ARRAY['sent', 'cancelled']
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


-- ----------------------------------------------------------------------------
-- 4. Funções
-- ----------------------------------------------------------------------------

-- Equipe: gera (ou reaproveita) o link de um orçamento aguardando o cliente.
CREATE OR REPLACE FUNCTION public.create_quote_approval_link(p_quote_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_token uuid;
  v_expires timestamptz;
BEGIN
  SELECT * INTO v_quote FROM public.quotes WHERE id = p_quote_id FOR UPDATE;
  IF NOT FOUND OR NOT public.has_company_permission(v_quote.company_id, 'quotes', 'update') THEN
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
  UPDATE public.quotes
     SET approval_token = v_token, approval_expires_at = v_expires, approval_used_at = NULL
   WHERE id = p_quote_id;
  PERFORM set_config('app.client_approval', 'off', true);
  INSERT INTO public.quote_events (quote_id, company_id, action, summary, details)
  VALUES (p_quote_id, v_quote.company_id, 'sent', 'Link de aprovação gerado',
          jsonb_build_array('Válido até ' || to_char(v_quote.valid_until, 'DD/MM/YYYY')));
  RETURN v_token;
END;
$$;

-- Cliente (anon): lê a proposta pelo token. Nunca devolve custo nem margem.
CREATE OR REPLACE FUNCTION public.get_quote_for_approval(p_token uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_state text;
BEGIN
  SELECT * INTO v_quote FROM public.quotes WHERE approval_token = p_token;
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
    'company', (SELECT jsonb_build_object('trade_name', c.trade_name, 'logo_url', c.logo_url) FROM public.companies c WHERE c.id = v_quote.company_id),
    'response', (
      SELECT jsonb_build_object('decision', r.decision, 'signer_name', r.signer_name, 'created_at', r.created_at)
        FROM public.quote_client_responses r WHERE r.quote_id = v_quote.id ORDER BY r.created_at DESC LIMIT 1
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
                   FROM public.quote_totals t WHERE t.quote_id = v_quote.id),
      'items', (SELECT COALESCE(jsonb_agg(jsonb_build_object(
                  'description', qi.description, 'unit', qi.unit, 'quantity', qi.quantity,
                  'unit_price', qi.unit_price, 'discount_pct', qi.discount_pct) ORDER BY qi.position), '[]'::jsonb)
                  FROM public.quote_items qi WHERE qi.quote_id = v_quote.id)
    ) END
  );
END;
$$;

-- Cliente (anon): aprova (nome, CPF, foto, consentimento) ou recusa (nome, motivo). Uso único.
CREATE OR REPLACE FUNCTION public.respond_quote_approval(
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
SET search_path = public
AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_name text := regexp_replace(trim(COALESCE(p_signer_name, '')), '\s+', ' ', 'g');
  v_cpf text := regexp_replace(COALESCE(p_signer_cpf, ''), '\D', '', 'g');
  v_selfie bytea;
BEGIN
  -- Trava: duas respostas simultâneas pelo mesmo link não passam.
  SELECT * INTO v_quote FROM public.quotes WHERE approval_token = p_token FOR UPDATE;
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
    IF NOT public.is_valid_cpf(v_cpf) THEN RAISE EXCEPTION 'CPF inválido.'; END IF;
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

  INSERT INTO public.quote_client_responses (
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
  UPDATE public.quotes
     SET status = p_decision,
         rejection_reason = CASE WHEN p_decision = 'rejected' THEN trim(p_note) END,
         approval_used_at = now()
   WHERE id = v_quote.id;
  PERFORM set_config('app.client_approval', 'off', true);

  INSERT INTO public.quote_events (quote_id, company_id, user_id, action, summary, details)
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

REVOKE ALL ON FUNCTION public.create_quote_approval_link(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.get_quote_for_approval(uuid) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.respond_quote_approval(uuid, text, text, text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_quote_approval_link(uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.get_quote_for_approval(uuid) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.respond_quote_approval(uuid, text, text, text, text, text, boolean, text) TO anon, authenticated;
