import { EngineDie, PlayerEngineState } from './types';
import { refreshDice } from './dice';
import { EngineError } from './errors';

/**
 * MUSTER YOUR COURAGE (p.8, Refresh phase, krok 1) — na wyraźne żądanie,
 * pełna interaktywność zamiast wcześniejszej automatyki:
 *
 *   "Each player takes all dice from their Spent Pool and as many dice as
 *   they wish from their Fresh Pool and rolls them. Then they can place any
 *   dice into the Fresh Pool, up to the number allowed by their current Max
 *   Dice on their Madness tracker. Any excess dice are placed into the
 *   Spent Pool."
 *
 * DWA OSOBNE kroki, każdy wymaga decyzji gracza:
 *   1. `rollRefreshCandidates` — Spent Pool przerzuca się OBOWIĄZKOWO;
 *      Fresh Pool przerzuca się TYLKO na życzenie (gracz wskazuje KTÓRE
 *      indeksy). Kości Fresh NIEwskazane zachowują swoją WCZORAJSZĄ
 *      wartość. Wynik to połączona pula "kandydatów" — jeszcze NIC nie
 *      trafia do faktycznych puli gracza.
 *   2. `applyActiveDiceSelection` — gracz wybiera, które z kandydatów
 *      umieścić w AKTYWNEJ puli Fresh (do limitu Max Dice — jeśli ma np.
 *      limit 4, a kandydatów jest 5, wybiera dokładnie do 4). Reszta idzie
 *      do Spent Pool.
 */

/** Etap 1: przerzuca WSZYSTKIE kości ze Spent Pool + wskazane indeksy z
 *  Fresh Pool. Zwraca połączoną pulę kandydatów (kolejność: najpierw
 *  WSZYSTKIE dawne Fresh — część przerzucona, część nie — potem WSZYSTKIE
 *  dawne Spent, wszystkie przerzucone). NIE modyfikuje `player.freshDice`/
 *  `player.spentDice` — te zostają nietknięte do czasu etapu 2 (żeby błędny
 *  wybór w etapie 2 dał się bezpiecznie odrzucić bez efektów ubocznych). */
export function rollRefreshCandidates(
  player: PlayerEngineState,
  freshIndicesToReroll: number[],
  rng: () => number = Math.random,
): EngineDie[] {
  const uniqueIndices = new Set(freshIndicesToReroll);
  if (uniqueIndices.size !== freshIndicesToReroll.length) {
    throw new EngineError('The same die was chosen twice');
  }
  for (const i of freshIndicesToReroll) {
    if (i < 0 || i >= player.freshDice.length) {
      throw new EngineError(`Invalid die: ${i}`);
    }
  }

  // Kopie, żeby NIE mutować player.freshDice/spentDice na tym etapie.
  const freshCopies = player.freshDice.map((d) => ({ ...d }));
  const spentCopies = player.spentDice.map((d) => ({ ...d }));

  const freshToReroll = freshCopies.filter((_, i) => uniqueIndices.has(i));
  refreshDice(freshToReroll, freshToReroll.length, rng); // mutuje obiekty W MIEJSCU — te same referencje co w freshCopies
  refreshDice(spentCopies, spentCopies.length, rng); // Spent Pool: OBOWIĄZKOWO wszystkie

  return [...freshCopies, ...spentCopies];
}

/** Etap 2: gracz wybrał `activeIndices` z puli `candidates` (zwróconej przez
 *  `rollRefreshCandidates`) do umieszczenia w AKTYWNEJ puli Fresh — do
 *  limitu `maxDice`. Reszta kandydatów trafia do Spent Pool. TERAZ (i
 *  dopiero teraz) modyfikuje faktyczne `player.freshDice`/`spentDice`. */
export function applyActiveDiceSelection(
  player: PlayerEngineState,
  candidates: EngineDie[],
  activeIndices: number[],
  maxDice: number,
): void {
  if (activeIndices.length > maxDice) {
    throw new EngineError(`You can choose up to ${maxDice} active dice`);
  }
  const uniqueIndices = new Set(activeIndices);
  if (uniqueIndices.size !== activeIndices.length) {
    throw new EngineError('The same die was chosen twice');
  }
  for (const i of activeIndices) {
    if (i < 0 || i >= candidates.length) {
      throw new EngineError(`Invalid die: ${i}`);
    }
  }

  const active: EngineDie[] = [];
  const spent: EngineDie[] = [];
  candidates.forEach((die, i) => {
    if (uniqueIndices.has(i)) active.push(die);
    else spent.push(die);
  });
  player.freshDice = active;
  player.spentDice = spent;
}

/** Suma wartości kości. Do rzutu o Life Preserver (p.8) liczą się TYLKO kości,
 *  które trafiły do Fresh, więc wołamy to po zakończeniu wyboru (etap 2). */
export function candidateDiceTotal(candidates: EngineDie[]): number {
  return candidates.reduce((sum, d) => sum + d.value, 0);
}
