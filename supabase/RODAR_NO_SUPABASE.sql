-- Checklist de entrada: 7 fotos obrigatórias, fotos de avarias quando há avaria descrita,
-- e inspeção item a item (Conforme / Não conforme), todos os itens respondidos.
ALTER TABLE safetruck.service_tickets
  ADD COLUMN IF NOT EXISTS entry_photos jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS inspection jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Quilometragem e combustível saíram do checklist (agora vão por foto do odômetro).
ALTER TABLE safetruck.service_tickets ALTER COLUMN odometer DROP NOT NULL, ALTER COLUMN fuel_level DROP NOT NULL;

CREATE OR REPLACE FUNCTION safetruck.service_tickets_entry_check()
RETURNS trigger LANGUAGE plpgsql SET search_path = safetruck
AS $$
DECLARE
  k text;
  missing text[] := '{}';
BEGIN
  FOREACH k IN ARRAY ARRAY['placa', 'odometro', 'horimetro', 'frente', 'lado_esquerdo', 'lado_direito', 'traseira'] LOOP
    IF coalesce(trim(NEW.entry_photos ->> k), '') = '' THEN missing := missing || k; END IF;
  END LOOP;
  IF cardinality(missing) > 0 THEN
    RAISE EXCEPTION 'Fotos obrigatórias do checklist faltando: %.', array_to_string(missing, ', ');
  END IF;
  IF length(trim(NEW.damages)) > 0 AND cardinality(NEW.photo_paths) = 0 THEN
    RAISE EXCEPTION 'Avarias descritas: anexe as fotos das avarias.';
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
-- Só confere quando o checklist é criado ou editado; as ações do fluxo não mexem nessas colunas.
CREATE TRIGGER trg_service_tickets_entry_check
  BEFORE INSERT OR UPDATE OF entry_photos, inspection, photo_paths, damages ON safetruck.service_tickets
  FOR EACH ROW EXECUTE FUNCTION safetruck.service_tickets_entry_check();

NOTIFY pgrst, 'reload schema';
