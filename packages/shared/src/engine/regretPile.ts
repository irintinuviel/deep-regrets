import { PlayerEngineState, RegretDrawPile, RegretCard } from './types';
import { EngineError } from './errors';

/**
 * DRAWING REGRETS (p.18): dobierz z wierzchu talii dobierania, w sekrecie.
 * Jeśli talia dobierania jest pusta, dobierz z talii odrzuconych (czyli:
 * przetasuj discard w draw). Przypadek "wszyscy gracze mają wszystkie karty" —
 * pominięty tutaj (skrajny brzeg, patrz TODO), rzuca EngineError zamiast cichego
 * zawieszenia.
 */
export function drawRegret(pile: RegretDrawPile, targetHand: RegretCard[]): void {
  if (pile.drawPile.length === 0) {
    if (pile.discardPile.length === 0) {
      // TODO(engine): reguła "weź losową kartę od innego gracza" wymaga dostępu
      // do rąk wszystkich graczy — nieobsłużone w tej czystej funkcji, silnik
      // wywołujący musi to obsłużyć na wyższym poziomie (ma dostęp do GameState).
      throw new EngineError('There are no Regrets left');
    }
    pile.drawPile = pile.discardPile;
    pile.discardPile = [];
  }
  const card = pile.drawPile.pop();
  if (card === undefined) throw new EngineError('There are no Regrets left');
  targetHand.push(card);
}

/** DISCARDING REGRETS (p.18): odłóż na wierzch discard pile, zakryte.
 *  ZGŁOSZONY BŁĄD (skorygowane): wcześniejsza wersja NIE pozwalała wskazać
 *  KONKRETNEJ karty — zawsze albo losowo, albo ostatnią w kolejności.
 *  Wartości kart Regret są widoczne TYLKO dla właściciela ręki (p.18: "look
 *  at it in secret") — gracz powinien móc świadomie wybrać, KTÓRĄ ze swoich
 *  kart odrzucić (np. tę o najwyższej wartości), nie tylko zgodzić się na
 *  arbitralny wybór silnika. */
export function discardRegret(
  targetHand: RegretCard[],
  pile: RegretDrawPile,
  opts: { random?: boolean; index?: number } = {},
): void {
  if (targetHand.length === 0) return; // nic do odrzucenia — brak karty nie jest błędem
  let idx: number;
  if (opts.index !== undefined) {
    if (opts.index < 0 || opts.index >= targetHand.length) {
      throw new EngineError(`Invalid Regret card: ${opts.index}`);
    }
    idx = opts.index;
  } else {
    idx = opts.random ? Math.floor(Math.random() * targetHand.length) : targetHand.length - 1;
  }
  const [card] = targetHand.splice(idx, 1);
  pile.discardPile.push(card);
}

/** "Discard N Regret" bez "random" (p.18: "select one"): wybiera gracz. Gdy i tak oddaje wszystko, nie ma czego wybierać. */
export function requireRegretDiscard(player: PlayerEngineState, pile: RegretDrawPile, count: number): void {
  const total = (player.regretsToDiscard ?? 0) + count;
  player.regretsToDiscard = total;
  if (player.regretHand.length <= total) discardChosenRegrets(player, pile, player.regretHand.map((_, i) => i));
}

/** Ile kart gracz musi teraz wskazać. */
export function regretsToChoose(player: PlayerEngineState): number {
  return Math.min(player.regretsToDiscard ?? 0, player.regretHand.length);
}

export function discardChosenRegrets(player: PlayerEngineState, pile: RegretDrawPile, indices: number[]): void {
  const needed = regretsToChoose(player);
  if (!player.regretsToDiscard) throw new EngineError('You have no Regret to discard');
  if (new Set(indices).size !== indices.length || indices.length !== needed) {
    throw new EngineError(`Choose exactly ${needed} ${needed === 1 ? 'Regret' : 'Regrets'}`);
  }
  if (indices.some((i) => !player.regretHand[i])) throw new EngineError('Invalid Regret card');
  for (const index of [...indices].sort((a, b) => b - a)) discardRegret(player.regretHand, pile, { index });
  player.regretsToDiscard = 0;
}
