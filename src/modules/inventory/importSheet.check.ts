/* Importação de planilha. Rodar: node src/modules/inventory/importSheet.check.ts */
import assert from 'node:assert/strict';
import { IMPORT_COLUMNS, parseCsv, parseStockSheet, readSheetFile } from './importSheet.ts';

const product = (code: string, balance: number, lastMovementAt: string | null) => ({ id: code, code, isActive: true, balance, lastMovementAt });

// O modelo é reconhecido inteiro
const [full] = parseStockSheet([IMPORT_COLUMNS, ['p1', 'Filtro', 'Filtros', 'pç', '1.234,5', '2', 'R$ 1.500,90', 'A1']], []);
assert.deepEqual(
  [full.code, full.name, full.category, full.unit, full.quantity, full.minStock, full.unitCost, full.location, full.status, full.line],
  ['P1', 'Filtro', 'Filtros', 'pç', 1234.5, 2, 1500.9, 'A1', 'new', 2],
);

// Título antes do cabeçalho, outra ordem, número do Excel, linha em branco, erros e já cadastrados
const rows = parseStockSheet(
  [
    ['Relatório de estoque'],
    ['Descrição', 'Cód.', 'Qtde', 'Custo unit. (R$)'],
    ['Óleo', 1001, 10.5, 24.5],
    [null, null, null, null],
    ['Óleo repetido', '1001', 1, 1],
    ['Sem código', '', 1, 1],
    ['Correia', 'C1', 'dez', 1],
    ['Lona', 'L1', -1, 1],
    ['Já tem', 'x1', 5, 1],
    ['Faltou saldo', 'x2', 5, 1],
  ],
  [product('X1', 3, '2026-12-01'), product('X2', 0, null)],
);
assert.deepEqual(rows.map((r) => [r.line, r.code, r.status]), [
  [3, '1001', 'new'], [5, '1001', 'error'], [6, '', 'error'], [7, 'C1', 'error'], [8, 'L1', 'error'], [9, 'X1', 'skip'], [10, 'X2', 'balance'],
]);
assert.equal(rows[0].unit, 'un');
assert.throws(() => parseStockSheet([['a', 'b'], [1, 2]], []), /Código/);
assert.throws(() => parseStockSheet([IMPORT_COLUMNS], []), /não tem itens/);

// CSV: aspas, separador e acento do Windows
assert.deepEqual(parseCsv('a;b\r\n"x;1";"d ""q"""\r\n'), [['a', 'b'], ['x;1', 'd "q"'], ['']]);
assert.deepEqual(parseCsv('a,b\n1,2'), [['a', 'b'], ['1', '2']]);
const latin1 = new Blob([Uint8Array.from('Código;Nome\r\n1;Óleo', (c) => c.charCodeAt(0))]);
assert.deepEqual(await readSheetFile(latin1), [['Código', 'Nome'], ['1', 'Óleo']]);

console.log('importSheet ok');
