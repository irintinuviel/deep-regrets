// Przenośna wersja "mkdir -p dist/data && cp src/data/*.json dist/data/".
// tsc nie kopiuje plików innych niż .ts do outDir, więc robimy to sami —
// ale przez Node (fs), nie komendy powłoki, żeby działało tak samo w bash
// (Linux/Mac) jak i w cmd.exe / PowerShell (Windows), gdzie "mkdir -p" i "cp"
// w ogóle nie istnieją jako komendy.
const fs = require('node:fs');
const path = require('node:path');

const srcDir = path.join(__dirname, '..', 'src', 'data');
const distDir = path.join(__dirname, '..', 'dist', 'data');

fs.mkdirSync(distDir, { recursive: true });

const jsonFiles = fs.readdirSync(srcDir).filter((f) => f.endsWith('.json'));
for (const file of jsonFiles) {
  fs.copyFileSync(path.join(srcDir, file), path.join(distDir, file));
}

console.log(`Skopiowano ${jsonFiles.length} plików JSON do ${distDir}`);
