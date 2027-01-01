import { PlayerEngineState, RegretCard, RegretDrawPile } from './types';
import { drawRegret } from './regretPile';
import { FishCard } from '../types/fish';
import { EffectNode } from '../types/effects';
import { EngineError } from './errors';

/**
 * ZGŁOSZONY BRAK: "czy obsługiwana jest właściwość ryby MOUNT_TO_PLAYER i
 * umiejętności pasywne ryb przyczepionych na zawsze do gracza, np Iron
 * Coffin czy Whispering Skull?" — MOUNT_TO_PLAYER(SELF) samo w sobie JEST
 * obsługiwane (fishing.ts, auto-montaż zamiast trafienia do ręki), ale
 * KAŻDA z dwóch kart ma DODATKOWO `MODIFIER:PASSIVE(...)` w tej samej
 * sekwencji onCatch — trwałą zdolność, którą gracz może wykorzystywać
 * WIELOKROTNIE, dopóki ryba pozostaje zamontowana. Ten fragment sekwencji
 * był CAŁKOWICIE nieobsłużony (executeEffect.ts zwracał dla
 * `trigger_binding` cichy 'resolved' z komentarzem sugerującym, że
 * faktyczna rejestracja dzieje się "gdzie indziej w server/engine" — nic
 * nigdzie tego nie robiło). Ten plik to bespoke, jawna obsługa (jak
 * mounting.ts dla Cloche) — nazwa karty jest jedynym niezawodnym sposobem
 * rozpoznania, KTÓRA pasywna zdolność ma zastosowanie (generyczny parser
 * DSL nie jest w stanie sam wywnioskować znaczenia "ANYTIME ->
 * OFFER_TO_PLAYER(...)" ani "ONCE_PER_TURN(MAY(PEEK_FISH))" bez
 * dedykowanego kodu wykonawczego).
 */

function treeHas(node: EffectNode | undefined, matches: (call: Extract<EffectNode, { type: 'call' }>) => boolean): boolean {
  if (!node) return false;
  if (node.type === 'sequence') return node.effects.some((e) => treeHas(e, matches));
  if (node.type !== 'call') return false;
  return matches(node) || node.args.some((a) => a.kind === 'effect' && treeHas(a.value, matches));
}

const mountsToPlayer = (node: EffectNode | undefined) => treeHas(node, (c) => c.name === 'MOUNT_TO_PLAYER' || c.name === 'DISPLAY_FACE_UP');

/** MOUNT_TO_PLAYER(SELF) i DISPLAY_FACE_UP (Parasitic Larvae) znaczą to samo: karta zostaje przy graczu na stałe (attachedFish). */
export function attachesToPlayer(fish: Pick<FishCard, 'abilities'>): boolean {
  return mountsToPlayer(fish.abilities?.onCatch) || mountsToPlayer(fish.abilities?.onReveal);
}

/** Zdolności obowiązkowe, których nie można zignorować nawet z Rod of the Dead:
 *  przyczepienie karty do gracza i rekiny zjadające małą rybę. */
export function isMandatoryAbility(node: EffectNode | undefined): boolean {
  return mountsToPlayer(node)
    || treeHas(node, (c) => c.name === 'DISCARD_FISH' && c.args.some((a) => a.kind === 'condition' && a.key === 'SIZE'));
}

export const fishHasPreventSell = attachesToPlayer;
export const fishHasPreventTrophy = attachesToPlayer;

function hasAttachedFishNamed(player: PlayerEngineState, name: string): boolean {
  return player.attachedFish.some((f) => f.name === name);
}

/** Whispering Skull (p.27 Appendix): "This can't be sold and has no Value.
 *  It only allows you to peek at a Fish and does NOT allow you to place it
 *  on the bottom of the Shoal like Can of Worms." — DSL:
 *  `ONCE_PER_TURN(MAY(PEEK_FISH))`. Czysty podgląd, bez żadnej decyzji
 *  następczej (w przeciwieństwie do Can of Worms). */
export function canUseWhisperingSkullPeek(player: PlayerEngineState, alreadyUsedThisTurn: boolean): void {
  if (!hasAttachedFishNamed(player, 'Whispering Skull')) {
    throw new EngineError('You do not have the Whispering Skull');
  }
  if (alreadyUsedThisTurn) {
    throw new EngineError('Whispering Skull was already used this turn');
  }
}

export function peekTopOfShoalViaWhisperingSkull(hidden: FishCard[]): FishCard | null {
  if (hidden.length === 0) return null;
  return hidden[hidden.length - 1];
}

/** Iron Coffin (onCatch, Depth II): "ANYTIME -> OFFER_TO_PLAYER(GIVE_CARD
 *  (REGRET, MAX:2), ON_ACCEPT:REFRESH_DICE(1, TARGET_PLAYER))" — właściciel
 *  może OFEROWAĆ innemu graczowi jedną ze swoich (jawnie wskazanych) kart
 *  Regret o WARTOŚCI ≤2 (widocznej tylko właścicielowi, stąd walidacja
 *  TU, nie po stronie proszącego), w zamian za przerzucenie 1 kości
 *  ADRESATA (nie oferującego) — jeśli adresat zaakceptuje. */
/**
 * ZGŁOSZONE SKORYGOWANIE: "wymiany 2 swoich regret cards na refresh 1
 * kości" — MAX:2 w danych DSL (GIVE_CARD(REGRET, MAX:2)) oznacza LICZBĘ
 * kart (DWIE), nie wartość maksymalną jednej karty — poprzednia
 * interpretacja (≤2 wartości) była błędna. Waliduje TAKŻE dostępność
 * CELU: "można to zaoferować tylko graczowi, który może mieć jeszcze
 * aktywną kość [wolne miejsce w Fresh Pool wg Max Dice] i ma jakieś w
 * puli zużytych [Spent Pool]" — inaczej REFRESH_DICE nie miałby żadnego
 * efektu, oferta byłaby pusta.
 */
export function offerIronCoffinRegretTrade(
  player: PlayerEngineState,
  regretIndices: [number, number],
  target: PlayerEngineState,
  targetMaxDice: number,
): void {
  if (!hasAttachedFishNamed(player, 'Iron Coffin')) {
    throw new EngineError('You do not have the Iron Coffin');
  }
  const [a, b] = regretIndices;
  if (a === b) {
    throw new EngineError('Choose two different Regrets');
  }
  for (const idx of regretIndices) {
    if (idx < 0 || idx >= player.regretHand.length) {
      throw new EngineError(`Invalid Regret card: ${idx}`);
    }
  }
  if (target.freshDice.length >= targetMaxDice) {
    throw new EngineError('That player already has the maximum number of active dice');
  }
  if (target.spentDice.length === 0) {
    throw new EngineError('That player has no spent dice');
  }
}

/** Rozstrzygnięcie oferty (adresat akceptuje) — OBIE karty PRZECHODZĄ od
 *  oferującego do adresata, adresat dostaje przerzut 1 kości (Spent Pool
 *  -> Fresh Pool, zwalidowane wcześniej w offerIronCoffinRegretTrade, więc
 *  tu zawsze jest coś do przerzucenia). */
export function acceptIronCoffinTrade(
  offeringPlayer: PlayerEngineState,
  offeringRegretIndices: [number, number],
  acceptingPlayer: PlayerEngineState,
): RegretCard[] {
  for (const idx of offeringRegretIndices) {
    if (idx < 0 || idx >= offeringPlayer.regretHand.length) {
      throw new EngineError('One of the offered Regrets is gone');
    }
  }
  // Sortujemy MALEJĄCO przed splice, żeby usunięcie PIERWSZEGO indeksu nie
  // przesunęło pozycji DRUGIEGO (klasyczna pułapka przy usuwaniu wielu
  // elementów z tablicy po indeksie).
  const sorted = [...offeringRegretIndices].sort((x, y) => y - x);
  const values: RegretCard[] = [];
  for (const idx of sorted) {
    const [value] = offeringPlayer.regretHand.splice(idx, 1);
    values.push(value);
  }
  acceptingPlayer.regretHand.push(...values);
  return values;
}

/**
 * Orca (onCatch, Depth II): MODIFIER:PASSIVE(PREVENT_SELL(SELF),
 * PREVENT_TROPHY(SELF), MODIFY_DIFFICULTY(TARGET:FOUL_FISH, -1)).
 * ZGŁOSZONY BRAK: "obsłuż umiejętność przypisaną do gracza po złowieniu
 * Orca" — ten sam wcześniej całkowicie nieobsłużony wzorzec MODIFIER:PASSIVE
 * co Iron Coffin/Whispering Skull.
 *
 * Orca leży w attachedFish, więc nigdy nie jest trofeum do odrzucenia.
 */
export function isProtectedFromTrophyDiscard(_fishName: string): boolean {
  return false;
}

/**
 * MODIFY_DIFFICULTY(TARGET:FOUL_FISH, -1) / (TARGET:FAIR_FISH, -1):
 * dopóki gracz MA Orca/Eversquid (attachedFish), WSZYSTKIE Foul/Fair Fish (odpowiednio) mają
 * Difficulty -1 dla tego gracza — trwały, ciągły efekt (w przeciwieństwie
 * do Porcupine Fish's MODIFY_DIFFICULTY(SELF,-2,DURATION:TURN), który
 * jest jednorazowy i tylko na TĘ turę).
 */
export function orcaFoulFishDifficultyBonus(player: PlayerEngineState, fishType: 'fair' | 'foul' | null): number {
  if (fishType !== 'foul') return 0;
  return hasAttachedFishNamed(player, 'Orca') ? -1 : 0;
}

/** Analogicznie do orcaFoulFishDifficultyBonus, ale dla Eversquid
 *  (Fair Fish zamiast Foul Fish). */
export function eversquidFairFishDifficultyBonus(player: PlayerEngineState, fishType: 'fair' | 'foul' | null): number {
  if (fishType !== 'fair') return 0;
  return hasAttachedFishNamed(player, 'Eversquid') ? -1 : 0;
}



/** Gloom Orphan i Parasitic Larvae (przy graczu): przy każdym dobieraniu Regret
 *  dobierasz o 1 więcej za każdą z tych ryb.
 *  Gdy talia i odrzucone są puste, gracz jest „winien” kartę: bierze losową od
 *  innego gracza (rozstrzyga GameRoom, bo wybór należy do gracza). */
export function drawRegretsForPlayer(pile: RegretDrawPile, player: PlayerEngineState, count: number): void {
  const extra = player.attachedFish.filter((f) => f.name === 'Gloom Orphan' || f.name === 'Parasitic Larvae').length;
  const total = count > 0 ? count + extra : 0;
  for (let i = 0; i < total; i++) {
    if (pile.drawPile.length + pile.discardPile.length > 0) drawRegret(pile, player.regretHand);
    else player.owedRegrets = (player.owedRegrets ?? 0) + 1;
  }
}

/** Przenosi losową kartę Regret od `from` i spłaca jedną zaległą kartę. */
export function takeOwedRegret(player: PlayerEngineState, from: PlayerEngineState, rng: () => number): void {
  if (!player.owedRegrets) throw new EngineError('You do not owe a Regret');
  if (from === player || from.regretHand.length === 0) throw new EngineError('That player has no Regrets');
  const [card] = from.regretHand.splice(Math.floor(rng() * from.regretHand.length), 1);
  player.regretHand.push(card);
  player.owedRegrets -= 1;
}
