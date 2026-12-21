// Cliente da API do C6 Bank (mTLS + OAuth client_credentials) e do Supabase, só no servidor.
// Variáveis na Vercel: C6_ENV (sandbox|production), C6_CLIENT_ID, C6_CLIENT_SECRET, C6_CERT, C6_KEY
// (conteúdo PEM ou base64), C6_COMPANY_ID (empresa dona da conta C6), C6_PIX_KEY (opcional, chave EVP),
// C6_WEBHOOK_TOKEN (segredo da URL do webhook) e SUPABASE_SERVICE_ROLE_KEY.
import https from 'node:https';

const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`Integração C6 não configurada: falta ${k} nas variáveis da Vercel.`);
  return v;
};
export const pem = (v) => (v.includes('-----BEGIN') ? v.replace(/\\n/g, '\n') : Buffer.from(v, 'base64').toString('utf8'));

export const c6Host = () => (process.env.C6_ENV === 'production' ? 'baas-api.c6bank.info' : 'baas-api-sandbox.c6bank.info');
// Carteira de cobrança: 15 em produção, 21 no sandbox (documentação do C6).
export const c6Carteira = () => (process.env.C6_ENV === 'production' ? '15' : '21');

function request(method, path, { headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request(
      { host: c6Host(), path, method, cert: pem(env('C6_CERT')), key: pem(env('C6_KEY')), headers, timeout: 25000 },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }));
      },
    );
    req.on('timeout', () => req.destroy(new Error('O C6 Bank não respondeu a tempo.')));
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

// Token vale 10 min; reaproveitado enquanto a instância da função estiver viva.
let cached = { token: '', until: 0 };
async function token() {
  if (cached.token && Date.now() < cached.until) return cached.token;
  const body = new URLSearchParams({ client_id: env('C6_CLIENT_ID'), client_secret: env('C6_CLIENT_SECRET'), grant_type: 'client_credentials' }).toString();
  const res = await request('POST', '/v1/auth/', { headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) }, body });
  if (res.status !== 200) throw new Error(`C6 Bank recusou a autenticação (${res.status}). Confira client id, secret e certificado.`);
  const j = JSON.parse(res.body.toString('utf8'));
  cached = { token: j.access_token, until: Date.now() + (Number(j.expires_in || 600) - 60) * 1000 };
  return cached.token;
}

/** Chamada autenticada ao C6. Devolve { status, json, body }. */
export async function c6(method, path, payload) {
  const body = payload === undefined ? undefined : JSON.stringify(payload);
  const res = await request(method, path, {
    headers: {
      Authorization: `Bearer ${await token()}`,
      'partner-software-name': 'Safe Truck ERP',
      'partner-software-version': '1.0.0',
      ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}),
    },
    body,
  });
  let json = null;
  try {
    json = JSON.parse(res.body.toString('utf8'));
  } catch {
    // PDF ou corpo vazio.
  }
  return { status: res.status, json, body: res.body };
}

export const c6Error = (r) => {
  const j = r.json ?? {};
  const msg = j.message || j.detail || j.title || (Array.isArray(j.errors) ? j.errors.map((e) => e.message || e.detail).join('; ') : '');
  return `C6 Bank: ${msg || `erro ${r.status}`}`;
};

/** RPC no schema safetruck, como o usuário (jwt) ou como servidor (service role). */
export async function rpc(fn, args, jwt) {
  const url = env('VITE_SUPABASE_URL');
  const anon = env('VITE_SUPABASE_ANON_KEY');
  const key = jwt ? anon : env('SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${jwt || key}`, 'Content-Profile': 'safetruck', 'Content-Type': 'application/json' },
    body: JSON.stringify(args),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.message || `Erro no banco (${res.status}).`);
  return data;
}

export const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

/** Grava no banco o boleto devolvido pelo C6 (emissão ou consulta). */
export async function storeSlip(externalId, slip) {
  const bs = slip.payment_method?.bank_slip ?? {};
  await rpc('ticket_c6_store', {
    p_external_id: externalId,
    p_c6_id: slip.id ?? null,
    p_our_number: bs.our_number ?? bs.number ?? externalId,
    p_line: bs.digitable_line ?? null,
    p_pix: slip.payment_method?.pix?.qr_code ?? null,
    p_due: slip.due_date,
  });
}
