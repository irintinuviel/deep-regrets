/**
 * Czyste funkcje kolejności tur, używane przez dayPhaseMachine. Wydzielone
 * osobno, żeby dało się je przetestować bez ceremonii XState (setup aktora,
 * subskrypcje itd.) — to jest dokładnie ta logika, którą łatwo pomylić
 * (kto następny, kto ostatni, ile tur zostało).
 */

/** Zwraca id następnego gracza w kolejności zegarowej, który jeszcze nie spasował,
 *  zaczynając PO graczu `afterPlayerId` (lub od firstPlayerIndex, jeśli null).
 *  Zwraca null, jeśli wszyscy spasowali. */
export function nextActivePlayer(
  playerOrder: string[],
  firstPlayerIndex: number,
  passedPlayers: ReadonlySet<string>,
  afterPlayerId: string | null,
): string | null {
  if (playerOrder.length === 0) return null;
  const activeCount = playerOrder.length - passedPlayers.size;
  if (activeCount <= 0) return null;

  const startIdx =
    afterPlayerId === null
      ? firstPlayerIndex
      : (playerOrder.indexOf(afterPlayerId) + 1) % playerOrder.length;

  for (let i = 0; i < playerOrder.length; i++) {
    const idx = (startIdx + i) % playerOrder.length;
    const candidate = playerOrder[idx];
    if (!passedPlayers.has(candidate)) return candidate;
  }
  return null;
}

/** Czy dokładnie jeden gracz został aktywny (reszta spasowała) — warunek
 *  wejścia w fazę LAST TO PASS (p.9 rulebooka). */
export function isLastToPass(playerOrder: string[], passedPlayers: ReadonlySet<string>): boolean {
  return playerOrder.length - passedPlayers.size === 1;
}

/** Liczba "ostatnich tur" wg p.9: 2 na morzu, 4 w porcie. */
export function finalTurnsAllowed(location: 'sea' | 'port'): number {
  return location === 'sea' ? 2 : 4;
}
