/**
 * Oficjalny build "browser" pakietu colyseus.js (ten serwowany przez unpkg,
 * dist/colyseus.js) ma błąd pakowania: zamiast natywnego WebSocket przeglądarki
 * wciąga pełną Node'ową bibliotekę `ws` razem z jej zależnością od `Buffer`,
 * którego przeglądarka nie ma -> "ReferenceError: Buffer is not defined".
 *
 * Zamiast polegać na tym (potencjalnie zmiennym w czasie) buildzie z CDN,
 * budujemy WŁASNY bundle przez esbuild, z poprawnym polyfillem Node globals
 * (esbuild-plugin-polyfill-node), i zapisujemy go lokalnie w public/vendor/ —
 * gra przestaje zależeć od zewnętrznego CDN w ogóle.
 *
 * Uruchom: node scripts/build-client-vendor.mjs
 * (Wywoływane automatycznie przez `npm run dev` i `npm run build`, patrz package.json)
 */
import { build } from 'esbuild';
import { polyfillNode } from 'esbuild-plugin-polyfill-node';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const packageRoot = path.join(__dirname, '..');
const outfile = path.join(packageRoot, 'public', 'vendor', 'colyseus.bundle.js');

await build({
  entryPoints: ['colyseus.js'],
  absWorkingDir: packageRoot, // żeby esbuild znalazł node_modules/colyseus.js stąd
  bundle: true,
  format: 'iife',
  globalName: 'Colyseus',
  platform: 'browser',
  target: 'es2020',
  outfile,
  plugins: [polyfillNode({})],
  logLevel: 'info',
});

console.log(`\n✅ Zbudowano lokalny bundle Colyseus dla przeglądarki: ${outfile}`);
console.log('   HTML klienty ładują go teraz z /vendor/colyseus.bundle.js zamiast unpkg CDN.');
