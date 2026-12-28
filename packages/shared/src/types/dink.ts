import { EffectNode } from './effects';

/**
 * Karta Dinka (p.13 rulebooka): drobny połów używany jako przynęta/zniżka.
 * Nie liczy się jako Fish, nie podlega Madness, nie liczy się do wyniku.
 * Odpowiada wierszowi w Deep_Regrets__Dinks.csv.
 */
export interface DinkCard {
  id: string;
  name: string;
  /** Sparsowany z `skill_effect_on_discard`. Niektóre Dinki (Old Boot, Clump of
   *  Seaweed) nie mają żadnego efektu w źródle — czysto "pudło" przy łowieniu. */
  effectOnUse?: EffectNode;
}

/** Surowy wiersz z Deep_Regrets__Dinks.csv. */
export interface DinkCsvRow {
  id: string;
  name: string;
  skill_effect_on_discard: string;
}
