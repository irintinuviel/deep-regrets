import { FishCard } from '../types/fish';
import { ItemCard } from '../types/item';
import { DinkCard } from '../types/dink';
import { EffectNode } from '../types/effects';
import { PlayerEngineState, RegretDrawPile, ShoalState, DinkDrawPile } from './types';
import { executeEffect, ExecutionContext, revealableShoalIndices } from './executeEffect';
import { EngineError } from './errors';
import { drawDink } from './dinkPile';
import { spendDice } from './spendDice';
import { TackleDieColor } from './tackleDice';
import { detectRevealOwnershipPattern, resolveGiveToMostRegret, pickRandomOtherPlayer, isSirenDrawRegretMoveDepthPattern } from './revealOwnership';
import { peekTopOfShoalForReorder } from './shoalColumnPeek';
import { parseExactDiceRequirement, parseHandTradeCondition, findMatchingHandFish, HandTradeCondition, isHandFishCountDifficultyPattern } from '../rules/specialCases';
import { eversquidFairFishDifficultyBonus, orcaFoulFishDifficultyBonus, PERMANENT_HAND_FISH_NAMES } from './mountedPassiveAbilities';
import { DEFAULT_MOUNT_SLOTS } from './mounting';
import { createOmenDie } from './dice';
import { getMadnessTier } from '../rules/madnessTable';

export type FishingOutcome =
  /** REVEAL zakończony normalnie — ryba czeka w `shoal.revealed`, gotowa na
   *  krok PAY (payOrDecline). To NOWY wynik (od tej tury REVEAL i PAY to
   *  DWIE OSOBNE akcje gracza: najpierw widzisz rybę i JEJ efekt onReveal,
   *  DOPIERO POTEM decydujesz, ile kości wydać albo czy zrezygnować —
   *  dokładnie jak w fizycznej grze, p.11 kroki 1-2 vs 4-5). */
  | {
      outcome: 'revealed';
      fish: FishCard;
      /** Patrz komentarz przy parseHandTradeCondition (specialCases.ts) —
       *  OPCJONALNA wymiana ryby z ręki na automatyczne złowienie, dostępna
       *  TYLKO jeśli gracz faktycznie ma pasującą rybę. Rozstrzygana OSOBNĄ
       *  akcją (executeHandTradeCatch), nie automatycznie. */
      handTradeOption?: { condition: HandTradeCondition; handFishId: string; handFishName: string };
    }
  /** Wywołano REVEAL na Shoalu, który JUŻ miał odkrytą kartę (np. druga
   *  próba tego samego dnia po nieudanej koncesji) — idempotentne, onReveal
   *  NIE triggeruje ponownie (p.10: "Ignore reveal abilities on previously
   *  revealed Fish"), po prostu zwraca tę samą kartę. */
  | { outcome: 'already_revealed'; fish: FishCard }
  /** Rod of the Dead: gracz decyduje, czy zdolność reveal ma zadziałać. */
  | { outcome: 'pending_ignore_reveal_choice'; fish: FishCard }
  | {
      outcome: 'caught';
      fish: FishCard;
      overfishing: boolean;
      returnedTackleDiceColors: TackleDieColor[];
      /** ZGŁOSZONA NOWA MECHANIKA: patrz komentarz przy ExecutionResult w
       *  executeEffect.ts — Fishcoin (Cruachan Spawn/Midas Devil/Sea
       *  Monkey/Selkie/Bride of the Sea/Sea Bishop/Pustor onCatch). */
      coinflipResult?: 'heads' | 'tails';
      /** Wypełnione TYLKO przez executeHandTradeCatch — na wyraźne żądanie,
       *  żeby wołający mógł rozgłosić splashscreen widoczny dla wszystkich. */
      handTradeUsed?: { verb: 'reveal' | 'discard'; tradedFish: FishCard };
    }
  | { outcome: 'dink'; /** Zwykle 1, Centerpin Wheel 3, pusta talia 0. */ dinks: DinkCard[]; returnedTackleDiceColors: TackleDieColor[] }
  | { outcome: 'pending_reveal_choice'; fish: FishCard; options: EffectNode[] }
  /** ZGŁOSZONY BŁĄD (skorygowane): Lionfish i podobne (onReveal,
   *  CHOOSE_DICE(FRESH, 1, REROLL)) — gracz wybiera KTÓRĄ aktywną (Fresh
   *  Pool) kość przerzucić, zamiast automatu. `remainingEffects` — patrz
   *  analogiczny komentarz przy pending_refresh_dice_choice w
   *  executeEffect.ts (niektóre karty mają dalsze efekty PO wyborze). */
  | { outcome: 'pending_reveal_fresh_dice_reroll_choice'; fish: FishCard; count: number; remainingEffects?: EffectNode[] }
  /** ZGŁOSZONA NOWA MECHANIKA: analogicznie do pending_reveal_fresh_dice_
   *  reroll_choice wyżej, ale dla INCREMENT_DICE — dotyczy POJEDYNCZEGO
   *  gracza (obecnie żadna karta onReveal nie ma tego wzorca BEZ ALL_
   *  PLAYERS, ale zostawione dla przyszłych kart — Humpback Whale, jedyny
   *  obecny przypadek, jest ALL_PLAYERS, patrz self_discarded.pendingIncrementDicePerPlayer). */
  | { outcome: 'pending_reveal_increment_dice_choice'; fish: FishCard; count: number; remainingEffects?: EffectNode[] }
  /** ZGŁOSZONY BŁĄD: Great White Shark (onReveal) — patrz komentarz przy
   *  pending_multi_fish_choice w executeEffect.ts. `perPlayer` mapuje id
   *  gracza na listę kwalifikujących się kart JEGO ręki. */
  | { outcome: 'pending_reveal_multi_fish_choice'; fish: FishCard; perPlayer: Record<string, string[]> }
  /** Zabezpieczenie na przyszłość — patrz komentarz przy fallbacku w
   *  revealFish (obecnie nieużywane, jedyna karta z ALL_PLAYERS(DISCARD_
   *  ITEM) ma zawsze towarzyszący DISCARD_SELF, patrz self_discarded.pendingItemDiscardPerPlayer). */
  | { outcome: 'pending_reveal_multi_item_discard_choice'; fish: FishCard; perPlayer: Record<string, { id: string; category: 'rod' | 'reel' | 'supply' }[]> }
  /** ZGŁOSZONA NOWA MECHANIKA: Siren (onReveal, "All players at sea that
   *  are not at depth 2 may choose in pop up window to draw 1 regret and
   *  move to depth 2"). `eligiblePlayerIds` — gracze KWALIFIKUJĄCY się
   *  (na morzu, nie na Głębokości 2) — KAŻDY z nich dostaje WŁASNE,
   *  niezależne okienko wyboru (accept/decline), nie tylko odkrywający. */
  | { outcome: 'pending_reveal_siren_choice'; fish: FishCard; eligiblePlayerIds: string[] }
  | { outcome: 'pending_catch_choice'; fish: FishCard; options: EffectNode[]; returnedTackleDiceColors: TackleDieColor[] }
  /** ZGŁOSZONA NOWA MECHANIKA: Slitmouth (onCatch, DRAW_REGRET(2)+
   *  INCREMENT_DICE(1)) — ryba JEST już złowiona (handFish), ale gracz
   *  musi jeszcze wybrać KTÓRĄ aktywną kość zwiększyć o 1. */
  | { outcome: 'pending_catch_increment_dice_choice'; fish: FishCard; count: number; remainingEffects?: EffectNode[]; returnedTackleDiceColors: TackleDieColor[] }
  /** Zdolność onReveal ryby sama ją odrzuciła (DISCARD_SELF — np. Tidal
   *  Trafficker po rozdaniu Supply, Misery Stalker przy remisie Regret
   *  Value). Ryba znika BEZ złapania i BEZ koncesji — żadne kości nie są
   *  wydawane (to nie to samo co "nie stać Cię" ani "rezygnujesz", ryba po
   *  prostu przestaje istnieć jako możliwość w tej próbie). */
  | {
      outcome: 'self_discarded';
      fish: FishCard;
      grantedSupplies?: ItemCard[];
      grantedExtraAction?: boolean;
      /** The Plug: karta nie trafiła do Graveyardu, tylko leży na stole. */
      mountedToTable?: boolean;
      pendingItemDiscardPerPlayer?: Record<string, { id: string; category: 'rod' | 'reel' | 'supply' }[]>;
      /** ZGŁOSZONA NOWA MECHANIKA: Humpback Whale (onReveal, ALL_PLAYERS
       *  (INCREMENT_DICE(1)+DISCARD_REGRET(2)) -> DISCARD_SELF -> GIVE_
       *  ACTION) — KAŻDY gracz na morzu musi WŁASNORĘCZNIE wybrać, KTÓRĄ
       *  swoją aktywną kość zwiększyć o 1, ZANIM DISCARD_REGRET(2) się
       *  wykona DLA NIEGO (remainingEffects w wartości mapy). Ten sam
       *  wzorzec co pendingItemDiscardPerPlayer wyżej. */
      pendingIncrementDicePerPlayer?: Record<string, { count: number; remainingEffects?: EffectNode[] }>;
    }
  /** Zdolność onReveal (Misery Stalker: PLAYER_WITH_MOST(REGRET); Scrat:
   *  IF_NOT_CAUGHT+RANDOM_PLAYER) oddała rybę INNEMU graczowi — NIE temu,
   *  który wykonał akcję Fish. Żadne kości nie są wydawane. */
  | { outcome: 'given_away'; fish: FishCard; toPlayerId: string; returnedTackleDiceColors?: TackleDieColor[] }
  /** ZGŁOSZONY BŁĄD: Northern Stargazer — IF_NOT_CAUGHT(SHUFFLE_INTO_SHOAL
   *  (SELF)) — jeśli próba się nie powiedzie, ryba wraca do `shoal.hidden`
   *  (przetasowana), NIKT jej nie dostaje (w przeciwieństwie do Scrat,
   *  który trafia do losowego gracza — patrz 'given_away'). */
  | { outcome: 'shuffled_back'; fish: FishCard; returnedTackleDiceColors?: TackleDieColor[] }
  /** Man O' War (CHOOSE_OPPONENT(GIVE(SELF))) — odkrywający musi wybrać,
   *  KTÓREMU przeciwnikowi dać rybę, zanim cokolwiek dalej się rozstrzygnie.
   *  Ryba ZOSTAJE w shoal.revealed do czasu resolveOpponentChoice(). */
  | { outcome: 'pending_opponent_choice'; fish: FishCard; optionPlayerIds: string[] }
  /** Rekiny (DISCARD_FISH(1, SIZE:small) w onCatch) — złowiona ryba JEST już
   *  w ręce (rekin się łapie zawsze, Appendix p.27), ale gracz musi wskazać,
   *  KTÓRĄ małą rybę z ręki odrzucić w konsekwencji. `eligibleFishIds` NIE
   *  zawiera samego rekina (executeEffect liczy kwalifikujące się karty
   *  PRZED dopisaniem złowionej ryby do ręki, patrz finishCatch). */
  | { outcome: 'pending_catch_fish_discard_choice'; fish: FishCard; eligibleFishIds: string[]; returnedTackleDiceColors: TackleDieColor[] }
  /** ZGŁOSZONA NOWA MECHANIKA: Stoor Worm (onCatch, DISCARD_ITEM(1)) —
   *  patrz komentarz przy pending_item_discard_choice w executeEffect.ts. */
  | { outcome: 'pending_catch_item_discard_choice'; fish: FishCard; eligibleItems: { id: string; category: 'rod' | 'reel' | 'supply' }[]; returnedTackleDiceColors: TackleDieColor[] }
  /** Whale of Rocabarraigh (onReveal, DISCARD_ITEM(1) bezpośrednio, BEZ
   *  ALL_PLAYERS — dotyczy TYLKO odkrywającego). */
  | { outcome: 'pending_reveal_item_discard_choice'; fish: FishCard; eligibleItems: { id: string; category: 'rod' | 'reel' | 'supply' }[] }
  /** ZGŁOSZONA NOWA MECHANIKA: Rod of the Deep/Infinite (wyekwipowany,
   *  PEEK_SHOAL) — patrz komentarz przy skipRodPeek w RevealFishParams.
   *  `peekedFish[0]` to AKTUALNY wierzch (ten, który BYŁBY normalnie
   *  odkryty) — klient pokazuje wszystkie `count` kart do przełożenia. */
  | { outcome: 'pending_reveal_shoal_reorder_choice'; count: number; peekedFish: FishCard[] }
  /** ZGŁOSZONA NOWA MECHANIKA: Sea Monkey (heads) — patrz komentarz przy
   *  pending_regret_give_choice w executeEffect.ts. */
  | { outcome: 'pending_regret_give_choice'; fish: FishCard; recipientIds: string[]; returnedTackleDiceColors: TackleDieColor[] }
  /** Sea Monkey (tails) — patrz komentarz przy pending_regret_take_choice
   *  w executeEffect.ts. */
  | { outcome: 'pending_regret_take_choice'; fish: FishCard; donorIds: string[]; returnedTackleDiceColors: TackleDieColor[] }
  /** PEEK_FISH (np. Eyefish: "peek at 1 fish") — ryba JEST już złowiona
   *  (trafiła do ręki), ale gracz musi jeszcze wybrać, KTÓRY Shoal
   *  podejrzeć (`count` razy). */
  | { outcome: 'pending_peek_choice'; fish: FishCard; count: number; returnedTackleDiceColors: TackleDieColor[] }
  /** Anglerfish/Bathyal Queen: ryba jest już w ręce, gracz może jeszcze
   *  odkryć karty na wskazanych Shoalach (patrz revealShoalCard). */
  | { outcome: 'pending_catch_reveal_choice'; fish: FishCard; shoalIndices: number[]; repeat: boolean; returnedTackleDiceColors: TackleDieColor[] };

/** Wynik akcji + karty podejrzane po drodze. `peekedFish` jest PRYWATNE. */
export type FishingResult = FishingOutcome & {
  peekedFish?: FishCard[];
  /** Złowiono ostatnią rybę Shoala (także gdy połów czeka jeszcze na decyzję). */
  overfishing?: boolean;
};

function withPeeks(run: (onPeek: (fish: FishCard) => void) => FishingOutcome): FishingResult {
  const peeked: FishCard[] = [];
  const outcome = run((fish) => peeked.push(fish));
  // Rod of the Deep zwraca własne `peekedFish` (karty do przełożenia).
  return peeked.length > 0 ? { ...outcome, peekedFish: peeked } : outcome;
}

export interface RevealFishParams {
  shoal: ShoalState;
  player: PlayerEngineState;
  otherPlayers: PlayerEngineState[];
  regretPile: RegretDrawPile;
  rng: () => number;
  location: 'sea' | 'port';
  /** Talia Supply (dla DRAW_SUPPLIES — Tidal Trafficker/Deep Dealer/Profound
   *  Peddler onReveal). Opcjonalna: jeśli pominięta (np. w testach, które nie
   *  dotyczą tych konkretnych kart), DRAW_SUPPLIES po prostu nic nie zrobi
   *  zamiast rzucić błędem — patrz `drawSupplyCard` w ExecutionContext. */
  supplyDeck?: ItemCard[];
  /** ZGŁOSZONA NOWA MECHANIKA: The Mollusk (onReveal, REVEAL_CARDS(THIS_
   *  COLUMN)) — potrzebuje dostępu do WSZYSTKICH shoali na planszy i
   *  WŁASNEGO indeksu w tej tablicy (żeby wyliczyć kolumnę). Opcjonalne:
   *  jeśli pominięte (np. w testach niedotyczących tej konkretnej karty),
   *  efekt po prostu nic nie robi (patrz case 'REVEAL_CARDS' w
   *  executeEffect.ts — early return bez ctx.allShoals). */
  allShoals?: ShoalState[];
  shoalIndex?: number;
  /** ZGŁOSZONA NOWA MECHANIKA: Rod of the Deep/Infinite (PEEK_SHOAL,
   *  "when you cast, peek at top N fish... before revealing the top
   *  fish"). Gdy `true`, POMIJA sprawdzenie Rod (WOŁAJĄCY ustawia to przy
   *  PONOWNYM wywołaniu revealFish PO rozstrzygnięciu reorder — inaczej
   *  Rod wyzwoliłby się w nieskończoność, bo wciąż jest wyekwipowany). */
  skipRodPeek?: boolean;
  /** Odpowiedź na pending_ignore_reveal_choice dla już odkrytej ryby. */
  ignoreReveal?: boolean;
  /** The Plug: wywoływane, gdy karta schodzi na stół. */
  onTableMount?: (fish: FishCard) => void;
}

/**
 * Krok 1-2 (p.10-11): REVEAL + TRIGGER. Odsłania wierzch Shoala (albo zwraca
 * już odkrytą kartę, jeśli jakaś tam czeka) i wykonuje jej zdolność onReveal.
 * WOLNA od kości — nie konsumuje ŻADNEJ, samo patrzenie na kartę jest darmowe
 * (płaci się DOPIERO w kroku PAY, `payOrDecline`). Wciąż wymaga posiadania
 * przynajmniej jednej świeżej kości jako WARUNKU WSTĘPNEGO całej akcji Fish
 * (p.10: "You need dice to fish... regardless of your items and equipment"),
 * mimo że sam REVEAL jej nie zużywa.
 */
export function revealFish(params: RevealFishParams): FishingResult {
  return withPeeks((onPeek) => revealFishInner(params, onPeek));
}

function revealFishInner(params: RevealFishParams, onPeek: (fish: FishCard) => void): FishingOutcome {
  const { shoal, player, rng, location } = params;

  // ZGŁOSZONY BŁĄD: "nie powinno być możliwości odkrywania i łowienia ryb
  // na głębokości, na której [łódka] nie jest" — DROP SINKERS (p.11) jest
  // teraz WARUNKIEM WSTĘPNYM dla samego REVEAL, nie tylko dla PAY. Żeby
  // przejść na głębszy Shoal, gracz MUSI najpierw wykonać osobną, jawną
  // akcję (moveBoatDown, boatMovement.ts) — kość dowolnej wartości za
  // każdy poziom głębokości.
  if (shoal.depth !== player.boatDepth) {
    throw new EngineError(
      `This shoal is at Depth ${shoal.depth}. Your boat is at Depth ${player.boatDepth}`,
    );
  }

  requireAllowedColumn(player, params.shoalIndex);

  const answeringRod = params.ignoreReveal !== undefined;

  if (player.freshDice.length === 0 && !answeringRod) {
    throw new EngineError('You need an active die to fish');
  }

  if (shoal.revealed !== null && !answeringRod) {
    return { outcome: 'already_revealed', fish: shoal.revealed };
  }

  // ZGŁOSZONA NOWA MECHANIKA: Rod of the Deep/Infinite ("when you cast,
  // peek at top N fish... before revealing the top fish") — MUSI się
  // zdarzyć PRZED normalnym odkryciem, jeśli gracz ma wyekwipowany jeden
  // z tych Rodów. `skipRodPeek` zapobiega nieskończonej pętli PRZY
  // PONOWNYM wywołaniu revealFish, TERAZ po rozstrzygnięciu reorder
  // (patrz komentarz przy tym polu w RevealFishParams).
  if (!params.skipRodPeek && !answeringRod) {
    const rodDesc = player.equippedRod?.parsedDescription;
    if (rodDesc?.type === 'call' && rodDesc.name === 'PEEK_SHOAL') {
      const countArg = rodDesc.args.find((a) => a.kind === 'number');
      const count = countArg?.kind === 'number' ? countArg.value : 1;
      const peekedFish = peekTopOfShoalForReorder(shoal, count);
      return { outcome: 'pending_reveal_shoal_reorder_choice', count, peekedFish };
    }
  }

  const top = answeringRod ? shoal.revealed : shoal.hidden.pop();
  if (!top) throw new EngineError('This shoal is empty');
  shoal.revealed = top;
  shoal.revealIgnored = params.ignoreReveal === true;
  shoal.revealedDifficultyDelta = 0;
  shoal.dinkTakenForRevealed = false;
  const fish = top;

  let selfDiscarded = false;
  let extraActionGranted = false;
  let mountedToTable = false;
  const grantedSupplies: ItemCard[] = [];
  const baseCtx: ExecutionContext = {
    player,
    otherPlayers: params.otherPlayers,
    regretPile: params.regretPile,
    rng,
    location,
    targetFish: {
      size: fish.size,
      type: fish.type,
      applyDifficultyDelta: (n: number) => {
        // MUSI przetrwać do kroku PAY (osobna akcja sieciowa) — stąd na
        // Shoalu, nie w lokalnej zmiennej jak w starszej, jednoakcyjnej wersji.
        shoal.revealedDifficultyDelta = (shoal.revealedDifficultyDelta ?? 0) + n;
      },
      discardSelf: () => {
        if (selfDiscarded) return; // idempotentne — sekwencja mogłaby (teoretycznie) wywołać dwa razy
        selfDiscarded = true;
        shoal.revealed = null;
        shoal.graveyard.push(fish);
      },
    },
    grantExtraAction: () => {
      extraActionGranted = true;
    },
    drawSupplyCard: params.supplyDeck
      ? () => {
          const card = params.supplyDeck!.pop();
          if (card) {
            player.ownedSupplies.push(card);
            grantedSupplies.push(card);
          }
        }
      : undefined,
    // ZGŁOSZONA NOWA MECHANIKA: The Mollusk (REVEAL_CARDS(THIS_COLUMN)) —
    // patrz komentarz przy tych polach w RevealFishParams/ExecutionContext.
    allShoals: params.allShoals,
    currentShoalIndex: params.shoalIndex,
    onPeek,
    onTableMount: params.onTableMount,
    mountSelfToTable: () => {
      mountedToTable = true;
      shoal.revealed = null;
      params.onTableMount?.(fish);
    },
  };

  if (fish.abilities.onReveal && !answeringRod && ignoresAbility(player.equippedRod, 'REVEAL')) {
    return { outcome: 'pending_ignore_reveal_choice', fish };
  }
  if (params.ignoreReveal) {
    // Ryba bez wydrukowanej trudności po zignorowaniu zdolności przepada.
    if (fish.difficulty === null || fish.difficulty === undefined) {
      shoal.revealed = null;
      shoal.graveyard.push(fish);
      return { outcome: 'self_discarded', fish };
    }
    return { outcome: 'revealed', fish };
  }

  const ownershipPattern = detectRevealOwnershipPattern(fish.abilities.onReveal);

  if (ownershipPattern?.kind === 'catch_self') {
    // Parasitic Larvae: CATCH(SELF) — auto-łapie się dla odkrywającego,
    // POMIJAJĄC PAY całkowicie (żadne kości nie są wydawane).
    return finishCatch(shoal, player, baseCtx, fish, []);
  }

  if (ownershipPattern?.kind === 'give_to_most_regret') {
    // Misery Stalker: GIVE(SELF, PLAYER_WITH_MOST(REGRET)) + IF_TIED(DISCARD_SELF).
    const recipient = resolveGiveToMostRegret(player, params.otherPlayers);
    shoal.revealed = null;
    if (recipient) {
      recipient.handFish.push(fish);
      return { outcome: 'given_away', fish, toPlayerId: recipient.id };
    }
    shoal.graveyard.push(fish); // remis (IF_TIED) -> DISCARD_SELF
    return { outcome: 'self_discarded', fish };
  }

  if (ownershipPattern?.kind === 'choose_opponent_give') {
    // Man O' War: CHOOSE_OPPONENT(GIVE(SELF)) — odkrywający wybiera
    // przeciwnika. Ryba ZOSTAJE odkryta do czasu resolveOpponentChoice().
    if (params.otherPlayers.length === 0) {
      // Solo -> nie ma komu dać (ZAŁOŻENIE, rulebook nie przewiduje solo
      // dla tej karty — Man O' War jest zresztą usuwany w Solo/Co-op, p.23).
      shoal.revealed = null;
      shoal.graveyard.push(fish);
      return { outcome: 'self_discarded', fish };
    }
    return { outcome: 'pending_opponent_choice', fish, optionPlayerIds: params.otherPlayers.map((p) => p.id) };
  }

  // Scrat: IF_NOT_CAUGHT(GIVE(SELF, RANDOM_PLAYER)) — NIE rozstrzygane tu.
  // `payOrDecline` samo rozpozna ten wzorzec na nowo (czysta funkcja
  // fish.abilities.onReveal, nic do zapamiętania między krokami), jeśli
  // okaże się, że próba złapania się nie powiedzie.

  if (!ownershipPattern) {
    // ZGŁOSZONA NOWA MECHANIKA: Siren (onReveal) — "All players at sea
    // that are not at depth 2 may choose in pop up window to draw 1
    // regret and move to depth 2". Rozpoznawane PRZED generycznym
    // executeEffect, bo to wymaga zbudowania listy KWALIFIKUJĄCYCH SIĘ
    // graczy (na morzu, nie na Głębokości 2) spośród WSZYSTKICH (nie
    // tylko odkrywającego) — poza zasięgiem generycznego interpretera,
    // który operuje na jednym graczu na raz.
    if (isSirenDrawRegretMoveDepthPattern(fish.abilities.onReveal)) {
      const allPlayers = [player, ...params.otherPlayers];
      const eligiblePlayerIds = allPlayers
        .filter((pl) => pl.location === 'sea' && pl.boatDepth !== 2)
        .map((pl) => pl.id);
      if (eligiblePlayerIds.length > 0) {
        return { outcome: 'pending_reveal_siren_choice', fish, eligiblePlayerIds };
      }
      // Nikt się nie kwalifikuje (wszyscy w Porcie albo już na Głębokości
      // 2) — nic do zrobienia, spadamy do zwykłego 'revealed' niżej.
    }
    const revealResult = executeEffect(fish.abilities.onReveal, baseCtx);
    if (revealResult.status === 'pending_choice') {
      return { outcome: 'pending_reveal_choice', fish, options: revealResult.options };
    }
    // ZGŁOSZONY BŁĄD (skorygowane): Lionfish/Whiptail Stingray/Box
    // Jellyfish/Fried Egg Jellyfish/Phantom Jellyfish/Writhing Mass
    // (onReveal) — "CHOOSE_DICE(FRESH, 1, REROLL)" wcześniej wykonywał się
    // automatycznie (bez pytania gracza), bo revealFish w ogóle nie
    // obsługiwał tego statusu (istniał tylko dla onEaten/Dink/Supply).
    // Teraz oczekująca decyzja — gracz WYBIERA, KTÓRĄ aktywną kość przerzucić.
    if (revealResult.status === 'pending_fresh_dice_reroll_choice') {
      return { outcome: 'pending_reveal_fresh_dice_reroll_choice', fish, count: revealResult.count, remainingEffects: revealResult.remainingEffects };
    }
    // ZGŁOSZONA NOWA MECHANIKA: patrz komentarz przy pending_reveal_
    // increment_dice_choice w typie FishingOutcome.
    if (revealResult.status === 'pending_increment_dice_choice') {
      return { outcome: 'pending_reveal_increment_dice_choice', fish, count: revealResult.count, remainingEffects: revealResult.remainingEffects };
    }
    // ZGŁOSZONY BŁĄD: Great White Shark (onReveal, ALL_PLAYERS(DISCARD_FISH
    // (1, SIZE:small))) — patrz komentarz przy pending_multi_fish_choice w
    // executeEffect.ts. KAŻDY gracz z pasującą rybą w ręce dostaje WŁASNE
    // okienko wyboru (appendix p.27: "Only discard a small Fish if you have
    // one, catch the shark regardless").
    if (revealResult.status === 'pending_multi_fish_choice') {
      return { outcome: 'pending_reveal_multi_fish_choice', fish, perPlayer: revealResult.perPlayer };
    }
    // Whale of Rocabarraigh (onReveal, DISCARD_ITEM(1) bezpośrednio) —
    // dotyczy TYLKO odkrywającego, w przeciwieństwie do Great White Shark
    // wyżej (ALL_PLAYERS).
    if (revealResult.status === 'pending_item_discard_choice') {
      return { outcome: 'pending_reveal_item_discard_choice', fish, eligibleItems: revealResult.eligibleItems };
    }
    // ZGŁOSZONY BŁĄD: Whale of Rocabarraigh (onReveal, ALL_PLAYERS(DRAW_
    // REGRET(2)+DISCARD_ITEM(1)) -> DISCARD_SELF -> GIVE_ACTION) — DZIĘKI
    // naprawie w case 'sequence' (executeEffect.ts), DISCARD_SELF i
    // GIVE_ACTION JUŻ się wykonały (callbacki uruchamiają się PODCZAS
    // przetwarzania kroków, niezależnie od OSTATECZNEGO statusu sekwencji)
    // — więc `selfDiscarded`/`extraActionGranted` poniżej są już
    // ustawione poprawnie. TA ryba jest już odrzucona NIEZALEŻNIE od
    // wyboru przedmiotu — dołączamy go jako DODATKOWE pole do 'self_
    // discarded', zamiast osobnego outcome (uniknięcie zgubienia
    // grantedExtraAction/grantedSupplies, które i tak trzeba zwrócić).
    let pendingItemDiscardPerPlayer: Record<string, { id: string; category: 'rod' | 'reel' | 'supply' }[]> | undefined;
    if (revealResult.status === 'pending_multi_item_discard_choice') {
      pendingItemDiscardPerPlayer = revealResult.perPlayer;
    }
    // ZGŁOSZONA NOWA MECHANIKA: Humpback Whale (ALL_PLAYERS(INCREMENT_DICE
    // (1)+DISCARD_REGRET(2)) -> DISCARD_SELF -> GIVE_ACTION) — ten sam
    // wzorzec co pendingItemDiscardPerPlayer wyżej (DISCARD_SELF/
    // GIVE_ACTION już się wykonały dzięki naprawie w case 'sequence').
    let pendingIncrementDicePerPlayer: Record<string, { count: number; remainingEffects?: EffectNode[] }> | undefined;
    if (revealResult.status === 'pending_multi_increment_dice_choice') {
      pendingIncrementDicePerPlayer = revealResult.perPlayer;
    }
    if (mountedToTable) return { outcome: 'self_discarded', fish, mountedToTable: true };
    if (selfDiscarded) {
      // Ryba zniknęła zanim doszło do PAY — próba kończy się tutaj, BEZ
      // wydawania kości i BEZ dinka (to nie koncesja, patrz komentarz przy
      // typie 'self_discarded'). grantedSupplies (Tidal Trafficker i podobne)
      // — puste, jeśli nic nie zostało przyznane (np. talia Supply pusta,
      // albo ta konkretna ryba nie ma DRAW_SUPPLIES).
      return {
        outcome: 'self_discarded',
        fish,
        grantedSupplies: grantedSupplies.length ? grantedSupplies : undefined,
        grantedExtraAction: extraActionGranted || undefined,
        pendingItemDiscardPerPlayer,
        pendingIncrementDicePerPlayer,
      };
    }
    // Zabezpieczenie na przyszłość: gdyby KIEDYŚ powstała karta z ALL_
    // PLAYERS(DISCARD_ITEM) BEZ towarzyszącego DISCARD_SELF — obecnie
    // NIEUŻYWANE (jedyna karta z tym wzorcem, Whale of Rocabarraigh, ZAWSZE
    // ma DISCARD_SELF), ale bez tego fallbacku informacja o oczekującym
    // wyborze przedmiotu przepadłaby cicho.
    if (pendingItemDiscardPerPlayer) {
      return { outcome: 'pending_reveal_multi_item_discard_choice', fish, perPlayer: pendingItemDiscardPerPlayer };
    }
  }

  // ZGŁOSZONY BRAK (nowa mechanika): "reveal/discard a [X] from your hand
  // to catch this automatically" (Lamprey/Remora/Giant Isopod/No Face/Two
  // Face, kolumna "conditions") — OPCJONALNA wymiana, dostępna TYLKO jeśli
  // gracz faktycznie ma pasującą rybę w ręce. Dołączamy informację o
  // dostępności do zwykłego outcome 'revealed' — gracz WCIĄŻ może
  // zdecydować się na normalne Fish/Decline zamiast tego.
  const handTradeCondition = parseHandTradeCondition(fish.specialCondition);
  if (handTradeCondition) {
    const matchingFish = findMatchingHandFish(player.handFish, handTradeCondition);
    if (matchingFish) {
      return { outcome: 'revealed', fish, handTradeOption: { condition: handTradeCondition, handFishId: matchingFish.id, handFishName: matchingFish.name } };
    }
  }

  return { outcome: 'revealed', fish };
}

export interface PayOrDeclineParams {
  shoal: ShoalState;
  player: PlayerEngineState;
  otherPlayers: PlayerEngineState[];
  regretPile: RegretDrawPile;
  dinkPile: DinkDrawPile;
  /**
   * Indeksy KONKRETNYCH kości we `player.freshDice`, które gracz deklaruje
   * zapłacić (krok 4: PAY, p.11). Silnik waliduje, że te kości REALNIE
   * istnieją (patrz spendDice.ts) — to jest fix na wcześniejszą lukę, gdzie
   * `diceSpent` było zaufaną liczbą bez powiązania z faktyczną pulą gracza.
   *
   * Jeśli suma wartości wskazanych kości >= efektywnej Difficulty -> CATCH,
   * konsumowane są WSZYSTKIE wskazane kości (nawet nadmiarowa wartość jest
   * tracona, p.11: "You cannot spend half-dice"). Jeśli suma jest
   * niewystarczająca -> koncesja: konsumowana jest TYLKO PIERWSZA wskazana
   * kość (p.11: "you must spend one die of any Value"), reszta wraca do puli.
   *
   * Może być puste [] TYLKO gdy ryba nie ma wydrukowanej Difficulty (p.11 NOTE).
   */
  diceIndices: number[];
  /** Suma modyfikatorów Difficulty z wyekwipowanych Rodów (rules/difficultyModifiers.ts)
   *  + jednorazowych efektów Dinków/Supply użytych w tej turze. */
  equippedDifficultyModifier: number;
  rng: () => number;
  location: 'sea' | 'port';
  /** p.11: "If at any step of fishing you cannot afford to catch a fish, OR
   *  YOU DECIDE NOT TO, you must spend one die of any Value and draw the top
   *  card of the Dink deck instead." Bez tej flagi gracz nie miałby ŻADNEGO
   *  sposobu na dobrowolną rezygnację z połowu, który by go stać (np. gdy
   *  WSZYSTKIE jego kości są zbyt wysokie, żeby dało się skonstruować
   *  "niewystarczającą" sumę) — patrz README, sekcja "Eat Fish / decline". */
  decline?: boolean;
  /** Rod of the Dead: pomiń zdolność catch. */
  ignoreCatch?: boolean;
  /** Plansza i indeks tego Shoala — dla efektów onCatch działających na inne
   *  karty (Dunkleosteus, Anglerfish, Bathyal Queen). */
  allShoals?: ShoalState[];
  shoalIndex?: number;
}

/**
 * Krok 3-5 (p.11): DROP SINKERS (pominięte, wymaga pełnego modelu głębokości
 * łódki) — PAY — CATCH. Zakłada, że `shoal.revealed` jest JUŻ ustawione
 * (przez WCZEŚNIEJSZE wywołanie `revealFish` — osobna akcja gracza, w
 * fizycznej grze i teraz też w tej implementacji). Rzuca, jeśli nic nie jest
 * odkryte (błąd użycia — klient powinien najpierw wywołać REVEAL_FISH).
 */
export interface HandTradeCatchParams {
  shoal: ShoalState;
  player: PlayerEngineState;
  otherPlayers: PlayerEngineState[];
  regretPile: RegretDrawPile;
  /** Indeks (nie id!) karty w `player.handFish`, KTÓRĄ konkretnie gracz
   *  wskazał do wymiany — jeśli ma WIĘCEJ niż jedną pasującą rybę, MUSI
   *  wybrać którą, nie dowolną. */
  handFishIndex: number;
  /** Rod of the Dead: pomiń zdolność catch. */
  ignoreCatch?: boolean;
  rng: () => number;
  location: 'sea' | 'port';
  allShoals?: ShoalState[];
  shoalIndex?: number;
}

/**
 * ZGŁOSZONA NOWA MECHANIKA: "reveal/discard a [X] from your hand to catch
 * this automatically" (Lamprey/Remora/Giant Isopod/No Face/Two Face) —
 * OSOBNA akcja sieciowa, alternatywa dla normalnego payOrDecline. Wymaga,
 * żeby Shoal miał już odkrytą rybę PASUJĄCĄ do warunku (patrz
 * parseHandTradeCondition) I żeby wskazana karta w ręce FAKTYCZNIE
 * spełniała ten warunek — silnik nigdy nie ufa ślepo wywołującemu.
 */
export function executeHandTradeCatch(params: HandTradeCatchParams): FishingResult {
  return withPeeks((onPeek) => executeHandTradeCatchInner(params, onPeek));
}

function executeHandTradeCatchInner(params: HandTradeCatchParams, onPeek: (fish: FishCard) => void): FishingOutcome {
  const { shoal, player, rng, location } = params;
  const fish = shoal.revealed;
  if (!fish) {
    throw new EngineError('This shoal has no revealed fish');
  }
  if (shoal.depth !== player.boatDepth) {
    throw new EngineError(`This fish is at Depth ${fish.depth}. Your boat is at Depth ${player.boatDepth}`);
  }
  requireAllowedColumn(player, params.shoalIndex);
  const condition = parseHandTradeCondition(fish.specialCondition);
  if (!condition) {
    throw new EngineError('This fish cannot be caught with a card');
  }
  if (params.handFishIndex < 0 || params.handFishIndex >= player.handFish.length) {
    throw new EngineError(`Invalid card: ${params.handFishIndex}`);
  }
  const handFish = player.handFish[params.handFishIndex];
  const matches =
    condition.matchType === 'size'
      ? handFish.size?.toLowerCase() === condition.matchValue
      : condition.matchType === 'name_contains'
        ? handFish.name.toLowerCase().includes(condition.matchValue)
        : handFish.name.toLowerCase() === condition.matchValue;
  if (!matches) {
    throw new EngineError(`"${handFish.name}" cannot be used to catch this fish`);
  }

  // "reveal" = karta ZOSTAJE w ręce (tylko pokazana jako dowód spełnienia
  // warunku). "discard" = karta faktycznie znika z ręki (Giant Isopod).
  const tradedFish = condition.verb === 'discard' ? player.handFish.splice(params.handFishIndex, 1)[0] : handFish;

  const baseCtx: ExecutionContext = {
    player,
    otherPlayers: params.otherPlayers,
    regretPile: params.regretPile,
    rng,
    location,
    targetFish: { size: fish.size, type: fish.type, applyDifficultyDelta: () => {} },
    allShoals: params.allShoals,
    currentShoalIndex: params.shoalIndex,
    onPeek,
  };
  const outcome = finishCatch(shoal, player, baseCtx, fish, [], params.ignoreCatch);
  // Dołączamy informację o wymienionej karcie do wyniku, żeby WOŁAJĄCY
  // (GameRoom.ts) mógł rozgłosić splashscreen widoczny dla WSZYSTKICH
  // graczy (na wyraźne żądanie: "wszyscy gracze wtedy widzą splashscreen").
  if (outcome.outcome === 'caught') {
    return { ...outcome, handTradeUsed: { verb: condition.verb, tradedFish } };
  }
  return outcome;
}

export function payOrDecline(params: PayOrDeclineParams): FishingResult {
  return withPeeks((onPeek) => payOrDeclineInner(params, onPeek));
}

function payOrDeclineInner(params: PayOrDeclineParams, onPeek: (fish: FishCard) => void): FishingOutcome {
  const { shoal, player, rng, location } = params;

  const fish = shoal.revealed;
  if (!fish) {
    throw new EngineError('This shoal has no revealed fish');
  }

  // ZGŁOSZONY BŁĄD (skorygowane): DROP SINKERS (p.11, krok 3) NIE jest już
  // automatycznie dzielone z zaznaczonych kości podczas PAY — to teraz
  // OSOBNA, jawna akcja gracza (moveBoatDown, boatMovement.ts), którą
  // trzeba wykonać PRZED próbą Reveal/Fish na danej głębokości (patrz
  // GameRoom.ts: REVEAL_FISH/FISH_ACTION odrzucają próbę, jeśli
  // `shoal.depth !== player.boatDepth`). To tu jest tylko OSTATNIA linia
  // obrony (silnik nigdy nie ufa ślepo wywołującemu) — w normalnym
  // przepływie serwera ten warunek nigdy nie powinien się nie zgadzać.
  if (shoal.depth !== player.boatDepth) {
    throw new EngineError(
      `This fish is at Depth ${fish.depth}. Your boat is at Depth ${player.boatDepth}`,
    );
  }

  requireAllowedColumn(player, params.shoalIndex);

  return payOrDeclineAfterSinkers(params, fish, onPeek);
}

function payOrDeclineAfterSinkers(params: PayOrDeclineParams, fish: FishCard, onPeek: (fish: FishCard) => void): FishingOutcome {
  const { shoal, player, diceIndices, rng, location } = params;

  const baseCtx: ExecutionContext = {
    player,
    otherPlayers: params.otherPlayers,
    regretPile: params.regretPile,
    rng,
    location,
    targetFish: {
      size: fish.size,
      type: fish.type,
      // PAY/CATCH nie stosuje już NOWYCH modyfikatorów Difficulty tej samej
      // ryby (te były możliwe TYLKO w kroku REVEAL, patrz revealFish) —
      // no-op zamiast pominięcia pola, żeby executeEffect miał spójny kontekst.
      applyDifficultyDelta: () => {},
    },
    allShoals: params.allShoals,
    currentShoalIndex: params.shoalIndex,
    onPeek,
  };

  const difficultyDelta = shoal.revealedDifficultyDelta ?? 0;
  // ZGŁOSZONY BRAK: Orca (MODIFIER:PASSIVE, MODIFY_DIFFICULTY(TARGET:
  // FOUL_FISH, -1)) — trwały efekt, dopóki Orca jest zamontowana, w
  // przeciwieństwie do difficultyDelta (jednorazowy, tylko na TĘ turę).
  const orcaBonus = orcaFoulFishDifficultyBonus(player, fish.type) + eversquidFairFishDifficultyBonus(player, fish.type);
  // ZGŁOSZONY BRAK: Sub Matriarch (specialCondition, "+1 * COUNT(HAND,
  // TYPE:FISH)") — trudność rośnie o 1 za KAŻDĄ rybę, którą gracz
  // AKTUALNIE ma w ręce (liczone w momencie PAY, nie REVEAL — ręka może
  // się zmienić między tymi krokami, np. gracz sprzeda rybę w Porcie —
  // ale fishing zawsze dzieje się na morzu, więc w praktyce ręka jest
  // stabilna w obrębie jednej próby złowienia).
  const subMatriarchBonus = isHandFishCountDifficultyPattern(fish.specialCondition)
    ? player.handFish.filter((f) => !PERMANENT_HAND_FISH_NAMES.includes(f.name)).length
    : 0;
  const effectiveDifficulty = Math.max(
    0,
    (fish.difficulty ?? 0) + difficultyDelta + orcaBonus + subMatriarchBonus + params.equippedDifficultyModifier,
  );

  // Scrat: IF_NOT_CAUGHT — rozpoznawane NA NOWO tutaj (czysta funkcja
  // fish.abilities.onReveal, nic nie trzeba pamiętać z kroku REVEAL).
  // ZGŁOSZONY BŁĄD: teraz rozróżniamy DWA różne "IF_NOT_CAUGHT" (Scrat vs
  // Northern Stargazer) zamiast traktować oba identycznie — patrz
  // revealOwnership.ts.
  const ifNotCaughtPattern = shoal.revealIgnored ? null : detectRevealOwnershipPattern(fish.abilities.onReveal);
  const deferredGiveIfNotCaught = ifNotCaughtPattern?.kind === 'if_not_caught_give_random';
  const deferredShuffleIfNotCaught = ifNotCaughtPattern?.kind === 'if_not_caught_shuffle_back';

  // p.11 NOTE dosłownie mówi o braku WYDRUKOWANEJ Difficulty ("no printed
  // Value"), ale ta sama logika MUSI zajść też, gdy EFEKTYWNA Difficulty
  // (po redukcjach ze sprzętu/zdolności — Rody, Dinki, Life Preserver) spadła
  // do 0 — inaczej sprzęt redukujący Difficulty do zera byłby bezcelowy
  // (gracz i tak musiałby wydać kość na "darmową" rybę). effectiveDifficulty
  // jest już zaciśnięte do minimum 0 (Math.max wyżej), więc to JEDNO
  // sprawdzenie poprawnie obejmuje OBA przypadki: brak wydrukowanej Difficulty
  // ORAZ redukcję do zera przez modyfikatory.
  //
  // POPRAWKA (skorygowane po informacji zwrotnej): to dotyczy WYŁĄCZNIE
  // złowienia (`!params.decline`). Świadoma rezygnacja (decline:true) ZAWSZE
  // kosztuje dokładnie 1 kość, p.11: "you must spend one die of any Value
  // and draw the top card of the Dink deck instead" — bez wyjątku dla
  // Difficulty=0. Wcześniejsza wersja (koncesja też za darmo przy
  // Difficulty=0) była błędna — cofnięta.
  // Dokładna liczba kości obowiązuje także przy trudności obniżonej do 0.
  const exactDiceRequired = params.decline ? null : parseExactDiceRequirement(fish.specialCondition);
  if (exactDiceRequired !== null && diceIndices.length !== exactDiceRequired) {
    throw new EngineError(
      `"${fish.name}" must be caught with exactly ${exactDiceRequired} ${exactDiceRequired === 1 ? 'die' : 'dice'}`,
    );
  }

  if (effectiveDifficulty <= 0 && !params.decline && exactDiceRequired === null) {
    // Darmowe złapanie -> ŻADNE kości nie są wydawane, niezależnie od tego,
    // co gracz akurat zaznaczył w diceIndices (ignorujemy je całkowicie w tej
    // gałęzi — nie ma sensu "płacić" za coś, co jest za darmo). Gracz WCIĄŻ
    // może świadomie zrezygnować (decline:true) i zapłacić za koncesję —
    // patrz normalna ścieżka decline niżej, bez wyjątku dla Difficulty=0.
    return finishCatch(shoal, player, baseCtx, fish, [], params.ignoreCatch);
  }

  if (diceIndices.length === 0) {
    throw new EngineError('Select a die to pay for the Dink');
  }

  // Niektóre ryby (Day Octopus w danych CSV: "must be caught with exactly
  // one die") wymagają DOKŁADNIE N kości do PAY — nie mniej (to i tak by
  // zawiodło normalnie), ale też NIE WIĘCEJ, nawet jeśli suma kilku
  // mniejszych kości też by wystarczyła. To osobna reguła od zwykłego
  // "wystarczająca suma", więc sprawdzamy ją PRZED previewSum.
  //
  // ZGŁOSZONY BŁĄD: "must be caught with exactly two/three dice nie
  // odnosi się do pobrania dinka. Dink zawsze 1 kością." — ten wymóg
  // dotyczy WYŁĄCZNIE próby ZŁOWIENIA (PAY), NIE koncesji (p.11: "you must
  // spend one die of any Value" — zawsze DOKŁADNIE 1, niezależnie od
  // ewentualnego wymogu "exactly N" konkretnej ryby, który odnosi się
  // TYLKO do złowienia jej). Wcześniej ten check uruchamiał się
  // BEZWARUNKOWO, więc próba koncesji (1 kość) na rybie wymagającej "exactly
  // 2/3" była błędnie odrzucana, mimo że gracz w ogóle nie próbował łowić.
  // Podglądamy sumę BEZ jeszcze faktycznego zużycia kości — jeśli okaże się,
  // że to koncesja, zużywamy TYLKO pierwszą wskazaną kość, nie wszystkie.
  const previewSum = diceIndices.reduce((sum, i) => sum + (player.freshDice[i]?.value ?? 0), 0);

  // 4. PAY
  if (params.decline || previewSum < effectiveDifficulty) {
    // Koncesja (p.11): "you must spend one die of any Value" — TYLKO jedna,
    // ryba ZOSTAJE odkryta (shoal.revealed niezmieniony). `decline` wymusza
    // tę samą ścieżkę NAWET gdy previewSum >= effectiveDifficulty (gracz
    // MÓGŁBY złapać, ale świadomie postanowił nie łowić — p.11: "or you
    // decide not to").
    if (deferredGiveIfNotCaught) {
      // Scrat: IF_NOT_CAUGHT(GIVE(SELF, RANDOM_PLAYER)) — dopiero TERAZ wiadomo,
      // że próba się nie powiodła. Zamiast zwykłego Dinka (co normalnie
      // dostaje się przy koncesji), ryba trafia do LOSOWEGO innego gracza.
      //
      // ZGŁOSZONY BŁĄD (skorygowane): "zabranie dinka za Scrat powinno
      // zużywać kość, ale trafia też do innego gracza" — poprzednia
      // wersja BŁĘDNIE zakładała, że skoro wynik jest "autonomiczny"
      // (sama karta decyduje co się dzieje z rybą), koszt kości z p.11
      // ("If at any step of fishing you cannot afford to catch a fish, OR
      // YOU DECIDE NOT TO, you must spend one die of any Value") nie
      // obowiązuje — ale ta reguła dotyczy KAŻDEJ koncesji, niezależnie
      // od tego, co dostaje się ZAMIAST złowienia (Dink zwykle, ryba u
      // Scrat) — kość jest WYDAWANA tak samo jak w normalnym Dink flow
      // niżej.
      const recipient = pickRandomOtherPlayer(params.otherPlayers, params.rng);
      if (recipient) {
        const { returnedTackleDiceColors } = spendDice(player, [diceIndices[0]]);
        shoal.revealed = null;
        recipient.handFish.push(fish);
        return { outcome: 'given_away', fish, toPlayerId: recipient.id, returnedTackleDiceColors };
      }
      // Solo (brak innych graczy) -> nie ma komu dać, spadamy do normalnej koncesji.
    }
    if (deferredShuffleIfNotCaught) {
      // ZGŁOSZONY BŁĄD: Northern Stargazer — "jeżeli nie złowiona to
      // powróci w tym shoalu, nikt jej nie dostaje". W przeciwieństwie do
      // Scrat, ŻADEN gracz nie dostaje ryby — wraca, PRZETASOWANA, do
      // `shoal.hidden` (nie na wierzch — inaczej byłaby NATYCHMIAST znowu
      // "odkrywalna" w tym samym miejscu).
      //
      // ZGŁOSZONE SKORYGOWANIE (ten sam powód co Scrat wyżej): kość JEST
      // wydawana — to WCIĄŻ jest koncesja (p.11), niezależnie od tego, że
      // ryba wraca do Shoala zamiast trafić do innego gracza.
      const { returnedTackleDiceColors } = spendDice(player, [diceIndices[0]]);
      shoal.revealed = null;
      const insertAt = Math.floor(params.rng() * (shoal.hidden.length + 1));
      shoal.hidden.splice(insertAt, 0, fish);
      return { outcome: 'shuffled_back', fish, returnedTackleDiceColors };
    }
    if (shoal.dinkTakenForRevealed) {
      // Limit: dink z TEJ KONKRETNEJ odkrytej karty już wzięty (przez
      // KTÓREGOKOLWIEK gracza) — zapobiega nieskończonemu farmieniu dinków
      // z jednej, stojącej odkrytej ryby. Rybę wciąż można PRÓBOWAĆ złowić
      // (limit dotyczy wyłącznie koncesji), ale nie zrezygnować po raz drugi.
      throw new EngineError(
        `The Dink for "${fish.name}" is already taken`,
      );
    }
    const { returnedTackleDiceColors } = spendDice(player, [diceIndices[0]]);
    const dinks: DinkCard[] = [];
    for (let i = 0; i < dinksPerDraw(player); i++) {
      const dink = drawDink(params.dinkPile);
      if (dink) dinks.push(dink);
    }
    player.handDinks.push(...dinks);
    shoal.dinkTakenForRevealed = true;
    return { outcome: 'dink', dinks, returnedTackleDiceColors };
  }

  // 5. CATCH — konsumujemy WSZYSTKIE wskazane kości (nadmiar ponad Difficulty
  // jest tracony, p.11: "You cannot spend half-dice") — CHYBA że gracz ma
  // wyekwipowany Bone Wheel (Reel, "retain unspent points on dice"), które
  // ZAMIAST tracić nadmiar, zatrzymuje go jako niżej wartościową kość w
  // Fresh Pool (patrz komentarz przy spendDice w spendDice.ts).
  const hasBoneWheel = player.equippedReel?.parsedDescription?.type === 'call' && player.equippedReel.parsedDescription.name === 'RETAIN_DICE_VALUE';
  const { returnedTackleDiceColors } = spendDice(player, diceIndices, hasBoneWheel ? effectiveDifficulty : undefined);
  return finishCatch(shoal, player, baseCtx, fish, returnedTackleDiceColors, params.ignoreCatch);
}

/** Colossal Squid/Gloom Orphan: gracz łowi tylko w kolumnie, w której je złowił. */
function requireAllowedColumn(player: PlayerEngineState, shoalIndex: number | undefined): void {
  if (player.fishingColumn === undefined || shoalIndex === undefined) return;
  if (shoalIndex % 3 !== player.fishingColumn) {
    throw new EngineError(`You can only fish in column ${player.fishingColumn + 1} for the rest of the week`);
  }
}

function restrictsCatchColumn(node: EffectNode | undefined): boolean {
  if (!node) return false;
  if (node.type === 'sequence') return node.effects.some(restrictsCatchColumn);
  if (node.type !== 'call') return false;
  return node.name === 'RESTRICT_CATCH_COLUMN' || node.args.some((a) => a.kind === 'effect' && restrictsCatchColumn(a.value));
}

/** Ile Dinków daje nieudany połów (Centerpin Wheel: DRAW_DINK(3)). */
function dinksPerDraw(player: PlayerEngineState): number {
  const find = (node: EffectNode | undefined): number | null => {
    if (!node) return null;
    if (node.type === 'trigger_binding') return find(node.effect);
    if (node.type !== 'call') return null;
    if (node.name === 'DRAW_DINK') {
      const count = node.args.find((a) => a.kind === 'number');
      return count?.kind === 'number' ? count.value : 1;
    }
    for (const a of node.args) {
      const found = a.kind === 'effect' ? find(a.value) : null;
      if (found !== null) return found;
    }
    return null;
  };
  return find(player.equippedReel?.parsedDescription) ?? 1;
}

/** Overfishing liczymy PRZED zdolnością catch: ona sama może opróżnić Shoal. */
function finishCatch(...args: Parameters<typeof resolveCatch>): FishingResult {
  const overfishing = args[0].hidden.length === 0;
  return { ...resolveCatch(...args), overfishing } as FishingResult;
}

function resolveCatch(
  shoal: ShoalState,
  player: PlayerEngineState,
  baseCtx: ExecutionContext,
  fish: FishCard,
  returnedTackleDiceColors: TackleDieColor[],
  ignoreCatch = false,
): FishingOutcome {
  shoal.revealed = null;
  if (
    baseCtx.currentShoalIndex !== undefined &&
    restrictsCatchColumn(fish.abilities.onReveal) &&
    !shoal.revealIgnored
  ) {
    player.fishingColumn = baseCtx.currentShoalIndex % 3;
  }
  const catchResult = ignoreCatch && ignoresAbility(player.equippedRod, 'CATCH')
    ? ({ status: 'resolved' } as const)
    : executeEffect(fish.abilities.onCatch, baseCtx);

  // MOUNT_TO_PLAYER(SELF) GDZIEKOLWIEK w sekwencji onCatch (Amulet of
  // Agartha/Orca mają je jako PIERWSZY człon; Iron Coffin/Whispering Skull/
  // Eversquid mają PRZED nim DRAW_REGRET(2) — 5 kart Depth II/III razem):
  // ryba NIGDY nie trafia do ręki, tylko od razu na montaż. Generyczny
  // silnik DSL nie obsługuje tego wprost (MOUNT_TO_PLAYER wymaga PEŁNEJ
  // karty ryby, której executeEffect nie ma w kontekście — tylko
  // {size, type}) — rozpoznajemy WZORZEC (analogicznie do
  // detectRevealOwnershipPattern/CATCH(SELF)), nie nazwę konkretnej karty.
  //
  // ZGŁOSZONY BŁĄD: poprzednia wersja sprawdzała TYLKO `effects[0]` —
  // POPRAWNE dla Orca/Amulet of Agartha (MOUNT_TO_PLAYER faktycznie
  // pierwsze), ale BŁĘDNE dla Iron Coffin/Whispering Skull/Eversquid
  // (DRAW_REGRET(2) jest PRZED MOUNT_TO_PLAYER w ich danych) — te TRZY
  // karty NIGDY nie trafiały do mountedFish, znikały z gry po złowieniu
  // (poza samym DRAW_REGRET, który i tak się wykonywał przez catchResult).
  const onCatchNode = fish.abilities.onCatch;
  const isMountToPlayerSelfCall = (node: EffectNode | undefined): boolean =>
    node?.type === 'call' && node.name === 'MOUNT_TO_PLAYER' && node.args[0]?.kind === 'ident' && node.args[0].value === 'SELF';
  // ZGŁOSZONE SKORYGOWANIE: "chcę by Orca trafiała do ręki, ale nie dało
  // się jej sprzedać ani mountować ani się jej pozbyć" — dane KAŻDEJ z
  // tych dwóch kart (Orca, Eversquid) mają JAWNIE zakodowane
  // `PREVENT_SELL(SELF)` wewnątrz swojej sekwencji onCatch. `PREVENT_SELL`
  // jest BEZ SENSU dla ryby, która i tak od razu trafia na montaż (trofea
  // NIGDY nie są sprzedawalne) — jego OBECNOŚĆ jest silnym sygnałem, że
  // TE DWIE karty w ogóle NIE POWINNY montować się automatycznie: mają
  // trafić do ręki (jak normalna złowiona ryba), ale z TRWAŁYM zakazem
  // sprzedaży/montażu (patrz selling.ts/mounting.ts).
  //
  // ZGŁOSZONE ROZSZERZENIE: "Iron coffin powinno być jak Orca — w ręce,
  // non sellable, non mountable" — TA konkretna karta NIE MA PREVENT_SELL
  // w danych (w przeciwieństwie do Orca/Eversquid), ale user WPROST prosi
  // o TĘ SAMĄ semantykę — dodane jawnie po nazwie, obok wykrywania wzorca
  // (Whispering Skull i Amulet of Agartha WCIĄŻ poprawnie montują się
  // automatycznie — user nie prosił o zmianę TYCH dwóch).
  const hasPreventSellSelf = (node: EffectNode | undefined): boolean => {
    if (!node) return false;
    if (node.type === 'call' && node.name === 'PREVENT_SELL') return true;
    if (node.type === 'sequence') return node.effects.some((e) => hasPreventSellSelf(e));
    if (node.type === 'call') return node.args.some((a) => a.kind === 'effect' && hasPreventSellSelf(a.value));
    return false;
  };
  const startsWithMountToPlayer =
    fish.name !== 'Iron Coffin' &&
    !hasPreventSellSelf(onCatchNode) &&
    (isMountToPlayerSelfCall(onCatchNode) ||
      (onCatchNode?.type === 'sequence' && onCatchNode.effects.some((e) => isMountToPlayerSelfCall(e))));

  if (startsWithMountToPlayer) {
    // Reszta sekwencji (DRAW_REGRET, MODIFIER:PASSIVE(...)) WCIĄŻ się
    // wykonuje normalnie (przez catchResult wyżej — executeEffect na CAŁEJ
    // sekwencji) — TYLKO montaż zamiast ręki jest tu specjalnie obsłużony.
    // Szukamy PIERWSZEGO wolnego slotu; jeśli wszystkie zajęte, karta NIE
    // trafia do ręki (rulebook nie opisuje tego brzegowego przypadku dla
    // kart, które "nigdy nie trafiają do ręki" — bezpieczny fallback: po
    // prostu znika z gry, zamiast łamać założenie).
    const occupiedSlotIds = new Set(player.mountedFish.map((m) => m.slotId));
    const freeSlot = DEFAULT_MOUNT_SLOTS.find((s) => !occupiedSlotIds.has(s.id));
    if (freeSlot) {
      player.mountedFish.push({ fish, multiplier: freeSlot.multiplier, slotId: freeSlot.id });
    }
    player.caughtFishToday += 1;

    // AMULET OF AGARTHA (Appendix p.27, jedyna z tych 4 kart z WPROST
    // opisaną mechaniką w Appendix): "take the red Omen Die, roll it, and
    // put it into your Fresh Pool if your Max Dice allows. If not, place it
    // into your Spent Pool." — wykrywamy PO TREŚCI (ADD_DICE(OMEN,...)
    // gdziekolwiek w drzewie), nie po nazwie karty.
    if (containsAddOmenDice(onCatchNode)) {
      const omenDie = createOmenDie(baseCtx.rng);
      const maxDice = getMadnessTier(player.regretHand.length).maxDice;
      if (player.freshDice.length < maxDice) {
        player.freshDice.push(omenDie);
      } else {
        player.spentDice.push(omenDie);
      }
    }
    // Iron Coffin/Orca/Eversquid: reszta zdolności (MODIFIER:PASSIVE z
    // OFFER_TO_PLAYER/PREVENT_SELL/PREVENT_TROPHY/MODIFY_DIFFICULTY(TARGET))
    // pozostaje ŚWIADOMIE NIEOBSŁUŻONA — wymagałaby nowego systemu trwałych,
    // pasywnych modyfikatorów wpływających na PRZYSZŁE tury (poza zakresem
    // tej sesji). Ryba i tak poprawnie trafia na montaż z właściwym
    // mnożnikiem — tylko dodatkowy, ciągły efekt nie działa.

    const overfishing = shoal.hidden.length === 0 && shoal.revealed === null;
    return { outcome: 'caught', fish, overfishing, returnedTackleDiceColors, coinflipResult: 'coinflipResult' in catchResult ? catchResult.coinflipResult : undefined };
  }

  player.handFish.push(fish);
  player.caughtFishToday += 1;

  // OVERFISHING (p.10): złowienie OSTATNIEJ ryby w Shoalu (nic w hidden, nic revealed)
  const overfishing = shoal.hidden.length === 0 && shoal.revealed === null;

  if (catchResult.status === 'pending_optional_reveal_choice') {
    return { outcome: 'pending_catch_reveal_choice', fish, shoalIndices: catchResult.shoalIndices, repeat: catchResult.repeat, returnedTackleDiceColors };
  }
  // Abyssal Star (PEEK_ROW/PEEK_COLUMN): bez zakrytych kart nie ma co podglądać.
  const nothingToPeek = baseCtx.allShoals !== undefined && revealableShoalIndices(baseCtx.allShoals).length === 0;
  if (catchResult.status === 'pending_choice' && !nothingToPeek) {
    return { outcome: 'pending_catch_choice', fish, options: catchResult.options, returnedTackleDiceColors };
  }
  // ZGŁOSZONA NOWA MECHANIKA: Slitmouth (onCatch) — patrz komentarz przy
  // pending_catch_increment_dice_choice w typie FishingOutcome.
  if (catchResult.status === 'pending_increment_dice_choice') {
    return { outcome: 'pending_catch_increment_dice_choice', fish, count: catchResult.count, remainingEffects: catchResult.remainingEffects, returnedTackleDiceColors };
  }
  if (catchResult.status === 'pending_fish_choice') {
    return { outcome: 'pending_catch_fish_discard_choice', fish, eligibleFishIds: catchResult.eligibleFishIds, returnedTackleDiceColors };
  }
  // ZGŁOSZONA NOWA MECHANIKA: Stoor Worm (onCatch, DISCARD_ITEM(1)) —
  // "okienko z koniecznym wyborem przedmiotu do wyrzucenia".
  if (catchResult.status === 'pending_item_discard_choice') {
    return { outcome: 'pending_catch_item_discard_choice', fish, eligibleItems: catchResult.eligibleItems, returnedTackleDiceColors };
  }
  if (catchResult.status === 'pending_peek_choice') {
    return { outcome: 'pending_peek_choice', fish, count: catchResult.count, returnedTackleDiceColors };
  }
  // ZGŁOSZONA NOWA MECHANIKA: Sea Monkey — patrz komentarze przy
  // pending_regret_give_choice/pending_regret_take_choice w
  // executeEffect.ts. Ryba JUŻ jest w handFish (linia 653 wyżej) — to
  // TYLKO dodatkowa decyzja wynikająca z wylosowanej strony monety, nie
  // warunek samego złowienia.
  if (catchResult.status === 'pending_regret_give_choice') {
    return { outcome: 'pending_regret_give_choice', fish, recipientIds: catchResult.recipientIds, returnedTackleDiceColors };
  }
  if (catchResult.status === 'pending_regret_take_choice') {
    return { outcome: 'pending_regret_take_choice', fish, donorIds: catchResult.donorIds, returnedTackleDiceColors };
  }
  return { outcome: 'caught', fish, overfishing, returnedTackleDiceColors, coinflipResult: 'coinflipResult' in catchResult ? catchResult.coinflipResult : undefined };
}

/** Man O' War, krok 2: gracz wybrał, KTÓREMU przeciwnikowi dać rybę (po
 *  otrzymaniu `pending_opponent_choice` z revealFish). Usuwa rybę
 *  z odkrycia Shoala i wkłada do ręki WYBRANEGO gracza (NIE odkrywającego).
 *  Czyta `shoal.revealed` bezpośrednio (nie ma jak się rozjechać z tym, co
 *  było w oryginalnym wyniku — nic innego nie mogło zmienić Shoala, dopóki
 *  wybór jest "pending"). Rzuca, jeśli shoal.revealed jest puste (błąd
 *  wywołania — nie powinno się zdarzyć przy poprawnym użyciu z GameRoom). */
export function resolveOpponentChoice(shoal: ShoalState, chosenPlayer: PlayerEngineState): FishCard {
  const fish = shoal.revealed;
  if (!fish) throw new EngineError('This shoal has no revealed fish');
  shoal.revealed = null;
  chosenPlayer.handFish.push(fish);
  return fish;
}

/** Rekiny (DISCARD_FISH), krok 2: gracz wybrał, KTÓRĄ rybę z ręki odrzucić
 *  (po otrzymaniu `pending_catch_fish_discard_choice`). Złowiony rekin JEST
 *  już w ręce w tym momencie (finishCatch dodał go PRZED zwróceniem tego
 *  wyniku) — rzuca, jeśli wskazane id nie istnieje w ręce (np. gracz
 *  próbowałby wskazać samego rekina, którego executeEffect świadomie
 *  wykluczył z listy `eligibleFishIds`, albo nieaktualne id). */
export function resolveCatchFishDiscardChoice(player: PlayerEngineState, chosenFishId: string): FishCard {
  const idx = player.handFish.findIndex((f) => f.id === chosenFishId);
  if (idx === -1) throw new EngineError('That fish is no longer in your hand');
  return player.handFish.splice(idx, 1)[0];
}

/** ZGŁOSZONA NOWA MECHANIKA: Stoor Worm/Whale of Rocabarraigh — gracz
 *  wskazał, KTÓRY przedmiot odrzucić (po otrzymaniu
 *  pending_(catch|reveal)_item_discard_choice). `category` mówi, z KTÓREJ
 *  puli (Rod/Reel/Supply) usunąć — musi się zgadzać z tym, co faktycznie
 *  zawiera dany indeks (walidacja PO id, nie tylko po pozycji, na wypadek
 *  gdyby stan puli zmienił się między odkryciem a rozstrzygnięciem). */
export function resolveCatchItemDiscardChoice(
  player: PlayerEngineState,
  chosenItemId: string,
  category: 'rod' | 'reel' | 'supply',
): ItemCard {
  const pool = category === 'rod' ? player.ownedRods : category === 'reel' ? player.ownedReels : player.ownedSupplies;
  const idx = pool.findIndex((it) => it.id === chosenItemId);
  if (idx === -1) throw new EngineError('You no longer have that item');
  // Wyrzucony sprzęt przestaje też być wyekwipowany.
  if (category === 'rod' && player.equippedRod?.id === chosenItemId) player.equippedRod = undefined;
  if (category === 'reel' && player.equippedReel?.id === chosenItemId) player.equippedReel = undefined;
  return pool.splice(idx, 1)[0];
}

/** PEEK_FISH, krok 2: gracz wskazał, KTÓRY Shoal podejrzeć (po otrzymaniu
 *  `pending_peek_choice`). Zwraca wierzchnią kartę Shoala BEZ jej
 *  odkrywania publicznie ani przekładania (glosariusz p.28: "Look at the
 *  top card of a Shoal without revealing it or showing it to other
 *  players") — WYWOŁUJĄCY (GameRoom.ts) musi wysłać wynik WYŁĄCZNIE do
 *  podglądającego gracza, nigdy broadcastem. Rzuca, jeśli Shoal ma już
 *  odkrytą kartę (peek ma sens tylko na UKRYTEJ talii) albo jest pusty. */
export function resolvePeekChoice(shoal: ShoalState): FishCard {
  if (shoal.revealed !== null) {
    throw new EngineError('This shoal already has a revealed fish');
  }
  const top = shoal.hidden[shoal.hidden.length - 1];
  if (!top) throw new EngineError('This shoal is empty');
  return top;
}

/** Rod of the Dead (Appendix, p.27): "Do not trigger any reveal abilities on
 *  Fish you reveal." DSL: IGNORE_ABILITIES(REVEAL, CATCH) na wyekwipowanym
 *  Rodzie — sprawdzane bezpośrednio tutaj, bo to modyfikator PRZEPŁYWU
 *  fishing.ts (czy w ogóle wołać executeEffect na zdolności ryby), nie
 *  samodzielny efekt do wykonania przez generyczny interpreter. */
/**
 * Przeszukuje CAŁE drzewo efektu (rekurencyjnie, przez sekwencje/wywołania/
 * zagnieżdżone argumenty typu 'effect'), szukając wywołania ADD_DICE(OMEN, ...)
 * — używane do wykrycia mechaniki Amulet of Agartha PO TREŚCI, nie po
 * nazwie karty (patrz finishCatch).
 */
function containsAddOmenDice(node: EffectNode | undefined): boolean {
  if (!node) return false;
  if (node.type === 'call') {
    if (node.name === 'ADD_DICE' && node.args[0]?.kind === 'ident' && node.args[0].value === 'OMEN') {
      return true;
    }
    return node.args.some((a) => a.kind === 'effect' && containsAddOmenDice(a.value));
  }
  if (node.type === 'sequence') {
    return node.effects.some((e) => containsAddOmenDice(e));
  }
  if (node.type === 'trigger_binding') {
    return containsAddOmenDice(node.effect);
  }
  if (node.type === 'choice') {
    return node.options.some((o) => containsAddOmenDice(o));
  }
  return false;
}

function ignoresAbility(rod: ItemCard | undefined, trigger: 'REVEAL' | 'CATCH'): boolean {
  const effect = rod?.parsedDescription;
  if (!effect || effect.type !== 'call' || effect.name !== 'IGNORE_ABILITIES') return false;
  return effect.args.some((a) => a.kind === 'ident' && a.value === trigger);
}
