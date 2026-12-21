/** Leitura do PDF "Pedido de Compra" da Localiza (portal Conexão) para virar orçamento. */
import type { ItemKind } from './types.ts';

export interface LocalizaOrderItem {
  code: string;
  kind: ItemKind;
  description: string;
  ncm: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  discount: number;
  total: number;
}

export interface LocalizaOrder {
  orderNumber: string;
  /** AAAA-MM-DD */
  orderDate: string;
  customerName: string;
  /** Só dígitos. */
  customerDocument: string;
  plate: string;
  paymentTerms: string;
  freight: string;
  deliveryPlace: string;
  items: LocalizaOrderItem[];
  total: number;
}

/** "R$1.234,56" / "20,00" → número. */
const num = (s: string) => Number(s.replace(/R\$|\s|\./g, '').replace(',', '.'));
const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * `rows`: linhas do PDF de cima para baixo, cada uma com seus textos da esquerda para a direita.
 * Lança erro se não for um pedido da Localiza ou se a soma dos itens não bater com o total do pedido.
 */
export function parseLocalizaOrder(rows: string[][]): LocalizaOrder {
  const flat = rows.map((r) => r.join(' '));
  if (!flat.some((l) => /Localiza/i.test(l)) || !flat.some((l) => /Pedido de Compra/i.test(l))) {
    throw new Error('Este PDF não parece um pedido de compra da Localiza.');
  }
  const after = (label: string) => {
    for (const r of rows) {
      const i = r.findIndex((c) => c.trim() === label);
      if (i >= 0 && r[i + 1]) return r[i + 1].trim();
    }
    return '';
  };
  const line = (re: RegExp) => flat.find((l) => re.test(l)) ?? '';

  const orderNumber = rows.flat().find((c) => /^\d{10}$/.test(c.trim()))?.trim() ?? '';
  const [d, m, y] = after('Data Pedido:').split('/');
  const customerDocument = (line(/Localiza.*CNPJ:/i).match(/CNPJ:\s*([\d./-]+)/)?.[1] ?? after('CNPJ/CPF:')).replace(/\D/g, '');

  const items: LocalizaOrderItem[] = [];
  let kind: ItemKind = 'service';
  for (const r of rows) {
    const first = r[0]?.trim() ?? '';
    if (/^SERVI[CÇ]OS$/i.test(first)) kind = 'service';
    if (/^MATERIAIS$/i.test(first)) kind = 'product';
    // Item: código, descrição (pode vir em mais de um texto), NCM, placa, entrega, un., qtde., unitário, desconto, total.
    if (!/^\d{5}$/.test(first) || r.length < 10) continue;
    const [ncm, , , unit, qty, price, disc, total] = r.slice(-8).map((c) => c.trim());
    items.push({
      code: first,
      kind,
      description: r.slice(1, -8).join(' ').trim(),
      ncm: ncm.startsWith('S_') ? '' : ncm,
      unit,
      quantity: num(qty),
      unitPrice: num(price),
      discount: num(disc),
      total: num(total),
    });
  }
  if (!orderNumber || items.length === 0) throw new Error('Não foi possível ler o número do pedido ou os itens do PDF.');

  const total = num(after('Total Geral do Fornecimento:'));
  const sum = round2(items.reduce((s, i) => s + i.total, 0));
  if (Math.abs(sum - total) > 0.01) {
    throw new Error(`A soma dos itens lidos (R$ ${sum.toFixed(2)}) não bate com o total do pedido (R$ ${total.toFixed(2)}). Confira o PDF.`);
  }

  const plateRow = rows.find((r) => /^\d{5}$/.test(r[0]?.trim() ?? '') && r.length >= 10);
  const deliveryIdx = rows.findIndex((r) => r[0]?.trim() === 'Local de Entrega do Pedido:');
  const deliveryCont = deliveryIdx >= 0 && rows[deliveryIdx + 1]?.length === 1 && !rows[deliveryIdx + 1][0].trim().endsWith(':') ? ` ${rows[deliveryIdx + 1][0]}` : '';

  return {
    orderNumber,
    orderDate: y && m && d ? `${y}-${m}-${d}` : '',
    customerName: rows[0]?.join(' ').trim() || 'Localiza',
    customerDocument,
    plate: plateRow ? plateRow[plateRow.length - 7].trim() : '',
    paymentTerms: after('Condicao de Pagto.:'),
    freight: after('Frete:'),
    deliveryPlace: (after('Local de Entrega do Pedido:') + deliveryCont).trim(),
    items,
    total,
  };
}
