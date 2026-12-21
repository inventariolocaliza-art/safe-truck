-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0018:
-- Exclusão definitiva de orçamento, restrita a um único usuário (qualquer status).
-- No projeto compartilhado aplicar com public. → safetruck. (ver memória do projeto).
-- ============================================================================

-- quotes não tem política de DELETE: só esta função apaga, e só para o e-mail abaixo.
-- Itens, histórico e respostas do cliente saem em cascata; compras ficam sem vínculo (SET NULL).
CREATE OR REPLACE FUNCTION public.delete_quote(p_quote_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_order text;
BEGIN
  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'ricardoluz@lynustech.com.br' THEN
    RAISE EXCEPTION 'Sem permissão para apagar orçamentos.';
  END IF;

  SELECT number INTO v_order FROM public.purchase_orders WHERE quote_id = p_quote_id LIMIT 1;
  IF FOUND THEN
    RAISE EXCEPTION 'Este orçamento gerou o pedido %. Apague o pedido antes.', v_order;
  END IF;

  DELETE FROM public.quotes WHERE id = p_quote_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orçamento não encontrado.';
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_quote(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_quote(uuid) TO authenticated;
