/**
 * Exportação para Excel. shortcut: gera CSV (";" e vírgula decimal, com BOM UTF-8), que o Excel em
 * português abre direto com acentos e números somáveis; trocar por .xlsx (ex.: exceljs) se precisarem
 * de formatação, várias abas ou fórmulas.
 */
export type Cell = string | number | null | undefined;

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function cell(v: Cell) {
  if (v == null) return '';
  if (typeof v === 'number') return v.toFixed(2).replace('.', ',');
  const s = ISO_DATE.test(v) ? v.split('-').reverse().join('/') : v;
  return /[";\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const toCsv = (headers: string[], rows: Cell[][]) =>
  '﻿' + [headers, ...rows].map((r) => r.map(cell).join(';')).join('\r\n');

export function downloadExcel(fileName: string, headers: string[], rows: Cell[][]) {
  const url = URL.createObjectURL(new Blob([toCsv(headers, rows)], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: `${fileName}.csv` });
  a.click();
  URL.revokeObjectURL(url);
}
