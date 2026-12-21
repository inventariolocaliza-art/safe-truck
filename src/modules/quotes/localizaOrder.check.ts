/* Teste da leitura do pedido Localiza. Rodar: node src/modules/quotes/localizaOrder.check.ts */
import assert from 'node:assert/strict';
import { parseLocalizaOrder } from './localizaOrder.ts';
import { canTransition } from './types.ts';

// Linhas como o pdf.js extrai do pedido 4510832308 (resumido a 1 serviço e 2 materiais).
const rows = [
  ['Localiza Veiculos Especiais S.A.'],
  ['Localiza Veic. Especiais - CNPJ: 02.491.558/0001-42 (AV BERNARDO DE'],
  ['Pedido de Compra'],
  ['4510832308'],
  ['CNPJ/CPF:', '02.491.558/0001-42', 'IE:'],
  ['Data Pedido:', '22/05/2026'],
  ['IE:', '1,32398E+11', 'CNPJ/CPF:', '42.580.092/0077-74', 'Contato:'],
  ['SERVICOS'],
  ['00120', '1a Revisao Preventiva Concessionaria', 'S_1401', 'TEE5D32', '20/05/202', 'UN', '1,00', 'R$784,00', 'R$0,00', 'R$784,00'],
  ['Total SERVICOS:', 'R$784,00'],
  ['MATERIAIS'],
  ['00010', 'Abracadeira plastica', '3926.90.90', 'TEE5D32', '20/05/202', 'UN', '20,00', 'R$4,62', 'R$0,00', 'R$92,40'],
  ['00160', 'Oleo do Motor Sintetico', '3403.99.00', 'TEE5D32', '20/05/202', 'L', '10,00', 'R$74,95', 'R$0,00', 'R$749,50'],
  ['Total Geral do Fornecimento:', 'R$1.625,90'],
  ['Condicao de Pagto.:', 'Vencendo 30 dias a contar emissao (Cod. 189)'],
  ['Frete:', 'COMPANHIA BRASILEIRA DE DISTRIBUICAO AUT'],
  ['Local de Entrega do Pedido:', 'COFIPE SAO PAULO (AVENIDA PRES CASTELO BRANCO, 3333 - PONTE'],
  ['PEQUENA - SAO PAULO/SP) TEL: 11 31557635'],
  ['Resp. pelo Receb.:'],
];

const o = parseLocalizaOrder(rows);
assert.equal(o.orderNumber, '4510832308');
assert.equal(o.orderDate, '2026-05-22');
assert.equal(o.customerName, 'Localiza Veiculos Especiais S.A.');
assert.equal(o.customerDocument, '02491558000142');
assert.equal(o.plate, 'TEE5D32');
assert.equal(o.paymentTerms, 'Vencendo 30 dias a contar emissao (Cod. 189)');
assert.equal(o.deliveryPlace, 'COFIPE SAO PAULO (AVENIDA PRES CASTELO BRANCO, 3333 - PONTE PEQUENA - SAO PAULO/SP) TEL: 11 31557635');
assert.equal(o.total, 1625.9);
assert.deepEqual(o.items.map((i) => [i.code, i.kind, i.ncm, i.unit, i.quantity, i.unitPrice, i.total]), [
  ['00120', 'service', '', 'UN', 1, 784, 784],
  ['00010', 'product', '3926.90.90', 'UN', 20, 4.62, 92.4],
  ['00160', 'product', '3403.99.00', 'L', 10, 74.95, 749.5],
]);

// Total que não bate: recusa em vez de criar orçamento errado.
assert.throws(() => parseLocalizaOrder(rows.map((r) => (r[0] === 'Total Geral do Fornecimento:' ? [r[0], 'R$9,99'] : r))), /não bate/);
// PDF de outra empresa.
assert.throws(() => parseLocalizaOrder([['Outra empresa'], ['Pedido de Compra']]), /não parece/);

// Com pedido do cliente, o rascunho pode ser aprovado direto; sem pedido, precisa enviar antes.
assert.equal(canTransition('draft', 'approved', '4510832308'), true);
assert.equal(canTransition('draft', 'approved', ''), false);
assert.equal(canTransition('draft', 'rejected', '4510832308'), false);

console.log('localizaOrder ok');
