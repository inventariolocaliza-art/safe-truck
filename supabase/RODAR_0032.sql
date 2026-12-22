-- Tipo de manutenção no checklist de entrada. Preventiva dispensa as fotos da entrada e a inspeção:
-- registra só as avarias, se houver. Atendimentos existentes ficam como corretiva.
ALTER TABLE safetruck.service_tickets ADD COLUMN IF NOT EXISTS service_type text NOT NULL DEFAULT 'corrective'
  CHECK (service_type IN ('corrective', 'preventive'));

CREATE OR REPLACE FUNCTION safetruck.service_tickets_entry_check()
RETURNS trigger LANGUAGE plpgsql SET search_path = safetruck
AS $$
DECLARE
  k text;
  missing text[] := '{}';
BEGIN
  IF length(trim(NEW.damages)) > 0 AND cardinality(NEW.photo_paths) = 0 THEN
    RAISE EXCEPTION 'Avarias descritas: anexe as fotos das avarias.';
  END IF;
  IF NEW.service_type = 'preventive' THEN RETURN NEW; END IF;

  FOREACH k IN ARRAY ARRAY['placa', 'odometro', 'horimetro', 'frente', 'lado_esquerdo', 'lado_direito', 'traseira'] LOOP
    IF coalesce(trim(NEW.entry_photos ->> k), '') = '' THEN missing := missing || k; END IF;
  END LOOP;
  IF cardinality(missing) > 0 THEN
    RAISE EXCEPTION 'Fotos obrigatórias do checklist faltando: %.', array_to_string(missing, ', ');
  END IF;
  IF jsonb_typeof(NEW.inspection) <> 'array' OR jsonb_array_length(NEW.inspection) = 0 THEN
    RAISE EXCEPTION 'Preencha a inspeção de entrada.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM jsonb_array_elements(NEW.inspection) e
    WHERE coalesce(e ->> 'result', '') NOT IN ('conforme', 'nao_conforme') OR coalesce(trim(e ->> 'activity'), '') = ''
  ) THEN
    RAISE EXCEPTION 'Marque Conforme ou Não conforme em todos os itens da inspeção.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_service_tickets_entry_check ON safetruck.service_tickets;
CREATE TRIGGER trg_service_tickets_entry_check
  BEFORE INSERT OR UPDATE OF service_type, entry_photos, inspection, photo_paths, damages ON safetruck.service_tickets
  FOR EACH ROW EXECUTE FUNCTION safetruck.service_tickets_entry_check();

NOTIFY pgrst, 'reload schema';
