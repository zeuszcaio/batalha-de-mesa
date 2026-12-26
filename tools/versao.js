// Atualiza o mapa de importação do index.html: cada arquivo é pedido com ?v=VERSION,
// então uma publicação nova não fica presa no cache do navegador.
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { VERSION } from '../src/version.js';

const root = new URL('../', import.meta.url);
const files = (dir) => readdirSync(new URL(dir, root), { withFileTypes: true })
  .flatMap((e) => (e.isDirectory() ? files(`${dir}${e.name}/`) : e.name.endsWith('.js') ? [`${dir}${e.name}`] : []));

export function importMap() {
  const imports = { three: `./vendor/three.module.js?v=${VERSION}` };
  for (const f of [...files('src/'), ...files('assets/'), ...files('vendor/')].sort()) imports[`./${f}`] = `./${f}?v=${VERSION}`;
  return `<script type="importmap">${JSON.stringify({ imports })}</script>`;
}

if (process.argv[1] && import.meta.url.endsWith(process.argv[1].split('/').pop())) {
  const html = new URL('index.html', root);
  writeFileSync(html, readFileSync(html, 'utf8')
    .replace(/<script type="importmap">.*?<\/script>/s, importMap())
    .replace(/<script type="module"[^>]*>.*?<\/script>/s, `<script type="module">import './src/app.js';</script>`));
}
