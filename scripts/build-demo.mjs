// Junta o build de `vite build --mode singlefile` num único HTML (JS, CSS e imagens embutidos) que abre
// com dois cliques, sem servidor, para mandar ao cliente. Roda via `npm run build:demo`.
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const dist = 'dist-demo';
const out = path.join(dist, 'Eleva-Truck-ERP-Demo.html');
const read = (p) => readFileSync(path.join(dist, p.replace(/^\//, '')), 'utf8');
const MIME = { '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const dataUrl = (file) => `data:${MIME[path.extname(file)]};base64,${readFileSync(path.join('public', file)).toString('base64')}`;

let html = readFileSync(path.join(dist, 'index.html'), 'utf8');

// Funções de substituição: o conteúdo minificado tem "$&" e afins, que o replace com string interpretaria.
html = html.replace(/<link rel="stylesheet"[^>]*href="([^"]+)"[^>]*>/g, (_, href) => `<style>${read(href)}</style>`);
html = html.replace(/<script type="module" crossorigin src="([^"]+)"><\/script>/, (_, src) => `<script type="module">${read(src).replace(/<\/script/gi, '<\\/script')}</script>`);
if (/src="\/assets\/|href="\/assets\//.test(html)) throw new Error('Sobrou arquivo de /assets sem embutir no HTML.');

// Imagens da pasta public são usadas por caminho ("/logo-....jpg") no código: troca pelo conteúdo.
for (const file of readdirSync('public')) {
  if (!MIME[path.extname(file)]) continue;
  html = html.split(`"/${file}"`).join(`"${dataUrl(file)}"`).split(`'/${file}'`).join(`'${dataUrl(file)}'`);
}

writeFileSync(out, html);
console.log(`Demo gerada: ${out} (${(Buffer.byteLength(html) / 1024 / 1024).toFixed(1)} MB)`);
