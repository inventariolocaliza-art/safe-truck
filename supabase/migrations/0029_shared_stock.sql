-- Estoque compartilhado: a empresa com stock_company_id usa o estoque daquela empresa (Safe usa o da Eleva).
ALTER TABLE public.companies ADD COLUMN IF NOT EXISTS stock_company_id uuid REFERENCES public.companies(id);

CREATE OR REPLACE FUNCTION public.stock_owner(p_company_id uuid)
RETURNS uuid LANGUAGE sql STABLE SET search_path = public
AS $$ SELECT coalesce(stock_company_id, id) FROM public.companies WHERE id = p_company_id $$;

-- Safe Truck (62.009.538/0001-14) passa a usar o estoque da Eleva Truck (68.819.635/0001-59).
UPDATE public.companies s SET stock_company_id = e.id
  FROM public.companies e
 WHERE regexp_replace(s.cnpj, '\D', '', 'g') = '62009538000114'
   AND regexp_replace(e.cnpj, '\D', '', 'g') = '68819635000159';

-- Compras da Safe usam produtos e lançam a entrada no estoque compartilhado.
CREATE OR REPLACE FUNCTION public.purchase_items_guard()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_purchase public.purchases%ROWTYPE;
BEGIN
  SELECT * INTO v_purchase FROM public.purchases WHERE id = COALESCE(NEW.purchase_id, OLD.purchase_id);
  IF NOT FOUND AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF v_purchase.status <> 'draft' AND coalesce(current_setting('app.purchase_receiving', true), '') <> 'on' THEN
    RAISE EXCEPTION 'Os itens só podem ser alterados com a compra em rascunho.';
  END IF;

  IF TG_OP <> 'DELETE' THEN
    IF NEW.company_id <> v_purchase.company_id THEN
      RAISE EXCEPTION 'Item e compra devem pertencer à mesma empresa.';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM public.stock_products sp WHERE sp.id = NEW.product_id AND sp.company_id = public.stock_owner(v_purchase.company_id)
    ) THEN
      RAISE EXCEPTION 'O item deve ser um produto do estoque da empresa.';
    END IF;
    RETURN NEW;
  END IF;
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.receive_purchase(p_purchase_id uuid, p_lines jsonb, p_note text DEFAULT '')
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_purchase public.purchases%ROWTYPE;
  v_item public.purchase_items%ROWTYPE;
  v_qty numeric;
  v_any boolean := false;
  v_details jsonb := '[]'::jsonb;
  v_status text;
BEGIN
  SELECT * INTO v_purchase FROM public.purchases WHERE id = p_purchase_id FOR UPDATE;
  IF NOT FOUND OR NOT public.has_company_permission(v_purchase.company_id, 'purchases', 'update') THEN
    RAISE EXCEPTION 'Compra não encontrada ou sem permissão para conferir recebimentos.';
  END IF;
  IF v_purchase.status NOT IN ('approved', 'partial') THEN
    RAISE EXCEPTION 'Só é possível receber compras aprovadas.';
  END IF;

  PERFORM set_config('app.purchase_receiving', 'on', true);

  FOR v_item IN SELECT * FROM public.purchase_items WHERE purchase_id = p_purchase_id ORDER BY position FOR UPDATE LOOP
    SELECT coalesce((l->>'quantity')::numeric, 0) INTO v_qty
      FROM jsonb_array_elements(p_lines) l WHERE (l->>'item_id')::uuid = v_item.id;
    v_qty := coalesce(v_qty, 0);
    IF v_qty < 0 OR v_qty > v_item.quantity - v_item.received_qty THEN
      RAISE EXCEPTION 'Quantidade conferida inválida para o item %.', v_item.id;
    END IF;
    CONTINUE WHEN v_qty = 0;
    v_any := true;

    UPDATE public.purchase_items SET received_qty = received_qty + v_qty WHERE id = v_item.id;

    INSERT INTO public.stock_movements (company_id, product_id, type, origin, reference, input_quantity, reason)
    VALUES (public.stock_owner(v_purchase.company_id), v_item.product_id, 'in', 'purchase', v_purchase.number, v_qty,
            concat_ws(' · ', 'Recebimento da compra ' || v_purchase.number, nullif(trim(p_note), '')));

    v_details := v_details || to_jsonb(format('%s: entrada de %s no estoque',
      (SELECT name FROM public.stock_products WHERE id = v_item.product_id), v_qty));
  END LOOP;

  IF NOT v_any THEN
    RAISE EXCEPTION 'Informe a quantidade conferida de pelo menos um item.';
  END IF;

  v_status := CASE WHEN EXISTS (
    SELECT 1 FROM public.purchase_items WHERE purchase_id = p_purchase_id AND received_qty < quantity
  ) THEN 'partial' ELSE 'received' END;
  UPDATE public.purchases SET status = v_status WHERE id = p_purchase_id;

  IF coalesce(trim(p_note), '') <> '' THEN v_details := v_details || to_jsonb('Obs.: ' || trim(p_note)); END IF;
  INSERT INTO public.purchase_events (purchase_id, company_id, action, summary, details)
  VALUES (p_purchase_id, v_purchase.company_id, 'received',
          CASE v_status WHEN 'received' THEN 'Recebimento conferido — compra concluída' ELSE 'Recebimento parcial conferido' END,
          v_details);
  RETURN v_status;
END;
$$;

NOTIFY pgrst, 'reload schema';
