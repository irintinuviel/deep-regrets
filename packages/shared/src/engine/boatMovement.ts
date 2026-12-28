import { PlayerEngineState } from './types';
import { spendDice, SpendDiceResult } from './spendDice';
import { EngineError } from './errors';

/**
 * DROP SINKERS jako JAWNA, osobna akcja (na wyraźne żądanie: "żeby przejść
 * shoal niżej muszę wydać kość" — nie powinno być możliwości
 * odkrywania/łowienia ryb na głębokości, na której łódka jeszcze nie jest).
 * ZASTĘPUJE wcześniejsze automatyczne dzielenie zaznaczonych kości na
 * "sinker"/"payment" wewnątrz payOrDecline — teraz gracz musi NAJPIERW
 * przesunąć łódkę (osobna, WOLNA akcja — nie konsumuje tury, analogicznie
 * do Reveal/Eat/Peek — p.10), a DOPIERO POTEM Reveal/Fish jest w ogóle
 * dostępny na tej głębokości (patrz GameRoom.ts: REVEAL_FISH/FISH_ACTION
 * teraz odrzucają próbę, jeśli `shoal.depth !== player.boatDepth`).
 *
 * ZGŁOSZONY BŁĄD (skorygowane): wcześniejsza wersja auto-wybierała
 * NAJNIŻSZĄ wartościowo kość bez pytania gracza — "żeby zejść głębiej
 * trzeba zaznaczyć kość do wydania!" — teraz gracz MUSI jawnie wskazać
 * KTÓRĄ konkretną kość (dowolnej wartości, p.11 — silnik nie sprawdza
 * wartości, tylko że indeks jest prawidłowy).
 */
export function moveBoatDown(player: PlayerEngineState, diceIndex: number): SpendDiceResult {
  if (player.boatDepth >= 3) {
    throw new EngineError('Your boat is already at the deepest level');
  }
  if (player.freshDice.length === 0) {
    throw new EngineError('You need a die to go deeper');
  }
  if (diceIndex < 0 || diceIndex >= player.freshDice.length || !Number.isInteger(diceIndex)) {
    throw new EngineError('Select a die to spend');
  }
  const result = spendDice(player, [diceIndex]);
  player.boatDepth = (player.boatDepth + 1) as 1 | 2 | 3;
  return result;
}
