/* Rodar: node api/_lib/c6.check.js */
import assert from 'node:assert/strict';
import { c6Carteira, c6Error, c6Host, pem } from './c6.js';

const p = '-----BEGIN CERTIFICATE-----\nABC\n-----END CERTIFICATE-----\n';
assert.equal(pem(p), p);
assert.equal(pem(Buffer.from(p).toString('base64')), p); // colado em base64 na Vercel
assert.equal(pem(p.replace(/\n/g, '\\n')), p); // colado numa linha só com \n literal

delete process.env.C6_ENV;
assert.equal(c6Host(), 'baas-api-sandbox.c6bank.info');
assert.equal(c6Carteira(), '21');
process.env.C6_ENV = 'production';
assert.equal(c6Host(), 'baas-api.c6bank.info');
assert.equal(c6Carteira(), '15');

assert.equal(c6Error({ status: 400, json: { message: 'due_date inválida' } }), 'C6 Bank: due_date inválida');
assert.equal(c6Error({ status: 500, json: null }), 'C6 Bank: erro 500');
console.log('c6 ok');
