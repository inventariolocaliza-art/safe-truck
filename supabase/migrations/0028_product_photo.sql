-- Foto do produto do estoque: caminho no bucket "receipts" (<company_id>/products/<arquivo>.jpg).
ALTER TABLE public.stock_products ADD COLUMN IF NOT EXISTS photo_path text;

NOTIFY pgrst, 'reload schema';
