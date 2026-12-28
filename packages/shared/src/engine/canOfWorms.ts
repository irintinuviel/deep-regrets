import { PlayerEngineState, ShoalState } from './types';
import { FishCard } from '../types/fish';
import { EngineError } from './errors';

/**
 * USE YOUR CAN OF WORMS (p.10): "Before revealing, you can flip your worms to
 * peek at a Fish and decide to put it back on either the top or bottom of the
 * Shoal." To WOLNA akcja (nie liczy się jako Twoja akcja w turze, p.10 "You
 * may also do any of the following on your turn, they don't count as
 * actions") — wywołujący (GameRoom) NIE powinien wołać consumeTurn() po niej.
 *
 * Modelujemy to jako DWA kroki (peek, potem decyzja), bo w realnej grze
 * gracz najpierw WIDZI kartę, a dopiero potem decyduje — nie da się tego
 * uczciwie zamknąć w jednym komunikacie bez ujawniania karty z góry.
 */

/** Krok 1: odwróć Can of Worms (jednorazowo na dziś) i podejrzyj wierzch
 *  wskazanego shoala. Rzuca, jeśli Can of Worms jest już odwrócony (użyty
 *  dzisiaj) albo shoal ma już odkrytą kartę (peek ma sens tylko PRZED
 *  odkryciem, p.10: "Before revealing"). */
export function peekWithCanOfWorms(player: PlayerEngineState, shoal: ShoalState): FishCard {
  if (!player.canOfWorms.faceUp) {
    throw new EngineError('Can of Worms is already used');
  }
  if (shoal.revealed !== null) {
    throw new EngineError('This shoal already has a revealed fish');
  }
  const top = shoal.hidden[shoal.hidden.length - 1];
  if (!top) throw new EngineError('This shoal is empty');
  player.canOfWorms.faceUp = false; // zużyty na dziś, niezależnie od decyzji w kroku 2
  return top;
}

/** Krok 2: zdecyduj, czy podejrzana karta zostaje na wierzchu (no-op) czy
 *  wraca na SPÓD ukrytej talii shoala. Idempotentne względem tego, KTÓRA
 *  karta była podejrzana — zawsze działa na aktualnym wierzchu, więc nie
 *  trzeba pamiętać stanu między krokiem 1 a 2 (nic innego nie mogło
 *  zmienić wierzchu shoala pomiędzy peek a decyzją w tej samej turze). */
export function resolveCanOfWormsPlacement(shoal: ShoalState, moveToBottom: boolean): void {
  if (!moveToBottom) return; // karta zostaje na wierzchu — nic do zrobienia
  const top = shoal.hidden.pop();
  if (!top) throw new EngineError('This shoal is empty');
  shoal.hidden.unshift(top);
}
