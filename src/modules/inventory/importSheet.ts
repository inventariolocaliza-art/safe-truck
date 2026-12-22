import { parseDecimal } from '../quotes/quoteMath.ts';
import { round3 } from './stockMath.ts';
import type { ProductWithBalance } from './types.ts';

/* Planilha → itens do estoque (sem React nem storage). Teste: importSheet.check.ts */

export const IMPORT_COLUMNS = ['Código', 'Nome', 'Categoria', 'Unidade', 'Quantidade', 'Estoque mínimo', 'Custo unitário', 'Localização'];

const ALIASES = {
  code: ['codigo', 'cod', 'codigodoproduto', 'codigoproduto', 'codproduto', 'sku', 'referencia', 'ref'],
  name: ['nome', 'nomedoproduto', 'produto', 'descricao', 'descricaodoproduto', 'item', 'peca'],
  category: ['categoria', 'grupo', 'familia'],
  unit: ['unidade', 'un', 'und', 'unid', 'unidademedida', 'unidadedemedida'],
  quantity: ['quantidade', 'qtd', 'qtde', 'quant', 'saldo', 'saldoinicial', 'saldoatual', 'estoque', 'estoqueatual'],
  minStock: ['estoqueminimo', 'minimo', 'estoquemin', 'qtdminima', 'quantidademinima'],
  unitCost: ['custo', 'custounitario', 'custounit', 'precodecusto', 'precocusto', 'valordecusto', 'valorunitario'],
  location: ['localizacao', 'local', 'endereco', 'prateleira'],
};
type Field = keyof typeof ALIASES;

export interface ImportRow {
  /** Linha na planilha, para a pessoa achar o item. */
  line: number;
  code: string;
  name: string;
  category: string;
  unit: string;
  quantity: number;
  minStock: number;
  unitCost: number;
  location: string;
  /** new = cadastra; balance = já cadastrado sem nenhum saldo lançado, só entra o saldo; skip = já existe; error = não importa. */
  status: 'new' | 'balance' | 'skip' | 'error';
  message: string;
  /** Produto já cadastrado (status balance). */
  productId?: string;
}

const str = (v: unknown) => (v == null ? '' : String(v).trim());
// "Custo unit. (R$)" → "custounit"
const header = (v: unknown) =>
  str(v).replace(/\(.*?\)/g, '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');

function number(v: unknown, label: string) {
  const n = typeof v === 'number' ? v : str(v) === '' ? 0 : parseDecimal(str(v).replace(/R\$|\s/g, ''));
  if (!Number.isFinite(n)) throw new Error(`${label} inválido: "${str(v)}".`);
  if (n < 0) throw new Error(`${label} não pode ser negativo.`);
  return n;
}

/** Lê as linhas da planilha. O cabeçalho pode estar em qualquer uma das 20 primeiras, com as colunas em qualquer ordem. */
export function parseStockSheet(sheet: unknown[][], products: Pick<ProductWithBalance, 'id' | 'code' | 'isActive' | 'balance' | 'lastMovementAt'>[]): ImportRow[] {
  let columns = {} as Record<Field, number>;
  const start = sheet.slice(0, 20).findIndex((cells) => {
    const names = cells.map(header);
    columns = Object.fromEntries(Object.entries(ALIASES).map(([f, list]) => [f, names.findIndex((n) => list.includes(n))])) as Record<Field, number>;
    return columns.code >= 0 && columns.name >= 0;
  });
  if (start < 0) throw new Error('Não encontrei as colunas "Código" e "Nome" na primeira aba da planilha. Confira o cabeçalho ou use o modelo.');

  const byCode = new Map(products.map((p) => [p.code, p]));
  const seen = new Map<string, number>();
  const rows: ImportRow[] = [];
  sheet.slice(start + 1).forEach((cells, i) => {
    const get = (f: Field) => (columns[f] < 0 ? null : cells[columns[f]]);
    if (!(Object.keys(ALIASES) as Field[]).some((f) => str(get(f)))) return; // linha em branco
    const row: ImportRow = {
      line: start + i + 2,
      code: str(get('code')).toUpperCase(),
      name: str(get('name')),
      category: str(get('category')),
      unit: str(get('unit')) || 'un',
      quantity: 0,
      minStock: 0,
      unitCost: 0,
      location: str(get('location')),
      status: 'new',
      message: '',
    };
    rows.push(row);
    try {
      if (!row.code) throw new Error('Sem código.');
      if (row.name.length < 2) throw new Error('Sem nome.');
      if (row.category.length === 1) throw new Error('Categoria com uma letra só.');
      row.quantity = round3(number(get('quantity'), 'Quantidade'));
      row.minStock = round3(number(get('minStock'), 'Estoque mínimo'));
      row.unitCost = Math.round(number(get('unitCost'), 'Custo') * 100) / 100;
      if (seen.has(row.code)) throw new Error(`Código repetido (linha ${seen.get(row.code)}).`);
      seen.set(row.code, row.line);
    } catch (err) {
      row.status = 'error';
      row.message = (err as Error).message;
      return;
    }
    const existing = byCode.get(row.code);
    if (!existing) return;
    // Importação interrompida entre o cadastro e o saldo: reenviar a planilha completa o que faltou.
    if (existing.isActive && existing.balance === 0 && !existing.lastMovementAt && row.quantity > 0) {
      Object.assign(row, { status: 'balance', message: 'Já cadastrado, sem saldo lançado: entra só o saldo.', productId: existing.id });
    } else {
      Object.assign(row, { status: 'skip', message: 'Código já cadastrado: não será alterado.' });
    }
  });
  if (!rows.length) throw new Error('A planilha não tem itens abaixo do cabeçalho.');
  return rows;
}

/** CSV do Excel: separador ";" (português), "," ou tabulação, com aspas. */
export function parseCsv(text: string): string[][] {
  const first = text.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].sort((a, b) => first.split(b).length - first.split(a).length)[0];
  const rows: string[][] = [[]];
  let value = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') value += c;
      else if (text[i + 1] === '"') value += text[++i];
      else quoted = false;
    } else if (c === '"' && value === '') quoted = true;
    else if (c === sep || c === '\n') {
      rows[rows.length - 1].push(value);
      value = '';
      if (c === '\n') rows.push([]);
    } else if (c !== '\r') value += c;
  }
  rows[rows.length - 1].push(value);
  return rows;
}

/** Linhas da primeira aba de um .xlsx ou de um .csv (reconhecidos pelo conteúdo, não pela extensão). */
export async function readSheetFile(file: Blob): Promise<unknown[][]> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('Formato antigo do Excel (.xls) ou arquivo com senha. No Excel, use Salvar como → Pasta de Trabalho (.xlsx), sem senha.');
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    // Import sob demanda: só é usado na importação.
    const { readSheet } = await import('read-excel-file/universal');
    return readSheet(file);
  }
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    text = new TextDecoder('windows-1252').decode(bytes); // "CSV (separado por vírgulas)" do Excel no Windows
  }
  return parseCsv(text);
}
