import { FishCard } from '../types/fish';
import { MadnessTier, getMadnessTier } from '../rules/madnessTable';
import { PlayerEngineState, RegretDrawPile } from './types';
import { gainFishbucks } from './economy';
import { EngineError } from './errors';
import { drawRegretsForPlayer, fishHasPreventSell } from './mountedPassiveAbilities';

export interface SellResult {
  fishbucksGained: number;
  /** Foul Fish zawsze ciągną kartę Regret przy sprzedaży (p.16: "If the Fish
   *  you sold was Foul, you must draw one Regret card"). Wykonanie DRAW_REGRET
   *  zostaje po stronie wywołującego (ma dostęp do RegretDrawPile), ta funkcja
   *  tylko sygnalizuje, że trzeba to zrobić. */
  mustDrawRegret: boolean;
}

/**
 * SELL FISH (p.16): wartość modyfikowana przez aktualny Madness. Foul Fish
 * zawsze sprzedaje się za wartość PRZED naliczeniem Regret za sprzedaż (p.16,
 * przypis: "Foul Fish always sell for their current Value, before you draw
 * the Regret card for selling them") — czyli modyfikator Madness liczony jest
 * względem STANU SPRZED ewentualnego nowego Regretu, co i tak jest naturalną
 * kolejnością wykonania (najpierw policz cenę, potem dociągnij kartę).
 *
 * ZAŁOŻENIE (do potwierdzenia): rulebook nie precyzuje explicite floor na 0
 * dla ujemnej wartości po modyfikatorze Madness. Przykład scoringu (p.20-21)
 * pokazuje "Value 2, -2 Madness = 0", ale to nie dowodzi flooringu przy
 * wartościach, które zeszłyby PONIŻEJ zera. Tu zakładamy floor(0) — sprzedaż
 * za ujemną kwotę nie ma sensu mechanicznego.
 */
export function sellFish(fish: FishCard, madnessTier: MadnessTier): SellResult {
  // ZGŁOSZONE SKORYGOWANIE: "nie dało się jej sprzedać" (Orca/Eversquid) —
  // patrz fishHasPreventSell w mountedPassiveAbilities.ts.
  if (fishHasPreventSell(fish)) {
    throw new EngineError(`"${fish.name}" cannot be sold`);
  }
  const baseValue = fish.value ?? 0;
  const modifier = fish.type === 'foul' ? madnessTier.foulValueMod : fish.type === 'fair' ? madnessTier.fairValueMod : 0;
  const finalValue = Math.max(0, baseValue + modifier);

  return {
    fishbucksGained: finalValue,
    mustDrawRegret: fish.type === 'foul',
  };
}

/** Wartość ryby po modyfikatorze Madness — bez sprzedaży, używane też przy
 *  scoringu końcowym (p.22: "Fish in hand/mounted are scored by their printed
 *  Value modified by your current level on the Madness tracker"). */
export function applyMadnessValue(fish: Pick<FishCard, 'value' | 'type'>, madnessTier: MadnessTier): number {
  if (fish.value == null) return 0; // brak nadrukowanej wartości (np. Whispering Skull) to nie to samo co 0 (Orca)
  const baseValue = fish.value;
  const modifier = fish.type === 'foul' ? madnessTier.foulValueMod : fish.type === 'fair' ? madnessTier.fairValueMod : 0;
  return Math.max(0, baseValue + modifier);
}

export interface BatchSellEntry {
  fish: FishCard;
  fishbucksGained: number;
  drewRegret: boolean;
}

/**
 * Sprzedaje WIELE ryb w JEDNEJ akcji, w DOKŁADNIE zadanej przez gracza
 * kolejności (na wyraźne żądanie: "kolejność jest ważna, chcę móc przesuwać
 * karty... kolejność sprzedawania liczy się dla obliczania bonusów zależnych
 * od liczby regret"). KLUCZOWE: próg Madness jest przeliczany DYNAMICZNIE
 * PRZED każdą pojedynczą sprzedażą w partii, na podstawie AKTUALNEJ (w danym
 * momencie sprzedaży, NIE sprzed całej partii) liczby kart Regret — sprzedaż
 * ryby Foul w trakcie partii ciągnie kartę Regret (p.16), co może podnieść
 * próg Madness i zmienić wycenę WSZYSTKICH kolejnych ryb w TEJ SAMEJ partii.
 * Dlatego kolejność sprzedaży faktycznie wpływa na łączny zysk — to nie jest
 * kosmetyczna funkcja UI, tylko realna mechanika ekonomiczna.
 *
 * Rzuca, jeśli KTÓRAKOLWIEK wskazana ryba nie znajduje się (już) w ręce
 * gracza — CAŁA partia jest wtedy odrzucana (nic nie sprzedaje się
 * częściowo), żeby uniknąć niejednoznacznego stanu pośredniego.
 */
export function sellFishBatch(
  player: PlayerEngineState,
  fishIdsInOrder: string[],
  regretPile: RegretDrawPile,
): BatchSellEntry[] {
  if (fishIdsInOrder.length === 0) {
    throw new EngineError('Choose at least one fish to sell');
  }
  const uniqueIds = new Set(fishIdsInOrder);
  if (uniqueIds.size !== fishIdsInOrder.length) {
    throw new EngineError('The same fish was chosen twice');
  }
  // Walidacja PRZED jakąkolwiek mutacją — cała partia rzuca błąd razem,
  // zamiast sprzedać część i przerwać w połowie.
  for (const id of fishIdsInOrder) {
    const fish = player.handFish.find((f) => f.id === id);
    if (!fish) {
      throw new EngineError('That fish is no longer in your hand');
    }
    // ZGŁOSZONE SKORYGOWANIE: sprawdzenie TUTAJ (nie tylko wewnątrz
    // sellFish niżej) — inaczej ryba zostałaby USUNIĘTA z ręki (splice w
    // pętli poniżej) PRZED tym, jak sellFish rzuci błąd, zostawiając
    // niespójny stan (ryba zniknęła, ale gracz nie dostał zapłaty).
    if (fishHasPreventSell(fish)) {
      throw new EngineError(`"${fish.name}" cannot be sold`);
    }
  }

  const entries: BatchSellEntry[] = [];
  for (const id of fishIdsInOrder) {
    const idx = player.handFish.findIndex((f) => f.id === id);
    const [fish] = player.handFish.splice(idx, 1);
    // Próg Madness PRZELICZANY NA NOWO za każdym razem — odzwierciedla
    // WSZYSTKIE karty Regret dociągnięte przez WCZEŚNIEJSZE sprzedaże z TEJ
    // SAMEJ partii, nie tylko stan sprzed całej operacji.
    const tier = getMadnessTier(player.regretHand.length);
    const result = sellFish(fish, tier);
    // ZGŁOSZONY LIMIT: max 10 Fishbucks (fizyczny tor licznika) — nadwyżka
    // jest tracona, nie "czeka" na później.
    gainFishbucks(player, result.fishbucksGained);
    if (result.mustDrawRegret) {
      drawRegretsForPlayer(regretPile, player, 1);
    }
    entries.push({ fish, fishbucksGained: result.fishbucksGained, drewRegret: result.mustDrawRegret });
  }
  return entries;
}
