// NFS-e Padrão Nacional (Sefin Nacional), só no servidor. Portado do sistema Oliveira Locações, que já emite em produção.
// DPS leiaute 1.01, assinatura XMLDSig (RSA-SHA256, C14N 1.0), envio por mTLS com o certificado A1 da empresa.
// Referência: gov.br/nfse → NFSe-ESQUEMAS_XSD v1.01. Nunca registrar certificado, senha ou chave privada.
import https from 'node:https';
import { webcrypto } from 'node:crypto';
import { gunzipSync, gzipSync } from 'node:zlib';
import forge from 'node-forge';
import { SignedXml } from 'xml-crypto';

export const SEFIN = {
  homologation: 'https://sefin.producaorestrita.nfse.gov.br/SefinNacional/nfse',
  production: 'https://sefin.nfse.gov.br/SefinNacional/nfse',
};
/** DANFSe (PDF) fica no Ambiente de Dados Nacional. */
export const ADN = {
  homologation: 'https://adn.producaorestrita.nfse.gov.br/danfse',
  production: 'https://adn.nfse.gov.br/danfse',
};

const digits = (s) => String(s ?? '').replace(/\D/g, '');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const dec2 = (v) => Number(v).toFixed(2);

/* ---------- certificado guardado no banco (AES-256-GCM "iv:cifra", mesma chave da função fiscal-certificate) ---------- */

export async function decrypt(packed, keyB64) {
  const [iv, cipher] = String(packed).split(':').map((p) => Buffer.from(p, 'base64'));
  const key = await webcrypto.subtle.importKey('raw', Buffer.from(keyB64, 'base64'), 'AES-GCM', false, ['decrypt']);
  return Buffer.from(await webcrypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher)).toString('utf8');
}

/** Chave privada e certificado (PEM) de dentro do .pfx; o certificado da empresa é o que não é AC. */
export function readPfx(pfxBase64, password) {
  let p12;
  try {
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(forge.util.decode64(pfxBase64.replace(/\s+/g, ''))), password.trim());
  } catch {
    throw new Error('Não foi possível abrir o certificado A1 da empresa: envie de novo em Configurações → Fiscal.');
  }
  const key = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0]?.key;
  const certs = (p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag] ?? []).map((b) => b.cert).filter(Boolean);
  const cert = certs.find((c) => !c.getExtension('basicConstraints')?.cA) ?? certs[0];
  if (!key || !cert) throw new Error('O certificado .pfx não tem chave privada ou certificado.');
  return { keyPem: forge.pki.privateKeyToPem(key), certPem: forge.pki.certificateToPem(cert) };
}

/* ---------- DPS ---------- */

/** "DPS" + IBGE(7) + tipo de inscrição (2 = CNPJ) + CNPJ(14) + série(5) + número(15) */
export const dpsId = (ibge, cnpj, series, number) =>
  `DPS${ibge}2${digits(cnpj).padStart(14, '0')}${String(series).padStart(5, '0')}${String(number).padStart(15, '0')}`;

/** Horário de Brasília (UTC−3, sem horário de verão desde 2019) no formato do XSD. */
export function brasiliaDateTime(d) {
  const b = new Date(d.getTime() - 3 * 3600_000);
  return `${b.toISOString().slice(0, 19)}-03:00`;
}

const OP_SIMPLES = { normal: 1, mei: 2, simples_nacional: 3 };

/**
 * d = { environment: 1 prod | 2 homolog, series, number, issuedAt: Date, competence: 'YYYY-MM-DD',
 *       provider: { cnpj, ibge, regime, serviceCode, issRate, simplesRate }, customer: { document, name }, description, amount }
 */
export function buildDps(d) {
  const code = digits(d.provider.serviceCode);
  if (code.length !== 6 && code.length !== 9) throw new Error('Código do serviço precisa ter 6 ou 9 dígitos (ex.: 14.01.01): confira em Configurações → Fiscal.');
  const cTribNac = code.slice(0, 6);
  // a Sefin não aceita cTribMun "000" (E0315): nesse caso o campo opcional não vai
  const mun = code.slice(6);
  const cTribMun = code.length === 9 && mun !== '000' ? `<cTribMun>${mun}</cTribMun>` : '';
  const doc = digits(d.customer.document);
  if (doc.length !== 11 && doc.length !== 14) throw new Error('Cliente sem CPF ou CNPJ: complete o cadastro antes de emitir a nota.');

  const op = OP_SIMPLES[d.provider.regime];
  if (!op) throw new Error('Informe o regime tributário em Configurações → Fiscal.');
  const regTrib = `<regTrib><opSimpNac>${op}</opSimpNac>${op === 3 ? '<regApTribSN>1</regApTribSN>' : ''}<regEspTrib>0</regEspTrib></regTrib>`;
  // ISS não retido: no Simples/MEI o ISS vai no DAS e a Sefin proíbe a alíquota (E0625); só o regime normal informa
  if (op === 1 && d.provider.issRate == null) throw new Error('Informe a alíquota do ISS em Configurações → Fiscal.');
  const pAliq = op === 1 ? `<pAliq>${dec2(d.provider.issRate)}</pAliq>` : '';
  // ME/EPP não pode usar indTotTrib (E0712): informa o percentual de tributos do Simples; MEI não pode pTotTribSN (E0710)
  if (op === 3 && d.provider.simplesRate == null) throw new Error('Informe os tributos do Simples na nota (%) em Configurações → Fiscal.');
  const totTrib = op === 3 ? `<pTotTribSN>${dec2(d.provider.simplesRate)}</pTotTribSN>` : '<indTotTrib>0</indTotTrib>';
  // E0015: dCompet não pode ser posterior à dhEmi
  const today = brasiliaDateTime(d.issuedAt).slice(0, 10);
  const dCompet = d.competence > today ? today : d.competence;
  const docTag = doc.length === 14 ? 'CNPJ' : 'CPF';

  return (
    `<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">` +
    `<infDPS Id="${dpsId(d.provider.ibge, d.provider.cnpj, d.series, d.number)}">` +
    `<tpAmb>${d.environment}</tpAmb><dhEmi>${brasiliaDateTime(d.issuedAt)}</dhEmi><verAplic>ElevaTruckERP-1.0</verAplic>` +
    `<serie>${d.series}</serie><nDPS>${d.number}</nDPS><dCompet>${dCompet}</dCompet>` +
    // finNFSe (0 = regular): exigido pelo XSD da homologação; o de produção ainda não tem o campo
    `<tpEmit>1</tpEmit>${d.environment === 2 ? '<finNFSe>0</finNFSe>' : ''}<cLocEmi>${d.provider.ibge}</cLocEmi>` +
    `<prest><CNPJ>${digits(d.provider.cnpj)}</CNPJ>${regTrib}</prest>` +
    `<toma><${docTag}>${doc}</${docTag}><xNome>${esc(d.customer.name)}</xNome></toma>` +
    `<serv><locPrest><cLocPrestacao>${d.provider.ibge}</cLocPrestacao></locPrest>` +
    `<cServ><cTribNac>${cTribNac}</cTribNac>${cTribMun}<xDescServ>${esc(d.description.slice(0, 2000))}</xDescServ></cServ></serv>` +
    `<valores><vServPrest><vServ>${dec2(d.amount)}</vServ></vServPrest>` +
    `<trib><tribMun><tribISSQN>1</tribISSQN><tpRetISSQN>1</tpRetISSQN>${pAliq}</tribMun>` +
    `<totTrib>${totTrib}</totTrib></trib></valores>` +
    `</infDPS></DPS>`
  );
}

/* ---------- cancelamento (evento e101101) ---------- */

export const normalizeReason = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();

/** Id: "PRE" + chave(50) + tipo(6) [+ nPedRegEvento(3) na revisão do leiaute 1.01] */
export function buildCancel({ environment, cnpj, accessKey, reason, when, sequential = false }) {
  if (!/^\d{50}$/.test(accessKey)) throw new Error('Chave da NFS-e inválida.');
  const r = normalizeReason(reason);
  if (r.length < 15 || r.length > 255) throw new Error('A justificativa precisa ter de 15 a 255 caracteres.');
  return (
    `<pedRegEvento xmlns="http://www.sped.fazenda.gov.br/nfse" versao="1.01">` +
    `<infPedReg Id="PRE${accessKey}101101${sequential ? '001' : ''}">` +
    `<tpAmb>${environment}</tpAmb><verAplic>ElevaTruckERP-1.0</verAplic><dhEvento>${brasiliaDateTime(when)}</dhEvento>` +
    `<CNPJAutor>${digits(cnpj)}</CNPJAutor><chNFSe>${accessKey}</chNFSe>` +
    (sequential ? '<nPedRegEvento>001</nPedRegEvento>' : '') +
    // cMotivo 9 = Outros: a justificativa digitada explica
    `<e101101><xDesc>Cancelamento de NFS-e</xDesc><cMotivo>9</cMotivo><xMotivo>${esc(r)}</xMotivo></e101101>` +
    `</infPedReg></pedRegEvento>`
  );
}

/* ---------- assinatura e envio ---------- */

const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315';
const DECL = '<?xml version="1.0" encoding="UTF-8"?>';

/** Assinatura enveloped logo depois do elemento com Id (infDPS ou infPedReg). A declaração XML evita o E1229. */
export function sign(xml, element, cert) {
  const target = `//*[local-name(.)='${element}']`;
  const sig = new SignedXml({
    privateKey: cert.keyPem,
    publicCert: cert.certPem,
    signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256',
    canonicalizationAlgorithm: C14N,
  });
  sig.addReference({ xpath: target, transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', C14N], digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256' });
  sig.computeSignature(xml, { location: { reference: target, action: 'after' } });
  return DECL + sig.getSignedXml();
}

export const gzipB64 = (xml) => gzipSync(Buffer.from(xml, 'utf8')).toString('base64');

/** Requisição com o certificado na conexão (mTLS). */
export function mtls(method, url, cert, body, timeout = 50_000) {
  const data = body === undefined ? undefined : JSON.stringify(body);
  return new Promise((resolve, reject) => {
    const req = https.request(url, {
      method, key: cert.keyPem, cert: cert.certPem, timeout,
      headers: data ? { 'Content-Type': 'application/json', Accept: 'application/json', 'Content-Length': Buffer.byteLength(data) } : {},
    }, (res) => {
      const parts = [];
      res.on('data', (c) => parts.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(parts);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch { json = null; }
        resolve({ status: res.statusCode ?? 0, type: String(res.headers['content-type'] ?? ''), buf, json });
      });
    });
    req.on('timeout', () => req.destroy(new Error('A Receita (Sefin Nacional) não respondeu a tempo.')));
    req.on('error', reject);
    req.end(data);
  });
}

const errorsOf = (j) => {
  const raw = j?.erros ?? j?.Erros ?? j?.erro ?? [];
  return (Array.isArray(raw) ? raw : [raw]).filter((e) => e && (e.Codigo || e.codigo || e.Descricao || e.descricao));
};
const describe = (errs) => errs.map((e) => `${e.Codigo ?? e.codigo ?? '?'} – ${e.Descricao ?? e.descricao ?? ''}`).join('; ');

/** Resposta da emissão: { ok, accessKey, number } ou { ok: false, error }. */
export function readIssue(status, j) {
  if (status >= 200 && status < 300 && j?.chaveAcesso && j?.nfseXmlGZipB64) {
    const xml = gunzipSync(Buffer.from(j.nfseXmlGZipB64, 'base64')).toString('utf8');
    return { ok: true, accessKey: j.chaveAcesso, number: xml.match(/<nNFSe>(\d+)<\/nNFSe>/)?.[1] ?? '' };
  }
  const errs = errorsOf(j);
  return { ok: false, error: errs.length ? describe(errs) : `A Receita recusou o envio (HTTP ${status}).` };
}

/** Resposta do evento: { ok } ou { ok: false, error, codes }. */
export function readEvent(status, j) {
  const errs = errorsOf(j);
  if (status >= 200 && status < 300 && !errs.length) return { ok: true };
  return {
    ok: false,
    error: errs.length ? describe(errs) : `A Receita recusou o pedido (HTTP ${status}).`,
    codes: errs.map((e) => String(e.Codigo ?? e.codigo ?? '')).filter(Boolean),
  };
}
