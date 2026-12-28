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

/**
 * ZGŁOSZONE SKORYGOWANIE: "chcę by Orca trafiała do ręki, ale nie dało
 * się jej sprzedać ani mountować ani się jej pozbyć" — dane Orca I
 * Eversquid mają JAWNIE zakodowane `PREVENT_SELL(SELF)`/`PREVENT_TROPHY
 * (SELF)` wewnątrz swojej sekwencji onCatch. Te dwie funkcje przeszukują
 * DSL drzewo REKURENCYJNIE (ten sam wzorzec co hasPreventSellSelf w
 * fishing.ts, gdzie dokładnie TA SAMA obecność `PREVENT_SELL` decyduje,
 * że te dwie konkretne karty NIE montują się automatycznie — trafiają do
 * ręki jak zwykła złowiona ryba, ale z TRWAŁYM zakazem sprzedaży/montażu,
 * egzekwowanym tutaj przez selling.ts/mounting.ts).
 */
function hasCallSomewhereInTree(node: EffectNode | undefined, callName: string): boolean {
  if (!node) return false;
  if (node.type === 'call' && node.name === callName) return true;
  if (node.type === 'sequence') return node.effects.some((e) => hasCallSomewhereInTree(e, callName));
  if (node.type === 'call') return node.args.some((a) => a.kind === 'effect' && hasCallSomewhereInTree(a.value, callName));
  return false;
}

/** ZGŁOSZONE ROZSZERZENIE: "Iron coffin powinno być jak Orca — w ręce,
 *  non sellable, non mountable" — TA konkretna karta NIE MA PREVENT_SELL/
 *  PREVENT_TROPHY w danych (w przeciwieństwie do Orca/Eversquid), ale
 *  user WPROST prosi o TĘ SAMĄ semantykę. Rozpoznawana PO NAZWIE, obok
 *  wykrywania wzorca w danych — patrz analogiczny komentarz w fishing.ts
 *  (hasPreventSellSelf, gdzie ta sama nazwa jest sprawdzana dla
 *  wyłączenia automatycznego montowania). */
export function fishHasPreventSell(fish: Pick<FishCard, 'abilities' | 'name'>): boolean {
  return fish.name === 'Iron Coffin' || hasCallSomewhereInTree(fish.abilities?.onCatch, 'PREVENT_SELL');
}

export function fishHasPreventTrophy(fish: Pick<FishCard, 'abilities' | 'name'>): boolean {
  return fish.name === 'Iron Coffin' || hasCallSomewhereInTree(fish.abilities?.onCatch, 'PREVENT_TROPHY');
}

function hasMountedFishNamed(player: PlayerEngineState, name: string): boolean {
  return player.mountedFish.some((m) => m.fish.name === name);
}

/** ZGŁOSZONE SKORYGOWANIE: Orca/Eversquid NIE SĄ już zamontowane (patrz
 *  wyżej) — sprawdzamy obecność W RĘCE zamiast wśród zamontowanych ryb. */
function hasHandFishNamed(player: PlayerEngineState, name: string): boolean {
  return player.handFish.some((f) => f.name === name);
}

/** Whispering Skull (p.27 Appendix): "This can't be sold and has no Value.
 *  It only allows you to peek at a Fish and does NOT allow you to place it
 *  on the bottom of the Shoal like Can of Worms." — DSL:
 *  `ONCE_PER_TURN(MAY(PEEK_FISH))`. Czysty podgląd, bez żadnej decyzji
 *  następczej (w przeciwieństwie do Can of Worms). */
export function canUseWhisperingSkullPeek(player: PlayerEngineState, alreadyUsedThisTurn: boolean): void {
  if (!hasMountedFishNamed(player, 'Whispering Skull')) {
    throw new EngineError('Whispering Skull is not mounted');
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
  // ZGŁOSZONE ROZSZERZENIE: "Iron coffin powinno być jak Orca — w ręce"
  // — TA karta jest teraz TRWALE w handFish (fishing.ts, hasPreventSellSelf
  // + jawne sprawdzenie nazwy), nie w mountedFish.
  if (!hasHandFishNamed(player, 'Iron Coffin')) {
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

/** Rejestr kart niewykonywanych przez generyczny DSL — patrz analogiczny
 *  rejestr BESPOKE_ITEM_IDS w mounting.ts. Nazwa historyczna: Whispering
 *  Skull WCIĄŻ jest zamontowana (mountedFish), ale Iron Coffin i Orca są
 *  teraz TRWALE w ręce (handFish) — patrz fishing.ts, hasPreventSellSelf. */
export const BESPOKE_MOUNTED_PASSIVE_FISH_NAMES: readonly string[] = ['Whispering Skull', 'Iron Coffin', 'Orca'];

/** ZGŁOSZONE ROZSZERZENIE: "Orca, whispering skull, iron coffin i inne
 *  ryby mount_to-player nie liczą się do licznika difficulty ryby Sub
 *  Matriarch" — te trzy karty (jedyne z wzorcem MOUNT_TO_PLAYER, które
 *  faktycznie SIEDZĄ w handFish — Whispering Skull i Amulet of Agartha
 *  są zamontowane, więc nigdy nie trafiają do liczenia w pierwszej
 *  kolejności) muszą być WYKLUCZONE z COUNT(HAND, TYPE:FISH) — semantycznie
 *  nie są "prawdziwą" złowioną rybą czekającą na sprzedaż/zjedzenie,
 *  tylko trwałym, permanentnym wyposażeniem, które przypadkiem fizycznie
 *  leży w tej samej strukturze danych. */
export const PERMANENT_HAND_FISH_NAMES: readonly string[] = ['Orca', 'Iron Coffin', 'Eversquid'];

/**
 * Orca (onCatch, Depth II): MODIFIER:PASSIVE(PREVENT_SELL(SELF),
 * PREVENT_TROPHY(SELF), MODIFY_DIFFICULTY(TARGET:FOUL_FISH, -1)).
 * ZGŁOSZONY BRAK: "obsłuż umiejętność przypisaną do gracza po złowieniu
 * Orca" — ten sam wcześniej całkowicie nieobsłużony wzorzec MODIFIER:PASSIVE
 * co Iron Coffin/Whispering Skull.
 *
 * PREVENT_SELL(SELF)/PREVENT_TROPHY(SELF): ZGŁOSZONE SKORYGOWANIE — Orca
 * (i Eversquid, z analogicznymi danymi) NIE montują się już automatycznie
 * (patrz fishing.ts, hasPreventSellSelf) — trafiają do RĘKI jak zwykła
 * złowiona ryba, ale TRWALE zablokowane przed sprzedażą/montażem/
 * pozbyciem się (egzekwowane w selling.ts/mounting.ts, patrz
 * fishHasPreventSell/fishHasPreventTrophy w tym pliku). `Orca` NIE MOŻE
 * już nigdy trafić do mountedFish, więc isProtectedFromTrophyDiscard
 * (dotyczący WYŁĄCZNIE zamontowanych trofeów) jest dla niej odtąd
 * bezprzedmiotowy — świadomie WYCOFANE z listy poniżej.
 */
export function isProtectedFromTrophyDiscard(_fishName: string): boolean {
  return false;
}

/**
 * MODIFY_DIFFICULTY(TARGET:FOUL_FISH, -1) / (TARGET:FAIR_FISH, -1):
 * dopóki gracz MA Orca/Eversquid W RĘCE (trwale, nigdy jej stamtąd nie
 * traci — patrz wyżej), WSZYSTKIE Foul/Fair Fish (odpowiednio) mają
 * Difficulty -1 dla tego gracza — trwały, ciągły efekt (w przeciwieństwie
 * do Porcupine Fish's MODIFY_DIFFICULTY(SELF,-2,DURATION:TURN), który
 * jest jednorazowy i tylko na TĘ turę).
 */
export function orcaFoulFishDifficultyBonus(player: PlayerEngineState, fishType: 'fair' | 'foul' | null): number {
  if (fishType !== 'foul') return 0;
  return hasHandFishNamed(player, 'Orca') ? -1 : 0;
}

/** Analogicznie do orcaFoulFishDifficultyBonus, ale dla Eversquid
 *  (Fair Fish zamiast Foul Fish). */
export function eversquidFairFishDifficultyBonus(player: PlayerEngineState, fishType: 'fair' | 'foul' | null): number {
  if (fishType !== 'fair') return 0;
  return hasHandFishNamed(player, 'Eversquid') ? -1 : 0;
}



/** Gloom Orphan i Parasitic Larvae w ręce: przy każdym dobieraniu Regret
 *  dobierasz o 1 więcej za każdą z tych ryb.
 *  Gdy talia i odrzucone są puste, gracz jest „winien” kartę: bierze losową od
 *  innego gracza (rozstrzyga GameRoom, bo wybór należy do gracza). */
export function drawRegretsForPlayer(pile: RegretDrawPile, player: PlayerEngineState, count: number): void {
  const extra = ['Gloom Orphan', 'Parasitic Larvae'].filter((name) => hasHandFishNamed(player, name)).length;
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
