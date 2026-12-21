// Supabase Edge Function: fiscal-certificate
// Recebe o certificado A1 (.pfx) e a senha de uma empresa, confere (senha, validade, CNPJ da empresa)
// e grava criptografado em company_fiscal_certificates. Exige settings:update na empresa.
// Secrets: FISCAL_CERT_KEY (32 bytes em base64: `openssl rand -base64 32`) e SUPABASE_SERVICE_ROLE_KEY.
// Deploy: supabase functions deploy fiscal-certificate
// Nunca registrar o .pfx, a senha nem a chave em log ou resposta.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import forge from 'npm:node-forge@1.3.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, 'Content-Type': 'application/json' } });

const digits = (s: string | null | undefined) => (s ?? '').replace(/\D/g, '');
const b64 = (bytes: Uint8Array) => {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

/** AES-256-GCM: "iv:cifra" em base64. A função de emissão abre com a mesma FISCAL_CERT_KEY. */
async function encrypt(plain: string, keyB64: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', unb64(keyB64), 'AES-GCM', false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(plain)));
  return `${b64(iv)}:${b64(cipher)}`;
}

/** Titular, CNPJ e validade do certificado; lança erro amigável se a senha ou o arquivo estiverem errados. */
function readCertificate(pfxBase64: string, password: string) {
  let p12: forge.pkcs12.Pkcs12Pfx;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.decode64(pfxBase64)), password);
  } catch {
    throw new Error('Não foi possível abrir o certificado: confira o arquivo .pfx e a senha.');
  }
  const key = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0]?.key;
  // o .pfx traz a cadeia (AC raiz/intermediária): o certificado da empresa é o que não é AC
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? [])
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => Boolean(c));
  const cert = certs.find((c) => !c.getExtension('basicConstraints')?.cA) ?? certs[0];
  if (!key || !cert) throw new Error('O arquivo .pfx não tem a chave privada ou o certificado.');

  const cn = String(cert.subject.getField('CN')?.value ?? '');
  // e-CNPJ ICP-Brasil: CN = "RAZAO SOCIAL:12345678000199"
  const cnpj = cn.match(/:(\d{14})$/)?.[1] ?? null;
  return { subjectName: cn.replace(/:\d{14}$/, ''), cnpj, validFrom: cert.validity.notBefore, validUntil: cert.validity.notAfter };
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return json({ error: 'Use POST.' }, 405);

  try {
    const authHeader = req.headers.get('Authorization');
    if (!authHeader) return json({ error: 'Token de autenticação ausente.' }, 401);

    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
    const certKey = Deno.env.get('FISCAL_CERT_KEY') ?? '';
    let keyBytes = 0;
    try { keyBytes = unb64(certKey).length; } catch { keyBytes = 0; }
    if (keyBytes !== 32) {
      return json({ error: 'Servidor sem a chave FISCAL_CERT_KEY configurada (32 bytes em base64).' }, 500);
    }

    const callerClient = createClient(supabaseUrl, anonKey, {
      db: { schema: 'safetruck' },
      global: { headers: { Authorization: authHeader } },
    });
    const { data: { user: caller } } = await callerClient.auth.getUser();
    if (!caller) return json({ error: 'Sessão inválida.' }, 401);

    const payload = (await req.json()) as { companyId?: string; pfxBase64?: string; password?: string };
    const pfxBase64 = (payload.pfxBase64 ?? '').replace(/\s+/g, '');
    // senha colada costuma vir com espaço ou quebra de linha no fim
    const password = (payload.password ?? '').trim();
    if (!payload.companyId || !pfxBase64 || !password) return json({ error: 'Envie o arquivo .pfx e a senha.' }, 400);
    if (pfxBase64.length > 300_000) return json({ error: 'Arquivo grande demais para um certificado A1.' }, 400);

    const { data: allowed } = await callerClient.rpc('has_company_permission', {
      p_company_id: payload.companyId,
      p_module: 'settings',
      p_action: 'update',
    });
    if (!allowed) return json({ error: 'Sem permissão para alterar a configuração fiscal desta empresa.' }, 403);

    let info: ReturnType<typeof readCertificate>;
    try {
      info = readCertificate(pfxBase64, password);
    } catch (e) {
      return json({ error: e instanceof Error ? e.message : 'Certificado inválido.' }, 400);
    }
    if (info.validUntil.getTime() < Date.now()) {
      return json({ error: `Este certificado venceu em ${info.validUntil.toLocaleDateString('pt-BR')}.` }, 400);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, { db: { schema: 'safetruck' } });
    const { data: company } = await admin.from('companies').select('cnpj').eq('id', payload.companyId).maybeSingle();
    if (!company) return json({ error: 'Empresa não encontrada.' }, 404);
    if (info.cnpj && info.cnpj !== digits(company.cnpj)) {
      return json({ error: `O certificado é do CNPJ ${info.cnpj}, diferente do CNPJ desta empresa.` }, 400);
    }

    const row = {
      company_id: payload.companyId,
      subject_name: info.subjectName,
      cert_cnpj: info.cnpj,
      valid_from: info.validFrom.toISOString(),
      valid_until: info.validUntil.toISOString(),
      pfx_encrypted: await encrypt(pfxBase64, certKey),
      password_encrypted: await encrypt(password, certKey),
      uploaded_by: caller.id,
      uploaded_at: new Date().toISOString(),
    };
    const { error } = await admin.from('company_fiscal_certificates').upsert(row);
    if (error) return json({ error: 'Não foi possível gravar o certificado.' }, 500);

    const publicInfo = {
      subject_name: row.subject_name,
      cert_cnpj: row.cert_cnpj,
      valid_from: row.valid_from,
      valid_until: row.valid_until,
      uploaded_at: row.uploaded_at,
    };
    // trilha de auditoria só com os dados públicos (nunca o arquivo ou a senha)
    await admin.from('audit_logs').insert({
      company_id: payload.companyId,
      user_id: caller.id,
      entity_type: 'company_fiscal_certificates',
      entity_id: payload.companyId,
      action: 'UPDATE',
      new_data: publicInfo,
    });

    return json({ certificate: { company_id: payload.companyId, ...publicInfo } });
  } catch (e) {
    console.error('fiscal-certificate:', e instanceof Error ? e.name : 'erro');
    return json({ error: 'Falha inesperada ao processar o certificado.' }, 500);
  }
});
