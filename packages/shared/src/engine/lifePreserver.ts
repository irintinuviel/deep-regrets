import { PlayerEngineState } from './types';
import { EngineError } from './errors';

export interface DiceRollResult {
  playerId: string;
  total: number;
}

/** THROW THE LIFE PRESERVER (p.8): wygrywa najwyższa suma kości Fresh, a przy
 *  remisie gracz, który jest wcześniej w kolejce. `turnOrder` zaczyna się od
 *  pierwszego gracza dnia. */
export function determineLifePreserverWinner(rolls: DiceRollResult[], turnOrder: string[]): string | null {
  if (rolls.length === 0) return null;
  const maxTotal = Math.max(...rolls.map((r) => r.total));
  const winners = rolls.filter((r) => r.total === maxTotal).map((r) => r.playerId);
  if (winners.length === 1) return winners[0];
  return turnOrder.find((id) => winners.includes(id)) ?? winners[0];
}

/** Zwycięzca "daje [Life Preserver] innemu graczowi wg własnego wyboru" —
 *  wymaga interakcji gracza, warstwa wywołująca (GameRoom) zbiera tę decyzję
 *  i woła tę funkcję z wybranym odbiorcą. */
export function giveLifePreserver(fromPlayer: PlayerEngineState, toPlayer: PlayerEngineState): void {
  if (fromPlayer.id === toPlayer.id) throw new EngineError('You cannot give the Life Preserver to yourself');
  fromPlayer.hasLifePreserver = false;
  toPlayer.hasLifePreserver = true;
}

/** USE THE LIFE PRESERVER na morzu (p.10): odrzuć, żeby zmniejszyć Difficulty
 *  jednej ryby o 2. Zwraca wartość redukcji — silnik wywołujący (fishing.ts,
 *  przez equippedDifficultyModifier) faktycznie ją stosuje. */
export function useLifePreserverAtSea(player: PlayerEngineState): number {
  if (!player.hasLifePreserver) throw new EngineError('You do not have the Life Preserver');
  player.hasLifePreserver = false;
  return 2;
}

/** USE THE LIFE PRESERVER w Porcie (p.17): odrzuć, żeby zmniejszyć koszt
 *  jednego przedmiotu/kości Tackle o 2$. */
export function useLifePreserverAtPort(player: PlayerEngineState): number {
  if (!player.hasLifePreserver) throw new EngineError('You do not have the Life Preserver');
  player.hasLifePreserver = false;
  return 2;
}
