-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0008:
-- Assinatura desenhada na aprovação do orçamento pelo cliente (além da foto do rosto).
-- Espelha src/modules/quotes (approval.ts, quotesService.respondByToken).
-- Respostas anteriores ficam sem assinatura; novas aprovações passam a exigi-la.
-- ============================================================================

ALTER TABLE public.quote_client_responses ADD COLUMN IF NOT EXISTS signature_png bytea;

-- A função ganha p_signature_base64: troca de assinatura = remover a antiga (senão vira sobrecarga).
DROP FUNCTION IF EXISTS public.respond_quote_approval(uuid, text, text, text, text, text, boolean, text);

CREATE OR REPLACE FUNCTION public.respond_quote_approval(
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
SET search_path = public
AS $$
DECLARE
  v_quote public.quotes%ROWTYPE;
  v_name text := regexp_replace(trim(COALESCE(p_signer_name, '')), '\s+', ' ', 'g');
  v_cpf text := regexp_replace(COALESCE(p_signer_cpf, ''), '\D', '', 'g');
  v_selfie bytea;
  v_signature bytea;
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

  INSERT INTO public.quote_client_responses (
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
                             'Foto do rosto e assinatura registradas')
      ELSE jsonb_build_array(trim(p_note)) END
  );
END;
$$;

REVOKE ALL ON FUNCTION public.respond_quote_approval(uuid, text, text, text, text, text, text, boolean, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.respond_quote_approval(uuid, text, text, text, text, text, text, boolean, text) TO anon, authenticated;

-- Novas aprovações exigem assinatura; NOT VALID não confere as antigas (sem ela), que não são alteradas.
ALTER TABLE public.quote_client_responses
  ADD CONSTRAINT ck_quote_client_responses_signature
  CHECK (decision <> 'approved' OR signature_png IS NOT NULL) NOT VALID;
