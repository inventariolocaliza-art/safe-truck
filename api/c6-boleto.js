// Emitir, baixar PDF ou cancelar o boleto C6 de um atendimento. Quem chama precisa estar logado:
// a permissão é conferida no banco por ticket_c6_context com o token do próprio usuário.
import { c6, c6Carteira, c6Error, json, rpc, storeSlip } from './_lib/c6.js';

export async function POST(request) {
  try {
    const jwt = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
    if (!jwt) return json(401, { error: 'Faça login novamente.' });
    const { action, ticketId } = await request.json();
    if (!['issue', 'pdf', 'cancel'].includes(action) || !/^[0-9a-f-]{36}$/i.test(ticketId || '')) return json(400, { error: 'Pedido inválido.' });

    const ctx = await rpc('ticket_c6_context', { p_ticket_id: ticketId, p_action: action }, jwt);
    if (ctx.company_id !== process.env.C6_COMPANY_ID) return json(400, { error: 'A conta C6 não está configurada para esta empresa.' });
    const path = `/v2/bank_slips/${ctx.external_id}`;

    if (action === 'pdf') {
      const r = await c6('GET', `${path}/pdf`);
      if (r.status !== 200) return json(502, { error: c6Error(r) });
      return new Response(r.body, { headers: { 'Content-Type': 'application/pdf', 'Content-Disposition': `inline; filename="boleto-${ctx.number}.pdf"` } });
    }

    if (action === 'cancel') {
      const r = await c6('PUT', `${path}/cancel`);
      if (r.status !== 204 && r.status !== 200) return json(502, { error: c6Error(r) });
      await rpc('ticket_c6_cancelled', { p_external_id: ctx.external_id });
      return json(200, { ok: true });
    }

    const pixKey = process.env.C6_PIX_KEY;
    const r = await c6('POST', '/v2/bank_slips', {
      external_reference_id: ctx.external_id,
      amount: Number(ctx.amount),
      due_date: ctx.due_date,
      description: ctx.description,
      payer: ctx.payer,
      origin: 'ERP',
      payment_method: {
        bank_slip: { billing_scheme: c6Carteira() },
        ...(pixKey ? { pix: { type: 'EVP', key: pixKey } } : {}),
      },
    });
    if (r.status === 201 || r.status === 200) {
      await storeSlip(ctx.external_id, r.json);
      return json(200, { ok: true });
    }
    // Tentativa anterior pode ter emitido e só a resposta se perdeu: confere antes de dar erro.
    const again = await c6('GET', path);
    if (again.status === 200 && again.json?.status !== 'CANCELED') {
      await storeSlip(ctx.external_id, again.json);
      return json(200, { ok: true });
    }
    return json(502, { error: c6Error(r) });
  } catch (err) {
    return json(400, { error: err instanceof Error ? err.message : 'Erro ao falar com o C6 Bank.' });
  }
}
