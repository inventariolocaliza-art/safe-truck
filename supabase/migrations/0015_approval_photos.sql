-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0015:
-- Link de aprovação mostra as fotos do orçamento ao cliente (anon).
-- Espelha src/modules/quotes/services/quotesService.ts (getByApprovalToken → photos).
-- No projeto compartilhado aplicar com public. → safetruck. (ver memória do projeto).
-- ============================================================================

-- Foto liberada só enquanto o link do orçamento está aberto (enviado, não usado, no prazo).
CREATE OR REPLACE FUNCTION public.is_quote_approval_photo(p_name text)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.quotes q
     WHERE p_name = ANY (q.photo_paths)
       AND q.approval_token IS NOT NULL
       AND q.approval_used_at IS NULL
       AND q.status = 'sent'
       AND q.approval_expires_at > now()
  );
$$;

REVOKE ALL ON FUNCTION public.is_quote_approval_photo(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_quote_approval_photo(text) TO anon, authenticated;

-- Nome com prefixo: storage.objects é compartilhado com o outro sistema do projeto.
DROP POLICY IF EXISTS safetruck_quote_approval_photos ON storage.objects;
CREATE POLICY safetruck_quote_approval_photos ON storage.objects
  FOR SELECT TO anon
  USING (bucket_id = 'receipts' AND public.is_quote_approval_photo(name));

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
      'photos', to_jsonb(v_quote.photo_paths),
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
