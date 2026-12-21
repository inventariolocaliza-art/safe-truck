-- Apagar orçamento/OS ligado a atendimento: o FK (ON DELETE SET NULL) limpa o vínculo no atendimento,
-- e a trava de etapas recusava. Libera a trava só dentro destas exclusões.
CREATE OR REPLACE FUNCTION public.delete_quote(p_quote_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'ricardoluz@lynustech.com.br' THEN
    RAISE EXCEPTION 'Sem permissão para apagar orçamentos.';
  END IF;
  PERFORM set_config('app.ticket_flow', 'on', true);
  DELETE FROM public.quotes WHERE id = p_quote_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Orçamento não encontrado.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.delete_purchase_order(p_order_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
BEGIN
  IF lower(coalesce(auth.jwt() ->> 'email', '')) <> 'ricardoluz@lynustech.com.br' THEN
    RAISE EXCEPTION 'Sem permissão para apagar OS.';
  END IF;
  PERFORM set_config('app.ticket_flow', 'on', true);
  DELETE FROM public.purchase_orders WHERE id = p_order_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'OS não encontrada.'; END IF;
END;
$$;
