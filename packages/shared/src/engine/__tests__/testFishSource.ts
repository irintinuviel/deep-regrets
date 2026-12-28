import path from 'node:path';
import * as XLSX from 'xlsx';

/**
 * ZMIANA ŹRÓDŁA (na wyraźne żądanie: "zaimplementuj ryby z depth 2 i 3 z
 * pliku Deep_Regrets_Fish.xlsx"): `Deep_Regrets__Fish.csv` (dawne źródło,
 * tylko 39 ryb Depth 1) już nie istnieje w /mnt/project — zastąpiony przez
 * `Deep_Regrets_Fish.xlsx`, arkusz "Fih" (117 ryb, Depth I+II+III, po 39 na
 * każdą głębokość). Testy silnika WCZEŚNIEJ czytały CSV bezpośrednio (nie
 * przez pre-zbudowany fish.json — testują SAM PARSING), więc muszą TERAZ
 * czytać ten sam arkusz, skonwertowany do tekstu CSV w pamięci (SheetJS),
 * dokładnie jak w scripts/build-data.ts.
 */
export function readFishCsvFromXlsx(): string {
  const wb = XLSX.readFile(path.resolve(__dirname, '../../../../../Deep Regrets Fish.xlsx'));
  const sheet = wb.Sheets['Fih'];
  if (!sheet) throw new Error('Arkusz "Fih" nie istnieje w Deep_Regrets_Fish.xlsx');
  return XLSX.utils.sheet_to_csv(sheet);
}
