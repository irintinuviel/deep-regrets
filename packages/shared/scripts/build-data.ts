import fs from 'node:fs';
import path from 'node:path';
import * as XLSX from 'xlsx';
import { loadFishFromCsv, loadItemsFromCsv, loadDinksFromCsv, loadRegretsFromCsv } from '../src/data/loaders';

const PROJECT_DIR = '/mnt/project';
const OUT_DIR = path.join(__dirname, '..', 'src', 'data');

function readCsv(fileName: string): string {
  return fs.readFileSync(path.join(PROJECT_DIR, fileName), 'utf-8');
}

/**
 * ZMIANA ŹRÓDŁA (na wyraźne żądanie: "zaimplementuj ryby z depth 2 i 3 z
 * pliku Deep_Regrets_Fish.xlsx"): plik `Deep_Regrets__Fish.csv` (dawne
 * źródło, tylko 39 ryb Depth 1) już nie istnieje w /mnt/project — zastąpiony
 * przez `Deep_Regrets_Fish.xlsx`, arkusz "Fih" (117 ryb, Depth 1+2+3, PO 39
 * na każdą głębokość — dokładnie zgodne z pudełkiem, "117 FISH CARDS").
 * Kolumny arkusza są DOKŁADNIE zgodne z tym, czego oczekuje istniejący
 * loadFishFromCsv (id/name/depth/value/difficulty/size/type/
 * trigger_on_reveal/trigger_on_catch/trigger_on_eaten/conditions) — więc
 * konwertujemy arkusz na tekst CSV w pamięci (SheetJS) i przekazujemy do
 * TEJ SAMEJ, niezmienionej funkcji parsującej, zachowując całą istniejącą
 * walidację/ostrzeżenia.
 */
function readFishSheetAsCsv(): string {
  const wb = XLSX.readFile(path.join(PROJECT_DIR, 'Deep_Regrets_Fish.xlsx'));
  const sheet = wb.Sheets['Fih'];
  if (!sheet) throw new Error('Arkusz "Fih" nie istnieje w Deep_Regrets_Fish.xlsx');
  return XLSX.utils.sheet_to_csv(sheet);
}

function report(name: string, warnings: { cardId: string; field: string; raw: string; reason: string }[]) {
  console.log(`\n=== ${name} ===`);
  if (warnings.length === 0) {
    console.log('  Wszystkie efekty sparsowane poprawnie.');
    return;
  }
  console.log(`  ${warnings.length} nierozpoznanych efektów:`);
  for (const w of warnings) {
    console.log(`   - [${w.cardId}] ${w.field}: "${w.raw}" -> ${w.reason}`);
  }
}

function main() {
  const fish = loadFishFromCsv(readFishSheetAsCsv());
  const items = loadItemsFromCsv(readCsv('Deep_Regrets__Items.csv'));
  const dinks = loadDinksFromCsv(readCsv('Deep_Regrets__Dinks.csv'));
  const regrets = loadRegretsFromCsv(readCsv('regrets.txt'));

  report('Fish', fish.warnings);
  report('Items', items.warnings);
  report('Dinks', dinks.warnings);
  console.log(`\n=== Regrets ===\n  Wczytano ${regrets.length} kart (oczekiwano 60).`);
  const byValue = [0, 1, 2, 3].map((v) => regrets.filter((r) => r.value === v).length);
  console.log(`  Rozkład wartości: 0=${byValue[0]}, 1=${byValue[1]}, 2=${byValue[2]}, 3=${byValue[3]}`);

  const byDepth = [1, 2, 3].map((d) => fish.cards.filter((f) => f.depth === d).length);
  console.log(`\n=== Fish wg głębokości ===\n  Depth I=${byDepth[0]}, II=${byDepth[1]}, III=${byDepth[2]} (oczekiwano 39/39/39)`);

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.writeFileSync(path.join(OUT_DIR, 'fish.json'), JSON.stringify(fish.cards, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'items.json'), JSON.stringify(items.cards, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'dinks.json'), JSON.stringify(dinks.cards, null, 2));
  fs.writeFileSync(path.join(OUT_DIR, 'regrets.json'), JSON.stringify(regrets, null, 2));

  console.log(`\nZapisano: ${fish.cards.length} ryb, ${items.cards.length} przedmiotów, ${dinks.cards.length} dinków, ${regrets.length} kart Regret.`);
  console.log(`Pliki wyjściowe: ${OUT_DIR}`);
}

main();
