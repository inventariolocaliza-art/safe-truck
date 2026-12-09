/* Teste das regras de aprovação por link. Rodar: node src/modules/quotes/approval.check.ts */
import assert from 'node:assert/strict';
import { isLinkExpired, isValidBrPhone, isValidCpf, linkExpiresAt, maskCpf, validateClientResponse, whatsappUrl } from './approval.ts';

// CPF: dígitos verificadores
assert.equal(isValidCpf('529.982.247-25'), true);
assert.equal(isValidCpf('52998224725'), true);
assert.equal(isValidCpf('529.982.247-24'), false);
assert.equal(isValidCpf('111.111.111-11'), false);
assert.equal(isValidCpf('1234'), false);
assert.equal(maskCpf('529.982.247-25'), '***.982.247-**');

// Validade do link: até o fim do dia
assert.equal(isLinkExpired(linkExpiresAt('2026-12-24'), new Date('2026-12-24T23:00:00')), false);
assert.equal(isLinkExpired(linkExpiresAt('2026-12-24'), new Date('2026-12-25T00:00:01')), true);

// Telefone e WhatsApp
assert.equal(isValidBrPhone('(41) 99876-5432'), true);
assert.equal(isValidBrPhone('+55 41 99876-5432'), true);
assert.equal(isValidBrPhone('99876'), false);
assert.equal(whatsappUrl('(41) 99876-5432', 'Olá & até'), 'https://wa.me/5541998765432?text=Ol%C3%A1%20%26%20at%C3%A9');
assert.equal(whatsappUrl('5541998765432', 'x'), 'https://wa.me/5541998765432?text=x');

// Resposta do cliente
const ok = { decision: 'approved' as const, signerName: 'Ana Souza', signerCpf: '529.982.247-25', selfie: 'data:image/jpeg;base64,AAA', consent: true, note: '' };
assert.equal(validateClientResponse(ok), null);
assert.match(validateClientResponse({ ...ok, signerName: 'Ana' }) ?? '', /nome completo/);
assert.match(validateClientResponse({ ...ok, signerCpf: '123' }) ?? '', /CPF/);
assert.match(validateClientResponse({ ...ok, selfie: null }) ?? '', /foto/);
assert.match(validateClientResponse({ ...ok, consent: false }) ?? '', /autorizar/);
// Recusa não exige foto nem CPF, mas exige motivo
assert.equal(validateClientResponse({ ...ok, decision: 'rejected', selfie: null, signerCpf: '', consent: false, note: 'Preço acima' }), null);
assert.match(validateClientResponse({ ...ok, decision: 'rejected', note: '' }) ?? '', /motivo/);

console.log('approval: todos os testes passaram');
