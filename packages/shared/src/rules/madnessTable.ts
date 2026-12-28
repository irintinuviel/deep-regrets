/** Jeden wiersz tabeli Madness (p.20-21 rulebooka). */
export interface MadnessTier {
  minCards: number;
  maxCards: number;
  fairValueMod: number;
  foulValueMod: number;
  maxDice: number;
  /** Tylko najniższy próg (13+) ma zniżkę w Porcie, p.21. */
  portDiscount?: number;
}

export const MADNESS_TABLE: readonly MadnessTier[] = [
  { minCards: 0, maxCards: 0, fairValueMod: 2, foulValueMod: -2, maxDice: 4 },
  { minCards: 1, maxCards: 3, fairValueMod: 1, foulValueMod: -1, maxDice: 4 },
  { minCards: 4, maxCards: 6, fairValueMod: 1, foulValueMod: 0, maxDice: 5 },
  { minCards: 7, maxCards: 9, fairValueMod: 0, foulValueMod: 1, maxDice: 6 },
  { minCards: 10, maxCards: 12, fairValueMod: -1, foulValueMod: 1, maxDice: 7 },
  { minCards: 13, maxCards: Infinity, fairValueMod: -2, foulValueMod: 2, maxDice: 8, portDiscount: 1 },
];

/** Zwraca próg Madness dla danej liczby kart Regret (p.20: "Madness jest śledzone
 *  w czasie rzeczywistym przez liczbę kart Regret"). */
export function getMadnessTier(regretCardCount: number): MadnessTier {
  const tier = MADNESS_TABLE.find((t) => regretCardCount >= t.minCards && regretCardCount <= t.maxCards);
  return tier ?? MADNESS_TABLE[MADNESS_TABLE.length - 1];
}
