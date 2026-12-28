/**
 * Typy bazowe, wspólne dla Fish / Item / Dink.
 * Odzwierciedlają wprost terminologię z rulebooka (p.12-15, p.16-17).
 */

export type Depth = 1 | 2 | 3;

export type FishSize = 'small' | 'middling' | 'large';

export type FishType = 'fair' | 'foul';

/** Trzy kategorie przedmiotów kupowanych w Porcie (p.16-17) + Supply "x5" (jednorazowe: Can of Worms, Lifeboat). */
export type ItemCategory = 'rod' | 'reel' | 'supply';

/** Cztery typy zdolności ryb wg p.14-15 rulebooka. */
export type AbilityTrigger = 'reveal' | 'catch' | 'eaten' | 'persistent';

/** Znacznik pochodzenia karty — przydatne przy serializacji stanu gry (referencja do id zamiast pełnego obiektu). */
export interface CardRef {
  id: string;
}
