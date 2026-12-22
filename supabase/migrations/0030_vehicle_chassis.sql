-- Chassi do veículo no checklist do atendimento e no orçamento (opcional; 17 letras e números).
ALTER TABLE public.service_tickets ADD COLUMN IF NOT EXISTS vehicle_chassis text NOT NULL DEFAULT ''
  CHECK (vehicle_chassis = '' OR vehicle_chassis ~ '^[A-Z0-9]{17}$');
ALTER TABLE public.quotes ADD COLUMN IF NOT EXISTS chassis text NOT NULL DEFAULT ''
  CHECK (chassis = '' OR chassis ~ '^[A-Z0-9]{17}$');

NOTIFY pgrst, 'reload schema';
