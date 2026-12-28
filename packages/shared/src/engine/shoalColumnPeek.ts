import { ShoalState } from './types';
import { FishCard } from '../types/fish';
import { EngineError } from './errors';

/**
 * ZGŁOSZONA NOWA MECHANIKA: "Obsłuż Curious spyglass - peek całej
 * kolumny shoali." Plansza to 3 głębokości × 3 kolumny = 9 shoali
 * (buildShoals: Depth1[0,1,2], Depth2[3,4,5], Depth3[6,7,8]) — KOLUMNA =
 * index % 3. Zwraca WIERZCH każdego z 3 shoali tej kolumny (Depth I/II/
 * III), BEZ ich odkrywania publicznie ani przekładania — czysty podgląd
 * (glosariusz p.28: "Look at the top card of a Shoal without revealing
 * it or showing it to other players"), analogicznie do PEEK_FISH.
 */
export function resolveColumnPeekChoice(allShoals: ShoalState[], column: number): (FishCard | null)[] {
  if (column < 0 || column > 2) throw new EngineError(`Invalid column: ${column}`);
  const result: (FishCard | null)[] = [];
  for (let depthIdx = 0; depthIdx < 3; depthIdx++) {
    const shoal = allShoals[depthIdx * 3 + column];
    result.push(shoal && shoal.hidden.length > 0 ? shoal.hidden[shoal.hidden.length - 1] : null);
  }
  return result;
}

/**
 * ZGŁOSZONA NOWA MECHANIKA: "Obsłuż Diving Lantern, Rod of the Deep
 * (peek top 2) i Rod of the Infinite (peek top 3) z okienkiem
 * wyskakującym do przesuwania kart w jakiej kolejności chcę." Krok 1:
 * WYCIĄGA (nie odkrywa publicznie) wierzchnie `count` kart Shoala, do
 * pokazania graczowi PRYWATNIE — WOŁAJĄCY (GameRoom.ts) musi zapamiętać
 * te karty jako "oczekujący wybór kolejności" i wywołać
 * `applyShoalReorderChoice` po decyzji gracza. Rzuca, jeśli Shoal ma już
 * odkrytą kartę (peek/reorder ma sens tylko na UKRYTEJ talii, tak jak
 * PEEK_FISH) albo jest pusty.
 */
export function peekTopOfShoalForReorder(shoal: ShoalState, count: number): FishCard[] {
  if (shoal.revealed !== null) {
    throw new EngineError('This shoal already has a revealed fish');
  }
  if (shoal.hidden.length === 0) {
    throw new EngineError('This shoal is empty');
  }
  const n = Math.min(count, shoal.hidden.length);
  // Wierzch talii to KONIEC tablicy (hidden.pop() = wierzch, patrz
  // revealFish) — bierzemy OSTATNIE `n` elementów, w kolejności OD
  // WIERZCHU (pierwszy element zwróconej tablicy = TERAZ na wierzchu).
  return shoal.hidden.slice(shoal.hidden.length - n).reverse();
}

/**
 * Krok 2: gracz wskazał NOWĄ kolejność (tablica id kart, PIERWSZY = nowy
 * wierzch) — wstawiamy je z powrotem na wierzch Shoala w TEJ kolejności.
 * `peekedFishIds` musi zawierać DOKŁADNIE te same id, co wcześniej
 * zwrócone przez `peekTopOfShoalForReorder` (żadnej brakującej/dodatkowej
 * — to przełożenie, nie wybór podzbioru).
 */
export function applyShoalReorderChoice(shoal: ShoalState, peekedFish: FishCard[], newOrderIds: string[]): void {
  if (newOrderIds.length !== peekedFish.length || new Set(newOrderIds).size !== peekedFish.length) {
    throw new EngineError('The new order must contain the same cards');
  }
  const byId = new Map(peekedFish.map((f) => [f.id, f]));
  const reordered: FishCard[] = [];
  for (const id of newOrderIds) {
    const fish = byId.get(id);
    if (!fish) throw new EngineError('The new order must contain the same cards');
    reordered.push(fish);
  }
  // Usuwamy pierwotne `peekedFish.length` kart z wierzchu (są tam wciąż,
  // peek ich nie ruszał) i wstawiamy PRZEŁOŻONE z powrotem — OSTATNI
  // element `reordered` (czyli newOrderIds[newOrderIds.length-1], NOWY
  // "najgłębszy" z podglądniętych) trafia na koniec hidden.push jako
  // PIERWSZY, żeby newOrderIds[0] (nowy wierzch) wylądował jako OSTATNI
  // element tablicy (bo hidden.pop() = wierzch).
  shoal.hidden.splice(shoal.hidden.length - peekedFish.length, peekedFish.length);
  for (let i = reordered.length - 1; i >= 0; i--) {
    shoal.hidden.push(reordered[i]);
  }
}

/** Abyssal Star: wierzchnie zakryte karty trzech Shoali jednej głębokości. */
export function resolveRowPeekChoice(allShoals: ShoalState[], row: number): (FishCard | null)[] {
  if (![0, 1, 2].includes(row)) throw new EngineError(`Invalid row: ${row}`);
  return allShoals.slice(row * 3, row * 3 + 3).map((s) => s.hidden[s.hidden.length - 1] ?? null);
}
