-- NFS-e Nacional emitida pelo sistema (api/nfse.js): chave de 50 dígitos, ambiente da nota e número do DPS.
ALTER TABLE public.invoices DROP CONSTRAINT IF EXISTS invoices_access_key_check;
ALTER TABLE public.invoices ADD CONSTRAINT invoices_access_key_check
  CHECK (access_key = '' OR access_key ~ '^[0-9]{44}$' OR access_key ~ '^[0-9]{50}$');
ALTER TABLE public.invoices
  ADD COLUMN IF NOT EXISTS environment text CHECK (environment IN ('homologation', 'production')),
  ADD COLUMN IF NOT EXISTS dps_number integer;

-- Reserva o próximo número de DPS da empresa (atômico: dois envios ao mesmo tempo não repetem número).
-- Só o servidor chama (service role), depois de conferir a permissão do usuário.
CREATE OR REPLACE FUNCTION public.nfse_reserve_dps(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE v_number integer; v_series integer;
BEGIN
  UPDATE public.company_settings SET nfse_next_number = nfse_next_number + 1
   WHERE company_id = p_company_id
  RETURNING nfse_next_number - 1, nfse_series INTO v_number, v_series;
  IF v_number IS NULL THEN RAISE EXCEPTION 'Configuração fiscal da empresa não encontrada.'; END IF;
  RETURN jsonb_build_object('number', v_number, 'series', v_series);
END;
$$;
REVOKE ALL ON FUNCTION public.nfse_reserve_dps(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nfse_reserve_dps(uuid) TO service_role;

NOTIFY pgrst, 'reload schema';
