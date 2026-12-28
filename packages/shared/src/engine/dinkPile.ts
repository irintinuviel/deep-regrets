import { DinkCard } from '../types/dink';
import { DinkDrawPile } from './types';

/** CATCHING DINKS (p.11): dobierz wierzch talii Dinków. Jeśli pusta, przetasuj
 *  discard w draw (analogicznie do Regret, p.18) — rulebook nie precyzuje
 *  explicite tego przypadku dla Dinków, ale to jedyna sensowna reguła
 *  zapasowa (13 kart w talii, mogłaby się wyczerpać w dłuższej grze). */
export function drawDink(pile: DinkDrawPile): DinkCard | null {
  if (pile.drawPile.length === 0) {
    pile.drawPile = pile.discardPile;
    pile.discardPile = [];
  }
  return pile.drawPile.pop() ?? null; // pusta talia: gracz po prostu nic nie dostaje
}

/** Odrzucenie Dinka po użyciu jego efektu (p.10: "discard them to the bottom
 *  of their respective decks" — modelujemy jako discard pile + reshuffle). */
export function discardDink(dink: DinkCard, pile: DinkDrawPile): void {
  pile.discardPile.push(dink);
}
