/* Rodar: node api/_lib/nfse.check.js */
import assert from 'node:assert/strict';
import { webcrypto } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import forge from 'node-forge';
import { SignedXml } from 'xml-crypto';
import { brasiliaDateTime, buildCancel, buildDps, decrypt, dpsId, readEvent, readIssue, readPfx, sign } from './nfse.js';

const base = {
  environment: 2, series: 1, number: 7, issuedAt: new Date('2026-12-21T15:00:00Z'), competence: '2026-12-21',
  provider: { cnpj: '62.009.538/0001-14', ibge: '3549805', regime: 'simples_nacional', serviceCode: '14.01.01', issRate: null, simplesRate: 6 },
  customer: { document: '42.046.169/0001-22', name: 'PSE <Projetos> & Serviços' },
  description: 'Funilaria dianteira',
  amount: 1500,
};

// Id e horário de Brasília
assert.equal(dpsId('3549805', '62009538000114', 1, 7), 'DPS354980526200953800011400001000000000000007');
assert.equal(brasiliaDateTime(new Date('2026-12-21T15:00:00Z')), '2026-12-21T12:00:00-03:00');

// Simples: pTotTribSN, sem alíquota; homologação leva finNFSe; texto escapado
const xml = buildDps(base);
assert.match(xml, /<pTotTribSN>6\.00<\/pTotTribSN>/);
assert.doesNotMatch(xml, /<pAliq>/);
assert.match(xml, /<finNFSe>0<\/finNFSe>/);
assert.match(xml, /<CNPJ>42046169000122<\/CNPJ><xNome>PSE &lt;Projetos&gt; &amp; Serviços<\/xNome>/);
assert.match(xml, /<cTribNac>140101<\/cTribNac><xDescServ>/);
assert.match(xml, /<vServ>1500\.00<\/vServ>/);

// Regime normal informa a alíquota; produção não leva finNFSe; código de 9 dígitos com "000" não leva cTribMun
const normal = buildDps({ ...base, environment: 1, provider: { ...base.provider, regime: 'normal', issRate: 5, serviceCode: '140101000' } });
assert.match(normal, /<pAliq>5\.00<\/pAliq>/);
assert.match(normal, /<indTotTrib>0<\/indTotTrib>/);
assert.doesNotMatch(normal, /finNFSe|cTribMun/);
assert.match(buildDps({ ...base, provider: { ...base.provider, serviceCode: '140101001' } }), /<cTribMun>001<\/cTribMun>/);

// Competência futura é limitada à data de emissão (E0015)
assert.match(buildDps({ ...base, competence: '2027-01-10' }), /<dCompet>2026-12-21<\/dCompet>/);

// Erros de cadastro com mensagem clara
assert.throws(() => buildDps({ ...base, customer: { ...base.customer, document: '' } }), /CPF ou CNPJ/);
assert.throws(() => buildDps({ ...base, provider: { ...base.provider, simplesRate: null } }), /tributos do Simples/);
assert.throws(() => buildDps({ ...base, provider: { ...base.provider, serviceCode: '1401' } }), /6 ou 9 dígitos/);

// Cancelamento: Id com e sem sequencial, justificativa mínima
const key = '3'.repeat(50);
assert.match(buildCancel({ environment: 2, cnpj: '62009538000114', accessKey: key, reason: 'Valor do serviço errado', when: new Date() }), new RegExp(`Id="PRE${key}101101"`));
assert.match(buildCancel({ environment: 2, cnpj: '62009538000114', accessKey: key, reason: 'Valor do serviço errado', when: new Date(), sequential: true }), /101101001".*<nPedRegEvento>001/);
assert.throws(() => buildCancel({ environment: 2, cnpj: '1', accessKey: key, reason: 'curto', when: new Date() }), /15 a 255/);

// Respostas da Sefin
const nfseXml = '<NFSe><infNFSe><nNFSe>123</nNFSe></infNFSe></NFSe>';
assert.deepEqual(readIssue(201, { chaveAcesso: key, nfseXmlGZipB64: gzipSync(nfseXml).toString('base64') }), { ok: true, accessKey: key, number: '123' });
assert.deepEqual(readIssue(400, { erros: [{ Codigo: 'E0625', Descricao: 'Alíquota' }] }), { ok: false, error: 'E0625 – Alíquota' });
assert.deepEqual(readEvent(400, { erro: { codigo: 'E0840', descricao: 'Já cancelada' } }), { ok: false, error: 'E0840 – Já cancelada', codes: ['E0840'] });
assert.deepEqual(readEvent(201, {}), { ok: true });

// Certificado de teste: .pfx → assinatura válida e verificável sobre o infDPS
const keys = forge.pki.rsa.generateKeyPair(1024);
const cert = forge.pki.createCertificate();
cert.publicKey = keys.publicKey;
cert.serialNumber = '01';
cert.validity.notBefore = new Date();
cert.validity.notAfter = new Date(Date.now() + 86_400_000);
cert.setSubject([{ name: 'commonName', value: 'TESTE:62009538000114' }]);
cert.setIssuer(cert.subject.attributes);
cert.sign(keys.privateKey, forge.md.sha256.create());
const pfx = forge.util.encode64(forge.asn1.toDer(forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert], 'senha', { algorithm: '3des' })).getBytes());
const opened = readPfx(pfx, ' senha\n');
const signed = sign(xml, 'infDPS', opened);
assert.ok(signed.startsWith('<?xml version="1.0" encoding="UTF-8"?><DPS'));
assert.match(signed, /<\/infDPS><Signature xmlns="http:\/\/www\.w3\.org\/2000\/09\/xmldsig#">/);
const verifier = new SignedXml({ publicCert: opened.certPem });
verifier.loadSignature(signed.match(/<Signature[\s\S]*<\/Signature>/)[0]);
assert.ok(verifier.checkSignature(signed.replace(/^<\?xml[^>]*\?>/, '')), 'assinatura do DPS não confere');
assert.throws(() => readPfx(pfx, 'errada'), /certificado A1/);

// Mesma criptografia da função fiscal-certificate (AES-256-GCM "iv:cifra")
const rawKey = webcrypto.getRandomValues(new Uint8Array(32));
const iv = webcrypto.getRandomValues(new Uint8Array(12));
const k = await webcrypto.subtle.importKey('raw', rawKey, 'AES-GCM', false, ['encrypt']);
const cipher = new Uint8Array(await webcrypto.subtle.encrypt({ name: 'AES-GCM', iv }, k, new TextEncoder().encode('segredo')));
assert.equal(await decrypt(`${Buffer.from(iv).toString('base64')}:${Buffer.from(cipher).toString('base64')}`, Buffer.from(rawKey).toString('base64')), 'segredo');

console.log('nfse: todos os testes passaram');
