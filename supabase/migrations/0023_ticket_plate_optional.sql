-- Placa deixa de ser digitada no checklist (a foto da placa já é obrigatória): aceita vazio.
ALTER TABLE public.service_tickets DROP CONSTRAINT IF EXISTS service_tickets_vehicle_plate_check;
ALTER TABLE public.service_tickets ALTER COLUMN vehicle_plate SET DEFAULT '';
ALTER TABLE public.service_tickets ADD CONSTRAINT service_tickets_vehicle_plate_check
  CHECK (vehicle_plate = '' OR vehicle_plate ~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$');
