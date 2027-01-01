import { EffectNode, EffectCall } from '../types/effects';
import { FishSize, FishType } from '../types/common';
import { FishCard } from '../types/fish';
import { PlayerEngineState, RegretDrawPile, ShoalState } from './types';
import { discardRegret, requireRegretDiscard } from './regretPile';
import { incrementDice } from './dice';
import { gainFishbucks } from './economy';
import { EngineError } from './errors';
import { isSirenDrawRegretMoveDepthPattern } from './revealOwnership';
import { resolveFreshDiceRerollChoice } from './dice';
import { drawRegretsForPlayer, fishHasPreventSell } from './mountedPassiveAbilities';

export interface ExecutionContext {
  player: PlayerEngineState;
  otherPlayers: PlayerEngineState[];
  regretPile: RegretDrawPile;
  rng: () => number; // 0..1, wstrzykiwalne dla deterministycznych testów
  location: 'sea' | 'port';
  /** ZGŁOSZONY BRAK: Heart of the Fathoms (Supply, REVEAL_ALL_FISH) —
   *  potrzebuje dostępu do WSZYSTKICH shoali naraz, nie tylko "wybranej
   *  ryby" (targetFish) jak większość efektów. Dostarczane TYLKO przez
   *  wywołujących z dostępem do pełnej planszy morza (GameRoom.ts, przez
   *  useStandaloneSupply) — reszta kontekstów (np. onReveal/onCatch
   *  pojedynczej ryby) go nie potrzebuje i zostawia jako undefined. */
  allShoals?: ShoalState[];
  /** ZGŁOSZONA NOWA MECHANIKA: The Mollusk (onReveal, REVEAL_CARDS(THIS_
   *  COLUMN)) — potrzebuje wiedzieć, KTÓRY dokładnie Shoal jest "TĄ"
   *  kartą (indeks w `allShoals`), żeby wyliczyć jej kolumnę (plansza to
   *  3 głębokości × 3 kolumny = 9 shoali, indeksy 0-2/3-5/6-8). Dostarczane
   *  TYLKO przez fishing.ts (kontekst REVEAL ma zawsze dostęp do
   *  aktualnie odkrywanego Shoala). */
  currentShoalIndex?: number;
  /** Cel modyfikatorów Difficulty (ADD_DIFFICULTY) — obecny tylko w kontekście
   *  fishing action; niektóre efekty (np. z Dinków/Supply) modyfikują "wybraną
   *  rybę" niezależnie od kontekstu, patrz TODO w komentarzu przy 'CHOOSE_FISH'. */
  targetFish?: {
    size: FishSize | null;
    type: FishType | null;
    applyDifficultyDelta: (n: number) => void;
    /** DISCARD_SELF (icon reference: "Discard this card") — odrzuca WŁAŚNIE
     *  odkrywaną rybę do jej Graveyardu, kończąc próbę łowienia bez połowu.
     *  Dostępne TYLKO w kontekście onReveal (wywołujący, fishing.ts, dostarcza
     *  tę funkcję z dostępem do konkretnego Shoala). */
    discardSelf?: () => void;
  };
  /** DRAW_SUPPLIES (Tidal Trafficker/Deep Dealer/Profound Peddler onReveal) —
   *  dobiera 1 kartę z WIERZCHU talii Supply i dodaje BEZPOŚREDNIO do
   *  ekwipunku gracza (bez wyboru — talia jest już potasowana, więc "wierzch"
   *  jest losowy sam w sobie). Załącznik rulebooka (p.27) opisuje starszy
   *  mechanizm "odkryj CAŁĄ talię, wybierz jedną, przetasuj" dla dawnego
   *  modelu widocznych slotów rynku — po przebudowie na talie/decki to
   *  uproszczenie jest wiernym odpowiednikiem "dobierz kartę Supply za darmo".
   *  Opcjonalne — obecne TYLKO gdy wywołujący (fishing.ts) dostarczy dostęp
   *  do talii Supply (REVEAL, nie EAT/CATCH, gdzie market nie jest dostępny). */
  drawSupplyCard?: () => void;
  /** GIVE_ACTION(1, ACTIVE_PLAYER) — Humpback Whale/Whale of Rocabarraigh
   *  (onReveal, Depth II/III): mimo że ryba znika (DISCARD_SELF, normalnie
   *  kończące turę jak self_discarded), gracz dostaje DODATKOWĄ akcję —
   *  jego tura NIE powinna się skończyć. Opcjonalny callback (obecny tylko
   *  w kontekście revealFish, wywołujący — fishing.ts — odczytuje ustawioną
   *  flagę i propaguje ją do FishingOutcome, GameRoom.ts na końcu decyduje,
   *  czy pominąć normalne consumeTurn). */
  grantExtraAction?: () => void;
  /** RETURN_TO_HAND(MOUNTED_FISH) — Claw Hammer: "return all of your mounted
   *  fish to your hand". WYJĄTEK od ogólnej zasady p.16 ("You can never
   *  unmount Fish") — ten konkretny Supply item jawnie ją łamie, więc
   *  potrzebuje osobnego callbacku (generyczny executeEffect nie zna
   *  struktury player.mountedFish/player.handFish poza tym jednym miejscem
   *  użycia). Opcjonalne — obecne TYLKO w kontekście użycia Supply
   *  (useDink.ts), gdzie ma to sens; w kontekście łowienia (fishing.ts)
   *  RETURN_TO_HAND po prostu nic nie zrobi. */
  returnMountedFishToHand?: () => void;
  /** Karta podejrzana automatycznie (Anglerfish, Lanternfish, Barreleye) —
   *  wywołujący pokazuje ją WYŁĄCZNIE graczowi, który wykonał akcję. */
  onPeek?: (fish: FishCard) => void;
  /** MOUNT_TO_TABLE(SELF) — The Plug schodzi z Shoala na stół. */
  mountSelfToTable?: () => void;
  /** Powiadamia grę, że karta leży na stole i działa do końca rozgrywki. */
  onTableMount?: (fish: FishCard) => void;
}

export type ExecutionResult =
  | {
      status: 'resolved';
      /** ZGŁOSZONA NOWA MECHANIKA: "chcę animację coinflip przy rzucaniu
       *  monetą" — Fishcoin (p.15 rulebooka) losuje orzeł/reszkę PO CICHU
       *  (silnik i tak poprawnie wykonywał wylosowany efekt), ale wynik był
       *  całkowicie niewidoczny dla gracza. Propagujemy WYNIK rzutu w górę,
       *  żeby wołający (fishing.ts/eatFish.ts/GameRoom.ts) mógł go wysłać
       *  do klienta i pokazać animację. */
      coinflipResult?: 'heads' | 'tails';
    }
  | { status: 'pending_choice'; options: EffectNode[] }
  /** DISCARD_FISH (rekiny): w przeciwieństwie do pending_choice (wybór
   *  MIĘDZY EFEKTAMI), to wybór KONKRETNEJ KARTY z ręki do odrzucenia —
   *  stąd osobny status z listą id, nie EffectNode[] (te same efekty
   *  ["odrzuć tę rybę"] powtórzone dla każdej karty nie miałyby sensu jako
   *  EffectNode, bo różnią się TYLKO tym, KTÓREJ karty dotyczą). */
  | { status: 'pending_fish_choice'; eligibleFishIds: string[] }
  /** ZGŁOSZONA NOWA MECHANIKA: Stoor Worm (onCatch, DISCARD_ITEM(1)) —
   *  "okienko z koniecznym wyborem przedmiotu do wyrzucenia" — poprzednia
   *  wersja wybierała AUTOMATYCZNIE (z najliczniejszej puli), bez pytania
   *  gracza. `eligibleItemIds` to WSZYSTKIE posiadane przedmioty
   *  (Rod/Reel/Supply razem) — `category` w każdym wpisie mówi, z KTÓREJ
   *  puli wywołujący ma go usunąć przy rozstrzygnięciu. */
  | { status: 'pending_item_discard_choice'; eligibleItems: { id: string; category: 'rod' | 'reel' | 'supply' }[] }
  /** ZGŁOSZONY BŁĄD: Great White Shark (onReveal, ALL_PLAYERS(DISCARD_FISH
   *  (1, SIZE:small))) — poprzednia implementacja ALL_PLAYERS/
   *  ALL_OTHER_PLAYERS wykonywała wewnętrzny efekt dla każdego gracza, ale
   *  CAŁKOWICIE IGNOROWAŁA jego zwracaną wartość — jeśli ten efekt zwracał
   *  `pending_fish_choice` (wymaga wyboru KTÓREJ karty), ten wybór był po
   *  cichu odrzucany, więc mechanika w ogóle nie działała (żaden gracz
   *  nigdy nie dostawał okienka wyboru). Ten status zbiera pending_fish_choice
   *  ZE WSZYSTKICH dotkniętych graczy naraz — `perPlayer` mapuje id gracza
   *  na listę kwalifikujących się kart JEGO ręki. */
  | { status: 'pending_multi_fish_choice'; perPlayer: Record<string, string[]> }
  /** ZGŁOSZONY BŁĄD: Whale of Rocabarraigh (onReveal, ALL_PLAYERS(DRAW_
   *  REGRET(2)+DISCARD_ITEM(1))) — TEN SAM błąd co pending_multi_fish_
   *  choice wyżej, ale dla przedmiotów: ALL_PLAYERS zbierał TYLKO
   *  pending_fish_choice, więc pending_item_discard_choice zagnieżdżony
   *  w środku był po cichu gubiony (przedmiot NIGDY nie był faktycznie
   *  odrzucany, mimo że test/oczekiwanie zakładały że tak). */
  | { status: 'pending_multi_item_discard_choice'; perPlayer: Record<string, { id: string; category: 'rod' | 'reel' | 'supply' }[]> }
  /** ZGŁOSZONA NOWA MECHANIKA: Sea Monkey (onCatch heads) — GIVE_CARD_TO
   *  (ALL_OTHER_PLAYERS, REGRET, 1). Łowiący MUSI wybrać, KTÓRĄ swoją
   *  kartę Regret dać KAŻDEMU innemu graczowi z osobna — `recipientIds`
   *  to KOLEJKA odbiorców (jeden na raz, sekwencyjnie, bo to TA SAMA ręka
   *  łowiącego kurczy się z każdym wyborem). */
  | { status: 'pending_regret_give_choice'; recipientIds: string[] }
  /** Sea Monkey (onCatch tails) — TAKE_CARD_FROM(ALL_OTHER_PLAYERS,
   *  REGRET, 1). KAŻDY inny gracz (z niepustą ręką Regret) MUSI wybrać,
   *  KTÓRĄ swoją kartę oddać łowiącemu — NIEZALEŻNIE, wszyscy naraz (w
   *  przeciwieństwie do 'give' wyżej — to NIE jest ta sama ręka, więc
   *  kolejność nie ma znaczenia). */
  | { status: 'pending_regret_take_choice'; donorIds: string[] }
  /** PEEK_FISH (np. Eyefish: "peek at 1 fish", Mermaid: "peek at 2 fish") —
   *  gracz wybiera, KTÓRY Shoal podejrzeć (glosariusz p.28, "PEEK: Look at
   *  the top card of a Shoal without revealing it or showing it to other
   *  players") — `count` to ile RAZY (ile shoali) trzeba wybrać. W
   *  przeciwieństwie do Can of Worms (p.10), sama definicja PEEK w
   *  glosariuszu NIE wspomina o przełożeniu karty na spód — czysty podgląd,
   *  karta zostaje na miejscu. */
  | { status: 'pending_peek_choice'; count: number }
  /** ZGŁOSZONA NOWA MECHANIKA: Curious Spyglass (Supply, PEEK_COLUMN(1))
   *  — "peek at one column". Gracz WYBIERA KTÓRĄ z 3 kolumn (plansza to
   *  3 głębokości × 3 kolumny) podejrzeć — PO wyborze widzi WSZYSTKIE 3
   *  wierzchnie karty tej kolumny naraz, prywatnie (żaden inny gracz nie
   *  widzi), BEZ zmiany kolejności (czysty podgląd, w przeciwieństwie do
   *  PEEK_SHOAL/REVEAL_SHOAL niżej — te MAJĄ opcję "reorder"). */
  | { status: 'pending_column_peek_choice' }
  /** Abyssal Star: jak wyżej, ale rząd (jedna głębokość) zamiast kolumny. */
  | { status: 'pending_row_peek_choice' }
  /** Anglerfish (jeden Shoal) i Bathyal Queen (dowolnie wiele, `repeat`):
   *  gracz MOŻE odkryć wierzchnią kartę wskazanego Shoala. */
  | { status: 'pending_optional_reveal_choice'; shoalIndices: number[]; repeat: boolean }
  /** SET_DICE_MAX: gracz wskazuje `count` kości, które ustawia na maksimum. */
  | { status: 'pending_max_dice_choice'; count: number }
  /** Diving Lantern (Supply, REVEAL_SHOAL(3, PLACEMENT:reorder)) / Rod of
   *  the Deep (PEEK_SHOAL(2, PLACEMENT:reorder)) / Rod of the Infinite
   *  (PEEK_SHOAL(3, PLACEMENT:reorder)) — gracz wybiera KTÓRY Shoal (dla
   *  Rod: automatycznie ten sam, który WŁAŚNIE odkrywa — patrz fishing.ts),
   *  podgląda wierzch `count` kart, i USTALA ich kolejność (drag/reorder
   *  UI) przed odłożeniem z powrotem na wierzch. */
  | { status: 'pending_shoal_reorder_choice'; count: number; targetShoalIndex?: number }
  /** REFRESH_DICE (glosariusz p.28: "Refresh (single action): Take one of
   *  your dice from the Spent OR Fresh Pool, roll it, and put it into your
   *  Fresh Pool (if your Max Dice allows)") — NIE jest to automatyczny
   *  przerzut istniejącej aktywnej kości "w miejscu": gracz WYBIERA, KTÓRĄ
   *  ze swoich NIEAKTYWNYCH (Spent Pool) kości chce odzyskać do aktywnej
   *  puli — dopiero WTEDY ta kość dostaje nową, losową wartość ("reroll to
   *  po prostu zmiana wartości kości"). `count` to ile RAZY (ile kości)
   *  trzeba wybrać. `remainingEffects`: w DANYCH REFRESH_DICE ZAWSZE
   *  poprzedza DRAW_REGRET w sekwencji (np. Restless Stone:
   *  "REFRESH_DICE(3) | DRAW_REGRET(2)") — bez przekazania "reszty"
   *  sekwencji do wykonania PO rozstrzygnięciu wyboru kości, krok
   *  DRAW_REGRET nigdy by się nie wykonał (efekt "za darmo", bez
   *  towarzyszącego kosztu — niezgodne z kartą). WOŁAJĄCY musi wykonać te
   *  efekty (przez executeEffect z type:'sequence') PO otrzymaniu
   *  wszystkich `count` wyborów gracza. */
  | { status: 'pending_refresh_dice_choice'; count: number; remainingEffects?: EffectNode[] }
  /** ZGŁOSZONY BŁĄD (skorygowane): CHOOSE_DICE(FRESH, 1, REROLL) — Lionfish,
   *  Whiptail Stingray, Box Jellyfish, Fried Egg Jellyfish, Phantom
   *  Jellyfish, Writhing Mass (onReveal) — wcześniej AUTOMATYCZNIE
   *  przerzucał N kości o najniższej wartości, bez pytania gracza. Zgodnie
   *  z nazwą DSL ("CHOOSE_DICE") to gracz WYBIERA, KTÓRĄ ze swoich AKTYWNYCH
   *  (Fresh Pool) kości przerzucić — w PRZECIWIEŃSTWIE do
   *  pending_refresh_dice_choice (który wybiera z NIEAKTYWNEJ Spent Pool).
   *  `count` to ile RAZY (ile kości) trzeba wybrać. */
  | { status: 'pending_fresh_dice_reroll_choice'; count: number; remainingEffects?: EffectNode[] }
  /** ZGŁOSZONA NOWA MECHANIKA: "w przypadku jakiejkolwiek ryby czy
   *  przedmiotu z increment dice chcę mieć jako gracz wybór, którą z
   *  aktywnych kości chce zwiększyć o 1" — poprzednio INCREMENT_DICE
   *  wybierał kość AUTOMATYCZNIE (najbardziej "potrzebującą" wg
   *  heurystyki), bez pytania gracza. Teraz oczekująca decyzja —
   *  analogicznie do pending_refresh_dice_choice. Dotyczy POJEDYNCZEGO
   *  gracza (onEaten — zawsze jedzący sam; Slitmouth onCatch — zawsze
   *  łowiący sam). */
  | { status: 'pending_increment_dice_choice'; count: number; remainingEffects?: EffectNode[] }
  /** Wariant ALL_PLAYERS (Humpback Whale: ALL_PLAYERS(INCREMENT_DICE(1)+
   *  DISCARD_REGRET(2))) — KAŻDY dotknięty gracz dostaje WŁASNY,
   *  niezależny wybór KTÓRĄ swoją aktywną kość zwiększyć. Ten sam wzorzec
   *  co pending_multi_fish_choice/pending_multi_item_discard_choice —
   *  NIE zatrzymuje sekwencji (DISCARD_SELF/GIVE_ACTION po Humpback
   *  Whale muszą się WCIĄŻ wykonać). `remainingEffects` per gracz — np.
   *  DISCARD_REGRET(2) PO INCREMENT_DICE(1) w tej samej wewnętrznej
   *  sekwencji, wykonywane dla KAŻDEGO gracza PO rozstrzygnięciu jego
   *  wyboru kości. */
  | {
      status: 'pending_multi_increment_dice_choice';
      perPlayer: Record<string, { count: number; remainingEffects?: EffectNode[] }>;
    }
  | { status: 'unsupported'; name: string };

function numArg(node: EffectCall): number | undefined {
  const a = node.args.find((x) => x.kind === 'number');
  return a?.kind === 'number' ? a.value : undefined;
}

function hasRandomArg(node: EffectCall): boolean {
  return node.args.some((a) => a.kind === 'ident' && a.value === 'RANDOM');
}

/**
 * Porównuje wartość warunku LOCATION z surowego DSL (np. "at_sea" w Manta
 * Ray/Sunfish — zgłoszony błąd: te dwie karty NIGDY nie wpływały na
 * NIKOGO, nawet odkrywającego, bo "at_sea" !== "sea" zawsze było prawdą, więc
 * KAŻDY cel był pomijany) z rzeczywistą wartością `PlayerEngineState.location`
 * ('sea' | 'port', patrz types.ts). Normalizuje popularne warianty
 * ("at_sea"/"sea", "at_port"/"port") do wspólnej postaci przed porównaniem —
 * odporne na przyszłe dane używające którejkolwiek konwencji nazewnictwa.
 */
function locationMatches(conditionValue: string, actualLocation: 'sea' | 'port'): boolean {
  const normalize = (v: string) => v.replace(/^at_/, '').toLowerCase();
  return normalize(conditionValue) === normalize(actualLocation);
}

/**
 * Wykonuje pojedynczy EffectNode na przekazanym kontekście, mutując stan gracza
 * (freshDice, regretHand...) bezpośrednio. To NIE jest czysta funkcja (celowo —
 * mutacja jest tańsza i prostsza do zsynchronizowania z Colyseus Schema, które
 * i tak reaguje na mutacje w miejscu). Kalkulacje bez efektów ubocznych (np.
 * modyfikator Difficulty z przedmiotów) mają swoje własne, czyste funkcje
 * w rules/difficultyModifiers.ts — ten plik dotyczy efektów Fish/Dink/Supply,
 * które faktycznie CoS robią, a nie tylko liczą.
 */
/**
 * ZGŁOSZONY BŁĄD: "The Mollusk kiedy reveal to nie odpala efektów on
 * reveal w całej kolumnie wszystkich odkrytych ryb po kolei a powinien!"
 * — poprzednia wersja REVEAL_CARDS (niżej) POMIJAŁA CAŁKOWICIE efekt
 * KAŻDEJ nowo odkrytej karty, jeśli jej onReveal wymagał JAKIEJKOLWIEK
 * interakcji gracza (co dotyczy WIĘKSZOŚCI kart w danych: Lionfish,
 * Great White Shark, Man O' War, Siren i podobne — CHOOSE_DICE,
 * DISCARD_FISH, CHOOSE_OPPONENT, PLAYERS_AT_SEA). W PRAKTYCE oznaczało to,
 * że efekt PRAWIE NIGDY się nie wykonywał.
 *
 * Ta funkcja WYKONUJE onReveal odkrytej karty i, jeśli wynik wymaga
 * interakcji, ROZSTRZYGA go AUTOMATYCZNIE z rozsądnym, bezpiecznym
 * domyślnym wyborem (ten sam wzorzec co "auto-rozstrzyganie pending
 * decisions przy usuwaniu gracza z pokoju" w GameRoom.ts) — zamiast
 * wymagać PEŁNEJ, interaktywnej kaskady wielu jednoczesnych okienek od
 * nieprzewidywalnych kart, co przekracza rozsądny zasięg tej implementacji.
 * Domyślne wybory: PIERWSZA kwalifikująca się opcja/karta/kość/gracz —
 * poza Siren (MAY, opcjonalne) i podglądowymi efektami (PEEK_FISH,
 * PEEK_COLUMN, PEEK_SHOAL/REVEAL_SHOAL — te WYMAGAJĄ wskazania Shoala,
 * bez sensownego automatycznego wyboru, więc pozostają pominięte).
 */
function peekHiddenTop(shoal: ShoalState | undefined, ctx: ExecutionContext): void {
  const top = shoal?.hidden[shoal.hidden.length - 1];
  if (top) ctx.onPeek?.(top);
}

function canRevealShoal(shoal: ShoalState | undefined): boolean {
  return !!shoal && shoal.revealed === null && shoal.hidden.length > 0;
}

/** Shoale, w których leży zakryta karta możliwa do odkrycia. */
export function revealableShoalIndices(shoals: ShoalState[]): number[] {
  return shoals.map((s, i) => (canRevealShoal(s) ? i : -1)).filter((i) => i >= 0);
}

/** Odrzuca wierzchnią kartę Shoala (odkrytą, a gdy jej nie ma — zakrytą). */
export function discardTopCard(shoal: ShoalState): FishCard | null {
  const fish = shoal.revealed ?? shoal.hidden.pop() ?? null;
  shoal.revealed = null;
  shoal.revealedDifficultyDelta = 0;
  shoal.dinkTakenForRevealed = false;
  if (fish) shoal.graveyard.push(fish);
  return fish;
}

/** The Plug, początek tury: odrzuca kartę z pierwszego niepustego Shoala
 *  (od góry planszy, od lewej). Zwraca null, gdy plansza jest pusta. */
export function discardTopLeftmostFish(shoals: ShoalState[]): { shoalIndex: number; fish: FishCard } | null {
  const shoalIndex = shoals.findIndex((s) => s.revealed !== null || s.hidden.length > 0);
  if (shoalIndex === -1) return null;
  return { shoalIndex, fish: discardTopCard(shoals[shoalIndex])! };
}

/** Odkrywa kartę efektem INNEJ karty (Mollusk, Anglerfish, Bathyal Queen).
 *  Jej własne onReveal rozstrzyga się automatycznie i dotyczy JEJ Shoala. */
export function revealShoalCard(shoals: ShoalState[], shoalIndex: number, ctx: ExecutionContext): FishCard {
  const shoal = shoals[shoalIndex];
  if (!canRevealShoal(shoal)) throw new EngineError('There is no hidden card to reveal here');
  const fish = shoal.hidden.pop()!;
  shoal.revealed = fish;
  shoal.revealedDifficultyDelta = 0;
  shoal.dinkTakenForRevealed = false;
  if (fish.abilities?.onReveal) {
    try {
      autoResolveOnRevealEffect(fish.abilities.onReveal, {
        ...ctx,
        allShoals: shoals,
        currentShoalIndex: shoalIndex,
        targetFish: {
          size: fish.size,
          type: fish.type,
          applyDifficultyDelta: (n) => {
            shoal.revealedDifficultyDelta = (shoal.revealedDifficultyDelta ?? 0) + n;
          },
          discardSelf: () => {
            if (shoal.revealed === fish) discardTopCard(shoal);
          },
        },
        mountSelfToTable: () => {
          shoal.revealed = null;
          ctx.onTableMount?.(fish);
        },
        grantExtraAction: undefined,
      });
    } catch (err) {
      // Zdolność wymaga kontekstu, którego tu nie ma — karta zostaje odkryta.
      if (!(err instanceof EngineError)) throw err;
    }
  }
  return fish;
}

function autoResolveOnRevealEffect(node: EffectNode, ctx: ExecutionContext): void {
  // Siren (PLAYERS_AT_SEA(MAY(...))) jest rozpoznawana SPECJALNIE w
  // fishing.ts (poza generycznym executeEffect — patrz revealOwnership.ts),
  // więc generyczne wywołanie niżej zwróciłoby 'unsupported' dla
  // PLAYERS_AT_SEA. Najbezpieczniejszy domyślny wybór: NIE ulegamy pokusie
  // (decline) — żaden gracz nie dobiera karty ani nie schodzi głębiej.
  if (isSirenDrawRegretMoveDepthPattern(node)) return;
  const result = executeEffect(node, ctx);
  autoResolvePendingExecutionResult(result, ctx);
}

function autoResolvePendingExecutionResult(result: ExecutionResult, ctx: ExecutionContext): void {
  switch (result.status) {
    case 'pending_choice':
      if (result.options.length > 0) {
        autoResolvePendingExecutionResult(executeEffect(result.options[0], ctx), ctx);
      }
      return;
    case 'pending_fish_choice': {
      if (result.eligibleFishIds.length === 0) return;
      const idx = ctx.player.handFish.findIndex((f) => f.id === result.eligibleFishIds[0]);
      if (idx !== -1) ctx.player.handFish.splice(idx, 1);
      return;
    }
    case 'pending_item_discard_choice': {
      if (result.eligibleItems.length === 0) return;
      const item = result.eligibleItems[0];
      const pool = item.category === 'rod' ? ctx.player.ownedRods : item.category === 'reel' ? ctx.player.ownedReels : ctx.player.ownedSupplies;
      const idx = pool.findIndex((it) => it.id === item.id);
      if (idx !== -1) pool.splice(idx, 1);
      return;
    }
    case 'pending_multi_fish_choice': {
      for (const [playerId, fishIds] of Object.entries(result.perPlayer)) {
        if (fishIds.length === 0) continue;
        const target = playerId === ctx.player.id ? ctx.player : ctx.otherPlayers.find((p) => p.id === playerId);
        if (!target) continue;
        const idx = target.handFish.findIndex((f) => f.id === fishIds[0]);
        if (idx !== -1) target.handFish.splice(idx, 1);
      }
      return;
    }
    case 'pending_multi_item_discard_choice': {
      for (const [playerId, items] of Object.entries(result.perPlayer)) {
        if (items.length === 0) continue;
        const target = playerId === ctx.player.id ? ctx.player : ctx.otherPlayers.find((p) => p.id === playerId);
        if (!target) continue;
        const item = items[0];
        const pool = item.category === 'rod' ? target.ownedRods : item.category === 'reel' ? target.ownedReels : target.ownedSupplies;
        const idx = pool.findIndex((it) => it.id === item.id);
        if (idx !== -1) pool.splice(idx, 1);
      }
      return;
    }
    case 'pending_regret_give_choice': {
      for (const recipientId of result.recipientIds) {
        if (ctx.player.regretHand.length === 0) break;
        const target = recipientId === ctx.player.id ? ctx.player : ctx.otherPlayers.find((p) => p.id === recipientId);
        if (!target) continue;
        const [card] = ctx.player.regretHand.splice(0, 1);
        target.regretHand.push(card);
      }
      return;
    }
    case 'pending_regret_take_choice': {
      for (const donorId of result.donorIds) {
        const donor = donorId === ctx.player.id ? ctx.player : ctx.otherPlayers.find((p) => p.id === donorId);
        if (!donor || donor.regretHand.length === 0) continue;
        const [card] = donor.regretHand.splice(0, 1);
        ctx.player.regretHand.push(card);
      }
      return;
    }
    case 'pending_fresh_dice_reroll_choice': {
      for (let i = 0; i < result.count && ctx.player.freshDice.length > 0; i++) {
        resolveFreshDiceRerollChoice(ctx.player, 0, ctx.rng);
      }
      if (result.remainingEffects) {
        for (const eff of result.remainingEffects) autoResolveOnRevealEffect(eff, ctx);
      }
      return;
    }
    case 'pending_increment_dice_choice': {
      // Automatyczne rozstrzygnięcie (The Mollusk itp.) — najbardziej
      // "potrzebująca" kość, ten sam rozsądny domyślny wybór co dawne
      // (przedinteraktywne) zachowanie incrementDice.
      if (ctx.player.freshDice.length > 0) incrementDice(ctx.player.freshDice, result.count);
      if (result.remainingEffects) {
        for (const eff of result.remainingEffects) autoResolveOnRevealEffect(eff, ctx);
      }
      return;
    }
    case 'pending_multi_increment_dice_choice': {
      for (const [playerId, choice] of Object.entries(result.perPlayer)) {
        const target = playerId === ctx.player.id ? ctx.player : ctx.otherPlayers.find((p) => p.id === playerId);
        if (!target) continue;
        if (target.freshDice.length > 0) incrementDice(target.freshDice, choice.count);
        if (choice.remainingEffects) {
          for (const eff of choice.remainingEffects) autoResolveOnRevealEffect(eff, { ...ctx, player: target });
        }
      }
      return;
    }
    case 'pending_refresh_dice_choice': {
      // REFRESH_DICE (Spent Pool -> Fresh Pool) wymaga znajomości Max Dice
      // (Madness tier), której ten kontekst nie ma bezpośrednio — pomijamy
      // SAM przerzut kości, ale WCIĄŻ wykonujemy resztę sekwencji (np.
      // DRAW_REGRET po REFRESH_DICE), żeby nie zgubić TEJ części efektu.
      if (result.remainingEffects) {
        for (const eff of result.remainingEffects) autoResolveOnRevealEffect(eff, ctx);
      }
      return;
    }
    default:
      // pending_peek_choice / pending_column_peek_choice / pending_shoal_
      // reorder_choice — brak sensownego automatycznego wyboru (wymaga
      // wskazania KONKRETNEGO Shoala/kolumny) — świadomie pomijane.
      return;
  }
}

export function executeEffect(node: EffectNode | undefined, ctx: ExecutionContext): ExecutionResult {
  if (!node) return { status: 'resolved' };

  switch (node.type) {
    case 'sequence': {
      // UWAGA: 'unsupported' NIE przerywa sekwencji — jeden nieobsłużony
      // krok (np. DRAW_SUPPLIES, patrz README) nie powinien blokować
      // POZOSTAŁYCH, obsługiwanych kroków w tej samej sekwencji (np.
      // Tidal Trafficker: DRAW_REGRET -> DRAW_SUPPLIES [nieobsłużone] ->
      // DISCARD_SELF — ten ostatni krok MUSI się wykonać mimo środkowego).
      // Tylko 'pending_choice' faktycznie zatrzymuje — wymaga decyzji
      // gracza, zanim cokolwiek dalej ma sens.
      let sawUnsupported: string | null = null;
      // ZGŁOSZONY BŁĄD: pending_multi_fish_choice/pending_multi_item_
      // discard_choice (Whale of Rocabarraigh: ALL_PLAYERS(...) jest
      // TYLKO PIERWSZYM z trzech kroków sekwencji [ALL_PLAYERS,
      // DISCARD_SELF, GIVE_ACTION]) NIE MOGĄ zatrzymywać sekwencji jak
      // pending_choice — DISCARD_SELF/GIVE_ACTION MUSZĄ się WCIĄŻ wykonać
      // (ten sam wzorzec co pending_refresh_dice_choice niżej: decyzja
      // wielu graczy o odrzuceniu przedmiotu jest NIEZALEŻNA od tego, czy
      // sama ryba się odrzuca/daje dodatkową akcję). Zapamiętujemy
      // PIERWSZY napotkany multi-pending i zwracamy go DOPIERO na końcu.
      let pendingMultiChoice: ExecutionResult | null = null;
      for (let idx = 0; idx < node.effects.length; idx++) {
        const effect = node.effects[idx];
        const result = executeEffect(effect, ctx);
        if (
          result.status === 'pending_multi_fish_choice' ||
          result.status === 'pending_multi_item_discard_choice' ||
          result.status === 'pending_multi_increment_dice_choice'
        ) {
          if (!pendingMultiChoice) pendingMultiChoice = result;
          continue;
        }
        // KAŻDY INNY status zaczynający się od "pending_" (poza dwoma z
        // WŁASNĄ obsługą niżej) zatrzymuje sekwencję — to NADAL dotyczy
        // WSZYSTKICH statusów jednograczowych (pending_item_discard_choice,
        // pending_column_peek_choice, pending_shoal_reorder_choice, itd.),
        // które WYMAGAJĄ decyzji PRZED kontynuacją (w przeciwieństwie do
        // multi-graczowych wyżej, gdzie to INNI gracze mają coś do zrobienia).
        if (
          result.status.startsWith('pending_') &&
          result.status !== 'pending_refresh_dice_choice' &&
          result.status !== 'pending_fresh_dice_reroll_choice' &&
          result.status !== 'pending_increment_dice_choice'
        ) {
          return result;
        }
        if (
          result.status === 'pending_refresh_dice_choice' ||
          result.status === 'pending_fresh_dice_reroll_choice' ||
          result.status === 'pending_increment_dice_choice'
        ) {
          // Patrz komentarz przy polu remainingEffects w ExecutionResult —
          // KRYTYCZNE dla REFRESH_DICE/CHOOSE_DICE/INCREMENT_DICE, które w
          // danych CZĘSTO poprzedzają inne efekty (np. DRAW_REGRET) w tej
          // samej sekwencji.
          const remaining = node.effects.slice(idx + 1);
          return remaining.length > 0 ? { ...result, remainingEffects: remaining } : result;
        }
        if (result.status === 'unsupported') sawUnsupported = result.name;
      }
      if (pendingMultiChoice) return pendingMultiChoice;
      return sawUnsupported ? { status: 'unsupported', name: sawUnsupported } : { status: 'resolved' };
    }
    case 'guard': {
      if (node.prefix === 'REQ' && node.key === 'LOCATION' && node.value !== ctx.location) {
        return { status: 'resolved' }; // guard niespełniony -> efekt po prostu się nie wydarza
      }
      return executeEffect(node.effect, ctx);
    }
    case 'coinflip': {
      // ZGŁOSZONA NOWA MECHANIKA: patrz komentarz przy polu coinflipResult
      // w ExecutionResult wyżej — wynik jest teraz WIDOCZNY dla wołającego,
      // nie tylko po cichu stosowany.
      const isHeads = ctx.rng() < 0.5;
      const chosen = isHeads ? node.heads : node.tails;
      ctx.player.coinflip = { result: isHeads ? 'heads' : 'tails', effect: chosen };
      const result = executeEffect(chosen, ctx);
      // Dołączamy coinflipResult NIEZALEŻNIE od statusu zwróconego przez
      // wybraną gałąź (w praktyce zawsze 'resolved' dla obecnych danych,
      // ale nie zakładamy tego na sztywno — spread zachowuje resztę pól).
      return { ...result, coinflipResult: isHeads ? 'heads' : 'tails' } as ExecutionResult;
    }
    case 'choice':
      // Wybór gracza (CHOOSE/CHOOSE_ONE) nie może być rozstrzygnięty autonomicznie —
      // silnik zwraca listę opcji, warstwa sieciowa (Colyseus Room) pyta klienta
      // i wywołuje ponownie executeEffect na wybranej opcji.
      return { status: 'pending_choice', options: node.options };
    case 'trigger_binding':
      // Wiązania typu MODIFIER:PASSIVE(TRIGGER:X -> Y) nie są wykonywane bezpośrednio —
      // są REJESTROWANE jako pasywne nasłuchy (np. Centerpin Wheel nasłuchujące
      // ON_DRAW_DINK) przez osobny mechanizm w server/engine (poza zakresem tego pliku).
      return { status: 'resolved' };
    case 'call':
      return executeCall(node, ctx);
    case 'unparsed':
      return { status: 'unsupported', name: `unparsed: ${node.raw}` };
    default:
      return { status: 'unsupported', name: (node as EffectNode).type };
  }
}

function executeCall(node: EffectCall, ctx: ExecutionContext): ExecutionResult {
  switch (node.name) {
    case 'DRAW_REGRET': {
      const n = numArg(node) ?? 1;
      drawRegretsForPlayer(ctx.regretPile, ctx.player, n);
      return { status: 'resolved' };
    }
    case 'DISCARD_REGRET': {
      const n = numArg(node) ?? 1;
      if (hasRandomArg(node)) for (let i = 0; i < n; i++) discardRegret(ctx.player.regretHand, ctx.regretPile, { random: true });
      else requireRegretDiscard(ctx.player, ctx.regretPile, n);
      return { status: 'resolved' };
    }
    case 'INCREMENT_DICE': {
      // ZGŁOSZONA NOWA MECHANIKA: patrz komentarz przy
      // pending_increment_dice_choice w ExecutionResult — WOŁAJĄCY musi
      // teraz pozwolić graczowi wybrać KTÓRĄ aktywną kość zwiększyć,
      // zamiast automatycznego (choć rozsądnego) domyślnego wyboru.
      return { status: 'pending_increment_dice_choice', count: numArg(node) ?? 1 };
    }
    case 'REFRESH_DICE': {
      // ZGŁOSZONY BŁĄD: poprzednia wersja przerzucała PIERWSZE `count`
      // AKTYWNE (Fresh Pool) kości automatycznie, w miejscu — bez wyboru
      // gracza i bez odzyskiwania niczego z Spent Pool. Poprawka: to teraz
      // oczekująca decyzja (patrz komentarz przy pending_refresh_dice_choice
      // w ExecutionResult) — WOŁAJĄCY (fishing.ts) musi ją obsłużyć,
      // pozwalając graczowi wybrać KTÓRĄ nieaktywną kość odzyskać.
      return { status: 'pending_refresh_dice_choice', count: numArg(node) ?? 1 };
    }
    case 'MOVE_DEPTH': {
      // ZGŁOSZONY BRAK (znalezione podczas weryfikacji): Halley's Diving
      // Bell (Supply, "move your boat down one depth") parsuje się na
      // MOVE_DEPTH(-1), ale funkcja była UMYŚLNIE nieobsłużona — komentarz
      // w `default:` niżej mówił "wymaga modelu głębokości łódki (DROP
      // SINKERS), którego ten silnik jeszcze nie ma". Ten komentarz jest
      // NIEAKTUALNY — model głębokości (player.boatDepth) istnieje od
      // wcześniejszej sesji (boatMovement.ts, DROP SINKERS jako jawna
      // akcja). Zgodnie z TEKSTEM opisu karty ("move down"), niezależnie od
      // liczbowego znaku argumentu w danych — głębokość ROŚNIE o 1,
      // z sufitem na Głębokości III (nie da się zejść głębiej). BEZ kosztu
      // kości — to efekt Supply, nie akcja moveBoatDown (p.11 DROP
      // SINKERS dotyczy tylko RUCHU PODCZAS ŁOWIENIA, nie efektów kart).
      if (ctx.player.boatDepth < 3) {
        ctx.player.boatDepth = (ctx.player.boatDepth + 1) as 1 | 2 | 3;
      }
      return { status: 'resolved' };
    }
    case 'SET_DEPTH': {
      // Reel of the Deep: łódka na wskazaną głębokość, w górę albo w dół.
      const depth = numArg(node) as 1 | 2 | 3;
      if (ctx.player.boatDepth === depth) throw new EngineError(`Your boat is already at Depth ${depth}`);
      ctx.player.boatDepth = depth;
      return { status: 'resolved' };
    }
    case 'ADD_DIFFICULTY':
    case 'MODIFY_DIFFICULTY': {
      // Porcupine Fish (onReveal, Depth II): "MODIFY_DIFFICULTY(SELF, -2,
      // DURATION:TURN)" — TA SAMA mechanika co istniejące ADD_DIFFICULTY
      // (np. Moon Jellyfish), tylko inna nazwa DSL w nowszych danych.
      // "DURATION:TURN" pasuje IDEALNIE do już istniejącego cyklu życia
      // `shoal.revealedDifficultyDelta` — resetuje się przy KAŻDYM świeżym
      // odkryciu (fishing.ts:95) i żyje TYLKO do rozstrzygnięcia PAY w TEJ
      // SAMEJ turze — nie trzeba nic dodatkowego robić z argumentem
      // DURATION, ignorujemy go świadomie (numArg i tak znajduje -2
      // niezależnie od pozycji argumentów SELF/DURATION:TURN).
      ctx.targetFish?.applyDifficultyDelta(numArg(node) ?? 0);
      return { status: 'resolved' };
    }
    case 'CHOOSE_FISH':
    case 'PEEK_FISH': {
      // Barreleye: PEEK_FISH(CARD_AT_DEPTH(THIS_COLUMN, 2)) — Shoal jest z góry
      // znany, więc podgląd dzieje się od razu, bez wyboru.
      const target = node.args.find((a) => a.kind === 'effect');
      if (target?.kind === 'effect' && target.value.type === 'call' && target.value.name === 'CARD_AT_DEPTH') {
        if (!ctx.allShoals || ctx.currentShoalIndex === undefined) return { status: 'resolved' };
        const depth = numArg(target.value) ?? 1;
        peekHiddenTop(ctx.allShoals[(depth - 1) * 3 + (ctx.currentShoalIndex % 3)], ctx);
        return { status: 'resolved' };
      }
      // ZGŁOSZONA NOWA MECHANIKA: Mermaid Eyes (Supply, "CHOOSE_FISH(2,
      // PEEK)") — "działa jak Mermaid onCatch, ale bez Regret" (Mermaid:
      // DRAW_REGRET(1)|PEEK_FISH(2), Mermaid Eyes: TYLKO peek, bez kary).
      // CHOOSE_FISH z DRUGIM argumentem ident 'PEEK' to TEN SAM mechanizm
      // co PEEK_FISH — pierwszy argument liczbowy (numArg) to `count`
      // niezależnie od nazwy wywołania. CHOOSE_FISH z argumentem typu
      // 'effect' (Jar of Leeches i podobne — redukcja Difficulty) NIGDY
      // tu nie dociera: useDink.ts (extractDinkDifficultyDelta) przechwytuje
      // TEN wariant WCZEŚNIEJ, wymuszając użycie "przy łowieniu" zamiast
      // przez generyczny executeEffect — potwierdzone: żadna ryba w
      // danych nie używa CHOOSE_FISH w onReveal/onCatch/onEaten, więc to
      // rozróżnienie jest bezpieczne bez dodatkowego sprawdzania argumentów.
      //
      // Wymaga wyboru KTÓREGO Shoala podejrzeć — nie da się tego rozstrzygnąć
      // tutaj (brak dostępu do plansz Shoali w tym kontekście, celowo — ten
      // plik zna tylko gracza, nie stan Sea Board). WOŁAJĄCY (fishing.ts /
      // GameRoom.ts) musi obsłużyć to jako oczekującą decyzję.
      return { status: 'pending_peek_choice', count: numArg(node) ?? 1 };
    }
    case 'RETURN_TO_HAND': {
      // Claw Hammer: RETURN_TO_HAND(MOUNTED_FISH) — jedyne obecne użycie tego
      // efektu w danych, więc nie sprawdzamy dokładnej wartości argumentu
      // (zawsze "MOUNTED_FISH" identifier) — po prostu wołamy callback, jeśli
      // dostępny (patrz komentarz przy `returnMountedFishToHand` wyżej).
      ctx.returnMountedFishToHand?.();
      return { status: 'resolved' };
    }
    case 'DRAW_SUPPLIES': {
      // ZGŁOSZONY BŁĄD: efekt w ogóle nie był obsługiwany (spadał do
      // 'unsupported', pomijany przez sekwencję) — Tidal Trafficker nie dawał
      // NIC. Dobiera N kart z talii Supply, bezpośrednio do ekwipunku (patrz
      // komentarz przy `drawSupplyCard` w ExecutionContext, wyżej).
      const count = numArg(node) ?? 1;
      for (let i = 0; i < count; i++) ctx.drawSupplyCard?.();
      return { status: 'resolved' };
    }
    case 'DISCARD_SELF': {
      // "Discard this card" (icon reference) — odrzuca WŁAŚNIE odkrywaną rybę,
      // kończąc próbę łowienia bez połowu (np. Misery Stalker przy remisie
      // Regret Value, Tidal Trafficker po rozdaniu Supply).
      ctx.targetFish?.discardSelf?.();
      return { status: 'resolved' };
    }
    case 'UNTIL_END_OF_TURN': {
      // Fugu: UNTIL_END_OF_TURN(ADD_DIFFICULTY(-1)) — w tym silniku gracz
      // wykonuje JEDNĄ akcję łowienia na turę, więc "do końca tury" i
      // "natychmiast, na TĘ próbę łowienia" są RÓWNOWAŻNE — nie ma żadnej
      // PÓŹNIEJSZEJ akcji w tej samej turze, do której efekt miałby jeszcze
      // "dotrwać". Po prostu odpakuj i wykonaj wnętrze od razu.
      const inner = node.args.find((a) => a.kind === 'effect');
      return inner?.kind === 'effect' ? executeEffect(inner.value, ctx) : { status: 'resolved' };
    }
    case 'FLIP_CARD': {
      // Rotfish/Benthic Slug/Deepworm (onCatch/onEaten, Depth II/III):
      // FLIP_CARD("Can of Worms") — ta sama mechanika co odwrócenie Can of
      // Worms przy przybyciu do Portu (p.16, krok 2), tylko wyzwolona przez
      // złowienie/zjedzenie konkretnej ryby zamiast lokalizacji. Jedyna
      // karta, jaką dane w ogóle nazywają (żaden inny string argument nie
      // występuje) — stąd wąska, ale bezpieczna obsługa PO NAZWIE.
      const arg = node.args.find((a) => a.kind === 'string');
      if (arg?.kind === 'string' && arg.value === 'Can of Worms') {
        ctx.player.canOfWorms.faceUp = true;
        return { status: 'resolved' };
      }
      return { status: 'unsupported', name: `FLIP_CARD(${arg?.kind === 'string' ? arg.value : '?'})` };
    }
    case 'REROLL_REFRESH_DICE':
    case 'CHOOSE_DICE': {
      // Lionfish/Whiptail Stingray/Box Jellyfish/Fried Egg Jellyfish/Phantom
      // Jellyfish/Writhing Mass (onReveal): "CHOOSE_DICE(FRESH, 1, REROLL)".
      // ZGŁOSZONY BŁĄD (skorygowane): wcześniej AUTOMATYCZNIE przerzucał N
      // kości o najniższej wartości — nazwa "CHOOSE_DICE" wprost mówi, że to
      // WYBÓR gracza, nie automat. Teraz oczekująca decyzja — WOŁAJĄCY
      // (fishing.ts) musi ją obsłużyć, pozwalając graczowi wskazać, KTÓRĄ
      // ze swoich AKTYWNYCH (Fresh Pool) kości przerzucić.
      return { status: 'pending_fresh_dice_reroll_choice', count: numArg(node) ?? 1 };
    }
    case 'DISCARD_FISH': {
      // Hammerhead Shark/Tiger Shark (onCatch): DISCARD_FISH(1, SIZE:small).
      // Appendix p.27: "ALL SHARKS: Only discard a small Fish if you have
      // one, catch the shark regardless." — więc BRAK pasującej ryby to
      // cichy no-op (nie błąd), zgodnie wprost z regułą.
      //
      // KTÓRĄ pasującą rybę odrzucić, jeśli jest ich kilka, reguła nie
      // precyzuje — w przeciwieństwie do wcześniejszej wersji (auto-wybór
      // pierwszej trafionej), gracz TERAZ wybiera sam: zwracamy listę id
      // kwalifikujących się kart, wywołujący (fishing.ts/GameRoom) prezentuje
      // wybór i rozstrzyga go osobnym wywołaniem po stronie gracza.
      // Hollow Earth Infant: DISCARD_FISH(TOP(3), ALL_SHOALS), czyli 3 wierzchnie
      // karty każdego Shoala, a nie ryby z ręki.
      if (node.args.some((a) => a.kind === 'ident' && a.value === 'ALL_SHOALS')) {
        const top = node.args.find((a) => a.kind === 'effect' && a.value.type === 'call' && a.value.name === 'TOP');
        const count = top?.kind === 'effect' && top.value.type === 'call' ? numArg(top.value) ?? 1 : 1;
        for (const shoal of ctx.allShoals ?? []) {
          for (let i = 0; i < count; i++) discardTopCard(shoal);
        }
        return { status: 'resolved' };
      }
      const sizeCond = node.args.find((a) => a.kind === 'condition' && a.key === 'SIZE');
      const wantedSize = sizeCond?.kind === 'condition' ? sizeCond.value : null;
      // ZGŁOSZONE SKORYGOWANIE: "nie dało się jej pozbyć" (Orca/Eversquid,
      // PREVENT_SELL) — obecnie ŻADNA karta rekina nie targetuje SIZE
      // pasującego do Orca (large)/Eversquid (middling), więc to
      // sprawdzenie jest DEFENSYWNE (przyszłościowe), nie naprawia
      // aktualnie znanego problemu — ale zapobiega mu, gdyby kiedyś
      // powstała karta wymuszająca odrzucenie ryby w tym rozmiarze.
      const eligible = ctx.player.handFish.filter((f) => (!wantedSize || f.size === wantedSize) && !fishHasPreventSell(f));
      if (eligible.length === 0) return { status: 'resolved' };
      // ZAŁOŻENIE: mechanizm wyboru obsługuje odrzucenie DOKŁADNIE jednej
      // karty na raz — potwierdzone wystarczające, bo w danych CSV OBIE
      // karty rekinów mają DISCARD_FISH(1, ...), nigdy więcej. Gdyby
      // pojawiła się karta z N>1, `numArg(node)` trzeba by tu uwzględnić.
      return { status: 'pending_fish_choice', eligibleFishIds: eligible.map((f) => f.id) };
    }
    case 'REROLL_DICE': {
      // Reel of Fortune: REROLL_DICE(ANY, UNTIL_MIN_VALUE:2) — przerzuca
      // WSZYSTKIE świeże kości, każdą powtarzając aż osiągnie próg.
      // Solid Brass Reel: REROLL_DICE(ANY) — jak wyżej, bez progu.
      // Wood and Brass Reel: REROLL_DICE(2) — przerzuca N kości; bez
      // mechanizmu wyboru w tym silniku wybieramy N o NAJNIŻSZEJ wartości
      // (to one najbardziej "opłaca się" przerzucić — rozsądny domyślny wybór,
      // analogicznie do incrementDice.ts).
      const isAny = node.args.some((a) => a.kind === 'ident' && a.value === 'ANY');
      const untilArg = node.args.find((a) => a.kind === 'condition' && a.key === 'UNTIL_MIN_VALUE');
      const minValue = untilArg?.kind === 'condition' ? Number(untilArg.value) : null;

      const targets = isAny
        ? ctx.player.freshDice
        : [...ctx.player.freshDice].sort((a, b) => a.value - b.value).slice(0, numArg(node) ?? 1);

      // Respektujemy `faces` (Tackle Dice wg koloru, Player Dice, Omen Die)
      // TAK SAMO jak dice.ts:refreshDice — to TA SAMA operacja "przerzuć
      // kość", tylko wywoływana z innego miejsca (zdolność Reela zamiast
      // efektu karty/Refresh phase). Duplikacja logiki losowania tutaj
      // (zamiast wywołania refreshDice) jest potrzebna przez pętlę
      // UNTIL_MIN_VALUE, której refreshDice nie obsługuje.
      const rollOnce = (die: (typeof targets)[number]) =>
        die.faces ? die.faces[Math.floor(ctx.rng() * die.faces.length)] : 1 + Math.floor(ctx.rng() * die.maxValue);

      for (const die of targets) {
        die.value = rollOnce(die);
        if (minValue !== null) {
          // Losowość zawsze w końcu trafi próg; twardy limit iteracji to
          // wyłącznie zabezpieczenie przed teoretyczną pętlą (np. rng()
          // zwracającym zawsze 0 w złośliwym/błędnym wstrzyknięciu).
          let guard = 0;
          while (die.value < minValue && guard++ < 50) {
            die.value = rollOnce(die);
          }
        }
      }
      return { status: 'resolved' };
    }
    case 'SET_DICE_MAX': {
      // Manifold Reel / Abyssal Reel / Stop-Latch: ustaw N wybranych świeżych
      // kości na ich najwyższą wartość. Kości już na maksimum się nie liczą.
      const improvable = ctx.player.freshDice.filter((d) => d.value < d.maxValue).length;
      if (improvable === 0) throw new EngineError('You have no fresh dice to raise');
      return { status: 'pending_max_dice_choice', count: Math.min(numArg(node) ?? 1, improvable) };
    }
    case 'GIVE_ACTION': {
      // Humpback Whale/Whale of Rocabarraigh (onReveal): przyznaje graczowi
      // DODATKOWĄ akcję zamiast kończyć turę (mimo że ryba jednocześnie
      // znika przez DISCARD_SELF w TEJ SAMEJ sekwencji). Argument
      // "ACTIVE_PLAYER" to jedyny wariant w danych — zawsze dotyczy gracza
      // wykonującego akcję (ctx.player), nie ma potrzeby rozróżniać.
      ctx.grantExtraAction?.();
      return { status: 'resolved' };
    }
    case 'DISCARD_ITEM': {
      // ZGŁOSZONA NOWA MECHANIKA: Stoor Worm (onCatch) — "okienko z
      // koniecznym wyborem przedmiotu do wyrzucenia". W przeciwieństwie
      // do poprzedniej wersji (auto-wybór z najliczniejszej puli), gracz
      // TERAZ wybiera sam spośród WSZYSTKICH posiadanych przedmiotów
      // (Rod/Reel/Supply razem) — ten sam wzorzec co DISCARD_FISH. Jeśli
      // gracz nic nie posiada, cichy no-op (nie ma czego odrzucić, jak w
      // Whale of Rocabarraigh — rulebook nie przewiduje kary zastępczej).
      // ZAŁOŻENIE: mechanizm obsługuje odrzucenie DOKŁADNIE jednego
      // przedmiotu na raz — potwierdzone wystarczające, w danych CSV
      // jedyna karta z tym wywołaniem (Stoor Worm) ma DISCARD_ITEM(1).
      const eligibleItems = [
        ...ctx.player.ownedRods.map((it) => ({ id: it.id, category: 'rod' as const })),
        ...ctx.player.ownedReels.map((it) => ({ id: it.id, category: 'reel' as const })),
        ...ctx.player.ownedSupplies.map((it) => ({ id: it.id, category: 'supply' as const })),
      ];
      if (eligibleItems.length === 0) return { status: 'resolved' };
      return { status: 'pending_item_discard_choice', eligibleItems };
    }
    case 'REVEAL_ALL_FISH': {
      // Heart of the Fathoms (Supply, "REVEAL_ALL_FISH()") — ZGŁOSZONY BRAK.
      // Odkrywa wierzch KAŻDEGO Shoala na planszy naraz (te, które jeszcze
      // NIE mają odkrytej karty i mają cokolwiek w hidden) — czysty,
      // masowy podgląd/odkrycie, bez wywoływania zdolności onReveal
      // poszczególnych ryb (uniknięcie kaskady wielu jednoczesnych
      // interaktywnych wyborów od różnych kart na raz, poza zakresem
      // pojedynczego, prostego efektu Supply).
      if (!ctx.allShoals) return { status: 'resolved' };
      for (const shoal of ctx.allShoals) {
        if (shoal.revealed === null && shoal.hidden.length > 0) {
          shoal.revealed = shoal.hidden.pop()!;
          shoal.revealedDifficultyDelta = 0;
          shoal.dinkTakenForRevealed = false;
        }
      }
      return { status: 'resolved' };
    }
    case 'ADD_GOLD': {
      // ZGŁOSZONY BŁĄD: "nie dostaję gold ani ja ani inni gracze od Midas
      // Devil" — CAŁKOWICIE nieobsłużone dla WSZYSTKICH 4 kart, które tego
      // używają (Midas Devil, Selkie, Sea Bishop, Treasure Chest, onCatch).
      // `gainFishbucks` (economy.ts) już istniało (poprawnie stosuje limit
      // MAX_FISHBUCKS=10), ale executeEffect NIGDY go nie wywoływał.
      gainFishbucks(ctx.player, numArg(node) ?? 0);
      return { status: 'resolved' };
    }
    case 'GIVE_CARD_TO': {
      // ZGŁOSZONA NOWA MECHANIKA: Sea Monkey (heads) — jedyna karta w
      // danych z tym wywołaniem, ZAWSZE z targetem ALL_OTHER_PLAYERS i
      // typem REGRET (args[0]='ALL_OTHER_PLAYERS' ident, args[1]='REGRET'
      // ident) — nie generalizujemy na inne, nieistniejące warianty.
      if (ctx.player.regretHand.length === 0) return { status: 'resolved' }; // nic do dania
      return { status: 'pending_regret_give_choice', recipientIds: ctx.otherPlayers.map((p) => p.id) };
    }
    case 'TAKE_CARD_FROM': {
      // Sea Monkey (tails) — symetrycznie, ale KAŻDY inny gracz (dawca)
      // wybiera SWOJĄ kartę niezależnie, nie łowiący.
      const donorIds = ctx.otherPlayers.filter((p) => p.regretHand.length > 0).map((p) => p.id);
      if (donorIds.length === 0) return { status: 'resolved' }; // nikt nie ma czego dać
      return { status: 'pending_regret_take_choice', donorIds };
    }
    case 'REVEAL_CARDS': {
      // ZGŁOSZONA NOWA MECHANIKA: The Mollusk (onReveal, REVEAL_CARDS(
      // THIS_COLUMN)) — "odsłania wszystkie karty w kolumnie shoali w
      // której jest. That triggers all of revealed fishes on-reveal
      // Effect." Plansza to 3 głębokości × 3 kolumny = 9 shoali
      // (buildShoals: Depth1[0,1,2], Depth2[3,4,5], Depth3[6,7,8]) —
      // KOLUMNA = index % 3. Dla KAŻDEJ nowo odkrytej karty wykonujemy
      // jej WŁASNE onReveal (rekurencyjnie, tym samym ctx.player — to
      // WCIĄŻ ta sama akcja odkrywającego gracza).
      //
      // ŚWIADOME UPROSZCZENIE: żaden efekt onReveal NIE JEST już pomijany —
      // patrz autoResolveOnRevealEffect wyżej, która AUTOMATYCZNIE
      // rozstrzyga wszelkie interaktywne decyzje z rozsądnym, bezpiecznym
      // domyślnym wyborem, zamiast wymagać pełnej kaskady wielu
      // jednoczesnych okienek.
      const targetArg = node.args.find((a) => a.kind === 'ident');
      if (targetArg?.kind !== 'ident' || targetArg.value !== 'THIS_COLUMN') {
        return { status: 'unsupported', name: `REVEAL_CARDS(${targetArg?.kind === 'ident' ? targetArg.value : '?'})` };
      }
      if (!ctx.allShoals || ctx.currentShoalIndex === undefined) return { status: 'resolved' };
      const column = ctx.currentShoalIndex % 3;
      for (let depthIdx = 0; depthIdx < 3; depthIdx++) {
        const shoalIdx = depthIdx * 3 + column;
        if (shoalIdx === ctx.currentShoalIndex) continue; // Mollusk sama już jest odkryta
        const shoal = ctx.allShoals[shoalIdx];
        if (!shoal || shoal.revealed !== null || shoal.hidden.length === 0) continue;
        revealShoalCard(ctx.allShoals, shoalIdx, ctx);
      }
      return { status: 'resolved' };
    }
    case 'ALL_PLAYERS':
    case 'OTHER_PLAYERS':
    case 'ALL_OTHER_PLAYERS': {
      const targets = node.name === 'ALL_PLAYERS' ? [ctx.player, ...ctx.otherPlayers] : ctx.otherPlayers;
      const conditionArg = node.args.find((a) => a.kind === 'condition');
      const effectArg = node.args.find((a) => a.kind === 'effect');
      if (!effectArg || effectArg.kind !== 'effect') return { status: 'resolved' };
      // ZGŁOSZONY BŁĄD (skorygowane): patrz komentarz przy
      // pending_multi_fish_choice/pending_multi_item_discard_choice w
      // ExecutionResult — zbieramy WSZYSTKIE pending_fish_choice ORAZ
      // pending_item_discard_choice napotkane w pętli, zamiast je po
      // cichu gubić. Żadna karta w danych nie miesza obu typów w JEDNEJ
      // sekwencji ALL_PLAYERS, więc bezpiecznie zwracamy PIERWSZY
      // napotkany typ (fishPerPlayer ma priorytet, gdyby kiedyś jednak
      // się pojawiły oba naraz — mało prawdopodobne, ale deterministyczne).
      const fishPerPlayer: Record<string, string[]> = {};
      const itemPerPlayer: Record<string, { id: string; category: 'rod' | 'reel' | 'supply' }[]> = {};
      const incrementPerPlayer: Record<string, { count: number; remainingEffects?: EffectNode[] }> = {};
      for (const target of targets) {
        if (conditionArg?.kind === 'condition' && conditionArg.key === 'LOCATION' && !locationMatches(conditionArg.value, target.location)) {
          continue;
        }
        const innerResult = executeEffect(effectArg.value, { ...ctx, player: target });
        if (innerResult.status === 'pending_fish_choice' && innerResult.eligibleFishIds.length > 0) {
          fishPerPlayer[target.id] = innerResult.eligibleFishIds;
        }
        if (innerResult.status === 'pending_item_discard_choice' && innerResult.eligibleItems.length > 0) {
          itemPerPlayer[target.id] = innerResult.eligibleItems;
        }
        if (innerResult.status === 'pending_increment_dice_choice') {
          incrementPerPlayer[target.id] = { count: innerResult.count, remainingEffects: innerResult.remainingEffects };
        }
      }
      if (Object.keys(fishPerPlayer).length > 0) {
        return { status: 'pending_multi_fish_choice', perPlayer: fishPerPlayer };
      }
      if (Object.keys(itemPerPlayer).length > 0) {
        return { status: 'pending_multi_item_discard_choice', perPlayer: itemPerPlayer };
      }
      if (Object.keys(incrementPerPlayer).length > 0) {
        return { status: 'pending_multi_increment_dice_choice', perPlayer: incrementPerPlayer };
      }
      return { status: 'resolved' };
    }
    case 'PEEK_ROW':
      return { status: 'pending_row_peek_choice' };
    case 'PEEK_CARD': {
      // Anglerfish/Lanternfish: PEEK_CARD(CARD_BELOW(SELF)) — karta pod tą rybą
      // to zawsze wierzch zakrytego stosu tego samego Shoala.
      if (ctx.allShoals && ctx.currentShoalIndex !== undefined) peekHiddenTop(ctx.allShoals[ctx.currentShoalIndex], ctx);
      return { status: 'resolved' };
    }
    case 'MAY': {
      // Anglerfish: MAY(REVEAL_CARD(CARD_BELOW(SELF))).
      const inner = node.args.find((x) => x.kind === 'effect');
      if (inner?.kind !== 'effect' || inner.value.type !== 'call' || inner.value.name !== 'REVEAL_CARD') {
        return { status: 'unsupported', name: 'MAY' };
      }
      if (ctx.currentShoalIndex === undefined || !canRevealShoal(ctx.allShoals?.[ctx.currentShoalIndex])) return { status: 'resolved' };
      return { status: 'pending_optional_reveal_choice', shoalIndices: [ctx.currentShoalIndex], repeat: false };
    }
    case 'MAY_REPEAT': {
      // Bathyal Queen: dowolnie wiele zakrytych Shoali, po jednym na raz.
      const shoalIndices = revealableShoalIndices(ctx.allShoals ?? []);
      if (shoalIndices.length === 0) return { status: 'resolved' };
      return { status: 'pending_optional_reveal_choice', shoalIndices, repeat: true };
    }
    case 'DISCARD_TOP_CARD': {
      // Dunkleosteus: wierzchnia karta KAŻDEGO Shoala (odkryta leży na wierzchu).
      for (const shoal of ctx.allShoals ?? []) discardTopCard(shoal);
      return { status: 'resolved' };
    }
    case 'MOUNT_TO_TABLE':
      ctx.mountSelfToTable?.();
      return { status: 'resolved' };
    case 'PEEK_COLUMN': {
      // ZGŁOSZONA NOWA MECHANIKA: Curious Spyglass — patrz komentarz przy
      // pending_column_peek_choice. Faktyczne wyliczenie KTÓRA kolumna i
      // WYCIĄGNIĘCIE 3 kart dzieje się PO STRONIE wołającego (WYMAGA
      // interakcji gracza — "KTÓRĄ kolumnę" — więc TU tylko sygnalizujemy
      // potrzebę tej decyzji, ten sam wzorzec co PEEK_SHOAL niżej).
      return { status: 'pending_column_peek_choice' };
    }
    case 'PEEK_SHOAL':
    case 'REVEAL_SHOAL': {
      // ZGŁOSZONA NOWA MECHANIKA: Rod of the Deep/Infinite (PEEK_SHOAL) /
      // Diving Lantern (REVEAL_SHOAL) — "peek top N kart, dowolna
      // kolejność". Dla Rod: KTÓRY Shoal jest już znany (ten sam, który
      // WŁAŚNIE się odkrywa — fishing.ts przekazuje ctx.currentShoalIndex
      // jako targetShoalIndex). Dla Diving Lantern (Supply, samodzielna
      // akcja): brak currentShoalIndex — gracz WYBIERZE Shoal jako
      // PIERWSZY krok interakcji (wołający, GameRoom.ts, obsłuży to jako
      // dwuetapowy flow: wybór Shoala -> pokazanie N kart -> reorder).
      const count = numArg(node) ?? 1;
      return { status: 'pending_shoal_reorder_choice', count, targetShoalIndex: ctx.currentShoalIndex };
    }
    default:
      // Świadomie NIEOBSŁUŻONE tutaj (patrz README, sekcja "executeEffect"):
      // - IGNORE_ABILITIES: to PASYWNY modyfikator przepływu REVEAL/CATCH
      //   (Rod of the Dead), nie efekt "do wykonania raz" — obsłużony
      //   bezpośrednio w fishing.ts, nie tutaj.
      // - RETAIN_DICE_VALUE (Bone Wheel): wymaga integracji z krokiem PAY
      //   (spendDice.ts) na poziomie głębszym niż generyczny interpreter.
      // - MODIFIER:PASSIVE / trigger_binding (Centerpin Wheel): obsłużone w
      //   fishing.ts (dinksPerDraw).
      // Silnik nie udaje, że je wykonał: zwraca 'unsupported' z nazwą, żeby
      // wywołujący kod mógł to zalogować/obsłużyć jawnie zamiast po cichu
      // zignorować zdolność karty.
      return { status: 'unsupported', name: node.name };
  }
}
