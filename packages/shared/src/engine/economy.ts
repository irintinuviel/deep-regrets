import { PlayerEngineState } from './types';

/**
 * POTWIERDZONY limit fizycznego licznika Fishbucks (na wyraźne żądanie) —
 * planszetka Anglera (p.6, "Fishcoin"/FishbuckTracker) ma wydrukowany
 * numerowany tor 0-10, więc gracz NIGDY nie może mieć więcej niż 10
 * Fishbucks naraz — nadwyżka ponad limit jest po prostu tracona (nie
 * "czeka" na później, nie zawija się).
 */
export const MAX_FISHBUCKS = 10;

/**
 * JEDYNY poprawny sposób na ZWIĘKSZENIE Fishbucks gracza — zaciska wynik do
 * MAX_FISHBUCKS. Używać WSZĘDZIE zamiast bezpośredniego `player.fishbucks +=
 * amount` (sprzedaż ryb, przyszłe efekty kart typu GAIN_MONEY/Fishcoin tails
 * itp.) — bezpośrednia mutacja pomija limit.
 */
export function gainFishbucks(player: PlayerEngineState, amount: number): void {
  player.fishbucks = Math.min(MAX_FISHBUCKS, player.fishbucks + amount);
}
