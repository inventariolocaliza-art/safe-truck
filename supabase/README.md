# Banco de Dados — SAFE TRUCK ERP (Supabase / PostgreSQL)

## Como aplicar as migrations no Supabase

### Opção 1: SQL Editor no Painel do Supabase (mais rápido)
1. Acesse o painel do seu projeto no Supabase e abra **SQL Editor**.
2. Execute os arquivos de `supabase/migrations/` em ordem numérica (começando por `0001_core_multitenant_rbac.sql`).
3. Em seguida, execute `supabase/seed.sql` para popular o catálogo de permissões e os perfis padrão (`admin`, `manager`, `commercial`, `purchasing`, `financial`, `fleet_manager`, `employee`).

### Opção 2: Supabase CLI
```bash
supabase link --project-ref <SEU_PROJECT_REF>
supabase db push
```

## Variáveis de Ambiente (.env)
Copie `.env.example` para `.env` na raiz do projeto e preencha:
- `VITE_SUPABASE_URL`
- `VITE_SUPABASE_ANON_KEY`

> Nunca exponha a chave `service_role` no frontend ou no repositório Git.

## Certificado A1 (emissão de NF-e / NFS-e)
O certificado de cada empresa é enviado em **Configurações → Fiscal** e passa pela Edge Function `fiscal-certificate`, que confere a senha, a validade e o CNPJ, e grava o arquivo criptografado (migração 0012).
```bash
supabase secrets set FISCAL_CERT_KEY=$(openssl rand -base64 32)   # guarde uma cópia: sem ela os certificados gravados não abrem
supabase functions deploy fiscal-certificate
```
