-- ============================================================================
-- SAFE TRUCK ERP — Migration 0012: Configuração fiscal por empresa (NF-e / NFS-e)
-- Dados fiscais em company_settings e certificado A1 numa tabela trancada:
-- o .pfx e a senha ficam criptografados (AES-GCM, chave FISCAL_CERT_KEY só nas funções do servidor)
-- e nenhum usuário lê essas colunas; a tela só vê titular, CNPJ e validade.
-- ============================================================================

ALTER TABLE public.company_settings
  ADD COLUMN IF NOT EXISTS tax_regime text CHECK (tax_regime IN ('mei', 'simples_nacional', 'normal')),
  ADD COLUMN IF NOT EXISTS city_ibge_code text CHECK (city_ibge_code ~ '^\d{7}$'),
  -- NFS-e padrão nacional: código de tributação com 6 dígitos (nacional) ou 9 (nacional + municipal)
  ADD COLUMN IF NOT EXISTS nfse_service_code text CHECK (nfse_service_code ~ '^(\d{6}|\d{9})$'),
  ADD COLUMN IF NOT EXISTS nfse_iss_rate numeric(5, 2) CHECK (nfse_iss_rate BETWEEN 0 AND 100),
  -- ME/EPP do Simples: percentual de tributos do DAS que sai na nota
  ADD COLUMN IF NOT EXISTS nfse_simples_rate numeric(5, 2) CHECK (nfse_simples_rate BETWEEN 0 AND 100),
  ADD COLUMN IF NOT EXISTS nfse_series integer NOT NULL DEFAULT 1 CHECK (nfse_series > 0),
  ADD COLUMN IF NOT EXISTS nfse_next_number integer NOT NULL DEFAULT 1 CHECK (nfse_next_number > 0),
  ADD COLUMN IF NOT EXISTS nfse_note_text text,
  ADD COLUMN IF NOT EXISTS nfe_series integer NOT NULL DEFAULT 1 CHECK (nfe_series > 0),
  ADD COLUMN IF NOT EXISTS nfe_next_number integer NOT NULL DEFAULT 1 CHECK (nfe_next_number > 0);

CREATE TABLE IF NOT EXISTS public.company_fiscal_certificates (
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  subject_name text NOT NULL,
  cert_cnpj text,
  valid_from timestamptz NOT NULL,
  valid_until timestamptz NOT NULL,
  pfx_encrypted text NOT NULL,
  password_encrypted text NOT NULL,
  uploaded_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.company_fiscal_certificates ENABLE ROW LEVEL SECURITY;

-- só leitura dos dados públicos do certificado; gravação apenas pela função fiscal-certificate (service_role)
REVOKE ALL ON public.company_fiscal_certificates FROM anon, authenticated;
GRANT SELECT (company_id, subject_name, cert_cnpj, valid_from, valid_until, uploaded_at)
  ON public.company_fiscal_certificates TO authenticated;

CREATE POLICY company_fiscal_certificates_select ON public.company_fiscal_certificates
  FOR SELECT TO authenticated
  USING (public.has_company_permission(company_id, 'settings', 'read'));

NOTIFY pgrst, 'reload schema';
