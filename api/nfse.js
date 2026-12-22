// NFS-e Nacional de uma nota do Faturamento: emitir, cancelar ou baixar o PDF (DANFSe).
// POST { action: 'issue' | 'cancel' | 'pdf', invoiceId, reason? } com o token do usuário logado.
// A nota e a permissão são conferidas com o token dele; o certificado A1 da empresa (criptografado no banco)
// e a gravação do resultado usam a service role. Variáveis na Vercel: FISCAL_CERT_KEY (a mesma da função
// fiscal-certificate do Supabase), SUPABASE_SERVICE_ROLE_KEY, VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.
import { ADN, SEFIN, buildCancel, buildDps, decrypt, gzipB64, mtls, readEvent, readIssue, readPfx, sign } from './_lib/nfse.js';

const json = (status, data) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const env = (k) => {
  const v = process.env[k];
  if (!v) throw new Error(`Emissão de NFS-e não configurada: falta ${k} nas variáveis da Vercel.`);
  return v;
};

/** PostgREST no schema safetruck, como o usuário (jwt) ou como servidor (service role). */
async function db(method, path, { jwt, body } = {}) {
  const key = jwt ? env('VITE_SUPABASE_ANON_KEY') : env('SUPABASE_SERVICE_ROLE_KEY');
  const res = await fetch(`${env('VITE_SUPABASE_URL')}/rest/v1/${path}`, {
    method,
    headers: {
      apikey: key, Authorization: `Bearer ${jwt || key}`, 'Content-Type': 'application/json',
      'Accept-Profile': 'safetruck', 'Content-Profile': 'safetruck', Prefer: 'return=representation',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : null;
  if (!res.ok) throw new Error(data?.message || `Erro no banco (${res.status}).`);
  return data;
}
const one = async (path, opts) => (await db('GET', path, opts))?.[0] ?? null;
const allowed = (jwt, companyId, action) =>
  db('POST', 'rpc/has_company_permission', { jwt, body: { p_company_id: companyId, p_module: 'billing', p_action: action } });

/** Certificado A1 da empresa, aberto (PEM). */
async function companyCert(companyId) {
  const row = await one(`company_fiscal_certificates?company_id=eq.${companyId}&select=pfx_encrypted,password_encrypted,valid_until`);
  if (!row) throw new Error('Esta empresa não tem certificado A1: envie em Configurações → Fiscal.');
  if (new Date(row.valid_until) < new Date()) throw new Error('O certificado A1 desta empresa venceu: envie um novo em Configurações → Fiscal.');
  const key = env('FISCAL_CERT_KEY');
  return readPfx(await decrypt(row.pfx_encrypted, key), await decrypt(row.password_encrypted, key));
}

async function issue(inv) {
  if (inv.source !== 'api' || inv.model !== 'nfse') return json(400, { error: 'Só NFS-e emitida pelo sistema passa por aqui.' });
  if (inv.status !== 'processing') return json(409, { error: 'Esta nota já foi processada.' });
  const finish = (patch) => db('PATCH', `invoices?id=eq.${inv.id}`, { body: patch });
  let out = null;

  try {
    const s = await one(`company_settings?company_id=eq.${inv.company_id}&select=fiscal_provider,fiscal_environment,tax_regime,city_ibge_code,nfse_service_code,nfse_iss_rate,nfse_simples_rate,nfse_note_text`);
    if (s?.fiscal_provider !== 'direct') throw new Error('Em Configurações → Fiscal, escolha "Pelo sistema, com o certificado A1" para emitir pelo sistema.');
    if (!s.city_ibge_code || !s.nfse_service_code || !s.tax_regime) throw new Error('Complete regime, código IBGE e código do serviço em Configurações → Fiscal.');
    const company = await one(`companies?id=eq.${inv.company_id}&select=cnpj`);
    const customer = await one(`customers?id=eq.${inv.customer_id}&select=name,document`);
    const cert = await companyCert(inv.company_id);
    const environment = s.fiscal_environment === 'production' ? 'production' : 'homologation';
    const dps = await db('POST', 'rpc/nfse_reserve_dps', { body: { p_company_id: inv.company_id } });

    const xml = sign(buildDps({
      environment: environment === 'production' ? 1 : 2,
      series: dps.series,
      number: dps.number,
      // E0008: dhEmi não pode passar do relógio da Sefin; 2 min de folga
      issuedAt: new Date(Date.now() - 2 * 60_000),
      competence: inv.issue_date,
      provider: {
        cnpj: company?.cnpj, ibge: s.city_ibge_code, regime: s.tax_regime, serviceCode: s.nfse_service_code,
        issRate: s.nfse_iss_rate == null ? null : Number(s.nfse_iss_rate),
        simplesRate: s.nfse_simples_rate == null ? null : Number(s.nfse_simples_rate),
      },
      customer: { document: customer?.document, name: customer?.name ?? inv.customer_name },
      description: [inv.description, s.nfse_note_text].filter(Boolean).join('\n'),
      amount: Number(inv.amount),
    }), 'infDPS', cert);

    const r = await mtls('POST', SEFIN[environment], cert, { dpsXmlGZipB64: gzipB64(xml) });
    out = readIssue(r.status, r.json);
    if (!out.ok) {
      await finish({ status: 'rejected', status_reason: out.error.slice(0, 1000), environment, dps_number: dps.number, series: String(dps.series) });
      return json(422, { error: `A Receita recusou a nota: ${out.error}` });
    }
    await finish({
      status: 'authorized', number: out.number, series: String(dps.series), access_key: out.accessKey,
      protocol: `DPS ${dps.number}`, environment, dps_number: dps.number,
    });
    return json(200, { ok: true, number: out.number, accessKey: out.accessKey, environment });
  } catch (err) {
    // falha antes ou durante o envio: a nota não fica presa "em processamento"
    const msg = err instanceof Error ? err.message : String(err);
    // autorizada na Receita e só a gravação falhou: não marcar como rejeitada
    if (out?.ok) return json(500, { error: `A Receita autorizou a NFS-e ${out.number} (chave ${out.accessKey}), mas o sistema não conseguiu gravar: ${msg}. Avise o suporte.` });
    await finish({ status: 'rejected', status_reason: msg.slice(0, 1000) }).catch(() => undefined);
    return json(400, { error: msg });
  }
}

async function cancel(inv, jwt, reason) {
  if (inv.source !== 'api' || inv.model !== 'nfse' || inv.status !== 'authorized' || !/^\d{50}$/.test(inv.access_key)) {
    return json(400, { error: 'Esta nota não é uma NFS-e autorizada pelo sistema.' });
  }
  // conferido antes de falar com a Receita: depois de cancelada lá, o banco recusaria registrar
  const paid = await one(`financial_entries?invoice_id=eq.${inv.id}&status=eq.paid&select=id`);
  if (paid) return json(400, { error: 'A conta a receber desta nota já foi baixada; estorne o recebimento antes.' });

  const company = await one(`companies?id=eq.${inv.company_id}&select=cnpj`);
  const cert = await companyCert(inv.company_id);
  const environment = inv.environment === 'production' ? 'production' : 'homologation';
  const send = async (sequential) => {
    const xml = sign(buildCancel({ environment: environment === 'production' ? 1 : 2, cnpj: company?.cnpj, accessKey: inv.access_key, reason, when: new Date(), sequential }), 'infPedReg', cert);
    const r = await mtls('POST', `${SEFIN[environment]}/${inv.access_key}/eventos`, cert, { pedidoRegistroEventoXmlGZipB64: gzipB64(xml) }, 25_000);
    return { ...readEvent(r.status, r.json), text: r.buf.toString('utf8') };
  };
  let r = await send(false);
  // revisão do leiaute 1.01 exige nPedRegEvento: repete no outro formato
  if (!r.ok && /nPedRegEvento/i.test(`${r.error} ${r.text}`)) r = await send(true);
  // E0840 = já existe cancelamento para esta nota na Receita
  if (!r.ok && !r.codes.includes('E0840')) return json(422, { error: `A Receita recusou o cancelamento: ${r.error}` });

  // como o usuário: o banco confere a permissão e cancela junto a conta a receber em aberto
  try {
    await db('PATCH', `invoices?id=eq.${inv.id}`, { jwt, body: { status: 'cancelled', status_reason: reason } });
  } catch (err) {
    return json(500, { error: `A Receita cancelou a nota, mas o sistema não conseguiu registrar: ${err instanceof Error ? err.message : err}. Avise o suporte.` });
  }
  return json(200, { ok: true });
}

async function pdf(inv) {
  if (!/^\d{50}$/.test(inv.access_key || '')) return json(404, { error: 'Esta nota não tem NFS-e emitida pelo sistema.' });
  const cert = await companyCert(inv.company_id);
  const url = `${ADN[inv.environment === 'production' ? 'production' : 'homologation']}/${inv.access_key}`;
  // o ADN cai com frequência: tenta de novo algumas vezes (cabe nos 60 s da função)
  let r = null;
  for (const wait of [0, 2_000, 4_000]) {
    if (wait) await new Promise((ok) => setTimeout(ok, wait));
    r = await mtls('GET', url, cert, undefined, 12_000).catch(() => null);
    if (r && r.status < 500) break;
  }
  if (!r || r.status !== 200 || !r.buf.subarray(0, 5).toString('latin1').startsWith('%PDF')) {
    return json(502, { error: `O PDF da Receita não está disponível agora. A nota é válida: tente de novo em alguns minutos ou consulte em www.nfse.gov.br/consultapublica com a chave ${inv.access_key}.` });
  }
  return new Response(r.buf, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="NFSe_${inv.number || inv.access_key}.pdf"` } });
}

export async function POST(request) {
  try {
    const jwt = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!jwt) return json(401, { error: 'Faça login novamente.' });
    const { action, invoiceId, reason } = await request.json();
    if (!['issue', 'cancel', 'pdf'].includes(action) || !/^[0-9a-f-]{36}$/i.test(invoiceId || '')) return json(400, { error: 'Pedido inválido.' });

    // lida com o token do usuário: se ele não enxerga a nota, não passa daqui
    const inv = await one(`invoices?id=eq.${invoiceId}&select=id,company_id,source,model,status,number,description,amount,issue_date,customer_id,customer_name,access_key,environment`, { jwt });
    if (!inv) return json(404, { error: 'Nota não encontrada ou sem permissão.' });
    const need = { issue: 'create', cancel: 'delete', pdf: 'read' }[action];
    if (!(await allowed(jwt, inv.company_id, need))) return json(403, { error: 'Sem permissão no Faturamento para esta ação.' });

    if (action === 'issue') return await issue(inv);
    if (action === 'cancel') return await cancel(inv, jwt, String(reason ?? '').replace(/\s+/g, ' ').trim());
    return await pdf(inv);
  } catch (err) {
    return json(400, { error: err instanceof Error ? err.message : 'Erro ao falar com a Receita.' });
  }
}
