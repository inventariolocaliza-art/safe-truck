// Avisos do C6 Bank. O aviso não tem assinatura (documentação do C6), então serve só de gatilho:
// a situação real é sempre consultada no C6 antes de mexer no banco.
// GET ?setup=1&token=... cadastra este endereço no C6 (rodar uma vez, depois de configurar as variáveis).
import { c6, c6Error, json, rpc } from './_lib/c6.js';

const okToken = (url) => {
  const t = process.env.C6_WEBHOOK_TOKEN;
  return Boolean(t) && url.searchParams.get('token') === t;
};

export async function GET(request) {
  const url = new URL(request.url);
  if (!okToken(url) || url.searchParams.get('setup') !== '1') return json(404, { error: 'Não encontrado.' });
  try {
    const target = `${url.origin}/api/c6-webhook?token=${encodeURIComponent(process.env.C6_WEBHOOK_TOKEN)}`;
    const r = await c6('POST', '/v1/webhooks/', { url: target, service: 'BANK_SLIP_PIX' });
    if (r.status >= 300) return json(502, { error: c6Error(r) });
    return json(200, { ok: true, cadastrado: r.json?.url ? 'sim' : 'ok', service: 'BANK_SLIP_PIX' });
  } catch (err) {
    return json(400, { error: err instanceof Error ? err.message : 'Erro.' });
  }
}

export async function POST(request) {
  const url = new URL(request.url);
  if (!okToken(url)) return json(404, { error: 'Não encontrado.' });
  try {
    const note = await request.json();
    let info = note.information;
    if (typeof info === 'string') info = JSON.parse(info);
    const ext = info?.external_reference_id;
    if (!/^[A-Z0-9]{26}$/.test(ext || '')) return json(200, { ignored: true });

    const r = await c6('GET', `/v2/bank_slips/${ext}`);
    if (r.status !== 200) return json(502, { error: c6Error(r) });
    const slip = r.json;
    if (slip.status === 'PAID') {
      const paidOn = /^\d{4}-\d{2}-\d{2}$/.test(info?.payment_date || '') ? info.payment_date : null;
      await rpc('ticket_c6_paid', { p_external_id: ext, p_paid_on: paidOn, p_amount: Number(slip.amount) });
    } else if (slip.status === 'CANCELED') {
      await rpc('ticket_c6_cancelled', { p_external_id: ext });
    }
    return json(200, { ok: true });
  } catch (err) {
    // 5xx faz o C6 tentar de novo mais tarde.
    return json(500, { error: err instanceof Error ? err.message : 'Erro.' });
  }
}
