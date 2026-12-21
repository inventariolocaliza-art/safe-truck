// Prévia do link de aprovação no WhatsApp/redes: a página é um SPA, então o servidor injeta
// título, descrição e imagem da proposta no index.html antes de entregar.
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const brl = (n) => Number(n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const dateBR = (iso) => (iso ? iso.split('-').reverse().join('/') : '');

async function loadProposal(token) {
  const url = process.env.VITE_SUPABASE_URL;
  const key = process.env.VITE_SUPABASE_ANON_KEY;
  if (!url || !key || !/^[0-9a-f-]{36}$/i.test(token)) return null;
  const res = await fetch(`${url}/rest/v1/rpc/get_quote_for_approval`, {
    method: 'POST',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Profile': 'safetruck', 'Content-Type': 'application/json' },
    body: JSON.stringify({ p_token: token }),
  });
  return res.ok ? res.json() : null;
}

export async function GET(request) {
  const origin = new URL(request.url).origin;
  const token = new URL(request.url).searchParams.get('token') ?? '';
  let html = await (await fetch(`${origin}/index.html`)).text();
  try {
    const d = await loadProposal(token);
    if (d) {
      const company = d.company?.trade_name ?? 'Proposta comercial';
      const q = d.quote;
      const title = q ? `Proposta ${q.number} — ${company}` : `Proposta — ${company}`;
      const description = q
        ? `${q.title} · Para ${q.customer_name} · Total ${brl(q.totals?.total)} · Válida até ${dateBR(q.valid_until)}. Toque para ver e aprovar.`
        : 'Esta proposta já foi respondida ou não está mais disponível.';
      const logoPath = d.company?.logo_url || `/${/safe/i.test(company) ? 'logo-safe-truck.jpg' : 'logo-eleva-truck.jpg'}`;
      const logo = new URL(logoPath, origin).href;
      const tags = [
        `<meta name="description" content="${esc(description)}" />`,
        `<meta property="og:type" content="website" />`,
        `<meta property="og:title" content="${esc(title)}" />`,
        `<meta property="og:description" content="${esc(description)}" />`,
        `<meta property="og:image" content="${esc(logo)}" />`,
        `<meta property="og:url" content="${esc(`${origin}/aprovar/${token}`)}" />`,
      ].join('\n    ');
      html = html.replace(/<title>[^<]*<\/title>/, `<title>${esc(title)}</title>\n    ${tags}`);
    }
  } catch {
    // Sem prévia, a página continua abrindo normalmente.
  }
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=300' } });
}
