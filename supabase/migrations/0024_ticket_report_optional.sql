-- Condições gerais, avarias e relato saíram do checklist: relato deixa de ser obrigatório.
ALTER TABLE public.service_tickets DROP CONSTRAINT IF EXISTS service_tickets_customer_report_check;
ALTER TABLE public.service_tickets ALTER COLUMN customer_report SET DEFAULT '';
