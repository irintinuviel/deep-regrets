import { Depth, FishSize, FishType } from './common';
import { EffectNode } from './effects';

/**
 * Karta ryby (p.12-15 rulebooka). Odpowiada jednemu wierszowi w Deep_Regrets__Fish.csv.
 * `difficulty` bywa puste w CSV (np. Man O' War, Misery Stalker, Tidal Trafficker) —
 * to odpowiada adnotacji z rulebooka: "jeśli ryba nie ma wydrukowanej Wartości/Difficulty,
 * nie trzeba wydawać kości, chyba że zdolność mówi inaczej" (p.11).
 */
export interface FishCard {
  id: string;
  name: string;
  depth: Depth;
  value: number | null;
  difficulty: number | null;
  size: FishSize | null; // null dla kart specjalnych bez rozmiaru (np. Tidal Trafficker)
  type: FishType | null;
  abilities: {
    onReveal?: EffectNode;
    onCatch?: EffectNode;
    onEaten?: EffectNode;
  };
  /** Wolnotekstowe warunki z kolumny "conditions" w CSV, np. "must be caught with exactly one die".
   *  Nie są parsowane do AST (zbyt swobodny język naturalny) — silnik reguł ma dla nich
   *  osobny rejestr specjalnych przypadków, patrz Appendix rulebooka (p.27) i rules/specialCases.ts. */
  specialCondition?: string;
}

/** Surowy wiersz z Deep_Regrets__Fish.csv — krok pośredni przed parsowaniem efektów. */
export interface FishCsvRow {
  id: string;
  name: string;
  depth: string;
  value: string;
  difficulty: string;
  size: string;
  type: string;
  trigger_on_reveal: string;
  trigger_on_catch: string;
  trigger_on_eaten: string;
  conditions: string;
}
