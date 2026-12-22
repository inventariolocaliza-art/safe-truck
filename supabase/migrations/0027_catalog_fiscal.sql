-- Dados fiscais da peça para a NF-e (NCM, CFOP, origem, CSOSN/CST e CEST). Vazios em serviço.
ALTER TABLE public.catalog_items
  ADD COLUMN IF NOT EXISTS ncm text CHECK (ncm ~ '^[0-9]{8}$'),
  ADD COLUMN IF NOT EXISTS cfop text CHECK (cfop ~ '^[0-9]{4}$'),
  ADD COLUMN IF NOT EXISTS origin text CHECK (origin ~ '^[0-8]$'),
  ADD COLUMN IF NOT EXISTS icms_code text CHECK (icms_code ~ '^[0-9]{2,3}$'),
  ADD COLUMN IF NOT EXISTS cest text CHECK (cest ~ '^[0-9]{7}$');

NOTIFY pgrst, 'reload schema';
