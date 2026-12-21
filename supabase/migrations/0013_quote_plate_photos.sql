-- ============================================================================
-- ELEVA TRUCK & SAFE TRUCK ERP — Migration 0013:
-- Orçamento passa a ser gravado no banco pelo app e pela web (antes ficava no aparelho).
-- Placa do veículo, fotos (caminhos no bucket "receipts") e a marca de importação
-- dos orçamentos que estavam salvos só no aparelho.
-- Espelha src/modules/quotes (types.ts: plate, photos; quotesDb.ts).
-- No projeto compartilhado aplicar com public. → safetruck. (ver memória do projeto).
-- ============================================================================

ALTER TABLE public.quotes
  ADD COLUMN IF NOT EXISTS plate text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS photo_paths text[] NOT NULL DEFAULT '{}',
  -- id do orçamento no aparelho de onde foi importado (evita importar duas vezes).
  ADD COLUMN IF NOT EXISTS imported_from text;

ALTER TABLE public.quotes DROP CONSTRAINT IF EXISTS ck_quotes_plate;
ALTER TABLE public.quotes ADD CONSTRAINT ck_quotes_plate
  CHECK (plate = '' OR plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$');

ALTER TABLE public.quotes DROP CONSTRAINT IF EXISTS ck_quotes_photos;
ALTER TABLE public.quotes ADD CONSTRAINT ck_quotes_photos
  CHECK (cardinality(photo_paths) <= 8);

CREATE UNIQUE INDEX IF NOT EXISTS uq_quotes_imported_from
  ON public.quotes (company_id, imported_from) WHERE imported_from IS NOT NULL;

-- Fotos só na pasta do próprio orçamento: <company_id>/quotes/<quote_id>/arquivo.jpg
CREATE OR REPLACE FUNCTION public.quotes_check_photo_paths()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM unnest(NEW.photo_paths) p
     WHERE p NOT LIKE NEW.company_id::text || '/quotes/' || NEW.id::text || '/%'
  ) THEN
    RAISE EXCEPTION 'Foto fora da pasta do orçamento.';
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_quotes_photo_paths ON public.quotes;
CREATE TRIGGER trg_quotes_photo_paths
  BEFORE INSERT OR UPDATE OF photo_paths ON public.quotes
  FOR EACH ROW EXECUTE FUNCTION public.quotes_check_photo_paths();
