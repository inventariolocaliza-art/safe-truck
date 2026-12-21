/** Texto de um PDF agrupado em linhas (de cima para baixo), cada uma com seus textos da esquerda para a direita. */
export async function readPdfRows(file: File): Promise<string[][]> {
  // Import sob demanda: o pdf.js é grande e só é usado na importação.
  const pdfjs = await import('pdfjs-dist');
  const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;

  const doc = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const rows: string[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const { items } = await (await doc.getPage(p)).getTextContent();
    const byY = new Map<number, Array<[number, string]>>();
    for (const it of items) {
      if (!('str' in it) || !it.str.trim()) continue;
      const y = Math.round(it.transform[5]);
      if (!byY.has(y)) byY.set(y, []);
      byY.get(y)!.push([it.transform[4], it.str]);
    }
    [...byY].sort((a, b) => b[0] - a[0]).forEach(([, r]) => rows.push(r.sort((a, b) => a[0] - b[0]).map(([, s]) => s)));
  }
  return rows;
}
