import { ItemCategory } from './common';
import { EffectNode } from './effects';

/**
 * Karta przedmiotu (Rod / Reel / Supply), p.16-17 rulebooka.
 * Odpowiada wierszowi w Deep_Regrets__Items.csv.
 *
 * UWAGA (ograniczenie źródła danych): CSV nie zawiera kolumny z ceną ($) —
 * cena jest wydrukowana na fizycznej karcie (prawy górny róg), ale nie została
 * wyeksportowana do arkusza. Pole `cost` zostaje opcjonalne do czasu uzupełnienia
 * z materiału referencyjnego (np. OCR na Deep_Regrets__reference.pdf).
 */
export interface ItemCard {
  id: string;
  name: string;
  category: ItemCategory;

  /** Cena w Fishcoinach ($) — patrz uwaga wyżej, nieuzupełnione w źródle. */
  cost?: number;

  /**
   * Efekt uruchamiany przy zużyciu karty (Supply -> odrzucana na spód talii po użyciu,
   * p.10/17). Sparsowany z kolumny `skill_effect_on_discard`.
   * Rody/Reele z natury rzeczy tego pola zwykle nie mają — ich zdolność jest pasywna
   * i opisana w `description`.
   */
  effectOnUse?: EffectNode;

  /**
   * Opis z kolumny "Column 4" (Rody/Reele) przepisany ręcznie na DSL i sparsowany
   * TYM SAMYM parserem co Fish/Dink — patrz data/itemDescriptionDsl.ts. Undefined
   * dla kart, których opis jest zbyt nieregularny/unikalny (np. Cloche) — takie
   * karty implementuje bespoke handler w silniku, patrz rules/itemBespokeHandlers.ts.
   */
  parsedDescription?: EffectNode;

  /**
   * Wolnotekstowy opis zdolności (kolumna "Column 4" w CSV) — używany głównie dla
   * Rodów/Reeli, których zdolności ("once per day, you may reroll...") są zbyt
   * swobodne językowo, by kodować je jako AST. Silnik reguł implementuje te
   * zdolności jako dedykowane funkcje w rules/itemAbilities.ts, mapowane po `id`.
   */
  description?: string;

  /**
   * Can of Worms i Lifeboat są wydawane każdemu graczowi podczas Player Setup (p.6),
   * a nie kupowane w Porcie — w CSV oznaczone kategorią "x5" (jedna sztuka na gracza,
   * gra zawiera 5 kopii). Modelujemy to jako flagę, category normalizujemy do 'supply'.
   */
  isStartingPersonalItem?: boolean;
}

/** Surowy wiersz z Deep_Regrets__Items.csv. */
export interface ItemCsvRow {
  id: string;
  name: string;
  skill_effect_on_discard: string;
  'Column 4': string;
  'Column 5': string;
}
