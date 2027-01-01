import { Room, Client } from 'colyseus';
import { createActor, type Actor } from 'xstate';
import {
  ShoalState,
  MarketState,
  TackleDiceMarketState,
  PlayerEngineState,
  RegretDrawPile,
  DinkDrawPile,
  EngineError,
  revealFish,
  payOrDecline,
  FishingOutcome,
  detectRevealOwnershipPattern,
  sellFish,
  gainFishbucks,
  moveBoatDown,
  sellFishBatch,
  mountFish,
  mountFishBatch,
  takeOwedRegret,
  discardChosenRegrets,
  regretsToChoose,
  mountFishOnCloche,
  scoreGame,
  getMadnessTier,
  DEFAULT_MOUNT_SLOTS,
  drawRegret,
  createFreshPlayerEngineState,
  initiateDrawKeepPurchase,
  resolveDrawKeepChoice,
  initiateTackleDicePurchase,
  resolveTackleDicePurchaseActivation,
  equipRod,
  equipReel,
  unequipRod,
  unequipReel,
  flipCanOfWormsAtPort,
  abandonShip,
  executeHandTradeCatch,
  canUseWhisperingSkullPeek,
  peekTopOfShoalViaWhisperingSkull,
  offerIronCoffinRegretTrade,
  acceptIronCoffinTrade,
  drawDink,
  discardRegret,
  discardOneRegretAtPort,
  determineLifePreserverWinner,
  rollRefreshCandidates,
  applyActiveDiceSelection,
  candidateDiceTotal,
  giveLifePreserver,
  useLifePreserverAtSea,
  useLifePreserverAtPort,
  performRedSkyAtMorning,
  performMarketFluctuations,
  computeDifficultyModifier,
  peekWithCanOfWorms,
  resolveCanOfWormsPlacement,
  useDinkForFishingDifficulty,
  useSupplyForFishingDifficulty,
  useStandaloneSupply,
  useDinkForShopDiscount,
  useStandaloneDink,
  tryUseOncePerDayAbility,
  executeEffect,
  eatFish,
  resolveEatFishChoice,
  refreshChosenDice,
  rerollChosenFreshDice,
  incrementSpecificDie,
  resolveOpponentChoice,
  resolveCatchFishDiscardChoice,
  resolveCatchItemDiscardChoice,
  resolvePeekChoice,
  resolveColumnPeekChoice,
  resolveRowPeekChoice,
  revealShoalCard,
  revealableShoalIndices,
  discardTopLeftmostFish,
  drawRegretsForPlayer,
  setFreshDieToMax,
  peekTopOfShoalForReorder,
  applyShoalReorderChoice,
  EffectNode,
  ItemCard,
  FishCard,
  EngineDie,
} from '@deep-regrets/shared';
import { GameStatePublic, PlayerPublicState, MountedFishRef, ShoalPublicState } from '../state/GameState';
import { pendingAnswer } from '../autopilot';
import { buildShoals, buildRegretPile, buildDinkPile, buildItemMarket, buildTackleMarket } from '../setup/newGame';
import { dayPhaseMachine, DayPhaseContext } from '../machines/dayPhaseMachine';

interface InternalPlayer {
  engine: PlayerEngineState;
  /** Wiadomości od początku trwającej decyzji, do odtworzenia po powrocie. */
  sent?: [string, unknown][];
  /** Od kiedy gracz jest rozłączony (ms) i jak zwolnić jego miejsce. */
  awaySince?: number;
  releaseSeat?: () => void;
  /** Ustawiane, gdy EAT_FISH trafi na rybę z WYBOREM (np. Cutthroat Trout) —
   *  ryba jest już fizycznie zjedzona (nieodwracalne), ale SKUTEK czeka na
   *  decyzję gracza przez RESOLVE_EAT_FISH_CHOICE. Nie jest częścią
   *  PlayerEngineState (silnika), bo to czysto sieciowy stan "pomiędzy
   *  wiadomościami" — GameRoom-specific, nie potrzebne żadnej czystej funkcji
   *  silnika. */
  pendingEatChoice?: EffectNode[];
  /** Ustawiane po PEEK_CAN_OF_WORMS, czyszczone po RESOLVE_CAN_OF_WORMS —
   *  śledzi KTÓRY shoal/ryba czeka na decyzję "na wierzch/na spód", żeby (a)
   *  requireNoPendingDecisions mógł zablokować akcje, które unieważniłyby tę
   *  decyzję (dalsze łowienie na tym Shoalu), i (b) RESOLVE_CAN_OF_WORMS mógł
   *  zweryfikować, że stan Shoala się nie zmienił od czasu peek. */
  pendingCanOfWormsPeek?: { shoalIndex: number; fishId: string };
  /** Ustawiane, gdy złowienie ryby (onCatch) wymaga wskazania KTÓRĄ inną
   *  rybę z ręki odrzucić (rekiny: DISCARD_FISH). Złowiona ryba JEST już w
   *  ręce w tym momencie — to pole trzyma TYLKO listę id kwalifikujących
   *  się kandydatów do odrzucenia (nie zawiera samej złowionej ryby). */
  /** ZGŁOSZONY BŁĄD: "kiedy oddaje rybę przez [Great] White Shark to i tak
   *  muszę zdecydować później czy złowić czy dink, i nie mogę odkryć ani
   *  łowić innej ryby" — konsumpcja tury BYŁA bezwarunkowa (jeśli
   *  rozstrzygający = aktywny gracz), błędnie zakładając że TO ZAWSZE jest
   *  odroczone FISH_ACTION (Hammerhead/Tiger/Goblin/Frilled Shark, onCatch
   *  — SŁUSZNIE konsumuje). Ale Great White Shark to onReveal (ALL_PLAYERS)
   *  — REVEAL nigdy nie konsumuje tury wprost, więc rozstrzygnięcie
   *  TEGO discard choice TEŻ nie powinno — inaczej odkrywający TRACIŁ
   *  turę PRZED zdążeniem złowić/zrezygnować z samego Great White Shark. */
  pendingCatchFishDiscardChoice?: { eligibleFishIds: string[]; consumesTurnOnResolve: boolean };
  /** ZGŁOSZONA NOWA MECHANIKA: Stoor Worm/Whale of Rocabarraigh —
   *  oczekujący wybór KTÓRY przedmiot odrzucić (ten sam wzorzec co
   *  pendingCatchFishDiscardChoice, ale dla Rod/Reel/Supply).
   *  `consumesTurnOnResolve`: true dla Stoor Worm (onCatch — FISH_ACTION
   *  odroczyło konsumpcję tury do TEGO rozstrzygnięcia), false dla Whale
   *  of Rocabarraigh (onReveal — REVEAL nigdy nie konsumuje tury wprost,
   *  więc rozstrzygnięcie TEŻ nie powinno). */
  pendingItemDiscardChoice?: { items: { id: string; category: 'rod' | 'reel' | 'supply' }[]; consumesTurnOnResolve: boolean };
  /** ZGŁOSZONA NOWA MECHANIKA: Curious Spyglass — gracz musi jeszcze
   *  wskazać, KTÓRĄ z 3 kolumn podejrzeć. `item` zapamiętane do
   *  ostatecznego odrzucenia (Supply, jednorazowe) PO rozstrzygnięciu. */
  /** `item`: Curious Spyglass (wolna akcja). Bez `item`: Abyssal Star — wybór
   *  kończy turę, a `line` mówi, czy podglądamy rząd, czy kolumnę. */
  pendingColumnPeekChoice?: { item?: ItemCard; line?: 'row' | 'column' };
  /** Abyssal Star: rząd czy kolumna. */
  pendingCatchChoice?: EffectNode[];
  /** Anglerfish/Bathyal Queen: Shoale, które gracz może jeszcze odkryć. */
  pendingOptionalReveal?: { shoalIndices: number[]; repeat: boolean };
  /** Diving Lantern (Supply, samodzielna akcja) — dwuetapowy flow: (1)
   *  gracz wybiera KTÓRY Shoal (żaden shoalIndex jeszcze), (2) po wyborze
   *  Shoala, WYCIĄGNIĘTE karty czekają na nową kolejność. `peekedFish`
   *  wypełnione DOPIERO po kroku (2). */
  pendingShoalReorderChoice?: { item?: ItemCard; count: number; shoalIndex?: number; peekedFish?: FishCard[]; isRodPeek: boolean };
  /** Nowa reguła: REVEAL_FISH ograniczone do JEDNEGO na turę gracza —
   *  resetowane na `false`, gdy zaczyna się CZYJAŚ nowa tura (patrz
   *  syncSchemaFromActor) i dodatkowo na starcie każdego dnia (safety net).
   *  Nie ma znaczenia, KTÓRY shoal — limit jest globalny dla gracza w tej
   *  turze, nie per-shoal. */
  hasRevealedThisTurn?: boolean;
  /** KTÓRY konkretnie Shoal gracz ŚWIEŻO odkrył w TEJ turze (jeśli w ogóle) —
   *  p.10: "Fish" to jedna, spójna akcja (REVEAL -> ... -> PAY dla TEJ
   *  SAMEJ karty) ALBO wybór już odkrytej karty ("If any Fish are already
   *  revealed, you may choose to catch one of them INSTEAD") — te dwie
   *  opcje się WYKLUCZAJĄ w ramach jednej tury. Bez tego pola gracz mógłby
   *  odkryć Shoal A (zużywając limit "1 odkrycie/turę"), a potem wysłać
   *  FISH_ACTION na zupełnie INNY, wcześniej odkryty Shoal B — łamiąc tę
   *  zasadę (odkrycie NOWEJ karty zobowiązuje do zajęcia się WYŁĄCZNIE nią
   *  w tej turze). `undefined`, jeśli w tej turze NIE nastąpiło świeże
   *  odkrycie (gracz może wtedy swobodnie wybrać KTÓRYKOLWIEK już
   *  odkryty Shoal). */
  revealedShoalIndexThisTurn?: number;
  /** Man O' War (CHOOSE_OPPONENT(GIVE(SELF))) — gracz, który odkrył tę rybę,
   *  musi wybrać, KTÓRY przeciwnik ją dostanie, ZANIM zrobi cokolwiek innego
   *  (ten sam wzorzec blokowania co Can of Worms peek/wybór przy zjedzeniu/
   *  wybór ryby do odrzucenia po rekinie — patrz requireNoPendingDecisions).
   *  Trzyma indeks shoala, żeby RESOLVE_OPPONENT_CHOICE wiedziało, którego
   *  dotyczy (fish ZOSTAJE w shoal.revealed do czasu rozstrzygnięcia). */
  pendingOpponentChoiceShoalIndex?: number;
  /** Rod of the Dead czeka na decyzję o zdolności reveal tej ryby. */
  pendingIgnoreRevealShoalIndex?: number;
  /** Nowa mechanika sklepów: po zapłaceniu progu $3/$5 w Sklepie z Wędkami/
   *  Kołowrotkami LUB Zapasami, gracz dobrał N kart i musi wskazać, które M
   *  zatrzymać (reszta wraca, potasowana, na spód talii) — ten sam wzorzec
   *  blokowania co Can of Worms peek/wybór ryby do odrzucenia. */
  pendingShopDraw?: { shop: 'rod' | 'reel' | 'supply'; drawn: ItemCard[]; keep: number };
  /** Zakup w Sklepie z Kośćmi Sprzętu (na wyraźne żądanie) — DWA kroki:
   *  1. `initiateTackleDicePurchase` losuje kości (ZAWSZE, niezależnie od
   *     aktualnego Max Dice) i NIC nie zmienia w stanie gracza — wynik
   *     pokazuje się na splash screenie klienta.
   *  2. Gracz wybiera, które z (dotychczasowe własne kości + nowo wylosowane)
   *     mają być aktywne, do limitu Max Dice — `RESOLVE_TACKLE_DICE_ACTIVATION`.
   *  Do tego czasu wylosowane kości czekają TUTAJ, nie w player.freshDice/
   *  spentDice — inaczej "znikałyby" donikąd, gdyby gracz się rozłączył. */
  pendingTackleDicePurchase?: { drawnDice: EngineDie[] };
  /** REFRESH_DICE (zdolność karty — glosariusz p.28) — gracz wybiera, KTÓRĄ
   *  ze swoich NIEAKTYWNYCH (Spent Pool) kości chce odzyskać, `remaining`
   *  to ile razy jeszcze trzeba wybrać (dekrementowane po każdym wyborze).
   *  `remainingEffects` czeka na wykonanie PO ostatnim wyborze (patrz
   *  komentarz w ExecutionResult, executeEffect.ts — REFRESH_DICE w danych
   *  ZAWSZE poprzedza DRAW_REGRET w tej samej sekwencji). */
  pendingRefreshDiceChoice?: { remaining: number; remainingEffects?: EffectNode[] };
  /** Wysłana graczowi oferta: od kogo może wziąć Regret (talia jest pusta). */
  regretStealOffered?: string;
  /** Ile Regretów do odrzucenia pokazano graczowi w okienku wyboru. */
  regretDiscardOffered?: number;
  /** ZGŁOSZONY BŁĄD (skorygowane): Lionfish i podobne (onReveal,
   *  CHOOSE_DICE(FRESH, 1, REROLL)) — gracz wybiera KTÓRĄ AKTYWNĄ (Fresh
   *  Pool) kość przerzucić, w PRZECIWIEŃSTWIE do pendingRefreshDiceChoice
   *  (NIEAKTYWNA Spent Pool). */
  pendingFreshDiceRerollChoice?: { remaining: number; remainingEffects?: EffectNode[] };
  /** ZGŁOSZONA NOWA MECHANIKA: "w przypadku jakiejkolwiek ryby czy
   *  przedmiotu z increment dice chcę mieć jako gracz wybór, którą z
   *  aktywnych kości chce zwiększyć o 1" — analogicznie do
   *  pendingFreshDiceRerollChoice wyżej, ale dla INCREMENT_DICE. Dotyczy
   *  ~30 kart onEaten, Slitmouth (onCatch) i Humpback Whale (onReveal,
   *  ustawiane KAŻDEMU dotkniętemu graczowi osobno — patrz
   *  pendingIncrementDicePerPlayer w self_discarded). */
  pendingIncrementDiceChoice?: { remaining: number; remainingEffects?: EffectNode[]; consumesTurnOnResolve: boolean; toMax?: boolean };
  /** Whispering Skull (mounted, pasywna zdolność ONCE_PER_TURN) — reset przy
   *  każdym nowym rozpoczęciu tury AKTYWNEGO gracza, ten sam wzorzec co
   *  hasRevealedThisTurn. */
  whisperingSkullUsedThisTurn?: boolean;
  /** Iron Coffin (mounted, pasywna zdolność ANYTIME -> OFFER_TO_PLAYER) —
   *  oferta oczekująca NA ADRESACIE (nie na oferującym) — trzyma referencję
   *  do oferującego i indeksu KONKRETNEJ karty Regret w JEGO ręce, żeby
   *  RESOLVE_IRON_COFFIN_OFFER wiedziało co dokładnie transferować. */
  pendingIronCoffinOffer?: { fromPlayerId: string; fromRegretIndices: [number, number] };
  /** Siren (onReveal) — oczekująca decyzja gracza (accept/decline: dobierz
   *  1 Regret + zejdź na Głębokość 2, ALBO zignoruj). Ustawiane dla
   *  KAŻDEGO kwalifikującego się gracza naraz (na morzu, nie na Głębokości
   *  2), nie tylko odkrywającego. */
  pendingSirenChoice?: boolean;
  /** Gracz wypłynął w morze i może jeszcze dobrać sprzęt: do swojej pierwszej
   *  akcji dnia, także gdy ostatnia deklaracja już zaczęła fazę akcji. */
  equipOpen?: boolean;
  /** Sea Monkey (heads) — KOLEJKA odbiorców, którym łowiący musi jeszcze
   *  dać po 1 karcie Regret (jeden na raz — ta sama, kurcząca się ręka). */
  pendingRegretGiveQueue?: string[];
  /** Sea Monkey (tails) — id ŁOWIĄCEGO, dla którego TEN gracz (dawca) musi
   *  wybrać, KTÓRĄ swoją kartę Regret oddać. */
  pendingRegretTakeFor?: string;
  /** Muster Your Courage (p.8, Refresh phase) — na wyraźne żądanie, pełna
   *  interaktywność: gracz NAJPIERW wybiera, które kości Fresh (opcjonalnie)
   *  dołączyć do obowiązkowego przerzutu Spent Pool (`stage: 'select_reroll'`),
   *  POTEM (po zobaczeniu wyników) wybiera, które z otrzymanej puli
   *  kandydatów umieścić w aktywnej puli Fresh, do limitu Max Dice
   *  (`stage: 'select_active'`). Blokuje DECLARE_INTENT (i inne akcje) do
   *  czasu rozstrzygnięcia OBU etapów — ten sam wzorzec co Life Preserver/
   *  Man O' War/wybór kart ze sklepu. */
  /**
   * Na wyraźne żądanie: "kiedy spasuje poprzez kliknięcie 'pasuj' to mogę
   * pobrać 1 dink lub odrzucić 1 losową kartę regret" — bonusowy wybór po
   * PASS_TURN, NIE blokuje resztę gry (inni gracze grają normalnie), ale
   * blokuje TEGO gracza od innych akcji, dopóki nie rozstrzygnie (ten sam
   * wzorzec co pozostałe pending-decisions).
   */
  pendingPassBonusChoice?: boolean;
  pendingRefreshChoice?: {
    stage: 'select_reroll' | 'select_active';
    maxDice: number;
    candidates?: EngineDie[]; // ustawione dopiero po etapie 1
    /** Ile PIERWSZYCH elementów `candidates` pochodzi z Fresh Pool (część
     *  mogła zostać przerzucona na życzenie gracza w etapie 1, reszta
     *  zachowuje wczorajszą wartość) — RESZTA (od tego indeksu) to NOWE
     *  kości ze Spent Pool, przerzucone OBOWIĄZKOWO. Bez tego rozróżnienia
     *  klient nie miał jak pokazać, KTÓRE kandydaty są "Twoimi" kośćmi
     *  (może niezmienionymi), a które to zupełnie NOWE kości, które gracz
     *  nigdy wcześniej indywidualnie nie widział (zgłoszony błąd:
     *  wyglądało to jak "przerzucenie bez mojej woli"). */
    freshCount?: number;
    /** KTÓRE (indeksy) z pierwszych `freshCount` kandydatów gracz SAM
     *  wybrał do przerzucenia w etapie 1 — bez tego rozróżnienia WSZYSTKIE
     *  kości z Fresh Pool (niezależnie od tego, czy gracz je wybrał, czy
     *  nie) etykietowały się identycznie jako "Twoja", myląc gracza, gdy
     *  jedna z jego rzekomo "niewybranych" kości i tak miała inną wartość,
     *  niż pamiętał — bo w rzeczywistości BYŁA wybrana. */
    rerolledFreshIndices?: number[];
  };
  /** PEEK_FISH (np. Eyefish: "peek at 1 fish") — ryba JEST już złowiona, ale
   *  gracz musi jeszcze wybrać, KTÓRY Shoal podejrzeć — `remaining` razy
   *  (np. Mermaid: "peek at 2 fish" = 2 osobne wybory, jeden po drugim). */
  /** `consumesTurnOnResolve`: true dla PEEK_FISH w kontekście łowienia/
   *  jedzenia (Eyefish itd. — część turo-konsumującej FISH_ACTION/
   *  EAT_FISH), false dla Supply samodzielne (Mermaid Eyes/Book of the
   *  Deep — WOLNA akcja, p.10/17, NIE konsumuje tury). */
  /** Id zakrytych ryb, które ten gracz podejrzał i wie, gdzie leżą. */
  seenFish?: Set<string>;
  knownTopsSent?: string;
  pendingPeekChoice?: { remaining: number; consumesTurnOnResolve: boolean; lastShoal?: number };
}

function flattenStateValue(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value && typeof value === 'object') {
    const [key, sub] = Object.entries(value as Record<string, unknown>)[0];
    return `${key}.${flattenStateValue(sub)}`;
  }
  return String(value);
}

type DieColor = PlayerPublicState['dieColor'];

const CHARACTER_NAMES: Record<DieColor, string> = { red: 'Alba', blue: 'Bert', green: 'Enid', yellow: 'Hugo', turquoise: 'Frod' };

/** Klient wstawia imiona do HTML, więc zostają tylko litery, cyfry, spacje i . _ - */
export function cleanPlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const allowed = raw.normalize('NFC').replace(/[^\p{L}\p{N} ._-]/gu, '').replace(/\s+/g, ' ').trim();
  return [...allowed].slice(0, 16).join('').trim();
}

/** Prywatne podglądy zakrytych kart (pole `fish`: jedna ryba albo lista). */
const PEEK_RESULTS = new Set(['CAN_OF_WORMS_PEEK_RESULT', 'WHISPERING_SKULL_PEEK_RESULT', 'RESOLVE_PEEK_CHOICE_RESULT', 'COLUMN_PEEK_RESULT', 'SHOAL_REORDER_PEEK_RESULT']);

/**
 * GAME ROOM — pełna gra turowa. Egzekwuje: kolejność tur/fazy dnia
 * (dayPhaseMachine), Port (Buy Items/Buy Tackle Dice/Cycle Market/Make Port
 * arrival triggers), Equip Rod & Reel (realnie wpływające na Difficulty przez
 * rules/difficultyModifiers.ts — WCZEŚNIEJ ten system istniał tylko w
 * izolowanych testach, teraz jest podłączony), Life Preserver, oraz WALIDACJĘ
 * KOŚCI (`FISH_ACTION` przyjmuje `diceIndices` — konkretne, realnie posiadane
 * kości, nie zaufaną liczbę — patrz engine/spendDice.ts).
 *
 * ŚWIADOMIE WCIĄŻ POMINIĘTE (patrz README):
 * - DROP SINKERS (głębokość łódki) — brak modelu głębokości gracza.
 * - Abandon Ship / Lifeboat jako akcja (LifeboatState istnieje, ale nic go
 *   jeszcze nie odwraca) — osobny temat od "mechanik Portu".
 * - Use Dinks & Items jako AKCJA na morzu/w porcie (Dinki trafiają do ręki
 *   poprawnie przy nieudanym połowie, ale ich efekty nie są jeszcze
 *   wykonywane przez gracza na żądanie).
 */
const isAtMax = (d: EngineDie) => d.value >= (d.faces ? Math.max(...d.faces) : d.maxValue);

export class GameRoom extends Room<GameStatePublic> {
  maxClients = 5;

  private shoalStates: ShoalState[] = [];
  private scoresSent = false;
  private finalScores: unknown = null;
  /** Po tym czasie serwer gra za nieobecnego (odpowiada na decyzje i pasuje). */
  awayMs = 60_000;
  private hiddenBefore: Set<string>[] = [];
  /** Po tym czasie bez żadnego gracza pokój znika. */
  abandonedMs = 10 * 60_000;
  private regretPile: RegretDrawPile = { drawPile: [], discardPile: [] };
  private dinkPile: DinkDrawPile = { drawPile: [], discardPile: [] };
  private itemMarket: MarketState | null = null;
  private tackleMarket: TackleDiceMarketState | null = null;
  /** Suma rzutu KAŻDEGO gracza po etapie 1 Refresh (rollRefreshCandidates) —
   *  do wyznaczenia zwycięzcy Life Preserver (p.8: "rolled the highest"),
   *  gdy WSZYSCY gracze skończą etap 1 (niezależnie od tego, kiedy skończą
   *  etap 2 — wynik rzutu jest już wtedy ustalony). Resetowane przy Red Sky
   *  at Morning każdego dnia. */
  private refreshRollTotals: Map<string, number> = new Map();
  private internal = new Map<string, InternalPlayer>();
  private actor: Actor<typeof dayPhaseMachine> | null = null;
  private rolledDay = 0; // dzień, dla którego rozpoczęto już rzut kośćmi
  private declaredThisPhase = new Set<string>();

  onCreate() {
    this.setState(new GameStatePublic());
    this.shoalStates = buildShoals();
    this.regretPile = buildRegretPile(this.maxClients);
    this.dinkPile = buildDinkPile();

    for (const shoal of this.shoalStates) {
      const s = new ShoalPublicState();
      s.depth = shoal.depth;
      this.syncShoalCount(shoal, s);
      this.state.shoals.push(s);
    }

    this.onMessage('START_GAME', (client) => {
      if (this.actor) return this.sendError(client, 'The game has already started');
      if (this.internal.size < 1) return this.sendError(client, 'At least one player is needed');

      this.lock(); // nikt nowy nie dołącza do trwającej partii
      this.clock.setInterval(() => this.playForAbsent(), 1000);
      this.regretPile = buildRegretPile(this.internal.size);
      this.itemMarket = buildItemMarket();
      this.tackleMarket = buildTackleMarket();
      this.syncMarketSchema();

      const playerOrder = [...this.internal.keys()];
      this.state.playerOrder.push(...playerOrder);
      this.actor = createActor(dayPhaseMachine, { input: { playerOrder } });
      this.actor.subscribe((snapshot) => this.syncSchemaFromActor(snapshot.context, snapshot.value));
      this.actor.start();
      this.processAutoPhases();
    });

    this.onMessage('DECLARE_INTENT', (client, msg: { location: 'sea' | 'port' }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireActor();
        if (flattenStateValue(this.actor!.getSnapshot().value) !== 'declaration') {
          throw new EngineError('This is not the declaration phase');
        }
        if (this.state.declaringPlayerId !== client.sessionId) {
          throw new EngineError(`${this.state.players.get(this.state.declaringPlayerId)?.name || 'Another player'} chooses first`);
        }
        // `location` to wciąż wczorajsze miejsce: po dniu w Porcie trzeba wypłynąć.
        if (msg.location === 'port' && p.location === 'port') {
          throw new EngineError('You were in Port yesterday, so today you must go to sea');
        }
        this.requireNoPendingDecisions(client.sessionId);
        if (msg.location === 'sea' && p.location === 'sea') this.note(client.sessionId, 'stays at Sea');
        p.location = msg.location;
        pub.location = msg.location;

        if (msg.location === 'port') {
          // DROP SINKERS (p.11): "Your boat remains at this Depth until you
          // return to Port" — czyli WŁAŚNIE TERAZ resetuje się do 1.
          p.boatDepth = 1;
          pub.boatDepth = 1;
          const wasAlreadyFlipped = p.canOfWorms.faceUp;
          flipCanOfWormsAtPort(p);
          pub.canOfWormsFaceUp = p.canOfWorms.faceUp;
          this.beginPortArrivalRefresh(client, client.sessionId);
          // Na wyraźne żądanie: popup potwierdzający Can of Worms
          // ("otrzymuję can of worms, którą mogę użyć w kolejnej rundzie —
          // można mieć TYLKO JEDNĄ") — wartości WŁASNYCH kart Regret (do
          // świadomego wyboru krokiem 3 Make Port, DISCARD_REGRET_AT_PORT)
          // przychodzą OSOBNO przez YOUR_HAND.regretHand (withPlayer
          // synchronizuje to automatycznie po KAŻDEJ akcji).
          client.send('PORT_ARRIVAL_INFO', {
            canOfWormsJustFlipped: !wasAlreadyFlipped,
          });
        }

        this.internal.get(client.sessionId)!.equipOpen = msg.location === 'sea';
        this.actor!.send({ type: 'DECLARE_INTENT', playerId: client.sessionId, location: msg.location });
        this.declaredThisPhase.add(client.sessionId);
        if (this.declaredThisPhase.size === this.state.playerOrder.length) {
          this.actor!.send({ type: 'ALL_DECLARED' });
        }
        this.syncDeclaringPlayer();
        this.processAutoPhases();
        this.applyPlugAtTurnStart();
      });
    });

    this.onMessage('EQUIP_ROD', (client, msg: { itemId: string }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireActor();
        // Standardowe equip (p.9): "EQUIP ROD & REEL" to krok 2 fazy
        // Declaration, NATURALNIE PO kroku 1 (Declare Intent) — "Sprzęt
        // dobierany jest po deklaracji wyprawy na morze" opisuje więc
        // dokładnie TEN sam, już istniejący porządek kroków w Declaration,
        // nie osobny wyjątek. Rod/Reel kupione w Porcie NIE wygasają, dopóki
        // nie zostaną wyekwipowane (patrz dayStart.ts) — więc equip
        // następnego dnia w Declaration działa bez żadnych dodatkowych zasad.
        this.requireCanEquip(client.sessionId);
        // ZGŁOSZONY BŁĄD: kliknięcie DRUGI RAZ na już wyekwipowany Rod
        // powinno go ODCZEPIĆ (toggle), nie rzucać błędem/no-op. W FAZIE
        // Declaration wybór MOŻNA jeszcze zmieniać dowolnie (p.9 "cannot be
        // changed" dotyczy okresu PO zakończeniu tej fazy, nie w jej
        // trakcie) — unequipRod istniało już w silniku, ale nie było
        // wołane z żadnego miejsca.
        if (p.equippedRod?.id === msg.itemId) {
          unequipRod(p);
        } else {
          equipRod(p, msg.itemId);
        }
      });
    });

    this.onMessage('EQUIP_REEL', (client, msg: { itemId: string }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireActor();
        this.requireCanEquip(client.sessionId);
        // Patrz komentarz w EQUIP_ROD wyżej — ten sam toggle.
        if (p.equippedReel?.id === msg.itemId) {
          unequipReel(p);
        } else {
          equipReel(p, msg.itemId);
        }
      });
    });

    // ── REVEAL (p.10, kroki 1-2) — NOWY, WOLNY krok PRZED "Fish" (który teraz
    // to WYŁĄCZNIE PAY, patrz niżej). Odsłania wierzch Shoala i wykonuje
    // zdolność onReveal — WSZYSCY gracze od razu widzą odkrytą kartę
    // (schemat publiczny), ale ŻADNE kości nie są jeszcze wydawane. Gracz
    // (ten sam LUB inny — rewealed fish jest wspólne dla całego Shoala,
    // p.10: uncaught Fish remain revealed until end of Day) decyduje o
    // kościach DOPIERO w kolejnym, osobnym FISH_ACTION. WOLNA akcja — nie
    // konsumuje tury (ta sama kategoria co EAT_FISH/PEEK_CAN_OF_WORMS). ─
    this.onMessage('REVEAL_FISH', (client, msg: { shoalIndex: number }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireNoPendingDecisions(client.sessionId);
        this.requireSea(p);
        const shoal = this.shoalStates[msg.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${msg.shoalIndex}`);

        // Nowa reguła: odkrycie ograniczone do JEDNEGO na turę. Sprawdzamy
        // TYLKO gdy to byłoby ŚWIEŻE odkrycie (shoal.revealed === null) —
        // ponowne spojrzenie na JUŻ odkrytą kartę (przez tego samego LUB
        // innego gracza) nic nowego nie ujawnia, więc nie powinno zużywać
        // limitu (klient i tak normalnie nie pokazuje przycisku "Odkryj" dla
        // już odkrytego shoala, ale serwer to i tak jawnie waliduje).
        const internal = this.internal.get(client.sessionId)!;
        internal.equipOpen = false;
        const wasFreshRevealAttempt = shoal.revealed === null; // MUSI być sprawdzone PRZED revealFish — ta funkcja mutuje shoal.revealed
        if (wasFreshRevealAttempt && internal.hasRevealedThisTurn) {
          throw new EngineError('You can reveal only one fish per turn. Deal with the current one first');
        }
        if (wasFreshRevealAttempt && p.freshDice.length === 0) {
          throw new EngineError('You need active dice to fish');
        }

        this.performReveal(client, p, pub, msg.shoalIndex, wasFreshRevealAttempt);
      });
    });

    // Rod of the Dead: czy zdolność reveal właśnie odkrytej ryby ma zadziałać.
    this.onMessage('RESOLVE_IGNORE_REVEAL', (client, msg: { ignore: boolean }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const shoalIndex = internal.pendingIgnoreRevealShoalIndex;
        if (shoalIndex === undefined) throw new EngineError('No reveal ability to decide on');
        internal.pendingIgnoreRevealShoalIndex = undefined;
        this.performReveal(client, p, pub, shoalIndex, false, msg.ignore === true);
      });
    });

    // ZGŁOSZONY BŁĄD (skorygowane): DROP SINKERS (p.11, krok 3) jest teraz
    // OSOBNĄ, jawną akcją gracza — "nie powinno być możliwości odkrywania
    // i łowienia ryb na głębokości, na której [łódka] nie jest". WOLNA
    // akcja (jak Reveal/Eat/Peek — NIE konsumuje tury), bo bez tego gracz
    // musiałby czekać całą turę, tylko żeby zejść jeden poziom głębiej,
    // zanim w ogóle mógłby spróbować łowić w TEJ SAMEJ turze.
    this.onMessage('MOVE_BOAT_DOWN', (client, msg: { diceIndex: number }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireNoPendingDecisions(client.sessionId);
        this.requireSea(p);
        // ZGŁOSZONY BŁĄD: nie powinno być możliwe zejście głębiej, dopóki
        // gracz nie rozstrzygnął (złowił albo zrezygnował z) właśnie
        // odkrytej ryby w tej turze — ten sam warunek co blokada
        // REVEAL_FISH na INNYM Shoalu (revealedShoalIndexThisTurn).
        const internal = this.internal.get(client.sessionId)!;
        if (internal.revealedShoalIndexThisTurn !== undefined) {
          throw new EngineError('Deal with the fish you revealed before going deeper');
        }
        const result = moveBoatDown(p, msg.diceIndex);
        pub.boatDepth = p.boatDepth;
        this.syncPlayerDiceSchema(p, pub);
        if (result.returnedTackleDiceColors.length > 0) {
          this.tackleMarket?.bag.push(...result.returnedTackleDiceColors);
        }
        client.send('BOAT_MOVED', { newDepth: p.boatDepth });
        // Zejście na ostatniej kości nie kończy tury: gracz sam decyduje o pasie.
      });
    });

    // ZGŁOSZONA NOWA MECHANIKA: "reveal/discard ... to catch this
    // automatically" (Lamprey/Remora/Giant Isopod/No Face/Two Face) —
    // OSOBNA akcja, alternatywa dla FISH_ACTION. Gracz WYBIERA (opcja, nie
    // automat) wymianę karty z ręki na natychmiastowe złowienie BEZ
    // wydawania kości. Na wyraźne żądanie: "wszyscy gracze wtedy widzą na
    // ekranie splashscreen" — BROADCAST, nie tylko client.send.
    this.onMessage('EXECUTE_HAND_TRADE_CATCH', (client, msg: { shoalIndex: number; handFishIndex: number; ignoreCatch?: boolean }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireNoPendingDecisions(client.sessionId);
        this.requireSea(p);
        const shoal = this.shoalStates[msg.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${msg.shoalIndex}`);

        const outcome = executeHandTradeCatch({
          shoal,
          player: p,
          otherPlayers: this.otherEngineStates(client.sessionId),
          regretPile: this.regretPile,
          handFishIndex: msg.handFishIndex,
          ignoreCatch: msg.ignoreCatch,
          allShoals: this.shoalStates,
          shoalIndex: msg.shoalIndex,
          rng: Math.random,
          location: p.location,
        });

        this.applyFishingOutcomeSideEffects(client, p, pub, shoal, msg.shoalIndex, outcome);
        client.send('FISH_RESULT', outcome);

        if (outcome.overfishing) {
          drawRegretsForPlayer(this.regretPile, p, 1);
          pub.regretCardCount = p.regretHand.length;
          client.send('OVERFISHING_REGRET_DRAWN', {});
        }
        if (outcome.outcome === 'caught' && outcome.handTradeUsed) {
          // BROADCAST (nie client.send) — na wyraźne żądanie, WSZYSCY
          // gracze mają zobaczyć splashscreen tej wymiany, nie tylko ten,
          // który jej dokonał.
          this.broadcast('HAND_TRADE_CATCH_PERFORMED', {
            byPlayerId: client.sessionId,
            caughtFish: outcome.fish,
            tradedFish: outcome.handTradeUsed.tradedFish,
            verb: outcome.handTradeUsed.verb,
          });
          this.consumeTurn(client.sessionId);
        }
      });
    });

    // ── PAY + CATCH (p.11, kroki 4-5) — konsumuje kości/turę. Zakłada, że
    // Shoal MA JUŻ odkrytą kartę (poprzedni REVEAL_FISH — tego SAMEGO LUB
    // innego gracza, rewealed fish jest widoczne dla wszystkich). Nazwa
    // wiadomości pozostaje "FISH_ACTION" — to wciąż akcja "Fish" z p.11,
    // tylko już bez kroku REVEAL, który stał się osobną, wcześniejszą akcją. ─
    this.onMessage('FISH_ACTION', (client, msg: { shoalIndex: number; diceIndices: number[]; useLifePreserver?: boolean; useDinkIds?: string[]; useSupplyIds?: string[]; decline?: boolean; ignoreCatch?: boolean }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireNoPendingDecisions(client.sessionId);
        this.requireSea(p);
        const shoal = this.shoalStates[msg.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${msg.shoalIndex}`);
        if (!shoal.revealed) {
          throw new EngineError('Reveal a fish on this shoal first');
        }
        // ZGŁOSZONY BŁĄD: "Po odkryciu ryby nie mam nic zrobić z żadną inną
        // rybą, tylko z tą, którą przed chwilą odkryłem" — p.10: "Fish" to
        // JEDNA, spójna akcja na turę: REVEAL nowej karty ALBO wybór już
        // odkrytej ("you may choose to catch one of them INSTEAD"), NIGDY
        // oba naraz. Jeśli gracz świeżo odkrył jakiś Shoal W TEJ turze,
        // FISH_ACTION MUSI dotyczyć WYŁĄCZNIE tego samego Shoala — nie może
        // "przeskoczyć" na inny, wcześniej odkryty przez kogokolwiek.
        const internalForCheck = this.internal.get(client.sessionId)!;
        if (
          internalForCheck.revealedShoalIndexThisTurn !== undefined &&
          internalForCheck.revealedShoalIndexThisTurn !== msg.shoalIndex
        ) {
          throw new EngineError(
            `You revealed Shoal ${internalForCheck.revealedShoalIndexThisTurn + 1} this turn. Deal with that fish first`,
          );
        }
        // Man O' War (CHOOSE_OPPONENT(GIVE(SELF))): REVEAL_FISH mógł zostawić
        // rybę odkrytą, ale z losem CELOWO nierozstrzygniętym — czeka na
        // RESOLVE_OPPONENT_CHOICE (osobna wiadomość), NIE na normalny PAY.
        // Bez tej blokady dowolny gracz mógłby "przejąć" Man O' War zwykłym
        // FISH_ACTION, zanim ktokolwiek zdąży wybrać przeciwnika — realny,
        // nowo odsłonięty przypadek brzegowy: skoro REVEAL już nie konsumuje
        // tury, ten sam gracz mógłby wysłać FISH_ACTION na tym samym shoalu
        // w TEJ SAMEJ turze, tuż po REVEAL_FISH.
        if (!shoal.revealIgnored && detectRevealOwnershipPattern(shoal.revealed.abilities.onReveal)?.kind === 'choose_opponent_give') {
          throw new EngineError(
            `"${shoal.revealed.name}" is waiting for an opponent to be chosen`,
          );
        }

        if (p.fishingColumn !== undefined && msg.shoalIndex % 3 !== p.fishingColumn) {
          throw new EngineError(`You can only fish in column ${p.fishingColumn + 1} for the rest of the week`);
        }

        const target = shoal.revealed;
        let supplyReduction = 0;
        const usedSupplyItems: { id: string; name: string }[] = [];
        let outcome!: ReturnType<typeof payOrDecline>;
        this.refundCardsOnError(p, pub, () => {
          let lifePreserverReduction = 0;
          if (msg.useLifePreserver && !msg.decline) {
            lifePreserverReduction = useLifePreserverAtSea(p);
            pub.hasLifePreserver = false;
          }

          // USE DINKS & ITEMS na morzu (p.10) — redukcja Difficulty, karta znika
          // z ręki i trafia na discard Dinków (p.10: "bottom of their respective decks").
          // ZGŁOSZONA NOWA MECHANIKA: "mogę zaznaczyć kilka dinków które
          // obniżają trudność" — wcześniej TYLKO jeden na raz (useDinkId
          // string); teraz tablica, sumujemy redukcję ze WSZYSTKICH wskazanych.
          let dinkReduction = 0;
          for (const dinkId of msg.useDinkIds ?? []) {
            dinkReduction += useDinkForFishingDifficulty(p, dinkId, this.dinkPile);
          }
          if ((msg.useDinkIds ?? []).length > 0) pub.handDinksCount = p.handDinks.length;

          // POPRAWKA: Supply items (Jar of Leeches: CHOOSE_FISH(ADD_DIFFICULTY(-4)))
          // kupione w Porcie nigdy nie miały żadnej ścieżki użycia — kupiony
          // przedmiot trafiał do `ownedSupplies`, ale nic nigdy go stamtąd nie
          // odczytywało ani nie pozwalało go zużyć. Ten sam kształt efektu co
          // Dinki fishing-context (p.10: "Some DINKS AND ITEMS can be used at
          // Sea"), więc reużywamy tę samą logikę rozpoznawania. Tablica —
          // patrz komentarz przy useDinkIds wyżej, ten sam mechanizm.
          for (const supplyId of msg.useSupplyIds ?? []) {
            const result = useSupplyForFishingDifficulty(p, supplyId);
            supplyReduction += result.reduction;
            this.runEffectsAfterRefresh(client.sessionId, p, pub, result.costs);
            usedSupplyItems.push({ id: result.item.id, name: result.item.name });
            // p.10: "discard them to the bottom of their respective decks" —
            // Supply są UNIKALNE (jedna kopia na kartę w CSV), więc "powrót do
            // talii" pozwala jej teoretycznie wrócić do rynku dla innego gracza
            // później, dokładnie jak w fizycznej grze.
            if (this.itemMarket) this.itemMarket.supplyDeck.unshift(result.item);
          }
          if (usedSupplyItems.length > 0) pub.ownedSuppliesCount = p.ownedSupplies.length;

          const rodModifier = computeDifficultyModifier(p.equippedRod?.parsedDescription, {
            fish: { size: target.size, type: target.type },
            isFirstCatchToday: p.caughtFishToday === 0,
            location: p.location,
          });

          outcome = payOrDecline({
            shoal,
            player: p,
            otherPlayers: this.otherEngineStates(client.sessionId),
            regretPile: this.regretPile,
            dinkPile: this.dinkPile,
            diceIndices: msg.diceIndices,
            equippedDifficultyModifier: rodModifier - lifePreserverReduction - dinkReduction - supplyReduction,
            rng: Math.random,
            location: p.location,
            decline: msg.decline,
            ignoreCatch: msg.ignoreCatch,
            allShoals: this.shoalStates,
            shoalIndex: msg.shoalIndex,
          });
        });
        if (msg.useLifePreserver && !msg.decline) this.broadcast('LIFE_PRESERVER_USED', { playerId: client.sessionId, location: 'sea' });

        this.applyFishingOutcomeSideEffects(client, p, pub, shoal, msg.shoalIndex, outcome);
        pub.boatDepth = p.boatDepth;
        // ZGŁOSZONA NOWA MECHANIKA: WIELE Supply mogło zostać użytych naraz
        // (patrz useSupplyIds wyżej) — JEDNA zbiorcza wiadomość z listą
        // wszystkich użytych przedmiotów i ŁĄCZNĄ redukcją (żeby nie sugerować
        // mylnie, że KAŻDY z osobna dał całą `supplyReduction`).
        if (usedSupplyItems.length > 0) {
          client.send('SUPPLY_USED', { items: usedSupplyItems, reduction: supplyReduction });
        }
        client.send('FISH_RESULT', outcome);

        if (outcome.overfishing) {
          drawRegretsForPlayer(this.regretPile, p, 1);
          pub.regretCardCount = p.regretHand.length;
          client.send('OVERFISHING_REGRET_DRAWN', {});
        }

        // POPRAWKA: gdy wynik to pending_catch_choice/pending_catch_fish_discard_choice
        // (np. rekin: DISCARD_FISH), gracz WCIĄŻ musi rozstrzygnąć, którą
        // rybę odrzucić — a to rozstrzygnięcie (RESOLVE_CATCH_FISH_DISCARD_CHOICE)
        // wymaga requireMyTurn. Konsumowanie tury TERAZ (przed rozstrzygnięciem)
        // przekazałoby aktywność następnemu graczowi i w rozgrywce
        // WIELOOSOBOWEJ uniemożliwiłoby dokończenie wyboru — realny błąd,
        // zamaskowany wcześniej w testach solo (activePlayerId nie zmienia
        // WARTOŚCI między turami tego samego gracza, patrz README/historia
        // z pending_catch_choice/pending_reveal_choice, gdzie tura też jest
        // odraczana do faktycznego rozstrzygnięcia). Turę konsumuje dopiero
        // RESOLVE_CATCH_FISH_DISCARD_CHOICE.
        // ZGŁOSZONA NOWA MECHANIKA: Sea Monkey (heads) — analogicznie,
        // pending_regret_give_choice też odracza konsumpcję tury (łowiący
        // MUSI jeszcze wybrać, KTÓRĄ swoją kartę Regret dać). Sea Monkey
        // (tails, pending_regret_take_choice) NIE jest tu wymieniony
        // celowo — TO NIE łowiący ma coś do zrobienia, tylko INNI gracze
        // (dawcy), niezależnie od kolejki tur (ten sam wzorzec co Great
        // White Shark: odkrywający kontynuuje normalnie, tura konsumuje
        // się od razu).
        // ZGŁOSZONA NOWA MECHANIKA: Stoor Worm (onCatch, DISCARD_ITEM(1))
        // — analogicznie do pending_catch_fish_discard_choice, gracz MUSI
        // jeszcze wybrać KTÓRY przedmiot odrzucić, zanim tura się skończy.
        if (outcome.outcome !== 'pending_catch_choice' && outcome.outcome !== 'pending_catch_fish_discard_choice'
          && outcome.outcome !== 'pending_catch_item_discard_choice'
          && outcome.outcome !== 'pending_catch_increment_dice_choice'
          && outcome.outcome !== 'pending_catch_reveal_choice'
          && outcome.outcome !== 'pending_peek_choice' && outcome.outcome !== 'pending_regret_give_choice') {
          this.consumeTurn(client.sessionId);
        }
      });
    });

    // ── Man O' War (CHOOSE_OPPONENT): krok 2 — gracz WYBRAŁ, któremu
    // przeciwnikowi dać rybę. WOLNA akcja (tura już skonsumowana przez samo
    // FISH_ACTION, które zwróciło pending_opponent_choice) — patrz precedens
    // z pending_catch_choice/pending_reveal_choice, gdzie tura też jest
    // konsumowana NATYCHMIAST, niezależnie od tego, czy wynik jest "pending". ─
    this.onMessage('RESOLVE_OPPONENT_CHOICE', (client, msg: { shoalIndex: number; chosenPlayerId: string }) => {
      this.withPlayer(client, () => {
        const revealerInternal = this.internal.get(client.sessionId)!;
        if (revealerInternal.pendingOpponentChoiceShoalIndex !== msg.shoalIndex) {
          throw new EngineError('You have no opponent to choose for this shoal');
        }
        const shoal = this.shoalStates[msg.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${msg.shoalIndex}`);
        const chosenInternal = this.internal.get(msg.chosenPlayerId);
        const chosenPub = this.state.players.get(msg.chosenPlayerId);
        if (!chosenInternal || !chosenPub) throw new EngineError('Unknown target player');

        const fish = resolveOpponentChoice(shoal, chosenInternal.engine);
        revealerInternal.pendingOpponentChoiceShoalIndex = undefined;

        chosenPub.handFishCount = chosenInternal.engine.handFish.length;
        const shoalState = this.state.shoals[msg.shoalIndex];
        if (shoalState) {
          shoalState.revealedFishName = '';
          shoalState.revealedFishSpecialCondition = '';
          shoalState.revealedFishJson = '';
          shoalState.dinkAvailableForRevealed = true;
          shoalState.revealedDifficultyDelta = 0;
        }

        client.send('RESOLVE_OPPONENT_CHOICE_RESULT', { fish, toPlayerId: msg.chosenPlayerId });
        const chosenClient = this.clientOf(msg.chosenPlayerId);
        if (chosenClient) this.sendYourHand(chosenClient, chosenInternal.engine);
        chosenClient?.send('FISH_GIVEN_TO_YOU', { fish, fromPlayerId: client.sessionId });
        this.broadcast('FISH_GIVEN', { fish, fromPlayerId: client.sessionId, toPlayerId: msg.chosenPlayerId, chosen: true });

        // ZGŁOSZONY BŁĄD: brakowało tego wywołania — odkrywający wybrał już,
        // komu dać rybę (jedyne, na co czekał, patrz pending_opponent_choice
        // blokujący wszystko inne), więc nie ma już nic do zrobienia w tej
        // turze. Ten sam wzorzec co 'caught'/'self_discarded'/'given_away'
        // przy REVEAL_FISH — akcja Fish jest w pełni zakończona.
        this.consumeTurn(client.sessionId);
      });
    });

    // ── EAT FISH (p.10) — WOLNA akcja, NIE konsumuje tury. Ryba musi mieć
    // zdolność "eat" i siedzieć w RĘCE (nie na Shoalu). Jeśli jej efekt
    // wymaga WYBORU (np. Cutthroat Trout), ryba i tak jest już zjedzona
    // (nieodwracalne) — czeka tylko SKUTEK, rozstrzygany osobną wiadomością. ─
    this.onMessage('EAT_FISH', (client, msg: { fishId: string }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireNoPendingDecisions(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const result = eatFish(p, msg.fishId, this.shoalStates, {
          otherPlayers: this.otherEngineStates(client.sessionId),
          regretPile: this.regretPile,
          rng: Math.random,
          location: p.location,
        });

        this.note(client.sessionId, `eats ${result.fish.name}`);
        pub.handFishCount = p.handFish.length;
        this.syncPlayerDiceSchema(p, pub);
        pub.regretCardCount = p.regretHand.length;
        pub.fishbucks = p.fishbucks;
        // ZGŁOSZONY BŁĄD: patrz identyczny komentarz w
        // applyFishingOutcomeSideEffects — Rotfish/Deepworm mają FLIP_CARD
        // ("Can of Worms") TAKŻE w onEaten, nie tylko onCatch.
        pub.canOfWormsFaceUp = p.canOfWorms.faceUp;

        if (result.status === 'pending_choice') {
          internal.pendingEatChoice = result.options;
          client.send('EAT_FISH_RESULT', { fish: result.fish, pendingChoiceOptions: result.options });
        } else if (result.status === 'pending_refresh_dice_choice') {
          // ZGŁOSZONY BŁĄD: bez tej gałęzi, REFRESH_DICE po zjedzeniu (Cax,
          // Corpse, Eyefish, Foot, Geist, Ghoul Ray, Halley's Folly, Scrat,
          // Tumorous Fish) cicho by przepadał — patrz komentarz w eatFish.ts.
          internal.pendingEatChoice = undefined;
          const count = this.beginRefreshDice(client.sessionId, p, pub, result.count, result.remainingEffects);
          client.send('EAT_FISH_RESULT', { fish: result.fish, pendingRefreshDiceCount: count });
        } else if (result.status === 'pending_increment_dice_choice') {
          // ZGŁOSZONA NOWA MECHANIKA: "w przypadku jakiejkolwiek ryby czy
          // przedmiotu z increment dice chcę mieć jako gracz wybór, którą
          // z aktywnych kości chce zwiększyć o 1" — Barracuda i ~25
          // innych kart onEaten mają INCREMENT_DICE BEZPOŚREDNIO (nie
          // wewnątrz pending_choice, jak Cutthroat Trout).
          internal.pendingEatChoice = undefined;
          internal.pendingIncrementDiceChoice = { remaining: result.count, remainingEffects: result.remainingEffects, consumesTurnOnResolve: false };
          client.send('EAT_FISH_RESULT', { fish: result.fish, pendingIncrementDiceCount: result.count });
        } else {
          internal.pendingEatChoice = undefined;
          client.send('EAT_FISH_RESULT', { fish: result.fish, coinflipResult: result.coinflipResult });
        }
      });
    });

    this.onMessage('RESOLVE_EAT_FISH_CHOICE', (client, msg: { optionIndex: number; diceIndex?: number }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const options = internal.pendingEatChoice;
        if (!options) throw new EngineError('No pending choice after eating a fish');
        const chosen = options[msg.optionIndex];
        if (!chosen) throw new EngineError(`Invalid option: ${msg.optionIndex}`);

        resolveEatFishChoice(
          chosen,
          {
            player: p,
            otherPlayers: this.otherEngineStates(client.sessionId),
            regretPile: this.regretPile,
            rng: Math.random,
            location: p.location,
          },
          msg.diceIndex,
        );
        internal.pendingEatChoice = undefined;

        pub.regretCardCount = p.regretHand.length;
        this.syncPlayerDiceSchema(p, pub);
        client.send('RESOLVE_EAT_FISH_CHOICE_RESULT', {});
      });
    });

    // ── Rekiny (DISCARD_FISH): krok 2 — gracz wskazał, KTÓRĄ rybę z ręki
    // odrzucić w konsekwencji złowienia rekina. Rekin jest już złowiony
    // (w handFish) niezależnie od tego wyboru — to TYLKO rozstrzyga SKUTEK. ─
    this.onMessage('RESOLVE_CATCH_FISH_DISCARD_CHOICE', (client, msg: { fishId: string }) => {
      this.withPlayer(client, (p, pub) => {
        // ZGŁOSZONY BŁĄD: usunięto requireMyTurn — Great White Shark
        // (onReveal, ALL_PLAYERS) daje TĘ SAMĄ oczekującą decyzję również
        // graczom, którzy AKTUALNIE nie mają swojej tury (tylko odkrywający
        // ją ma). Dla oryginalnego przypadku (onCatch rekinów, Hammerhead/
        // Tiger Shark) to i tak zawsze BYŁ aktywny gracz, więc usunięcie
        // tego warunku nic tam nie zmienia — jest teraz po prostu zbędny,
        // nie błędny.
        const internal = this.internal.get(client.sessionId)!;
        const eligible = internal.pendingCatchFishDiscardChoice;
        if (!eligible) throw new EngineError('No pending fish to discard');
        if (!eligible.eligibleFishIds.includes(msg.fishId)) {
          throw new EngineError('That fish cannot be discarded for this effect');
        }

        const discarded = resolveCatchFishDiscardChoice(p, msg.fishId);
        const consumesTurn = eligible.consumesTurnOnResolve;
        internal.pendingCatchFishDiscardChoice = undefined;

        pub.handFishCount = p.handFish.length;
        client.send('RESOLVE_CATCH_FISH_DISCARD_CHOICE_RESULT', { discardedFish: discarded });

        // ZGŁOSZONY BŁĄD (skorygowane): "nie mogę odkryć ani łowić innej
        // ryby" — Great White Shark (onReveal) NIE MOŻE konsumować tury tu
        // (REVEAL nigdy jej nie konsumuje) — patrz consumesTurnOnResolve.
        // Dla onCatch rekinów (Hammerhead/Tiger/Goblin/Frilled Shark),
        // odroczona konsumpcja z FISH_ACTION NADAL następuje dopiero teraz.
        //
        // ZGŁOSZONY BŁĄD (skorygowane): TERAZ sprawdzamy OBA warunki —
        // rozstrzygający MUSI być aktualnie aktywny ORAZ flaga musi
        // pozwalać na konsumpcję (fałszywa dla Great White Shark/REVEAL).
        if (consumesTurn && client.sessionId === this.state.activePlayerId) {
          this.consumeTurn(client.sessionId);
        }
      });
    });

    // ZGŁOSZONA NOWA MECHANIKA: Stoor Worm/Whale of Rocabarraigh — gracz
    // wskazał, KTÓRY przedmiot odrzucić. `consumesTurnOnResolve` mówi, czy
    // to rozstrzygnięcie ma dopiero TERAZ skonsumować odroczoną turę
    // (Stoor Worm, onCatch) czy NIE (Whale of Rocabarraigh, onReveal —
    // REVEAL nigdy nie konsumuje tury wprost).
    this.onMessage('RESOLVE_ITEM_DISCARD_CHOICE', (client, msg: { itemId: string; category: 'rod' | 'reel' | 'supply' }) => {
      this.withPlayer(client, (p, pub) => {
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingItemDiscardChoice;
        if (!pending) throw new EngineError('No pending item to discard');
        if (!pending.items.some((it) => it.id === msg.itemId && it.category === msg.category)) {
          throw new EngineError('That item cannot be discarded for this effect');
        }

        const discarded = resolveCatchItemDiscardChoice(p, msg.itemId, msg.category);
        const consumesTurn = pending.consumesTurnOnResolve;
        internal.pendingItemDiscardChoice = undefined;

        pub.ownedRodsCount = p.ownedRods.length;
        pub.ownedReelsCount = p.ownedReels.length;
        pub.ownedSuppliesCount = p.ownedSupplies.length;
        client.send('RESOLVE_ITEM_DISCARD_CHOICE_RESULT', { discardedItem: discarded });

        if (consumesTurn && client.sessionId === this.state.activePlayerId) {
          this.consumeTurn(client.sessionId);
        }
      });
    });

    // ZGŁOSZONA NOWA MECHANIKA: Curious Spyglass — gracz wskazał, KTÓRĄ z
    // 3 kolumn podejrzeć. Wynik idzie WYŁĄCZNIE do tego klienta (prywatny
    // podgląd, ten sam wzorzec co PEEK_FISH). WOLNA akcja (Supply
    // samodzielne, jak reszta USE_SUPPLY) — NIE konsumuje tury.
    this.onMessage('RESOLVE_COLUMN_PEEK_CHOICE', (client, msg: { column: number }) => {
      this.withPlayer(client, (p) => {
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingColumnPeekChoice;
        if (!pending) throw new EngineError('No pending column to peek at');
        const line = pending.line ?? 'column';
        const peeked = line === 'row'
          ? resolveRowPeekChoice(this.shoalStates, msg.column)
          : resolveColumnPeekChoice(this.shoalStates, msg.column);
        internal.pendingColumnPeekChoice = undefined;
        client.send('COLUMN_PEEK_RESULT', { column: msg.column, line, fish: peeked });
        // Abyssal Star kończy turę dopiero tutaj; Curious Spyglass jest wolną akcją.
        if (!pending.item) this.consumeTurn(client.sessionId);
      });
    });

    // Abyssal Star, krok 1: rząd czy kolumna.
    this.onMessage('RESOLVE_CATCH_CHOICE', (client, msg: { optionIndex: number }) => {
      this.withPlayer(client, () => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const chosen = internal.pendingCatchChoice?.[msg.optionIndex];
        if (!chosen) throw new EngineError('No pending choice');
        internal.pendingCatchChoice = undefined;
        const line = chosen.type === 'call' && chosen.name === 'PEEK_ROW' ? 'row' : 'column';
        internal.pendingColumnPeekChoice = { line };
        client.send('CATCH_CHOICE_RESULT', { line });
      });
    });

    // Anglerfish (jedna karta) / Bathyal Queen (dowolnie wiele): shoalIndex
    // odkrywa kartę, null kończy. Tura kończy się po ostatnim odkryciu.
    this.onMessage('RESOLVE_OPTIONAL_REVEAL', (client, msg: { shoalIndex: number | null }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingOptionalReveal;
        if (!pending) throw new EngineError('No pending shoal to reveal');

        let shoalIndices: number[] = [];
        if (msg.shoalIndex !== null) {
          if (!pending.shoalIndices.includes(msg.shoalIndex)) throw new EngineError('You cannot reveal that shoal');
          const peekedFish: FishCard[] = [];
          const fish = revealShoalCard(this.shoalStates, msg.shoalIndex, {
            player: p,
            otherPlayers: this.otherEngineStates(client.sessionId),
            regretPile: this.regretPile,
            rng: Math.random,
            location: p.location,
            onPeek: (f) => peekedFish.push(f),
            onTableMount: (fish) => { this.state.plugFishJson = JSON.stringify(fish); },
          });
          this.applyFishingOutcomeSideEffects(client, p, pub, this.shoalStates[msg.shoalIndex], msg.shoalIndex, { outcome: 'already_revealed', fish });
          // Zdolność odkrytej karty mogła zabrać innym graczom ryby lub przedmioty.
          for (const [otherId, other] of this.internal.entries()) {
            const otherPub = this.state.players.get(otherId);
            if (otherId === client.sessionId || !otherPub) continue;
            this.syncPlayerDiceSchema(other.engine, otherPub);
            otherPub.handFishCount = other.engine.handFish.length;
            otherPub.ownedSuppliesCount = other.engine.ownedSupplies.length;
            const otherClient = this.clientOf(otherId);
            if (otherClient) this.sendYourHand(otherClient, other.engine);
          }
          if (pending.repeat) shoalIndices = revealableShoalIndices(this.shoalStates);
          internal.pendingOptionalReveal = shoalIndices.length > 0 ? { shoalIndices, repeat: true } : undefined;
          client.send('OPTIONAL_REVEAL_RESULT', { fish, peekedFish, shoalIndices });
        } else {
          internal.pendingOptionalReveal = undefined;
          client.send('OPTIONAL_REVEAL_RESULT', { shoalIndices });
        }
        if (!internal.pendingOptionalReveal) this.consumeTurn(client.sessionId);
      });
    });

    // Diving Lantern, krok 1: gracz wskazał, KTÓRY Shoal (dopiero TERAZ
    // wyciągamy wierzchnie karty do podglądu/przełożenia).
    this.onMessage('RESOLVE_SHOAL_SELECTION_FOR_REORDER', (client, msg: { shoalIndex: number }) => {
      this.withPlayer(client, () => {
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingShoalReorderChoice;
        if (!pending || pending.shoalIndex !== undefined) {
          throw new EngineError('No pending shoal to rearrange');
        }
        const shoal = this.shoalStates[msg.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${msg.shoalIndex}`);
        const peekedFish = peekTopOfShoalForReorder(shoal, pending.count);
        internal.pendingShoalReorderChoice = { ...pending, shoalIndex: msg.shoalIndex, peekedFish };
        client.send('SHOAL_REORDER_PEEK_RESULT', { shoalIndex: msg.shoalIndex, fish: peekedFish });
      });
    });

    // Diving Lantern krok 2 / Rod of the Deep/Infinite (jedyny krok — Shoal
    // już znany z REVEAL_FISH) — gracz przesłał NOWĄ kolejność (tablica id
    // kart, PIERWSZY = nowy wierzch).
    this.onMessage('RESOLVE_SHOAL_REORDER_CHOICE', (client, msg: { newOrderIds: string[] }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingShoalReorderChoice;
        if (!pending || pending.shoalIndex === undefined || !pending.peekedFish) {
          throw new EngineError('No pending shoal order to set');
        }
        const shoal = this.shoalStates[pending.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${pending.shoalIndex}`);
        applyShoalReorderChoice(shoal, pending.peekedFish, msg.newOrderIds);
        this.forgetFish(msg.newOrderIds, client.sessionId); // inni nie znają nowej kolejności
        internal.pendingShoalReorderChoice = undefined;
        client.send('SHOAL_REORDER_RESULT', { shoalIndex: pending.shoalIndex });

        if (pending.isRodPeek) {
          // Rod of the Deep/Infinite — TERAZ kontynuujemy PRZERWANY REVEAL_
          // FISH (skipRodPeek=true, żeby Rod nie wyzwolił się PONOWNIE).
          const shoalIdxForRod = pending.shoalIndex;
          this.performReveal(client, p, pub, shoalIdxForRod, false, undefined, true);
        }
      });
    });

    // ── PEEK_FISH (np. Eyefish onCatch): gracz wybrał, KTÓRY Shoal
    // podejrzeć. Wynik idzie WYŁĄCZNIE do tego klienta (nigdy broadcast —
    // to prywatny podgląd, glosariusz p.28: "without... showing it to other
    // players"). Jeśli zdolność wymaga podejrzenia WIĘCEJ niż jednego Shoala
    // (`remaining` > 1 po tej decyzji), gracz musi wysłać tę wiadomość
    // jeszcze raz — turę konsumuje dopiero OSTATNI wybór. ─────────────────
    this.onMessage('RESOLVE_PEEK_CHOICE', (client, msg: { shoalIndex: number }) => {
      this.withPlayer(client, () => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingPeekChoice;
        if (!pending) throw new EngineError('No pending shoal to peek at');
        const shoal = this.shoalStates[msg.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${msg.shoalIndex}`);

        const peeked = resolvePeekChoice(shoal);
        pending.remaining -= 1;
        pending.lastShoal = msg.shoalIndex;

        if (pending.remaining <= 0) {
          internal.pendingPeekChoice = undefined;
          client.send('RESOLVE_PEEK_CHOICE_RESULT', { shoalIndex: msg.shoalIndex, fish: peeked, remaining: 0 });
          // Dopiero TERAZ kończy się faktycznie akcja Fish, która to
          // wywołała — tura była odraczana do tego momentu (ten sam wzorzec
          // co RESOLVE_CATCH_FISH_DISCARD_CHOICE).
          //
          // ZGŁOSZONA NOWA MECHANIKA: Mermaid Eyes/Book of the Deep (Supply
          // samodzielne) — WOLNA akcja, p.10/17, NIE konsumuje tury, w
          // przeciwieństwie do PEEK_FISH w kontekście łowienia/jedzenia.
          if (pending.consumesTurnOnResolve) {
            this.consumeTurn(client.sessionId);
          }
        } else {
          client.send('RESOLVE_PEEK_CHOICE_RESULT', { shoalIndex: msg.shoalIndex, fish: peeked, remaining: pending.remaining });
        }
      });
    });


    this.onMessage('SELL_FISH', (client, msg: { fishId: string }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requirePort(p);
        const idx = p.handFish.findIndex((f) => f.id === msg.fishId);
        if (idx === -1) throw new EngineError('That fish is not in your hand');
        const fish = p.handFish[idx];
        const tier = getMadnessTier(p.regretHand.length);
        const result = sellFish(fish, tier);

        p.handFish.splice(idx, 1);
        gainFishbucks(p, result.fishbucksGained);
        if (result.mustDrawRegret) drawRegretsForPlayer(this.regretPile, p, 1);
        pub.fishbucks = p.fishbucks;
        pub.handFishCount = p.handFish.length;
        pub.regretCardCount = p.regretHand.length;

        client.send('SELL_RESULT', { fish, ...result });
        this.consumeTurn(client.sessionId);
      });
    });

    // Sprzedaż WIELU ryb w JEDNEJ akcji, w zadanej przez gracza kolejności
    // (na wyraźne żądanie: "kolejność jest ważna, chcę móc przesuwać karty").
    // Próg Madness przeliczany DYNAMICZNIE w trakcie partii — patrz
    // komentarz przy sellFishBatch (selling.ts) — więc kolejność faktycznie
    // wpływa na łączny zysk, nie tylko na kolejność wyświetlania.
    this.onMessage('SELL_FISH_BATCH', (client, msg: { fishIdsInOrder: string[] }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requirePort(p);
        this.requireNoPendingDecisions(client.sessionId);
        const moneyBefore = p.fishbucks;
        const entries = sellFishBatch(p, msg.fishIdsInOrder, this.regretPile);
        this.note(client.sessionId, `sells ${entries.map((e) => e.fish.name).join(', ')} for ${p.fishbucks - moneyBefore}$`);

        pub.fishbucks = p.fishbucks;
        pub.handFishCount = p.handFish.length;
        pub.regretCardCount = p.regretHand.length;

        client.send('SELL_BATCH_RESULT', {
          entries: entries.map((e) => ({ fish: e.fish, fishbucksGained: e.fishbucksGained, drewRegret: e.drewRegret })),
        });
        this.consumeTurn(client.sessionId);
      });
    });

    this.onMessage('MOUNT_FISH', (client, msg: { mounts: { fishId: string; slotIndex: number }[] }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requirePort(p);
        this.requireNoPendingDecisions(client.sessionId);
        const names = msg.mounts.map((m) => p.handFish.find((f) => f.id === m.fishId)?.name);
        mountFishBatch(p, msg.mounts);
        this.note(client.sessionId, `mounts ${names.join(', ')}`);
        pub.handFishCount = p.handFish.length;
        this.consumeTurn(client.sessionId);
      });
    });

    // Cloche: na morzu albo w Porcie, darmowe (nie zużywa tury).
    this.onMessage('MOUNT_ON_CLOCHE', (client, msg: { fishId: string }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireNoPendingDecisions(client.sessionId);
        mountFishOnCloche(p, msg.fishId);
        this.note(client.sessionId, `puts ${p.clocheFish?.name} in the Cloche`);
        pub.handFishCount = p.handFish.length;
        pub.ownedSuppliesCount = p.ownedSupplies.length;
        pub.clocheOccupied = true;
        pub.clocheFishName = p.clocheFish?.name ?? '';
        pub.clocheFishValue = p.clocheFish?.value ?? 0;
        pub.clocheFishType = p.clocheFish?.type ?? '';
      });
    });

    this.onMessage('RESOLVE_REGRET_DISCARD', (client, msg: { indices: number[] }) => {
      this.withPlayer(client, (p, pub) => {
        discardChosenRegrets(p, this.regretPile, msg.indices ?? []);
        pub.regretCardCount = p.regretHand.length;
      });
    });

    this.onMessage('RESOLVE_REGRET_STEAL', (client, msg: { playerId: string }) => {
      this.withPlayer(client, (p) => {
        const from = this.internal.get(msg.playerId);
        if (!from) throw new EngineError('Choose another player');
        takeOwedRegret(p, from.engine, Math.random);
        this.internal.get(client.sessionId)!.regretStealOffered = undefined;
        this.syncAfterRegretSteal(msg.playerId);
      });
    });

    // ── PORT: BUY ITEMS / BUY TACKLE DICE / CYCLE MARKET (p.16-17) ──────────

    // ── NOWA MECHANIKA SKLEPÓW (na wyraźne żądanie, zastępuje dawne
    // BUY_ITEM/BUY_TACKLE_DIE/CYCLE_MARKET) — trzy osobne sklepy, każdy
    // odwiedzalny TYLKO RAZ DZIENNIE (resetowane przy Red Sky at Morning):
    //   Sklep z Wędkami/Kołowrotkami i Sklep z Zapasami: progi $1/$3/$5,
    //   "dobierz N kart, zatrzymaj M" (M<N wymaga dodatkowego wyboru).
    //   Sklep z Kośćmi Sprzętu: progi $1/$3/$5, dobierz 1/2/3 losowych kości
    //   z worka (bez wyboru — bierzesz wszystkie dobrane). ─────────────────
    this.onMessage('BUY_FROM_SHOP', (client, msg: {
      shop: 'rod' | 'reel' | 'supply' | 'tackleDice';
      tier: 1 | 3 | 5;
      useLifePreserver?: boolean;
      useDinkIds?: string[];
    }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireNoPendingDecisions(client.sessionId);
        // POPRAWKA (skorygowane po informacji zwrotnej): wszystkie trzy sklepy
        // są w Porcie, TAK SAMO. Zakupiony Rod/Reel NIE wygasa, dopóki
        // siedzi nieużyty w ekwipunku ("kiedy jestem w porcie nie zużywają
        // się") — traci się go DOPIERO po faktycznym wyekwipowaniu i użyciu
        // przez jeden dzień na morzu (patrz reset w dayStart.ts, teraz
        // warunkowy, nie bezwarunkowy jak wcześniej błędnie założyłem).
        this.requirePort(p);
        this.requireMarket();

        if (p.shopsVisitedToday[msg.shop]) {
          throw new EngineError('You have already visited this shop today');
        }

        const moneyBefore = p.fishbucks;
        const noteVisit = (shopName: string) => this.note(client.sessionId, `visits the ${shopName} Shop for ${moneyBefore - p.fishbucks}$`);
        const madnessDiscount = getMadnessTier(p.regretHand.length).portDiscount ?? 0;
        const buy = <T,>(purchase: (discount: number) => T): T => {
          let result!: T;
          this.refundCardsOnError(p, pub, () => {
            let discount = madnessDiscount;
            if (msg.useLifePreserver) {
              discount += useLifePreserverAtPort(p);
              pub.hasLifePreserver = false;
            }
            for (const dinkId of msg.useDinkIds ?? []) discount += useDinkForShopDiscount(p, dinkId, this.dinkPile);
            pub.handDinksCount = p.handDinks.length;
            result = purchase(discount);
          });
          if (msg.useLifePreserver) this.broadcast('LIFE_PRESERVER_USED', { playerId: client.sessionId, location: 'port' });
          return result;
        };

        if (msg.shop === 'tackleDice') {
          // Losujemy zawsze. O wybór aktywnych kości pytamy tylko wtedy, gdy
          // z nowymi gracz przekroczyłby Max Dice (RESOLVE_TACKLE_DICE_ACTIVATION).
          const drawnDice = buy((discount) => initiateTackleDicePurchase(this.tackleMarket!, p, msg.tier, Math.random, discount));
          pub.fishbucks = p.fishbucks;
          noteVisit('Dice');
          p.shopsVisitedToday.tackleDice = true;
          pub.tackleDiceShopVisitedToday = true;
          this.syncMarketSchema();
          const internal = this.internal.get(client.sessionId)!;
          const maxDice = getMadnessTier(p.regretHand.length).maxDice;
          if (p.freshDice.length + drawnDice.length <= maxDice) {
            // Mieszczą się w limicie: wszystkie od razu aktywne (s. 17), nie ma czego wybierać.
            p.freshDice.push(...drawnDice);
            this.syncPlayerDiceSchema(p, pub);
            client.send('TACKLE_DICE_ADDED', { drawnDice });
            this.consumeTurn(client.sessionId);
            return;
          }
          internal.pendingTackleDicePurchase = { drawnDice };
          client.send('TACKLE_DICE_PURCHASE_PENDING', {
            drawnDice,
            existingFreshDice: p.freshDice,
            existingSpentDice: p.spentDice,
            maxDice,
          });
          return;
        }

        const shop = msg.shop;
        const result = buy((discount) => initiateDrawKeepPurchase(this.itemMarket!, shop, msg.tier, p, discount));
        pub.fishbucks = p.fishbucks;
        noteVisit({ rod: 'Rod', reel: 'Reel', supply: 'Supply' }[shop]);
        p.shopsVisitedToday[msg.shop] = true;
        // ZGŁOSZONE ŻĄDANIE: "Sklep z wędkami i sklep z kołowrotkami to
        // mają być oddzielne sklepy" — osobne flagi wizyty, gracz może
        // odwiedzić OBA tego samego dnia (to formalnie różne sklepy).
        if (msg.shop === 'rod') pub.rodShopVisitedToday = true;
        else if (msg.shop === 'reel') pub.reelShopVisitedToday = true;
        else pub.supplyShopVisitedToday = true;
        pub.ownedRodsCount = p.ownedRods.length;
        pub.ownedReelsCount = p.ownedReels.length;
        pub.ownedSuppliesCount = p.ownedSupplies.length;
        this.syncMarketSchema();

        if (result.resolved) {
          // Próg $1 (draw===keep) — nic do wyboru, już rozstrzygnięte.
          client.send('SHOP_PURCHASE_RESULT', { shop: msg.shop, kept: result.drawn });
          this.consumeTurn(client.sessionId);
        } else {
          // Progi $3/$5 — gracz musi wskazać, które karty zatrzymać. Turę
          // konsumuje dopiero RESOLVE_SHOP_DRAW_CHOICE (ten sam wzorzec co
          // rekiny/Man O' War — nie można konsumować tury PRZED tym, jak
          // gracz zdąży w ogóle wysłać rozstrzygnięcie, bo wymaga ono
          // requireMyTurn).
          const internal = this.internal.get(client.sessionId)!;
          internal.pendingShopDraw = { shop: msg.shop, drawn: result.drawn, keep: result.keep };
          client.send('SHOP_DRAW_PENDING', { shop: msg.shop, drawn: result.drawn, keep: result.keep });
        }
      });
    });

    this.onMessage('RESOLVE_SHOP_DRAW_CHOICE', (client, msg: { chosenIds: string[] }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingShopDraw;
        if (!pending) throw new EngineError('No pending shop cards to choose from');
        if (msg.chosenIds.length !== pending.keep) {
          throw new EngineError(`Choose exactly ${pending.keep} to keep`);
        }

        const kept = resolveDrawKeepChoice(this.itemMarket!, pending.shop, p, pending.drawn, msg.chosenIds, Math.random);
        internal.pendingShopDraw = undefined;

        pub.ownedRodsCount = p.ownedRods.length;
        pub.ownedReelsCount = p.ownedReels.length;
        pub.ownedSuppliesCount = p.ownedSupplies.length;
        this.syncMarketSchema();

        client.send('SHOP_PURCHASE_RESULT', { shop: pending.shop, kept });
        this.consumeTurn(client.sessionId);
      });
    });

    // Zakup w Sklepie z Kośćmi Sprzętu, krok 2 (na wyraźne żądanie) — gracz
    // wybiera, które kości (z dotychczasowych własnych + nowo wylosowanych)
    // mają być aktywne, do limitu Max Dice. `activeIndices` to indeksy do
    // listy [...freshDice, ...spentDice, ...drawnDice] W TEJ KOLEJNOŚCI —
    // patrz komentarz przy resolveTackleDicePurchaseActivation (tackleDice.ts).
    this.onMessage('RESOLVE_TACKLE_DICE_ACTIVATION', (client, msg: { activeIndices: number[] }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingTackleDicePurchase;
        if (!pending) throw new EngineError('No pending tackle dice to choose from');

        const maxDice = getMadnessTier(p.regretHand.length).maxDice;
        resolveTackleDicePurchaseActivation(p, this.tackleMarket!, pending.drawnDice, msg.activeIndices, maxDice);
        internal.pendingTackleDicePurchase = undefined;

        this.syncPlayerDiceSchema(p, pub);
        this.syncMarketSchema();
        client.send('TACKLE_DICE_ACTIVATION_RESULT', { freshDice: p.freshDice, spentDice: p.spentDice });
        this.consumeTurn(client.sessionId);
      });
    });

    // REFRESH_DICE (zdolność karty — glosariusz p.28), krok 2: gracz wybiera,
    // KTÓRĄ ze swoich nieaktywnych (Spent Pool) kości chce odzyskać. Wywołanie
    // wielokrotne, jedno na kość, aż `remaining` spadnie do 0 — WTEDY (i
    // tylko wtedy) wykonuje się `remainingEffects` (typowo DRAW_REGRET, patrz
    // komentarz w ExecutionResult). WOLNA akcja (część EAT FISH/użycia Supply,
    // p.10) — konsumpcję tury (jeśli w ogóle potrzebna) obsługuje WYWOŁUJĄCY
    // kontekst (np. EAT_FISH już jest wolną akcją, nie konsumuje tury z
    // definicji — patrz komentarz przy EAT_FISH).
    this.onMessage('RESOLVE_REFRESH_DICE_CHOICE', (client, msg: { spentIndices?: number[]; freshIndices?: number[] }) => {
      this.withPlayer(client, (p, pub) => {
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingRefreshDiceChoice;
        if (!pending) throw new EngineError('No pending die to refresh');

        const maxDice = getMadnessTier(p.regretHand.length).maxDice;
        const chosen = { spentIndices: msg.spentIndices ?? [], freshIndices: msg.freshIndices ?? [] };
        const dice = refreshChosenDice(p, chosen, Math.random, maxDice, pending.remaining).map((d) => ({ ...d }));
        const values = dice.map((d) => d.value);
        this.syncPlayerDiceSchema(p, pub);
        internal.pendingRefreshDiceChoice = undefined;
        this.runEffectsAfterRefresh(client.sessionId, p, pub, pending.remainingEffects);
        client.send('REFRESH_DICE_CHOICE_RESULT', { values, dice });
      });
    });

    // ZGŁOSZONY BŁĄD (skorygowane): Lionfish i podobne (onReveal,
    // CHOOSE_DICE(FRESH, 1, REROLL)) — TA SAMA logika co
    // RESOLVE_REFRESH_DICE_CHOICE wyżej, ale operuje na AKTYWNEJ (Fresh
    // Pool) puli zamiast nieaktywnej (Spent Pool) — kość ZOSTAJE w Fresh
    // Pool, tylko jej wartość się zmienia.
    this.onMessage('RESOLVE_FRESH_DICE_REROLL_CHOICE', (client, msg: { freshIndices?: number[] }) => {
      this.withPlayer(client, (p, pub) => {
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingFreshDiceRerollChoice;
        if (!pending) throw new EngineError('No pending die to reroll');

        const dice = rerollChosenFreshDice(p, msg.freshIndices ?? [], Math.random, pending.remaining).map((d) => ({ ...d }));
        const values = dice.map((d) => d.value);
        this.syncPlayerDiceSchema(p, pub);

        const remainingEffects = pending.remainingEffects;
        internal.pendingFreshDiceRerollChoice = undefined;
        if (remainingEffects) {
          for (const effect of remainingEffects) {
            executeEffect(effect, {
              player: p,
              otherPlayers: this.otherEngineStates(client.sessionId),
              regretPile: this.regretPile,
              rng: Math.random,
              location: p.location,
            });
          }
          pub.regretCardCount = p.regretHand.length;
        }
        client.send('FRESH_DICE_REROLL_CHOICE_RESULT', { values, dice });
      });
    });

    // ZGŁOSZONA NOWA MECHANIKA: "w przypadku jakiejkolwiek ryby czy
    // przedmiotu z increment dice chcę mieć jako gracz wybór, którą z
    // aktywnych kości chce zwiększyć o 1" — ten sam wzorzec co
    // RESOLVE_FRESH_DICE_REROLL_CHOICE wyżej, ale dla INCREMENT_DICE.
    this.onMessage('RESOLVE_INCREMENT_DICE_CHOICE', (client, msg: { freshIndex: number }) => {
      this.withPlayer(client, (p, pub) => {
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingIncrementDiceChoice;
        if (!pending) throw new EngineError('No pending die to increase');

        if (pending.toMax) setFreshDieToMax(p.freshDice, msg.freshIndex);
        else incrementSpecificDie(p.freshDice, msg.freshIndex);
        const incrementedValue = p.freshDice[msg.freshIndex].value;
        pending.remaining -= 1;
        this.syncPlayerDiceSchema(p, pub);

        if (pending.remaining <= 0) {
          const remainingEffects = pending.remainingEffects;
          const consumesTurn = pending.consumesTurnOnResolve;
          internal.pendingIncrementDiceChoice = undefined;
          if (remainingEffects) {
            for (const effect of remainingEffects) {
              executeEffect(effect, {
                player: p,
                otherPlayers: this.otherEngineStates(client.sessionId),
                regretPile: this.regretPile,
                rng: Math.random,
                location: p.location,
              });
            }
            pub.regretCardCount = p.regretHand.length;
          }
          client.send('INCREMENT_DICE_CHOICE_RESULT', { incrementedValue, remaining: 0, done: true });
          // ZGŁOSZONY WZORZEC (patrz RESOLVE_CATCH_FISH_DISCARD_CHOICE) —
          // Slitmouth (FISH_ACTION, CATCH kontekst) odracza konsumpcję
          // tury do TEGO momentu (consumesTurnOnResolve=true); Humpback
          // Whale (self_discarded, dotyczy INNYCH graczy) i EAT_FISH
          // (wolna akcja) NIGDY nie konsumują (false).
          if (consumesTurn && client.sessionId === this.state.activePlayerId) {
            this.consumeTurn(client.sessionId);
          }
        } else {
          client.send('INCREMENT_DICE_CHOICE_RESULT', { incrementedValue, remaining: pending.remaining, done: false });
        }
      });
    });

    // MAKE PORT krok 3 (p.16) — OPCJONALNY, NIE konsumuje tury.
    this.onMessage('DISCARD_REGRET_AT_PORT', (client, msg: { index?: number } = {}) => {
      this.withPlayer(client, (p, pub) => {
        this.requirePort(p);
        discardOneRegretAtPort(p, this.regretPile, msg.index);
        pub.regretCardCount = p.regretHand.length;
        // Potwierdzenie odrzucenia — AKTUALNE wartości (po odrzuceniu)
        // przychodzą OSOBNO przez YOUR_HAND.regretHand.
        client.send('DISCARD_REGRET_RESULT', {});
      });
    });

    // ── CAN OF WORMS (p.10) — WOLNA akcja, NIE konsumuje tury. Dwa kroki:
    // 1) PEEK odwraca kartę i pokazuje wierzch shoala PRYWATNIE tylko temu
    //    graczowi; 2) RESOLVE decyduje, czy karta zostaje na wierzchu (no-op)
    //    czy wraca na spód. ─────────────────────────────────────────────────
    this.onMessage('PEEK_CAN_OF_WORMS', (client, msg: { shoalIndex: number }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireSea(p);
        const shoal = this.shoalStates[msg.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${msg.shoalIndex}`);

        const peeked = peekWithCanOfWorms(p, shoal);
        pub.canOfWormsFaceUp = false;
        this.note(client.sessionId, 'peeks with the Can of Worms');
        const internal = this.internal.get(client.sessionId)!;
        internal.pendingCanOfWormsPeek = { shoalIndex: msg.shoalIndex, fishId: peeked.id };
        // PRYWATNIE — tylko ten gracz może wiedzieć, co jest na wierzchu.
        client.send('CAN_OF_WORMS_PEEK_RESULT', { shoalIndex: msg.shoalIndex, fish: peeked });
      });
    });

    this.onMessage('RESOLVE_CAN_OF_WORMS', (client, msg: { shoalIndex: number; moveToBottom: boolean }) => {
      this.withPlayer(client, (p) => {
        this.requireMyTurn(client.sessionId);
        this.requireSea(p);
        const shoal = this.shoalStates[msg.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${msg.shoalIndex}`);
        const internal = this.internal.get(client.sessionId)!;
        const pending = internal.pendingCanOfWormsPeek;
        if (!pending || pending.shoalIndex !== msg.shoalIndex) {
          throw new EngineError('No pending Can of Worms choice for this shoal');
        }
        const currentTop = shoal.hidden[shoal.hidden.length - 1];
        if (!currentTop || currentTop.id !== pending.fishId) {
          // Stan Shoala zmienił się od czasu peek (np. mimo blokady w
          // requireNoPendingDecisions coś inne go poruszyło) — nie zgadujemy,
          // rzucamy jawny błąd zamiast po cichu przełożyć NIEWŁAŚCIWĄ kartę.
          internal.pendingCanOfWormsPeek = undefined;
          throw new EngineError('That card is no longer on top of the shoal');
        }
        resolveCanOfWormsPlacement(shoal, msg.moveToBottom);
        internal.pendingCanOfWormsPeek = undefined;
        // Liczba kart w shoalu się nie zmienia (tylko kolejność) — bez syncu.
      });
    });

    // ── Whispering Skull (mounted, pasywna zdolność ONCE_PER_TURN) — na
    // wyraźne żądanie: "umiejętności pasywne ryb przyczepionych na zawsze
    // do gracza" były CAŁKOWICIE nieobsłużone. Czysty podgląd wierzchu
    // WYBRANEGO Shoala, BEZ opcji przełożenia na spód (w przeciwieństwie do
    // Can of Worms — p.27 Appendix). Nie wymaga bycia na morzu (montaż to
    // TROFEUM widoczne cały czas) ani żadnej konkretnej fazy dnia poza tym,
    // że to WCIĄŻ Twoja tura (jak Peek/Eat — WOLNA akcja, nie konsumuje). ─
    this.onMessage('USE_WHISPERING_SKULL_PEEK', (client, msg: { shoalIndex: number }) => {
      this.withPlayer(client, (p) => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        canUseWhisperingSkullPeek(p, internal.whisperingSkullUsedThisTurn ?? false);
        const shoal = this.shoalStates[msg.shoalIndex];
        if (!shoal) throw new EngineError(`Unknown shoal: ${msg.shoalIndex}`);
        const peeked = peekTopOfShoalViaWhisperingSkull(shoal.hidden);
        if (!peeked) throw new EngineError('This shoal is empty');
        internal.whisperingSkullUsedThisTurn = true;
        // PRYWATNIE — tylko ten gracz widzi wynik, karta NIE rusza się
        // z miejsca (czysty podgląd, bez decyzji następczej).
        client.send('WHISPERING_SKULL_PEEK_RESULT', { shoalIndex: msg.shoalIndex, fish: peeked });
      });
    });

    // ── Iron Coffin (mounted, pasywna zdolność ANYTIME -> OFFER_TO_PLAYER)
    // — właściciel oferuje ADRESATOWI jedną ze swoich kart Regret (wartość
    // ≤2, znana TYLKO oferującemu — stąd walidacja wartości PO STRONIE
    // oferującego, nie adresata) w zamian za przerzut 1 kości adresata,
    // JEŚLI ten zaakceptuje. Dwuetapowe: oferta (ten handler) + rozstrzygnięcie
    // (RESOLVE_IRON_COFFIN_OFFER, wysyłane przez ADRESATA, nie oferującego). ─
    // ZGŁOSZONE SKORYGOWANIE: "wymiany 2 swoich regret cards na refresh 1
    // kości... można to zaoferować tylko graczowi który może mieć jeszcze
    // aktywną kość i ma jakieś w puli zużytych" — DWIE karty (nie jedna o
    // wartości ≤2, jak poprzednio błędnie zinterpretowano), plus nowa
    // walidacja dostępności celu PRZY OFERCIE. BEZ requireMyTurn — DSL
    // trigger to ANYTIME (karta trwale zamontowana, oferta możliwa w
    // dowolnym momencie, nie tylko we własnej turze).
    this.onMessage('OFFER_IRON_COFFIN_TRADE', (client, msg: { toPlayerId: string; regretIndices: [number, number] }) => {
      this.withPlayer(client, (p) => {
        const targetInternal = this.internal.get(msg.toPlayerId);
        const targetClient = this.clientOf(msg.toPlayerId);
        if (!targetInternal || !targetClient) throw new EngineError('Unknown target player');
        if (msg.toPlayerId === client.sessionId) throw new EngineError('You cannot make an offer to yourself');
        const targetMaxDice = getMadnessTier(targetInternal.engine.regretHand.length).maxDice;
        offerIronCoffinRegretTrade(p, msg.regretIndices, targetInternal.engine, targetMaxDice); // rzuca EngineError, jeśli nieuprawniony/nieprawidłowe indeksy/cel niedostępny
        targetInternal.pendingIronCoffinOffer = { fromPlayerId: client.sessionId, fromRegretIndices: msg.regretIndices };
        // Adresat NIE widzi wartości kart przed akceptacją (dokładnie jak
        // fizyczne, zakryte karty Regret) — tylko fakt, że oferta istnieje.
        targetClient.send('IRON_COFFIN_OFFER_PENDING', { fromPlayerId: client.sessionId });
      });
    });

    this.onMessage('RESOLVE_IRON_COFFIN_OFFER', (client, msg: { accept: boolean }) => {
      this.withPlayer(client, (p, pub) => {
        const internal = this.internal.get(client.sessionId)!;
        const offer = internal.pendingIronCoffinOffer;
        if (!offer) throw new EngineError('No pending Iron Coffin offer');
        internal.pendingIronCoffinOffer = undefined;
        if (!msg.accept) {
          const fromClient = this.clientOf(offer.fromPlayerId);
          fromClient?.send('IRON_COFFIN_OFFER_RESULT', { accepted: false, toPlayerId: client.sessionId });
          return;
        }
        const fromInternal = this.internal.get(offer.fromPlayerId);
        if (!fromInternal) throw new EngineError('The player who made the offer has left');
        const tradedValues = acceptIronCoffinTrade(fromInternal.engine, offer.fromRegretIndices, p);
        pub.regretCardCount = p.regretHand.length;
        const fromPub = this.state.players.get(offer.fromPlayerId);
        if (fromPub) fromPub.regretCardCount = fromInternal.engine.regretHand.length;
        // Przerzut 1 kości ADRESATA (nie oferującego) — Spent Pool w
        // pierwszej kolejności (tam gdzie REFRESH_DICE normalnie sięga).
        // Zwalidowane PRZY OFERCIE (spentDice>0, freshDice<maxDice), ale
        // stan MÓGŁ się zmienić między ofertą a akceptacją — defensywne
        // sprawdzenie zachowane, transakcja KART i tak zachodzi niezależnie.
        const targetMaxDiceNow = getMadnessTier(p.regretHand.length).maxDice;
        if (p.spentDice.length > 0 && p.freshDice.length < targetMaxDiceNow) {
          const die = p.spentDice.shift()!;
          die.value = die.faces ? die.faces[Math.floor(Math.random() * die.faces.length)] : 1 + Math.floor(Math.random() * die.maxValue);
          p.freshDice.push(die);
          this.syncPlayerDiceSchema(p, pub);
        }
        const fromClient = this.clientOf(offer.fromPlayerId);
        // ZGŁOSZONA NOWA MECHANIKA: oferujący (druga strona transakcji, NIE
        // `client` — withPlayer synchronizuje TYLKO jego) też musi dostać
        // zaktualizowany regretHand (2 karty ubyły z jego ręki).
        if (fromClient) this.sendYourHand(fromClient, fromInternal.engine);
        fromClient?.send('IRON_COFFIN_OFFER_RESULT', { accepted: true, toPlayerId: client.sessionId, tradedValues });
        client.send('IRON_COFFIN_OFFER_RESULT', { accepted: true, toPlayerId: client.sessionId, tradedValues: undefined });
      });
    });

    // ZGŁOSZONA NOWA MECHANIKA: Siren (onReveal) — KAŻDY kwalifikujący
    // się gracz (na morzu, nie na Głębokości 2) dostaje WŁASNE, niezależne
    // okienko wyboru. Akceptacja: dobierz 1 kartę Regret + natychmiast
    // zejdź na Głębokość 2 (BEZ kosztu kości — to autonomiczny wynik
    // zdolności karty, nie normalne DROP SINKERS z p.11). Brak
    // requireMyTurn — dotyczy WSZYSTKICH kwalifikujących się graczy, nie
    // tylko aktualnie aktywnego (ten sam wzorzec co Great White Shark).
    this.onMessage('RESOLVE_SIREN_CHOICE', (client, msg: { accept: boolean }) => {
      this.withPlayer(client, (p, pub) => {
        const internal = this.internal.get(client.sessionId)!;
        if (!internal.pendingSirenChoice) throw new EngineError('No pending Siren choice');
        internal.pendingSirenChoice = undefined;
        if (msg.accept) {
          drawRegretsForPlayer(this.regretPile, p, 1);
          pub.regretCardCount = p.regretHand.length;
          p.boatDepth = 2;
          pub.boatDepth = 2;
        }
        client.send('SIREN_CHOICE_RESULT', { accepted: msg.accept });
      });
    });

    // ZGŁOSZONA NOWA MECHANIKA: Sea Monkey (heads) — łowiący wybiera,
    // KTÓRĄ swoją kartę Regret dać BIEŻĄCEMU odbiorcy z kolejki (jeden na
    // raz — ta sama, kurcząca się ręka). Po każdym wyborze: albo kolejny
    // odbiorca (nowy PENDING_REGRET_GIVE_CHOICE), albo koniec (dopiero
    // WTEDY konsumujemy turę, odroczoną wcześniej w FISH_ACTION).
    this.onMessage('RESOLVE_REGRET_GIVE_CHOICE', (client, msg: { regretIndex: number }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const queue = internal.pendingRegretGiveQueue;
        if (!queue || queue.length === 0) throw new EngineError('No pending Regret to give');
        if (msg.regretIndex < 0 || msg.regretIndex >= p.regretHand.length) {
          throw new EngineError(`Invalid Regret card: ${msg.regretIndex}`);
        }
        const recipientId = queue.shift()!;
        const recipientInternal = this.internal.get(recipientId);
        if (recipientInternal) {
          const [value] = p.regretHand.splice(msg.regretIndex, 1);
          recipientInternal.engine.regretHand.push(value);
          pub.regretCardCount = p.regretHand.length;
          const recipientPub = this.state.players.get(recipientId);
          if (recipientPub) recipientPub.regretCardCount = recipientInternal.engine.regretHand.length;
          // ZGŁOSZONA NOWA MECHANIKA: odbiorca (druga strona, NIE `client`)
          // dostał nową kartę — potrzebuje zaktualizowanego regretHand.
          const recipientClient = this.clientOf(recipientId);
          if (recipientClient) this.sendYourHand(recipientClient, recipientInternal.engine);
        }
        // Kolejny odbiorca w kolejce, JEŚLI łowiący wciąż ma karty do dania —
        // inaczej (ręka pusta) reszta kolejki i tak nie ma czego dostać.
        if (queue.length > 0 && p.regretHand.length > 0) {
          internal.pendingRegretGiveQueue = queue;
          client.send('PENDING_REGRET_GIVE_CHOICE', { recipientId: queue[0], remaining: queue.length });
        } else {
          internal.pendingRegretGiveQueue = undefined;
          client.send('REGRET_GIVE_CHOICE_DONE', {});
          if (client.sessionId === this.state.activePlayerId) {
            this.consumeTurn(client.sessionId);
          }
        }
      });
    });

    // Sea Monkey (tails) — KAŻDY dawca (osobno, niezależnie od innych)
    // wybiera, KTÓRĄ swoją kartę oddać łowiącemu. BEZ requireMyTurn — to
    // NIE musi być tura dawcy (ten sam wzorzec co Great White Shark/Iron
    // Coffin) — i BEZ konsumpcji tury: to poboczna decyzja dawcy, nie
    // jego własna, turo-konsumująca akcja.
    this.onMessage('RESOLVE_REGRET_TAKE_CHOICE', (client, msg: { regretIndex: number }) => {
      this.withPlayer(client, (p, pub) => {
        const internal = this.internal.get(client.sessionId)!;
        const takerId = internal.pendingRegretTakeFor;
        if (!takerId) throw new EngineError('No pending Regret to hand over');
        if (msg.regretIndex < 0 || msg.regretIndex >= p.regretHand.length) {
          throw new EngineError(`Invalid Regret card: ${msg.regretIndex}`);
        }
        internal.pendingRegretTakeFor = undefined;
        const takerInternal = this.internal.get(takerId);
        if (takerInternal) {
          const [value] = p.regretHand.splice(msg.regretIndex, 1);
          takerInternal.engine.regretHand.push(value);
          pub.regretCardCount = p.regretHand.length;
          const takerPub = this.state.players.get(takerId);
          if (takerPub) takerPub.regretCardCount = takerInternal.engine.regretHand.length;
          // ZGŁOSZONA NOWA MECHANIKA: łowiący (druga strona, NIE `client`)
          // dostał nową kartę — potrzebuje zaktualizowanego regretHand.
          const takerClient = this.clientOf(takerId);
          if (takerClient) this.sendYourHand(takerClient, takerInternal.engine);
        }
        client.send('REGRET_TAKE_CHOICE_DONE', {});
      });
    });

    // ── DINKI: użycie SAMODZIELNE (p.10/p.17) — WOLNA akcja, NIE konsumuje
    // tury. Redukcja Difficulty i zniżka sklepowa idą przez FISH_ACTION/
    // BUY_ITEM/BUY_TACKLE_DIE (useDinkId), bo potrzebują TEGO kontekstu. ────
    this.onMessage('USE_DINK', (client, msg: { dinkId: string }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        const dinkName = p.handDinks.find((d) => d.id === msg.dinkId)?.name;
        useStandaloneDink(p, msg.dinkId, this.dinkPile, {
          player: p,
          otherPlayers: this.otherEngineStates(client.sessionId),
          regretPile: this.regretPile,
          rng: Math.random,
          location: p.location,
        });
        this.note(client.sessionId, `uses ${dinkName}`);
        pub.handDinksCount = p.handDinks.length;
        pub.regretCardCount = p.regretHand.length;
      });
    });

    // ── SUPPLY samodzielne (p.10/17: "Some Dinks AND ITEMS can be used at
    // Sea/Port") — WOLNA akcja, NIE konsumuje tury, ten sam wzorzec co
    // USE_DINK. Zgłoszony błąd: kupione Supply (np. Jar of Leeches) nigdy
    // nie miały żadnej ścieżki użycia — trafiały do `ownedSupplies` i tam
    // zostawały na zawsze, niedostępne z poziomu UI. Ta wiadomość obsługuje
    // WYŁĄCZNIE Supply BEZ efektu redukcji Difficulty (Black Tea, Cask Ale,
    // Cullen Skink...) — te z redukcją (Jar of Leeches, Bag of Maggots) idą
    // przez FISH_ACTION.useSupplyId, patrz niżej, bo potrzebują kontekstu
    // konkretnej łowionej ryby.
    this.onMessage('USE_SUPPLY', (client, msg: { supplyId: string }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireNoPendingDecisions(client.sessionId);
        const internal = this.internal.get(client.sessionId)!;
        const supply = p.ownedSupplies.find((s) => s.id === msg.supplyId);
        const movesBoat = supply?.parsedDescription?.type === 'call' && supply.parsedDescription.name === 'MOVE_DEPTH';
        if (movesBoat && internal.revealedShoalIndexThisTurn !== undefined) {
          throw new EngineError('Deal with the fish you revealed before going deeper');
        }
        const result = useStandaloneSupply(p, msg.supplyId, {
          player: p,
          otherPlayers: this.otherEngineStates(client.sessionId),
          regretPile: this.regretPile,
          rng: Math.random,
          location: p.location,
          allShoals: this.shoalStates,
        });
        this.note(client.sessionId, `uses ${result.item.name}`);
        pub.ownedSuppliesCount = p.ownedSupplies.length;
        pub.regretCardCount = p.regretHand.length;
        // Claw Hammer (RETURN_TO_HAND) zmienia handFish/mountedFish — inne
        // Supply tego nie robią, ale synchronizacja tu jest tania i
        // bezpieczna (no-op, jeśli nic się nie zmieniło).
        pub.handFishCount = p.handFish.length;
        pub.boatDepth = p.boatDepth;
        this.syncPlayerDiceSchema(p, pub);
        // ZGŁOSZONY BRAK: Heart of the Fathoms (REVEAL_ALL_FISH) może
        // odkryć wierzch KAŻDEGO Shoala naraz — synchronizujemy WSZYSTKIE
        // (tanie, bezpieczne no-opy dla shoali, których to nie dotyczyło).
        this.shoalStates.forEach((shoal, i) => {
          const shoalState = this.state.shoals[i];
          if (!shoalState) return;
          this.syncShoalCount(shoal, shoalState);
          shoalState.revealedFishName = shoal.revealed?.name ?? '';
          shoalState.revealedFishSpecialCondition = shoal.revealed?.specialCondition ?? '';
          shoalState.revealedFishJson = shoal.revealed ? JSON.stringify(shoal.revealed) : '';
          shoalState.dinkAvailableForRevealed = !shoal.dinkTakenForRevealed;
          shoalState.revealedDifficultyDelta = shoal.revealedDifficultyDelta ?? 0;
        });

        if (result.status === 'pending_refresh_dice_choice') {
          // ZGŁOSZONY BŁĄD: bez tej gałęzi (i bez sprawdzania `result` w
          // ogóle — wcześniej wynik funkcji był CAŁKOWICIE ignorowany),
          // REFRESH_DICE z Supply (Restless Stone, Scotch Egg, Sea Monkey's
          // Paw, Cullen Skink) cicho by przepadał.
          const count = this.beginRefreshDice(client.sessionId, p, pub, result.count, result.remainingEffects);
          client.send('USE_SUPPLY_RESULT', { item: result.item, pendingRefreshDiceCount: count });
        } else if (result.status === 'pending_row_peek_choice') {
          // Book of the Deep: gracz wskazuje głębokość.
          internal.pendingColumnPeekChoice = { item: result.item, line: 'row' };
          client.send('USE_SUPPLY_RESULT', { item: result.item, pendingRowPeek: true });
        } else if (result.status === 'pending_column_peek_choice') {
          // ZGŁOSZONA NOWA MECHANIKA: Curious Spyglass — gracz musi jeszcze
          // wskazać, KTÓRĄ z 3 kolumn podejrzeć.
          internal.pendingColumnPeekChoice = { item: result.item };
          client.send('USE_SUPPLY_RESULT', { item: result.item, pendingColumnPeek: true });
        } else if (result.status === 'pending_shoal_reorder_choice') {
          // Diving Lantern — gracz musi jeszcze wskazać, KTÓRY Shoal.
          internal.pendingShoalReorderChoice = { item: result.item, count: result.count, isRodPeek: false };
          client.send('USE_SUPPLY_RESULT', { item: result.item, pendingShoalReorderCount: result.count });
        } else if (result.status === 'pending_peek_choice') {
          // ZGŁOSZONA NOWA MECHANIKA: Mermaid Eyes (CHOOSE_FISH(2,PEEK)) —
          // przy okazji naprawia TEŻ Book of the Deep (DRAW_REGRET(1)+
          // PEEK_FISH(1)). Reużywamy DOKŁADNIE tego samego mechanizmu co
          // PEEK_FISH w kontekście łowienia/jedzenia (Eyefish) —
          // pendingPeekChoice + RESOLVE_PEEK_CHOICE, ten sam handler.
          internal.pendingPeekChoice = { remaining: result.count, consumesTurnOnResolve: false };
          client.send('USE_SUPPLY_RESULT', { item: result.item, pendingPeekCount: result.count });
        } else {
          client.send('USE_SUPPLY_RESULT', { item: result.item });
        }
      });
    });

    // ── ZDOLNOŚCI PRZEDMIOTÓW ONCE_PER_DAY (Reel of Fortune, Solid Brass Reel,
    // Wood and Brass Reel, Manifold Reel, Abyssal Reel, Stop-Latch) — WOLNA
    // akcja, NIE konsumuje tury (analogicznie do "Use Dinks & Items", p.10 —
    // rulebook nie wymienia Reeli osobno, ale to ta sama kategoria "przedmiot
    // z aktywowalnym efektem"; ZAŁOŻENIE, do potwierdzenia względem
    // fizycznych kart, których tekstu nie mam). Musi być WYEKWIPOWANY
    // (equippedRod LUB equippedReel), nie tylko posiadany. ───────────────────
    this.onMessage('USE_ITEM_ABILITY', (client, msg: { itemId: string }) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        const item = [p.equippedRod, p.equippedReel].find((i) => i?.id === msg.itemId);
        if (!item) throw new EngineError('That item is not equipped');
        this.internal.get(client.sessionId)!.equipOpen = false;

        const inner = item.parsedDescription?.type === 'call' ? JSON.stringify(item.parsedDescription) : '';
        if (/"(SET|MOVE)_DEPTH"/.test(inner) && this.internal.get(client.sessionId)!.revealedShoalIndexThisTurn !== undefined) {
          throw new EngineError('Deal with the fish you revealed before moving your boat');
        }
        const attempt = tryUseOncePerDayAbility(item.id, item.parsedDescription, p.oncePerDayItemUsage, p.location);
        if (!attempt.ok) throw new EngineError(attempt.reason);

        let result;
        try {
          result = executeEffect(attempt.effect, {
            player: p,
            otherPlayers: this.otherEngineStates(client.sessionId),
            regretPile: this.regretPile,
            rng: Math.random,
            location: p.location,
          });
        } catch (err) {
          // Efekt nie miał czego zrobić — dzienne użycie zostaje.
          delete p.oncePerDayItemUsage[item.id];
          throw err;
        }
        if (result.status === 'unsupported') {
          // Zdolność rozpoznana (przeszła przez ONCE_PER_DAY), ale JEJ WNĘTRZE
          // nie jest jeszcze obsługiwane (np. PEEK_SHOAL na Rod of the Deep —
          // patrz README). Cofamy zużycie dziennego limitu, żeby gracz nie
          // stracił swojej jedynej dzisiejszej szansy na coś, co i tak się
          // nie wykonało.
          delete p.oncePerDayItemUsage[item.id];
          throw new EngineError(`"${item.name}" is not supported yet`);
        }
        if (result.status === 'pending_choice') {
          delete p.oncePerDayItemUsage[item.id];
          throw new EngineError(`"${item.name}" is not supported yet`);
        }

        this.note(client.sessionId, `uses ${item.name}`);
        pub.boatDepth = p.boatDepth;
        this.syncPlayerDiceSchema(p, pub);
        let pendingMaxDiceCount: number | undefined;
        if (result.status === 'pending_max_dice_choice') {
          pendingMaxDiceCount = result.count;
          this.internal.get(client.sessionId)!.pendingIncrementDiceChoice = { remaining: result.count, consumesTurnOnResolve: false, toMax: true };
        }
        client.send('USE_ITEM_ABILITY_RESULT', { itemId: item.id, itemName: item.name, pendingMaxDiceCount });
      });
    });

    // ── LIFE PRESERVER (p.8, p.10, p.17) ────────────────────────────────────

    this.onMessage('GIVE_LIFE_PRESERVER', (client, msg: { toPlayerId: string }) => {
      this.withPlayer(client, (p) => {
        if (this.state.pendingLifePreserverDeciderId !== client.sessionId) {
          throw new EngineError('You are not choosing who gets the Life Preserver');
        }
        const toInternal = this.internal.get(msg.toPlayerId);
        if (!toInternal) throw new EngineError('Unknown recipient');
        giveLifePreserver(p, toInternal.engine);

        const toPub = this.state.players.get(msg.toPlayerId);
        if (toPub) toPub.hasLifePreserver = true;
        this.state.pendingLifePreserverDeciderId = '';
        this.broadcast('LIFE_PRESERVER_GIVEN', { fromPlayerId: client.sessionId, toPlayerId: msg.toPlayerId });
        this.note(client.sessionId, `gives the Life Preserver to ${toPub?.name || 'another player'}`);
        this.processAutoPhases();
      });
    });

    // ── MUSTER YOUR COURAGE (p.8, Refresh) — na wyraźne żądanie, pełna
    // interaktywność. Dwa osobne kroki, żadnych bramek `requireMyTurn`
    // (Refresh dotyczy WSZYSTKICH graczy naraz, niezależnie od kolejki tur —
    // to faza PRZED Declaration, kolejka tur jeszcze nie ma znaczenia). ────
    this.onMessage('CHOOSE_DICE_TO_REROLL', (client, msg: { freshIndicesToReroll: number[] }) => {
      this.handleChooseDiceToReroll(client, msg.freshIndicesToReroll ?? []);
    });
    this.onMessage('CHOOSE_ACTIVE_DICE', (client, msg: { activeIndices: number[] }) => {
      this.handleChooseActiveDice(client, msg.activeIndices ?? []);
    });

    // ABANDON SHIP / Lifeboat (p.10) — na wyraźne żądanie ("dodać
    // szalupę"). Znaleziony realny brak: LifeboatState istniało w silniku
    // (poprawnie liczone w scoringu), ale ŻADEN handler go nie używał.
    // WOLNA akcja w sensie tego, że NIE konsumuje "jednej z Twoich akcji
    // na turę" — ale FAKTYCZNIE kończy Twój pobyt na morzu na resztę dnia
    // (p.10: "You can now only take Port actions for the rest of the
    // Day"), więc traktujemy ją analogicznie do zwykłego przybycia do
    // Portu przez DECLARE_INTENT (te same efekty uboczne: reset głębokości,
    // Can of Worms, interaktywny Refresh).
    this.onMessage('ABANDON_SHIP', (client) => {
      this.withPlayer(client, (p, pub) => {
        this.requireMyTurn(client.sessionId);
        this.requireNoPendingDecisions(client.sessionId);
        this.requireRevealedFishResolved(client.sessionId);
        abandonShip(p);
        this.note(client.sessionId, 'abandons ship');
        pub.location = p.location;
        pub.boatDepth = p.boatDepth;
        pub.lifeboatFlipped = p.lifeboatFlipped;
        // ZGŁOSZONY BŁĄD: "w porcie nie liczy się to ile mam kości, jeżeli
        // inni gracze już spasowali i zostaję ostatni to mam tylko dwie
        // tury" — bez tego, `declaredLocation` w dayPhaseMachine.ts
        // pozostawał na porannej deklaracji ('sea'), mimo że gracz jest
        // teraz FAKTYCZNIE w porcie — patrz komentarz przy DECLARE_INTENT
        // w dayPhaseMachine.ts (stan 'action').
        this.actor?.send({ type: 'DECLARE_INTENT', playerId: client.sessionId, location: 'port' });
        const wasAlreadyFlipped = p.canOfWorms.faceUp;
        flipCanOfWormsAtPort(p);
        pub.canOfWormsFaceUp = p.canOfWorms.faceUp;
        this.beginPortArrivalRefresh(client, client.sessionId);
        client.send('PORT_ARRIVAL_INFO', {
          canOfWormsJustFlipped: !wasAlreadyFlipped,
        });
        client.send('ABANDON_SHIP_RESULT', {});
        // p.10: "AT SEA, THERE ARE TWO ACTIONS YOU MAY TAKE: FISH AND
        // ABANDON SHIP" — to JEDNA z dwóch akcji morskich, konsumuje turę
        // (tak jak udane Fish) — kolejny gracz przejmuje kolejkę, a TEN
        // gracz przy swojej NASTĘPNEJ turze będzie już ograniczony do akcji
        // portowych (p.location='port' już ustawione powyżej).
        this.consumeTurn(client.sessionId);
      });
    });

    this.onMessage('PASS_TURN', (client) => {
      this.withPlayer(client, () => {
        this.requireMyTurn(client.sessionId);
        // ZGŁOSZONY BŁĄD: "gracz który był w porcie następnego dnia nie
        // może kliknąć żadnego przycisku w deklaracji" — przyczyna:
        // `pendingRefreshChoice` ustawiane przy przybyciu do Portu
        // (beginPortArrivalRefresh) mogło zostać NIEROZSTRZYGNIĘTE, jeśli
        // gracz wykonywał TYLKO akcje portowe, które (błędnie) nie
        // sprawdzały requireNoPendingDecisions (np. SELL_FISH_BATCH,
        // MOUNT_FISH) — a PASS_TURN, który KOŃCZY dzień, TEŻ tego nie
        // sprawdzał. Nierozstrzygnięty wybór przechodził więc na NASTĘPNY
        // dzień, gdzie DECLARE_INTENT poprawnie (ale MYLĄCO — gracz nie
        // wiedział dlaczego) go blokował. Naprawione u ŹRÓDŁA: nie da się
        // już zakończyć dnia (spasować) z nierozstrzygniętym Refresh.
        this.requireNoPendingDecisions(client.sessionId);
        this.requireRevealedFishResolved(client.sessionId);
        // Patrz komentarz przy grantSkipBonusForPassedPlayersBetween —
        // bonus NIE jest już przyznawany tutaj, natychmiast (skorygowane:
        // "za samo spasowanie nie ma bonusu"), tylko za faktyczne
        // pominięcia w kolejce tur, wykryte PO przejściu.
        this.note(client.sessionId, 'passes');
        const prevActiveId = this.state.activePlayerId;
        this.internal.get(client.sessionId)!.equipOpen = false;
        this.actor!.send({ type: 'PLAYER_PASSED', playerId: client.sessionId });
        this.processAutoPhases();
        this.resetRevealLimitForActivePlayer();
        this.grantSkipBonusForPassedPlayersBetween(prevActiveId, this.state.activePlayerId);
        this.applyPlugAtTurnStart();
      });
    });

    this.onMessage('RESOLVE_PASS_BONUS', (client, msg: { choice: 'dink' | 'discard_regret' }) => {
      this.withPlayer(client, (p, pub) => {
        const internal = this.internal.get(client.sessionId);
        if (!internal?.pendingPassBonusChoice) {
          throw new EngineError('No pending pass bonus');
        }
        internal.pendingPassBonusChoice = false;
        if (msg.choice === 'dink') {
          const card = drawDink(this.dinkPile);
          if (card) p.handDinks.push(card);
          pub.handDinksCount = p.handDinks.length;
          client.send('PASS_BONUS_RESULT', { choice: 'dink', dink: card });
        } else if (msg.choice === 'discard_regret') {
          discardRegret(p.regretHand, this.regretPile, { random: true });
          pub.regretCardCount = p.regretHand.length;
          client.send('PASS_BONUS_RESULT', { choice: 'discard_regret' });
        } else {
          throw new EngineError(`Invalid bonus: ${msg.choice}`);
        }
      });
    });
  }

  onJoin(client: Client, options: { name?: unknown; character?: unknown } = {}) {
    const dieColor = this.pickCharacter(options?.character);
    const engine: PlayerEngineState = createFreshPlayerEngineState(client.sessionId);
    this.internal.set(client.sessionId, { engine });
    this.recordMessages(client);

    const pub = new PlayerPublicState();
    pub.id = client.sessionId;
    pub.dieColor = dieColor;
    pub.name = cleanPlayerName(options?.name) || CHARACTER_NAMES[dieColor];
    pub.canOfWormsFaceUp = engine.canOfWorms.faceUp;
    pub.devVisibleFreshDice.push(...engine.freshDice.map((d) => d.value));
    pub.devVisibleFreshDiceColors.push(...engine.freshDice.map((d) => (d.kind === 'tackle' ? (d.color ?? 'tackle') : 'player')));
    pub.devVisibleFreshDiceAtMax.push(...engine.freshDice.map(isAtMax));
    this.state.players.set(client.sessionId, pub);
    this.publishLobby();

    this.sendYourHand(client, engine);
  }

  /** Ekran startowy czyta stąd, kto już jest w pokoju i które postacie są zajęte. */
  private publishLobby() {
    const players = [...this.state.players.values()].map((p) => ({ name: p.name, character: p.dieColor }));
    void this.setMetadata({ players });
  }

  /** Wybrana postać (kolor), a bez wyboru losowa z wolnych. */
  private pickCharacter(wanted: unknown): DieColor {
    if (typeof wanted !== 'string' || !Object.hasOwn(CHARACTER_NAMES, wanted)) return this.assignPlayerDieColor();
    if ([...this.state.players.values()].some((p) => p.dieColor === wanted)) {
      throw new Error(`${CHARACTER_NAMES[wanted as DieColor]} is already taken. Choose another character.`);
    }
    return wanted as DieColor;
  }

  /** ZGŁOSZONA NOWA MECHANIKA: "każdy gracz ma inny kolor swoich kości,
   *  kolory są losowane na początku gry. Jest 5 kolorów: czerwony,
   *  niebieski, zielony, żółty, turkusowy." Losuje spośród kolorów, których
   *  ŻADEN inny gracz w tym pokoju jeszcze nie ma (rulebook: 1-5 graczy,
   *  więc przy pełnym stole każdy dostaje UNIKALNY kolor). Jeśli
   *  (teoretycznie, > 5 graczy) wszystkie kolory już zajęte, losuje z
   *  całej puli — lepsze niż rzucenie błędu przy dołączeniu do gry. */
  private assignPlayerDieColor(): 'red' | 'blue' | 'green' | 'yellow' | 'turquoise' {
    const allColors: ('red' | 'blue' | 'green' | 'yellow' | 'turquoise')[] = ['red', 'blue', 'green', 'yellow', 'turquoise'];
    const used = new Set<string>();
    this.state.players.forEach((p) => used.add(p.dieColor));
    const available = allColors.filter((c) => !used.has(c));
    const pool = available.length > 0 ? available : allColors;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  /** Przed startem gracz po prostu wychodzi. W trakcie partii jego miejsce
   *  czeka, aż wróci (odświeżona strona, zerwany internet). */
  async onLeave(client: Client) {
    const id = client.sessionId;
    const data = this.internal.get(id);
    const pub = this.state.players.get(id);
    if (!this.actor || !data || !pub) {
      this.internal.delete(id);
      if (pub) {
        this.state.players.delete(id);
        this.publishLobby();
      }
      return;
    }
    pub.connected = false;
    data.awaySince = Date.now();
    try {
      const seat = this.allowReconnection(client, 'manual');
      data.releaseSeat = () => seat.reject(new Error('Seat released'));
      const returned = await seat;
      data.awaySince = undefined;
      data.releaseSeat = undefined;
      pub.connected = true;
      this.recordMessages(returned);
      this.resumePlayer(returned, data);
    } catch {
      // pokój się zamyka, nie ma do czego wracać
    }
  }

  /** Klient gracza, a dla nieobecnego atrapa, która tylko zapisuje wiadomości. */
  private clientOf(id: string): Client | undefined {
    const client = this.clients.find((c) => c.sessionId === id);
    if (client) return client;
    const data = this.internal.get(id);
    if (!data) return undefined;
    return { sessionId: id, send: (type: string, msg: unknown) => this.recordMessage(data, type, msg) } as unknown as Client;
  }

  private recordMessage(data: InternalPlayer, type: string, msg: unknown) {
    if (type === 'YOUR_HAND' || type === 'ERROR' || type === 'KNOWN_TOPS') return;
    this.rememberPeek(data, type, msg as any);
    (data.sent ??= []).push([type, structuredClone(msg)]);
  }

  private rememberPeek(data: InternalPlayer, type: string, msg: any) {
    const shown = PEEK_RESULTS.has(type) ? [msg?.fish].flat() : [];
    for (const fish of [...shown, ...(msg?.peekedFish ?? [])]) if (fish) (data.seenFish ??= new Set()).add(fish.id);
  }

  /** Każdy dostaje prywatnie nazwy kart od wierzchu Shoala w dół, dopóki je widział. */
  private syncKnownTops() {
    // Karta wtasowana z powrotem do Shoala: nikt już nie zna jego kolejności.
    const inShoals = this.shoalStates.map((s) => new Set(s.hidden.map((f) => f.id)));
    this.shoalStates.forEach((s, i) => {
      const before = this.hiddenBefore[i];
      if (before && s.hidden.some((f) => !before.has(f.id))) this.forgetFish(s.hidden.map((f) => f.id));
    });
    this.hiddenBefore = inShoals;
    for (const [id, data] of this.internal) {
      const shoals = this.shoalStates.map((s) => {
        const names: string[] = [];
        for (let i = s.hidden.length - 1; i >= 0 && data.seenFish?.has(s.hidden[i].id); i--) names.push(s.hidden[i].name);
        return names;
      });
      const key = JSON.stringify(shoals);
      if (key === data.knownTopsSent || (!data.knownTopsSent && !shoals.some((n) => n.length))) continue;
      data.knownTopsSent = key;
      this.clientOf(id)?.send('KNOWN_TOPS', { shoals });
    }
  }

  private forgetFish(ids: string[], exceptPlayerId?: string) {
    for (const [id, data] of this.internal) if (id !== exceptPlayerId) ids.forEach((fishId) => data.seenFish?.delete(fishId));
  }

  private recordMessages(client: Client) {
    const send = client.send.bind(client) as (type: string, msg?: unknown) => void;
    (client as any).send = (type: string, msg?: unknown) => {
      const data = this.internal.get(client.sessionId);
      if (data) this.recordMessage(data, type, msg);
      send(type, msg);
    };
  }

  /** Czy klient trzyma u siebie coś, co trzeba by mu odtworzyć po powrocie. */
  private hasOpenDecision(data: InternalPlayer): boolean {
    if (data.regretStealOffered || data.regretDiscardOffered || data.revealedShoalIndexThisTurn !== undefined) return true;
    return Object.entries(data).some(([key, value]) =>
      key.startsWith('pending') && value !== undefined && value !== false && !(Array.isArray(value) && value.length === 0));
  }

  private forgetSettledMessages() {
    for (const data of this.internal.values()) if (!this.hasOpenDecision(data)) data.sent = [];
  }

  private resumePlayer(client: Client, data: InternalPlayer) {
    const replay = this.hasOpenDecision(data) ? [...(data.sent ?? [])] : [];
    data.sent = [];
    client.send('RESUMED', {
      whisperingSkullUsed: data.whisperingSkullUsedThisTurn === true,
      shoalIndex: data.revealedShoalIndexThisTurn ?? data.pendingOpponentChoiceShoalIndex ?? null,
    });
    data.sent = [];
    this.sendYourHand(client, data.engine);
    for (const [type, msg] of replay) client.send(type, msg);
    data.knownTopsSent = undefined;
    this.syncKnownTops();
    if (this.finalScores) client.send('SCORE_RESULT', this.finalScores);
  }

  /** Co sekundę: jeden krok za każdego, kto zniknął na dłużej niż `awayMs`,
   *  żeby reszta stołu nie czekała. Pusty pokój po czasie zwalnia miejsca. */
  private playForAbsent() {
    const absent = [...this.internal].filter(([, d]) => d.awaySince !== undefined);
    if (this.clients.length === 0) {
      const lastSeen = Math.max(...absent.map(([, d]) => d.awaySince!));
      if (this.scoresSent || Date.now() - lastSeen > this.abandonedMs) absent.forEach(([, d]) => d.releaseSeat?.());
      return;
    }
    if (this.scoresSent) return;
    for (const [id, data] of absent) {
      if (Date.now() - data.awaySince! < this.awayMs) continue;
      const phase = this.state.phase;
      let move = pendingAnswer(this, id);
      if (!move && phase === 'declaration' && this.state.declaringPlayerId === id) {
        move = ['DECLARE_INTENT', { location: 'sea' }];
      }
      if (!move && phase.startsWith('action') && this.state.activePlayerId === id) {
        const shoalIndex = this.shoalToResolve(id);
        move = shoalIndex === undefined ? ['PASS_TURN', {}] : ['FISH_ACTION', { shoalIndex, diceIndices: [0], decline: true }];
      }
      if (move) (this as any).onMessageHandlers[move[0]](this.clientOf(id), move[1]);
    }
  }

  // ── Automatyczne fazy (Start/Refresh) ───────────────────────────────────

  private processAutoPhases() {
    if (!this.actor) return;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const snapshot = this.actor.getSnapshot();
      const value = flattenStateValue(snapshot.value);

      if (value === 'start') {
        this.performStartPhaseEffects(snapshot.context.day);
        this.actor.send({ type: 'START_PHASE_DONE' });
        continue;
      }
      if (value === 'refresh') {
        // Dzień stoi, aż wszyscy rzucą kośćmi i zwycięzca rzutu odda Koło Ratunkowe.
        if (this.rolledDay !== snapshot.context.day) {
          this.rolledDay = snapshot.context.day;
          this.declaredThisPhase.clear();
          this.performMusterYourCourage();
        }
        if (this.refreshRollTotals.size < this.internal.size || this.state.pendingLifePreserverDeciderId) break;
        this.actor.send({ type: 'REFRESH_PHASE_DONE' });
        this.syncDeclaringPlayer();
        continue;
      }
      // UWAGA: reset `declaredThisPhase` NIE odbywa się już tutaj — patrz
      // komentarz w handlerze DECLARE_INTENT (GameRoom.ts) przy dokładnie
      // tym samym polu. Ten "leniwy" reset (uruchamiany przy KAŻDYM wejściu
      // do processAutoPhases, nie tylko raz na faktyczne przejście fazy) był
      // ŹRÓDŁEM zgłoszonego błędu: mógł wyczyścić Set PO TYM, jak pierwszy
      // gracz już do niego dodał swój wpis w tej samej turze zdarzeń.
      if (snapshot.status === 'done') {
        this.finishGame();
      }
      break;
    }
  }

  /** START phase (p.8): Red Sky at Morning + Market Fluctuations. */
  /** W fazie deklaracji wybiera pierwszy gracz dnia, potem kolejni zgodnie z ruchem wskazówek zegara. */
  private syncDeclaringPlayer() {
    const { value, context } = this.actor!.getSnapshot();
    const order = [...context.playerOrder.slice(context.firstPlayerIndex), ...context.playerOrder.slice(0, context.firstPlayerIndex)];
    this.state.declaringPlayerId = flattenStateValue(value) === 'declaration'
      ? order.find((id) => !this.declaredThisPhase.has(id)) ?? ''
      : '';
  }

  /** Poranny rzut gracza jest gotowy. Przerzut po przybyciu do Portu się tu nie liczy. */
  private finishDayRoll(playerId: string, engine: PlayerEngineState) {
    if (this.state.phase !== 'refresh') return;
    this.refreshRollTotals.set(playerId, candidateDiceTotal(engine.freshDice));
    const pub = this.state.players.get(playerId);
    if (pub) pub.hasRolled = true;
    this.maybeResolveLifePreserverWinner();
    this.processAutoPhases();
  }

  private performStartPhaseEffects(day: number) {
    const players = [...this.internal.values()].map((v) => v.engine);
    const redSkyResult = performRedSkyAtMorning(day, this.shoalStates, players, this.tackleMarket!, Math.random);
    performMarketFluctuations(this.itemMarket!);

    this.shoalStates.forEach((shoal, i) => {
      const s = this.state.shoals[i];
      if (s) {
        this.syncShoalCount(shoal, s);
        s.revealedFishName = '';
        s.revealedFishSpecialCondition = '';
        s.revealedFishJson = '';
        s.dinkAvailableForRevealed = true;
        s.revealedDifficultyDelta = 0;
      }
    });
    for (const internal of this.internal.values()) {
      const engine = internal.engine;
      const pub = this.state.players.get(engine.id);
      if (pub) pub.canOfWormsFaceUp = engine.canOfWorms.faceUp;
      if (pub) pub.fishbucks = engine.fishbucks;
      // Na wyraźne żądanie: "na początku dnia (oprócz pierwszego) każdy
      // gracz na morzu przesuwa się na głębokość wyżej chyba że był na 1 to
      // tam zostaje" — TYLKO gracze, którzy BYLI na morzu (nie w Porcie —
      // ich łódka i tak jest już na Głębokości 1 od powrotu do Portu,
      // patrz DECLARE_INTENT('port')). `engine.location` w tym momencie
      // (faza 'start', PRZED dzisiejszą deklaracją) wciąż odzwierciedla
      // WCZORAJSZĄ lokalizację — dokładnie to, czego tu potrzeba.
      if (engine.location === 'sea' && engine.boatDepth > 1) {
        engine.boatDepth = (engine.boatDepth - 1) as 1 | 2 | 3;
        if (pub) pub.boatDepth = engine.boatDepth;
      }
      // caughtFishToday resetowane przez performRedSkyAtMorning (dayStart.ts)
      // PRZED tą pętlą — synchronizujemy publiczny odpowiednik od razu.
      if (pub) pub.isFirstCatchToday = engine.caughtFishToday === 0;
      // Nowa mechanika sklepów: limit "1 odwiedziny dziennie" i TYMCZASOWY
      // Rod/Reel ("Pozostają tylko przez ten dzień") resetowane przez
      // performRedSkyAtMorning — synchronizujemy publiczny odpowiednik.
      if (pub) {
        pub.rodShopVisitedToday = false;
        pub.reelShopVisitedToday = false;
        pub.supplyShopVisitedToday = false;
        pub.tackleDiceShopVisitedToday = false;
        pub.ownedRodsCount = engine.ownedRods.length;
        pub.ownedReelsCount = engine.ownedReels.length;
        this.syncPlayerBoardSlots(engine, pub);
      }
      // Siatka bezpieczeństwa: nowy dzień -> resetuj limit "1 REVEAL_FISH na
      // turę" dla WSZYSTKICH graczy, nie tylko nowo-aktywnego (ten drugi
      // przypadek już obsługuje syncSchemaFromActor). Głównie na wypadek,
      // gdyby ten sam gracz jakoś pozostał aktywny przez granicę dnia.
      internal.hasRevealedThisTurn = false;
      internal.revealedShoalIndexThisTurn = undefined;
      if (pub) pub.hasRevealedThisTurn = false;
      if (pub) pub.revealedShoalIndexThisTurn = -1;

      // POPRAWKA: performRedSkyAtMorning może dodać kość do freshDice gracza
      // (dzień czwartek/sobota, p.8) — bez tej synchronizacji klient widziałby
      // NIEZMIENIONĄ pulę kości w schemacie, mimo że serwer realnie dodał
      // nową. Wcześniej syncPlayerDiceSchema był wołany TYLKO dla graczy z
      // pendingEatChoice, więc wszyscy POZOSTALI nie widzieli przyznanej kości
      // od razu (dopiero po jakiejś PÓŹNIEJSZEJ akcji, która akurat by
      // zsynchronizowała pulę).
      if (pub) this.syncPlayerDiceSchema(engine, pub);

      // SIATKA BEZPIECZEŃSTWA: gdyby jakoś (mimo blokad w FISH_ACTION/EAT_FISH)
      // oczekująca decyzja przetrwała do nowego dnia — Red Sky at Morning i
      // tak właśnie odkrył/wyczyścił shoale, więc odniesienie do "podejrzanej
      // karty" traci sens. Rozstrzygamy bezpiecznym domyślnym wyborem zamiast
      // zostawiać gracza w permanentnym zawieszeniu bez możliwości działania.
      if (internal.pendingCanOfWormsPeek) {
        // "Zostaw na wierzchu" — no-op, najbezpieczniejszy domyślny wybór.
        internal.pendingCanOfWormsPeek = undefined;
      }
      if (internal.pendingEatChoice && internal.pendingEatChoice.length > 0) {
        resolveEatFishChoice(internal.pendingEatChoice[0], {
          player: engine,
          otherPlayers: this.otherEngineStates(engine.id),
          regretPile: this.regretPile,
          rng: Math.random,
          location: engine.location,
        });
        internal.pendingEatChoice = undefined;
        if (pub) pub.regretCardCount = engine.regretHand.length;
        if (pub) this.syncPlayerDiceSchema(engine, pub);
      }
      if (internal.pendingCatchFishDiscardChoice && internal.pendingCatchFishDiscardChoice.eligibleFishIds.length > 0) {
        // Bezpieczny domyślny wybór: odrzuć PIERWSZĄ kwalifikującą się rybę
        // (deterministyczne, ta sama zasada co przy pendingEatChoice wyżej).
        resolveCatchFishDiscardChoice(engine, internal.pendingCatchFishDiscardChoice.eligibleFishIds[0]);
        internal.pendingCatchFishDiscardChoice = undefined;
        if (pub) pub.handFishCount = engine.handFish.length;
      }
    }
    this.syncMarketSchema();

    // POPRAWKA: wynik Red Sky at Morning wcześniej był całkowicie odrzucany —
    // z perspektywy klienta wyglądało to, jakby efekty startu dnia w ogóle nie
    // istniały (żadnej widocznej informacji o odrzuconych rybach, Can of Worms,
    // dociągniętych kościach). Teraz rozgłaszamy to wprost.
    this.broadcast('DAY_STARTED', { day, ...redSkyResult });
  }

  /**
   * MUSTER YOUR COURAGE, AGAIN (p.16, krok 1 Make Port) — na wyraźne
   * żądanie: "po przybyciu do portu ... można też wybrać kości do
   * przerzucenia tak jak na początku dnia". TEN SAM dwuetapowy,
   * interaktywny mechanizm co dzienny Refresh (performMusterYourCourage),
   * ale WYŁĄCZNIE dla JEDNEGO gracza (tego, który właśnie zadeklarował
   * 'port') — reużywa tych samych funkcji silnika (rollRefreshCandidates/
   * applyActiveDiceSelection) i tych samych wiadomości/handlerów
   * (REFRESH_CHOICE_PENDING, CHOOSE_DICE_TO_REROLL, CHOOSE_ACTIVE_DICE), bo
   * mechanika jest identyczna — różni się tylko WYZWALACZ (przybycie do
   * Portu, nie start dnia). Celowo NIE dotyka `this.refreshRollTotals`
   * (Life Preserver liczy się wyłącznie z porannego Refresh, p.8).
   */
  private beginPortArrivalRefresh(client: Client, sessionId: string) {
    const internal = this.internal.get(sessionId)!;
    const engine = internal.engine;
    const pub = this.state.players.get(sessionId);
    const maxDice = getMadnessTier(engine.regretHand.length).maxDice;
    const totalDice = engine.freshDice.length + engine.spentDice.length;

    // Ten sam auto-skip co przy dziennym Refresh — jeśli gracz i tak nie ma
    // żadnej realnej decyzji do podjęcia (nic we Fresh do opcjonalnego
    // przerzucenia i wszystko i tak zmieści się w aktywnej puli), pomijamy
    // okienko całkowicie.
    if (totalDice === 0) return;

    internal.pendingRefreshChoice = { stage: 'select_reroll', maxDice };
    client.send('REFRESH_CHOICE_PENDING', {
      stage: 'select_reroll',
      freshDice: engine.freshDice,
      spentDiceCount: engine.spentDice.length,
      maxDice,
      context: 'portArrival',
    });
  }

  /** REFRESH phase (p.8): Muster Your Courage + Throw the Life Preserver. */
  private performMusterYourCourage() {
    this.refreshRollTotals.clear();
    for (const [sessionId, internal] of this.internal) {
      const { engine } = internal;
      const pub = this.state.players.get(sessionId);
      const hasDice = engine.freshDice.length + engine.spentDice.length > 0;
      if (pub) pub.hasRolled = !hasDice;
      if (!hasDice) {
        this.refreshRollTotals.set(sessionId, 0);
        continue;
      }
      // Dzień 1: kości startowe też czekają na pierwszy rzut, żaden wynik nie jest gotowy z góry.
      if (this.rolledDay === 1) {
        engine.spentDice.push(...engine.freshDice.splice(0));
        if (pub) this.syncPlayerDiceSchema(engine, pub);
      }
      const maxDice = getMadnessTier(engine.regretHand.length).maxDice;
      internal.pendingRefreshChoice = { stage: 'select_reroll', maxDice };
      this.clientOf(sessionId)?.send('REFRESH_CHOICE_PENDING', {
        stage: 'select_reroll',
        freshDice: engine.freshDice,
        spentDiceCount: engine.spentDice.length,
        maxDice,
        context: 'dayStart',
      });
    }
    this.maybeResolveLifePreserverWinner();
  }

  /** Gdy WSZYSCY gracze skończyli etap 1 Refresh (mamy ich sumy rzutów —
   *  zarówno tych, którzy przeszli przez interaktywny wybór, jak i tych
   *  auto-rozstrzygniętych po cichu, bo nie mieli żadnego wyboru do
   *  podjęcia), można wyznaczyć zwycięzcę Life Preserver (p.8). Wywoływane z
   *  DWÓCH miejsc: po interaktywnym CHOOSE_DICE_TO_REROLL i na końcu
   *  performMusterYourCourage (na wypadek, gdyby WSZYSCY gracze zostali
   *  auto-rozstrzygnięci, więc interaktywny handler nigdy by się nie odpalił). */
  private maybeResolveLifePreserverWinner() {
    if (this.state.playerOrder.length >= 2 && this.refreshRollTotals.size === this.internal.size) {
      const { playerOrder, firstPlayerIndex } = this.actor!.getSnapshot().context;
      const turnOrderIds = [...playerOrder.slice(firstPlayerIndex), ...playerOrder.slice(0, firstPlayerIndex)];
      const rolls = [...this.refreshRollTotals.entries()].map(([playerId, total]) => ({ playerId, total }));
      const winnerId = determineLifePreserverWinner(rolls, turnOrderIds);
      if (winnerId) {
        // ZGŁOSZONY BŁĄD: "Koło ratunkowe ma być też [tylko] 1 dnia" —
        // jeśli WCZORAJSZY posiadacz nigdy go nie użył I nie jest dzisiejszym
        // zwycięzcą losowania, `giveLifePreserver()` (wywoływane niżej,
        // GIVE_LIFE_PRESERVER) czyści TYLKO zwycięzcę, NIE wczorajszego
        // posiadacza — mogłoby to zostawić DWÓCH graczy jednocześnie z
        // hasLifePreserver=true. Czyścimy WSZYSTKICH na starcie nowego
        // losowania, żeby TYLKO jeden gracz mógł je mieć naraz.
        for (const [sessionId, internal] of this.internal) {
          if (internal.engine.hasLifePreserver) {
            internal.engine.hasLifePreserver = false;
            const stalePub = this.state.players.get(sessionId);
            if (stalePub) stalePub.hasLifePreserver = false;
          }
        }
        this.state.pendingLifePreserverDeciderId = winnerId;
        this.broadcast('LIFE_PRESERVER_ROLLED', { winnerId, rolls });
      }
    }
  }

  private handleChooseDiceToReroll(client: Client, freshIndicesToReroll: number[]) {
    try {
      const data = this.internal.get(client.sessionId);
      if (!data) throw new EngineError('Unknown player');
      const pending = data.pendingRefreshChoice;
      if (!pending || pending.stage !== 'select_reroll') {
        throw new EngineError('You are not choosing dice to reroll');
      }
      const spentCount = data.engine.spentDice.length;
      const candidates = rollRefreshCandidates(data.engine, freshIndicesToReroll, Math.random);

      // Na wyraźne żądanie: jeśli liczba kandydatów NIE przekracza limitu
      // Max Dice, WSZYSTKIE i tak trafią do aktywnej puli — nie ma żadnej
      // realnej decyzji do podjęcia (nie powinno być "opcji niewybrania
      // żadnej kości"). Pomijamy więc etap 2 CAŁKOWICIE: auto-rozstrzygamy
      // po cichu, zamiast pokazywać okienko bez sensownej alternatywy.
      if (candidates.length <= pending.maxDice) {
        applyActiveDiceSelection(data.engine, candidates, candidates.map((_, i) => i), pending.maxDice);
        data.pendingRefreshChoice = undefined;
        const pub = this.state.players.get(client.sessionId);
        if (pub) this.syncPlayerDiceSchema(data.engine, pub);
        const firstSpent = candidates.length - spentCount;
        client.send('REFRESH_CHOICE_RESOLVED', { dice: candidates, rolled: candidates.map((_, i) => i).filter((i) => i >= firstSpent || freshIndicesToReroll.includes(i)) });
        this.finishDayRoll(client.sessionId, data.engine);
        return;
      }

      pending.stage = 'select_active';
      pending.candidates = candidates;
      pending.freshCount = data.engine.freshDice.length;
      pending.rerolledFreshIndices = freshIndicesToReroll;

      client.send('REFRESH_CHOICE_PENDING', {
        stage: 'select_active',
        candidates,
        freshCount: pending.freshCount,
        // POPRAWKA (zgłoszona niejasność): bez tego pola klient etykietował
        // WSZYSTKIE kandydaty z Fresh Pool identycznie ("Twoja"), niezależnie
        // od tego, czy gracz WYBRAŁ je do przerzucenia w etapie 1, czy nie —
        // myląc gracza, gdy wartość jednej z jego "niewybranych" kości i tak
        // wyglądała na inną, niż pamiętał (bo w rzeczywistości TA konkretna
        // BYŁA wybrana, tylko etykieta tego nie pokazywała).
        rerolledFreshIndices: freshIndicesToReroll,
        maxDice: pending.maxDice,
        justRolled: true,
      });
      // ZGŁOSZONY BŁĄD: "pierwszego dnia nie ma muster your courage i
      // rerollowania i wyboru kości, jest tylko koło ratunkowe" —
      // maybeResolveLifePreserverWinner() BYŁO wywoływane TU, PRZEDWCZEŚNIE
      // (zaraz po samym PIERWSZYM etapie, select_reroll), mimo że gracz
      // WCIĄŻ MA DO ROZSTRZYGNIĘCIA drugi etap (select_active, wybór
      // aktywnych kości)! Skoro Life Preserver rozstrzygał się od razu
      // (bo refreshRollTotals.size już = internal.size po samym etapie 1
      // WSZYSTKICH graczy), modal Refresh (etap 2) był NATYCHMIAST
      // przykrywany przez modal Life Preserver — gracz w praktyce NIGDY
      // nie widział etapu 2 (select_active), mimo że dane WCIĄŻ czekały.
      // Przeniesione do handleChooseActiveDice (KONIEC pełnego flow tego
      // gracza) — patrz tam.
    } catch (err) {
      if (err instanceof EngineError) return this.sendError(client, err.message);
      // eslint-disable-next-line no-console
      console.error('[GameRoom] Nieoczekiwany błąd w CHOOSE_DICE_TO_REROLL:', err);
      return this.sendError(client, `Server error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Etap 2 (p.8): gracz wybrał, które kości z puli kandydatów umieścić w
   *  aktywnej puli Fresh (do limitu Max Dice) — reszta idzie do Spent Pool.
   *  Dopiero TERAZ faktyczne pule gracza się zmieniają. */
  private handleChooseActiveDice(client: Client, activeIndices: number[]) {
    try {
      const data = this.internal.get(client.sessionId);
      if (!data) throw new EngineError('Unknown player');
      const pending = data.pendingRefreshChoice;
      if (!pending || pending.stage !== 'select_active' || !pending.candidates) {
        throw new EngineError('You are not choosing active dice');
      }
      applyActiveDiceSelection(data.engine, pending.candidates, activeIndices, pending.maxDice);
      data.pendingRefreshChoice = undefined;

      const pub = this.state.players.get(client.sessionId);
      if (pub) this.syncPlayerDiceSchema(data.engine, pub);
      client.send('REFRESH_CHOICE_RESOLVED', {});
      // ZGŁOSZONY BŁĄD (skorygowane): patrz komentarz w handleChooseDiceToReroll
      // — TU, PO zakończeniu CAŁEGO flow (oba etapy) tego gracza, jest
      // właściwe miejsce sprawdzić, czy WSZYSCY gracze już skończyli (a
      // nie zaraz po samym pierwszym etapie).
      this.finishDayRoll(client.sessionId, data.engine);
    } catch (err) {
      if (err instanceof EngineError) return this.sendError(client, err.message);
      // eslint-disable-next-line no-console
      console.error('[GameRoom] Nieoczekiwany błąd w CHOOSE_ACTIVE_DICE:', err);
      return this.sendError(client, `Server error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Odkrycie ryby i jej zdolność reveal. `ignoreReveal` to odpowiedź gracza
   *  z Rod of the Dead dla ryby odkrytej chwilę wcześniej. */
  private performReveal(client: Client, p: PlayerEngineState, pub: PlayerPublicState, shoalIndex: number, wasFreshRevealAttempt: boolean, ignoreReveal?: boolean, skipRodPeek?: boolean) {
    const shoal = this.shoalStates[shoalIndex];
    const internal = this.internal.get(client.sessionId)!;
    const outcome = revealFish({
      shoal,
      player: p,
      otherPlayers: this.otherEngineStates(client.sessionId),
      regretPile: this.regretPile,
      rng: Math.random,
      location: p.location,
      supplyDeck: this.itemMarket?.supplyDeck,
      // ZGŁOSZONA NOWA MECHANIKA: The Mollusk (REVEAL_CARDS(THIS_COLUMN)).
      allShoals: this.shoalStates,
      shoalIndex,
      ignoreReveal,
      skipRodPeek,
      onTableMount: (fish) => { this.state.plugFishJson = JSON.stringify(fish); },
    });
    // DRAW_SUPPLIES (Tidal Trafficker i podobne) mogło właśnie zmniejszyć
    // talię Supply I zwiększyć ekwipunek gracza — zsynchronizuj oba.
    if (this.itemMarket) this.state.supplyDeckSize = this.itemMarket.supplyDeck.length;
    pub.ownedSuppliesCount = p.ownedSupplies.length;

    if (wasFreshRevealAttempt) {
      // Świeże odkrycie faktycznie się odbyło (niezależnie od tego, czy
      // zaraz zostało w pełni rozstrzygnięte przez CATCH(SELF)/given_away/
      // self_discarded — limit dotyczy AKTU odkrycia, nie jego wyniku).
      internal.hasRevealedThisTurn = true;
      pub.hasRevealedThisTurn = true;
      internal.revealedShoalIndexThisTurn = shoalIndex;
      pub.revealedShoalIndexThisTurn = shoalIndex;
    }

    if (outcome.outcome === 'pending_reveal_shoal_reorder_choice') {
      internal.pendingShoalReorderChoice = { count: outcome.count, shoalIndex, peekedFish: outcome.peekedFish, isRodPeek: true };
    }
    if (outcome.outcome === 'pending_ignore_reveal_choice') {
      internal.pendingIgnoreRevealShoalIndex = shoalIndex;
    }
    if (outcome.outcome === 'pending_opponent_choice') {
      // Man O' War — blokujemy WSZYSTKIE inne akcje tego gracza (ten sam
      // wzorzec co Can of Worms peek/eat choice/shark discard), dopóki
      // nie wybierze, komu dać rybę.
      internal.pendingOpponentChoiceShoalIndex = shoalIndex;
    }
    if (outcome.outcome === 'pending_reveal_fresh_dice_reroll_choice') {
      // Lionfish i podobne — gracz musi wskazać, KTÓRĄ aktywną kość
      // przerzucić, zanim może zrobić cokolwiek innego (ten sam wzorzec
      // co pozostałe pending-decisions).
      internal.pendingFreshDiceRerollChoice = { remaining: outcome.count, remainingEffects: outcome.remainingEffects };
    }
    // ZGŁOSZONA NOWA MECHANIKA: analogicznie do pending_reveal_fresh_
    // dice_reroll_choice wyżej, ale dla INCREMENT_DICE (obecnie żadna
    // karta onReveal BEZ ALL_PLAYERS nie ma tego wzorca — zostawione
    // dla przyszłych kart).
    if (outcome.outcome === 'pending_reveal_increment_dice_choice') {
      internal.pendingIncrementDiceChoice = { remaining: outcome.count, remainingEffects: outcome.remainingEffects, consumesTurnOnResolve: false };
    }
    if (outcome.outcome === 'pending_reveal_item_discard_choice') {
      // Whale of Rocabarraigh (onReveal, DISCARD_ITEM(1) bezpośrednio)
      // — dotyczy TYLKO odkrywającego, ten sam mechanizm co Stoor Worm.
      internal.pendingItemDiscardChoice = { items: outcome.eligibleItems, consumesTurnOnResolve: false };
    }
    if (outcome.outcome === 'pending_reveal_multi_fish_choice') {
      // ZGŁOSZONY BŁĄD: Great White Shark — KAŻDY dotknięty gracz
      // (nie tylko odkrywający) dostaje WŁASNE, niezależne okienko
      // wyboru małej ryby do odrzucenia. Reużywamy DOKŁADNIE tego
      // samego mechanizmu co onCatch rekinów (pendingCatchFishDiscardChoice
      // + RESOLVE_CATCH_FISH_DISCARD_CHOICE), tylko ustawionego dla
      // WIELU graczy naraz zamiast jednego.
      for (const [affectedPlayerId, eligibleFishIds] of Object.entries(outcome.perPlayer)) {
        const affectedInternal = this.internal.get(affectedPlayerId);
        if (affectedInternal && eligibleFishIds.length === 1) {
          // Jedyna mała ryba: nie ma czego wybierać.
          const eaten = resolveCatchFishDiscardChoice(affectedInternal.engine, eligibleFishIds[0]);
          delete outcome.perPlayer[affectedPlayerId];
          const affectedPub = this.state.players.get(affectedPlayerId);
          if (affectedPub) affectedPub.handFishCount = affectedInternal.engine.handFish.length;
          const owner = this.clientOf(affectedPlayerId);
          if (owner) this.sendYourHand(owner, affectedInternal.engine);
          owner?.send('FISH_EATEN', { eatenFish: eaten, fish: outcome.fish });
          continue;
        }
        if (affectedInternal) affectedInternal.pendingCatchFishDiscardChoice = { eligibleFishIds, consumesTurnOnResolve: false };
        const affectedClient = this.clientOf(affectedPlayerId);
        affectedClient?.send('PENDING_FISH_DISCARD_CHOICE', { eligibleFishIds, causedByFishName: outcome.fish.name });
      }
    }
    // ZGŁOSZONA NOWA MECHANIKA: Whale of Rocabarraigh (onReveal,
    // ALL_PLAYERS(DISCARD_ITEM) -> DISCARD_SELF -> GIVE_ACTION) —
    // "self_discarded" JUŻ się wykonało (ryba znika, extra akcja
    // przyznana), ale KAŻDY dotknięty gracz (nie tylko odkrywający)
    // MA JESZCZE oczekujący wybór przedmiotu do odrzucenia.
    if (outcome.outcome === 'self_discarded' && (outcome as { pendingItemDiscardPerPlayer?: Record<string, { id: string; category: 'rod' | 'reel' | 'supply' }[]> }).pendingItemDiscardPerPlayer) {
      const perPlayer = (outcome as { pendingItemDiscardPerPlayer: Record<string, { id: string; category: 'rod' | 'reel' | 'supply' }[]> }).pendingItemDiscardPerPlayer;
      for (const [affectedPlayerId, eligibleItems] of Object.entries(perPlayer)) {
        const affectedInternal = this.internal.get(affectedPlayerId);
        if (affectedInternal) affectedInternal.pendingItemDiscardChoice = { items: eligibleItems, consumesTurnOnResolve: false };
        const affectedClient = this.clientOf(affectedPlayerId);
        affectedClient?.send('PENDING_ITEM_DISCARD_CHOICE', { eligibleItems });
      }
    }
    // ZGŁOSZONA NOWA MECHANIKA: Humpback Whale (onReveal, ALL_PLAYERS
    // (INCREMENT_DICE(1)+DISCARD_REGRET(2)) -> DISCARD_SELF -> GIVE_
    // ACTION) — "self_discarded" JUŻ się wykonało (ryba znika, extra
    // akcja przyznana odkrywającemu), ale KAŻDY dotknięty gracz na
    // morzu ma JESZCZE oczekujący wybór, KTÓRĄ swoją aktywną kość
    // zwiększyć — DOPIERO PO jego rozstrzygnięciu DISCARD_REGRET(2)
    // wykona się DLA NIEGO (remainingEffects, patrz handler
    // RESOLVE_INCREMENT_DICE_CHOICE).
    if (outcome.outcome === 'self_discarded' && outcome.pendingIncrementDicePerPlayer) {
      for (const [affectedPlayerId, choice] of Object.entries(outcome.pendingIncrementDicePerPlayer)) {
        const affectedInternal = this.internal.get(affectedPlayerId);
        if (affectedInternal) affectedInternal.pendingIncrementDiceChoice = { remaining: choice.count, remainingEffects: choice.remainingEffects, consumesTurnOnResolve: false };
        const affectedClient = this.clientOf(affectedPlayerId);
        affectedClient?.send('PENDING_INCREMENT_DICE_CHOICE', { count: choice.count, causedByFish: outcome.fish });
      }
    }
    if (outcome.outcome === 'pending_reveal_siren_choice') {
      // ZGŁOSZONA NOWA MECHANIKA: Siren — KAŻDY kwalifikujący się
      // gracz (na morzu, nie na Głębokości 2) dostaje WŁASNE,
      // niezależne okienko wyboru accept/decline (dobierz Regret +
      // zejdź na Głębokość 2, ALBO zignoruj).
      for (const eligibleId of outcome.eligiblePlayerIds) {
        const affectedInternal = this.internal.get(eligibleId);
        if (affectedInternal) affectedInternal.pendingSirenChoice = true;
        const affectedClient = this.clientOf(eligibleId);
        affectedClient?.send('PENDING_SIREN_CHOICE', {});
      }
    }

    this.applyFishingOutcomeSideEffects(client, p, pub, shoal, shoalIndex, outcome);
    client.send('REVEAL_FISH_RESULT', outcome);

    // ZGŁOSZONA NOWA MECHANIKA: "kiedy Humpback Whale wyskakuje chcę
    // żeby jego karta była na splashscreenie... widzą to wszyscy
    // gracze" + "kiedy ryba łapie się automatycznie inni mają mieć
    // przez chwilę splashscreen że ten gracz złapał, nie że tylko on
    // to widzi" — DOTYCHCZAS odkrywający dostawał WŁASNY splash
    // (showPeekFishSplash), ale POZOSTALI gracze nie dostawali NIC —
    // widzieli TYLKO odkrytą kartę na planszy (bez wyjaśnienia, co
    // się właśnie stało). Broadcast do WSZYSTKICH INNYCH graczy przy
    // 'caught' (auto-catch: Parasitic Larvae, Amulet of Agartha, Iron
    // Coffin, Orca, Eversquid) i 'self_discarded' (Humpback Whale,
    // Whale of Rocabarraigh — DISCARD_SELF z efektem onReveal) —
    // 'revealed'/'dink'/inne pending statusy NIE kwalifikują się (nic
    // jeszcze się "nie wydarzyło" ostatecznie, poza samym odkryciem,
    // które i tak jest widoczne na planszy).
    if (outcome.outcome === 'caught' || outcome.outcome === 'self_discarded') {
      for (const other of this.clients) {
        if (other.sessionId === client.sessionId) continue;
        other.send('OTHER_PLAYER_AUTO_FISH_EVENT', {
          byPlayerId: client.sessionId,
          fish: outcome.fish,
          kind: outcome.outcome,
        });
      }
    }

    // POPRAWKA: brakowało obsługi Overfishing (p.10: "If you ever catch
    // the last Fish in a Shoal, immediately draw one Regret card") dla
    // ryb złowionych PRZEZ SAM REVEAL (CATCH(SELF) — Parasitic Larvae) —
    // FISH_ACTION już to obsługiwał, ale ten drugi, równoległy sposób
    // złowienia ryby o tym zapominał.
    if (outcome.overfishing) {
      drawRegretsForPlayer(this.regretPile, p, 1);
      pub.regretCardCount = p.regretHand.length;
      client.send('OVERFISHING_REGRET_DRAWN', {});
    }

    // Na Twoją prośbę: jeśli SAM REVEAL już w pełni rozstrzygnął los ryby —
    // CATCH(SELF) (Parasitic Larvae, ryba trafia do ręki BEZ kroku PAY),
    // self_discarded (Tidal Trafficker i podobne — ryba w ogóle nie jest
    // "łowna", sama się odrzuca po zdolności onReveal) albo given_away
    // (Misery Stalker przy remisie/solo Man O' War) — to KOŃCZY turę,
    // dokładnie tak samo jakby to był normalny, udany FISH_ACTION. W
    // ŻADNYM z tych trzech przypadków nie ma już nic do zrobienia w tej
    // turze (nie da się ani złowić, ani zapłacić za coś, czego już nie
    // ma w Shoalu) — zamiast czekać na jawny PASS_TURN, po prostu kończymy
    // turę automatycznie. NIE dotyczy to pending_catch_choice/
    // pending_catch_fish_discard_choice/pending_opponent_choice/
    // pending_peek_choice/pending_reveal_choice (wszystkie wymagają
    // jeszcze decyzji gracza, zanim cokolwiek się skończy) — tam turę
    // konsumuje dopiero faktyczne rozstrzygnięcie, z tego samego powodu
    // co w FISH_ACTION (patrz komentarz tam).
    // ZGŁOSZONY WYJĄTEK: Humpback Whale/Whale of Rocabarraigh (onReveal,
    // Depth II/III) — DISCARD_SELF (self_discarded) + GIVE_ACTION(1,
    // ACTIVE_PLAYER) w TEJ SAMEJ sekwencji — ryba znika, ALE gracz
    // dostaje dodatkową akcję zamiast utraty tury. `grantedExtraAction`
    // (patrz executeEffect.ts:GIVE_ACTION, fishing.ts) odróżnia TEN
    // przypadek od zwykłego self_discarded (np. Tidal Trafficker).
    if (outcome.outcome === 'self_discarded' && (outcome as { grantedExtraAction?: boolean }).grantedExtraAction) {
      // Tura NIE jest konsumowana — ALE limit "1 odkrycie/turę" MUSI się
      // mimo to zresetować DLA TEGO GRACZA, inaczej "dodatkowa akcja"
      // byłaby bezużyteczna dla ponownego REVEAL_FISH (limit normalnie
      // resetuje się dopiero przy zmianie aktywnego gracza, co tu
      // świadomie NIE następuje).
      internal.hasRevealedThisTurn = false;
      internal.revealedShoalIndexThisTurn = undefined;
      pub.hasRevealedThisTurn = false;
      pub.revealedShoalIndexThisTurn = -1;
    } else if (outcome.outcome === 'caught' || outcome.outcome === 'self_discarded' || outcome.outcome === 'given_away') {
      this.consumeTurn(client.sessionId);
    }
  }

  private finishGame() {
    if (this.scoresSent) return;
    this.scoresSent = true;
    // Nierozstrzygnięte zaległe Regrety: losowo, żeby wynik był kompletny.
    for (const [id, data] of this.internal) {
      while (data.engine.owedRegrets) {
        const others = this.regretStealTargets(id);
        if (others.length === 0) { data.engine.owedRegrets = 0; break; }
        const from = others[Math.floor(Math.random() * others.length)];
        takeOwedRegret(data.engine, this.internal.get(from)!.engine, Math.random);
      }
      data.regretStealOffered = undefined;
      // Niewybrane do odrzucenia: najwyższe wartości, bo tylko one szkodzą w punktacji.
      const engine = data.engine;
      if (regretsToChoose(engine)) {
        const byValue = engine.regretHand.map((_, i) => i).sort((a, b) => engine.regretHand[b].value - engine.regretHand[a].value);
        discardChosenRegrets(engine, this.regretPile, byValue.slice(0, regretsToChoose(engine)));
      }
      if (data.regretDiscardOffered) this.clientOf(id)?.send('REGRET_DISCARD_PENDING', { count: 0 });
      data.regretDiscardOffered = undefined;
    }
    const players = [...this.internal.values()].map((v) => v.engine);
    const regretHiddenValues: Record<string, number[]> = {};
    for (const engine of players) {
      regretHiddenValues[engine.id] = engine.regretHand.map((c) => c.value);
      const pub = this.state.players.get(engine.id);
      if (pub) pub.regretCardCount = engine.regretHand.length;
    }
    this.finalScores = scoreGame(players, regretHiddenValues);
    this.broadcast('SCORE_RESULT', this.finalScores);
  }

  /** Pusta plansza (zakryte i odkryte karty) kończy grę natychmiast. */
  private endGameIfSeaEmpty() {
    if (!this.actor || this.scoresSent || this.shoalStates.length === 0) return;
    if (this.shoalStates.some((s) => s.hidden.length > 0 || s.revealed)) return;
    this.actor.send({ type: 'SEA_EMPTY' });
    this.finishGame();
  }

  private regretStealTargets(playerId: string): string[] {
    return [...this.internal].filter(([id, v]) => id !== playerId && v.engine.regretHand.length > 0).map(([id]) => id);
  }

  private syncAfterRegretSteal(...ids: string[]) {
    for (const [id, data] of this.internal) {
      const pub = this.state.players.get(id);
      if (pub) pub.regretCardCount = data.engine.regretHand.length;
      const client = this.clientOf(id);
      if (ids.includes(id) && client) this.sendYourHand(client, data.engine);
    }
  }

  /** Pusta talia Regret: brakującą kartę bierze się losowo od innego gracza.
   *  Jeden możliwy gracz -> od razu, kilku -> wybiera ten, kto jest winien. */
  private settleOwedRegrets() {
    if (this.scoresSent) return;
    for (const [id, data] of this.internal) {
      while (data.engine.owedRegrets) {
        const targets = this.regretStealTargets(id);
        if (targets.length === 0) { data.engine.owedRegrets = 0; break; }
        if (targets.length > 1) {
          const offer = `${data.engine.owedRegrets}:${targets.join()}`;
          if (data.regretStealOffered !== offer) {
            data.regretStealOffered = offer;
            this.clientOf(id)?.send('REGRET_STEAL_PENDING', { count: data.engine.owedRegrets, playerIds: targets });
          }
          break;
        }
        takeOwedRegret(data.engine, this.internal.get(targets[0])!.engine, Math.random);
        this.syncAfterRegretSteal(id, targets[0]);
      }
      if (!data.engine.owedRegrets && data.regretStealOffered) {
        data.regretStealOffered = undefined;
        this.clientOf(id)?.send('REGRET_STEAL_PENDING', { count: 0, playerIds: [] });
      }
      const toDiscard = regretsToChoose(data.engine);
      if (toDiscard !== (data.regretDiscardOffered ?? 0)) {
        data.regretDiscardOffered = toDiscard || undefined;
        this.syncAfterRegretSteal(id);
        this.clientOf(id)?.send('REGRET_DISCARD_PENDING', { count: toDiscard });
      }
      if (!toDiscard) data.engine.regretsToDiscard = 0;
    }
  }

  /** Zaczyna wybór kości do odświeżenia. Bez żadnej kości nie ma czego wybrać,
   *  więc od razu wykonuje resztę efektu. Zwraca liczbę wyborów. */
  private beginRefreshDice(playerId: string, p: PlayerEngineState, pub: PlayerPublicState, count: number, effects?: EffectNode[]): number {
    if (p.freshDice.length + p.spentDice.length === 0) {
      this.runEffectsAfterRefresh(playerId, p, pub, effects);
      return 0;
    }
    this.internal.get(playerId)!.pendingRefreshDiceChoice = { remaining: count, remainingEffects: effects };
    return count;
  }

  private runEffectsAfterRefresh(playerId: string, p: PlayerEngineState, pub: PlayerPublicState, effects?: EffectNode[]) {
    for (const effect of effects ?? []) {
      executeEffect(effect, {
        player: p,
        otherPlayers: this.otherEngineStates(playerId),
        regretPile: this.regretPile,
        rng: Math.random,
        location: p.location,
      });
    }
    pub.regretCardCount = p.regretHand.length;
  }

  private syncSchemaFromActor(context: DayPhaseContext, value: unknown) {
    const newActivePlayerId = context.activePlayerId ?? '';
    if (newActivePlayerId && newActivePlayerId !== this.state.activePlayerId) {
      // Zaczyna się CZYJAŚ nowa tura -> resetuj jego limit "1 REVEAL_FISH na
      // turę" (nowa reguła). Sprawdzamy zmianę PRZED nadpisaniem poniżej,
      // inaczej porównanie zawsze wypadłoby "bez zmian" (stara wartość byłaby
      // już nadpisana nową).
      const internal = this.internal.get(newActivePlayerId);
      const pub = this.state.players.get(newActivePlayerId);
      if (internal) internal.hasRevealedThisTurn = false;
      if (internal) internal.revealedShoalIndexThisTurn = undefined;
      if (pub) pub.hasRevealedThisTurn = false;
      if (pub) pub.revealedShoalIndexThisTurn = -1;
    }
    this.state.phase = flattenStateValue(value);
    this.state.day = context.day;
    this.state.activePlayerId = newActivePlayerId;
    this.state.firstPlayerId = context.playerOrder[context.firstPlayerIndex] ?? '';
    this.state.lastToPassPlayerId = context.lastToPass?.playerId ?? '';
    this.state.lastToPassRemainingTurns = context.lastToPass?.remainingTurns ?? 0;
  }

  /**
   * Na wyraźne żądanie ("przygotuj UI shoala pod wczytanie obrazka rewersu
   * karty - różne obrazki dla każdej głębokości i w zależności od tego czy
   * na wierzchu jest ryba large, middling czy small"): synchronizuje
   * WSPÓLNIE `remainingCount` i `topCardSize` — jeden helper, żeby uniknąć
   * duplikowania (i przypadkowego rozjechania) tej samej logiki w 5 różnych
   * miejscach synchronizacji stanu Shoala.
   */
  private syncShoalCount(shoal: ShoalState, pub: ShoalPublicState) {
    pub.remainingCount = shoal.hidden.length + (shoal.revealed ? 1 : 0);
    const top = shoal.hidden[shoal.hidden.length - 1];
    pub.topCardSize = top?.size ?? '';
  }

  private syncPlayerDiceSchema(engine: PlayerEngineState, pub: PlayerPublicState) {
    // ZGŁOSZONY BŁĄD: "Amulet of Agartha ma nie dawać kości gracza tylko
    // kość omenu!" — backend POPRAWNIE tworzy Omen Die (createOmenDie,
    // kind:'player', color:'omen'), ale ta funkcja synchronizacji sprawdzała
    // TYLKO `kind === 'tackle'`, żeby zachować kolor — dla WSZYSTKICH
    // innych kości (w tym Omen, której kind to 'player', NIE 'tackle')
    // ZAWSZE zwracała literalnie 'player', całkowicie ignorując
    // `d.color === 'omen'`. Klient nigdy nie widział koloru 'omen', więc
    // wizualizacja SVG (applyDieVisual, sprawdza `color === 'omen'`) nigdy
    // się nie uruchamiała — kość wyglądała jak zwykła kość gracza.
    const diceColor = (d: EngineDie) => (d.color ?? (d.kind === 'tackle' ? 'tackle' : 'player'));
    pub.devVisibleFreshDice.clear();
    pub.devVisibleFreshDice.push(...engine.freshDice.map((d) => d.value));
    pub.devVisibleFreshDiceColors.clear();
    pub.devVisibleFreshDiceColors.push(...engine.freshDice.map(diceColor));
    pub.devVisibleFreshDiceAtMax.clear();
    pub.devVisibleFreshDiceAtMax.push(...engine.freshDice.map(isAtMax));
    pub.devVisibleSpentDice.clear();
    pub.devVisibleSpentDice.push(...engine.spentDice.map((d) => d.value));
    pub.devVisibleSpentDiceColors.clear();
    pub.devVisibleSpentDiceColors.push(...engine.spentDice.map(diceColor));
  }

  private syncMarketSchema() {
    if (!this.itemMarket || !this.tackleMarket) return;
    this.state.rodDeckSize = this.itemMarket.rodDeck.length;
    this.state.reelDeckSize = this.itemMarket.reelDeck.length;
    this.state.supplyDeckSize = this.itemMarket.supplyDeck.length;
    this.state.tackleDiceBagSize = this.tackleMarket.bag.length;
  }

  private requireCanEquip(playerId: string) {
    const phase = flattenStateValue(this.actor!.getSnapshot().value);
    if (phase.startsWith('action') && this.state.activePlayerId === playerId && this.internal.get(playerId)?.equipOpen) return;
    throw new EngineError('Rods and reels can be equipped only at sea, before your first action of the day');
  }

  /** Jawny opis ruchu dla wszystkich graczy (panel "What happened"). */
  private note(playerId: string, text: string) {
    this.broadcast('ACTIVITY', { playerId, text });
  }

  private consumeTurn(playerId: string) {
    const acting = this.internal.get(playerId);
    if (acting) acting.equipOpen = false;
    // ZGŁOSZONE SKORYGOWANIE: "za samo spasowanie nie ma bonusu, tylko
    // kiedy po spasowaniu jest kolejka tego gracza ale już spasował" —
    // bonus NIE jest już przyznawany w momencie PASS_TURN (patrz handler
    // niżej), tylko WŁAŚNIE TU: za każdym razem, gdy kolejność tur
    // "wpadłaby" na już spasowanego gracza i musi go pominąć. Zbieramy
    // aktywnego gracza PRZED przejściem, żeby po przejściu wiedzieć,
    // KOGO faktycznie pominięto po drodze.
    const prevActiveId = this.state.activePlayerId;
    this.actor!.send({ type: 'PLAYER_ACTED', playerId });
    this.processAutoPhases();
    this.resetRevealLimitForActivePlayer();
    this.grantSkipBonusForPassedPlayersBetween(prevActiveId, this.state.activePlayerId);
    this.applyPlugAtTurnStart();
  }

  /** ZGŁOSZONE SKORYGOWANIE (poprzednia wersja przyznawała bonus od razu
   *  przy PASS_TURN — źle, "za samo spasowanie nie ma bonusu"): bonus
   *  (dobierz Dinka LUB odrzuć losową kartę Regret) należy się TYLKO za
   *  KAŻDE faktyczne pominięcie już spasowanego gracza w kolejce tur —
   *  czyli za każdym razem, gdy `nextActivePlayer` (turnOrder.ts) musiałby
   *  "przejść przez" tego gracza, bo formalnie wciąż jest w playerOrder,
   *  ale już spasował. Może się to zdarzyć WIELOKROTNIE w ciągu dnia
   *  (kolejka może "okrążyć" stół kilka razy, zanim wszyscy spasują) —
   *  każde okrążenie to OSOBNY bonus, nagradzający czekanie, aż inni
   *  skończą. Wywoływane po KAŻDYM zdarzeniu przesuwającym activePlayerId
   *  (PLAYER_ACTED przez consumeTurn, PLAYER_PASSED przez handler
   *  PASS_TURN). */
  private grantSkipBonusForPassedPlayersBetween(prevActiveId: string | null | undefined, newActiveId: string | null | undefined) {
    if (!this.actor || !prevActiveId || !newActiveId || prevActiveId === newActiveId) return;
    const { playerOrder, passedPlayers } = this.actor.getSnapshot().context;
    const startIdx = playerOrder.indexOf(prevActiveId);
    const endIdx = playerOrder.indexOf(newActiveId);
    if (startIdx === -1 || endIdx === -1) return;
    // Idziemy OD prevActiveId (WYŁĄCZNIE — on sam nie dostaje bonusu za
    // swoje WŁASNE przejście) DO newActiveId (WYŁĄCZNIE — on jest tym, KTO
    // teraz gra, nie kimś pominiętym), okrężnie po playerOrder.
    for (let i = (startIdx + 1) % playerOrder.length; i !== endIdx; i = (i + 1) % playerOrder.length) {
      const skippedId = playerOrder[i];
      if (!passedPlayers.has(skippedId)) continue; // zabezpieczenie — teoretycznie nie powinno się zdarzyć
      const internal = this.internal.get(skippedId);
      const client = this.clientOf(skippedId);
      if (internal) internal.pendingPassBonusChoice = true;
      client?.send('PASS_BONUS_CHOICE_PENDING', {});
    }
  }

  /** The Plug: na początku tury odrzuca kartę z pierwszego niepustego Shoala.
   *  Wołane raz na turę. */
  private applyPlugAtTurnStart() {
    if (!this.state.plugFishJson || !this.actor) return;
    if (!flattenStateValue(this.actor.getSnapshot().value).startsWith('action')) return;
    const discarded = discardTopLeftmostFish(this.shoalStates);
    if (!discarded) return;
    const shoal = this.shoalStates[discarded.shoalIndex];
    const pub = this.state.shoals[discarded.shoalIndex];
    if (pub) {
      this.syncShoalCount(shoal, pub);
      pub.revealedFishName = '';
      pub.revealedFishSpecialCondition = '';
      pub.revealedFishJson = '';
      pub.dinkAvailableForRevealed = true;
      pub.revealedDifficultyDelta = 0;
    }
    this.broadcast('PLUG_DISCARDED_FISH', discarded);
  }

  /* Gracz bez świeżych kości NIE jest pasowany automatycznie: w swojej turze może
   * jeszcze zjeść rybę albo użyć Dinka/Supply i odzyskać kości (s. 9-10). */

  /** Resetuje limit "1 REVEAL_FISH na turę" dla TERAZ aktywnego gracza —
   *  wywoływane po KAŻDEJ konsumpcji tury (consumeTurn) i po PASS_TURN.
   *
   *  UWAGA (błąd znaleziony w praktyce): pierwsza wersja resetowała limit
   *  TYLKO gdy `activePlayerId` w schemacie ZMIENIA WARTOŚĆ (w
   *  syncSchemaFromActor) — to działa w rozgrywce wieloosobowej, ale W GRZE
   *  SOLO `activePlayerId` NIGDY nie zmienia wartości między turami (to
   *  zawsze ten sam, jedyny gracz w kolejce — nextActivePlayer() zwraca go
   *  ponownie). Efekt: w solo limit resetowałby się raz DZIENNIE, nie raz
   *  NA TURĘ. Wywołanie tej metody bezwarunkowo po KAŻDEJ konsumpcji tury
   *  (niezależnie od tego, czy identyfikator faktycznie się zmienił)
   *  poprawnie obsługuje oba przypadki. */
  private resetRevealLimitForActivePlayer() {
    const activeId = this.state.activePlayerId;
    if (!activeId) return;
    const internal = this.internal.get(activeId);
    const pub = this.state.players.get(activeId);
    if (internal) internal.hasRevealedThisTurn = false;
    if (internal) internal.revealedShoalIndexThisTurn = undefined;
    if (internal) internal.whisperingSkullUsedThisTurn = false;
    if (pub) pub.hasRevealedThisTurn = false;
    if (pub) pub.revealedShoalIndexThisTurn = -1;
  }

  private requireActor() {
    if (!this.actor) throw new EngineError('The game has not started yet');
  }

  private requireMarket() {
    if (!this.itemMarket || !this.tackleMarket) throw new EngineError('The shops are not ready yet');
  }

  private requirePort(player: PlayerEngineState) {
    if (player.location !== 'port') throw new EngineError('You can do this only in Port');
  }

  private requireSea(player: PlayerEngineState) {
    if (player.location !== 'sea') throw new EngineError('You can do this only at sea');
  }

  private requireMyTurn(playerId: string) {
    this.requireActor();
    const snapshot = this.actor!.getSnapshot();
    const value = flattenStateValue(snapshot.value);
    if (!value.startsWith('action')) throw new EngineError('This is not the action phase');
    if (snapshot.context.activePlayerId !== playerId) throw new EngineError('It is not your turn');
  }

  /** Blokuje akcje, które mogłyby unieważnić stan, do którego odnosi się
   *  OCZEKUJĄCA decyzja gracza (Can of Worms peek jeszcze nierozstrzygnięty,
   *  albo wybór skutku po zjedzeniu ryby) — np. dalsze łowienie na tym samym
   *  Shoalu mogłoby złowić/usunąć podejrzaną kartę, zanim gracz zdąży
   *  zdecydować "na wierzch/na spód", zostawiając decyzję odnoszącą się do
   *  karty, której już nie ma. Wywoływane TYLKO z akcji, które faktycznie
   *  mogą to unieważnić (FISH_ACTION, EAT_FISH, DECLARE_INTENT, PASS_TURN) —
   *  NIE z samych RESOLVE_*, które właśnie służą do rozstrzygnięcia. */
  /** Shoal z rybą odkrytą w tej turze, którą gracz MUSI złowić albo wziąć za nią
   *  Dinka (s. 11, PAY). Bez kości nie da się zapłacić, wtedy może spasować. */
  private shoalToResolve(sessionId: string): number | undefined {
    const internal = this.internal.get(sessionId);
    const index = internal?.revealedShoalIndexThisTurn;
    if (!internal || index === undefined) return undefined;
    const p = internal.engine;
    const shoal = this.shoalStates[index];
    const canPay = p.location === 'sea' && p.freshDice.length > 0 && shoal.depth <= p.boatDepth
      && (p.fishingColumn === undefined || index % 3 === p.fishingColumn);
    return shoal.revealed && canPay ? index : undefined;
  }

  private requireRevealedFishResolved(sessionId: string) {
    if (this.shoalToResolve(sessionId) !== undefined) {
      throw new EngineError('Catch the fish you revealed or take a Dink first');
    }
  }

  private requireNoPendingDecisions(sessionId: string) {
    const internal = this.internal.get(sessionId);
    if (internal?.pendingEatChoice) {
      throw new EngineError('Choose the effect of the fish you ate first');
    }
    if (internal?.pendingCanOfWormsPeek) {
      throw new EngineError('Decide what to do with Can of Worms first');
    }
    if (internal?.pendingCatchChoice || (internal?.pendingColumnPeekChoice && !internal.pendingColumnPeekChoice.item)) {
      throw new EngineError('Choose what to peek at first');
    }
    if (internal?.regretStealOffered) {
      throw new EngineError('Take a Regret from another player first');
    }
    if (internal?.regretDiscardOffered) {
      throw new EngineError('Choose which Regret to discard first');
    }
    if (internal?.pendingShoalReorderChoice) {
      throw new EngineError('Arrange the shoal cards first');
    }
    if (internal?.pendingOptionalReveal) {
      throw new EngineError('Finish revealing shoals first');
    }
    if (internal?.pendingCatchFishDiscardChoice) {
      throw new EngineError('Choose which fish to discard first');
    }
    if (internal?.pendingOpponentChoiceShoalIndex !== undefined) {
      throw new EngineError('Choose who gets the Man O\' War first');
    }
    if (internal?.pendingShopDraw) {
      throw new EngineError('Choose which shop cards to keep first');
    }
    if (internal?.pendingPeekChoice) {
      throw new EngineError('Choose which shoal to peek at first');
    }
    if (internal?.pendingTackleDicePurchase) {
      throw new EngineError('Choose your active dice first');
    }
    if (internal?.pendingIgnoreRevealShoalIndex !== undefined) {
      throw new EngineError('Decide on the reveal ability first');
    }
    if (internal?.pendingRefreshDiceChoice) {
      throw new EngineError('Choose a die to refresh first');
    }
    if (internal?.pendingFreshDiceRerollChoice) {
      throw new EngineError('Choose a die to reroll first');
    }
    // ZGŁOSZONA NOWA MECHANIKA: patrz komentarz przy pendingIncrementDiceChoice.
    if (internal?.pendingIncrementDiceChoice) {
      throw new EngineError('Choose a die to increase first');
    }
    if (internal?.pendingIronCoffinOffer) {
      throw new EngineError('Answer the Iron Coffin offer first');
    }
    if (internal?.pendingSirenChoice) {
      throw new EngineError('Answer the Siren first');
    }
    if (internal?.pendingItemDiscardChoice) {
      throw new EngineError('Choose which item to discard first');
    }
    if (internal?.pendingRegretGiveQueue?.length) {
      throw new EngineError('Choose which Regret to give first');
    }
    if (internal?.pendingRegretTakeFor) {
      throw new EngineError('Choose which Regret to hand over first');
    }
    if (internal?.pendingRefreshChoice) {
      throw new EngineError('Finish your dice Refresh first');
    }
    // UWAGA (skorygowane): bonus za spasowanie (pendingPassBonusChoice) NIE
    // blokuje inne akcje gracza — to opcjonalna NAGRODA (dobierz Dinka LUB
    // odrzuć losową kartę Regret), nie bramka wymagająca rozstrzygnięcia.
    // Zablokowanie innych akcji do jej rozstrzygnięcia okazało się zbyt
    // inwazyjne (m.in. każde kolejne PASS_TURN w typowym przepływie gry
    // musiałoby jawnie rozstrzygać poprzedni bonus, zanim gracz mógłby
    // zrobić cokolwiek innego następnego dnia) — gracz może po prostu
    // zignorować popup, jeśli akurat nie chce z niego skorzystać.
  }

  /** Wspólne efekty uboczne wyniku łowienia (kości Tackle wracają do worka,
   *  synchronizacja schematu, obsługa given_away/pending_catch_fish_discard_
   *  choice) — używane PRZEZ OBA kroki (REVEAL_FISH i FISH_ACTION/PAY), bo
   *  KAŻDY z nich może zwrócić DOWOLNY wariant FishingOutcome (np. REVEAL
   *  może od razu zwrócić 'caught' przez CATCH(SELF), a PAY też może zwrócić
   *  'given_away' przez odroczone IF_NOT_CAUGHT Scrata) — nie ma sensu
   *  duplikować tej samej logiki w dwóch miejscach. */
  private applyFishingOutcomeSideEffects(
    client: Client,
    p: PlayerEngineState,
    pub: PlayerPublicState,
    shoal: ShoalState,
    shoalIndex: number,
    outcome: FishingOutcome,
  ) {
    // p.10 NOTE: kości Tackle wracają do WORKA rynku po wydaniu (nie do
    // Spent Pool jak Player Dice) — spendDice.ts tylko RAPORTUJE kolory,
    // to jedyne miejsce, które faktycznie ma dostęp do worka rynku.
    //
    // ZGŁOSZONY BŁĄD (skorygowane, Scrat/Northern Stargazer): `given_away`/
    // `shuffled_back` mają TERAZ opcjonalne `returnedTackleDiceColors` (bo
    // koncesja WCIĄŻ kosztuje 1 kość, p.11) — `'x' in outcome` sprawdza
    // TYLKO obecność KLUCZA, nie gwarantuje że wartość nie jest undefined
    // (Misery Stalker'owy `given_away` w ogóle nie ustawia tego pola).
    if ('returnedTackleDiceColors' in outcome && outcome.returnedTackleDiceColors) {
      this.tackleMarket?.bag.push(...outcome.returnedTackleDiceColors);
    }

    pub.handFishCount = p.handFish.length;
    pub.isFirstCatchToday = p.caughtFishToday === 0;
    // POPRAWKA: efekty onReveal typu ALL_PLAYERS/ALL_OTHER_PLAYERS (Corpse,
    // Foot, Halley's Folly, Pram, Cax, Manta Ray, Sunfish — wszystkie
    // opakowują DRAW_REGRET/DISCARD_REGRET) faktycznie zmieniają regretHand
    // INNYCH graczy w silniku (otherEngineStates zwraca żywe obiekty, nie
    // kopie — executeEffect.ts poprawnie iteruje po WSZYSTKICH celach), ale
    // bez tej synchronizacji ich PUBLICZNY schemat (regretCardCount) nigdy
    // nie odzwierciedlał tej zmiany — więc tylko odkrywający "widział" efekt.
    // Synchronizujemy WSZYSTKICH graczy przy każdym wyniku łowienia (tanie,
    // i odporne na przyszłe efekty ALL_PLAYERS o innym kształcie niż Regret).
    for (const [otherId, otherInternal] of this.internal.entries()) {
      if (otherId === client.sessionId) continue;
      const otherPub = this.state.players.get(otherId);
      if (otherPub) {
        const regretCountBefore = otherPub.regretCardCount;
        otherPub.regretCardCount = otherInternal.engine.regretHand.length;
        // ZGŁOSZONA NOWA MECHANIKA: jeśli TEN gracz faktycznie dostał/
        // stracił kartę Regret (Manta Ray/Sunfish itp., ALL_PLAYERS), MUSI
        // dostać zaktualizowany regretHand (wartości+tekst), nie tylko
        // publiczny licznik — inaczej jego WŁASNY modal wyboru pokazywałby
        // nieaktualne dane.
        if (regretCountBefore !== otherPub.regretCardCount) {
          const otherClient = this.clientOf(otherId);
          if (otherClient) this.sendYourHand(otherClient, otherInternal.engine);
        }
        // ZGŁOSZONY BŁĄD: "nie dostaję gold ani ja ani inni gracze od
        // Midas Devil" — TEN SAM wzorzec błędu co regretCardCount wyżej.
        // Midas Devil (tails): ALL_OTHER_PLAYERS(ADD_GOLD(1)) faktycznie
        // zmienia fishbucks INNYCH graczy w silniku, ale bez TEJ
        // synchronizacji ich publiczny schemat nigdy tego nie odzwierciedlał.
        otherPub.fishbucks = otherInternal.engine.fishbucks;
      }
    }

    pub.handDinksCount = p.handDinks.length;
    pub.regretCardCount = p.regretHand.length;
    // Ten sam błąd, tym razem dla ODKRYWAJĄCEGO gracza (Midas Devil heads:
    // ADD_GOLD(3) na SIEBIE — silnik poprawnie zmieniał p.fishbucks, ale
    // publiczny schemat tego gracza też nigdy tego nie odzwierciedlał).
    pub.fishbucks = p.fishbucks;
    // ZGŁOSZONY BŁĄD: "Rotfish i inne ryby FLIP_CARD - dostaję nowe
    // robaki" — TEN SAM wzorzec błędu co regretCardCount wyżej. FLIP_CARD
    // ("Can of Worms") faktycznie odwraca `p.canOfWorms.faceUp` po stronie
    // silnika (executeEffect.ts), ale bez tej synchronizacji publiczny
    // schemat NIGDY tego nie odzwierciedlał — gracz nie widział, że jego
    // Can of Worms właśnie się odblokował.
    pub.canOfWormsFaceUp = p.canOfWorms.faceUp;
    pub.fishingColumn = p.fishingColumn ?? -1;
    this.syncPlayerDiceSchema(p, pub);
    const shoalState = this.state.shoals[shoalIndex];
    if (shoalState) {
      this.syncShoalCount(shoal, shoalState);
      shoalState.revealedFishName = shoal.revealed?.name ?? '';
      shoalState.revealedFishSpecialCondition = shoal.revealed?.specialCondition ?? '';
      // Pełna karta (do renderowania jak w ręce) — WSZYSTKO na odkrytej
      // karcie jest publiczne, więc bezpiecznie wysyłamy cały obiekt.
      shoalState.revealedFishJson = shoal.revealed ? JSON.stringify(shoal.revealed) : '';
      shoalState.dinkAvailableForRevealed = !shoal.dinkTakenForRevealed;
      shoalState.revealedDifficultyDelta = shoal.revealedDifficultyDelta ?? 0;
    }
    // ZGŁOSZONA NOWA MECHANIKA: The Mollusk (REVEAL_CARDS(THIS_COLUMN))
    // może odkryć DODATKOWE karty w INNYCH shoalach tej samej kolumny —
    // synchronizujemy WSZYSTKIE (tanie, bezpieczne no-opy dla shoali,
    // których to nie dotyczyło, ten sam wzorzec co Heart of the Fathoms).
    this.shoalStates.forEach((s, i) => {
      if (i === shoalIndex) return; // już zsynchronizowany wyżej
      const st = this.state.shoals[i];
      if (!st) return;
      this.syncShoalCount(s, st);
      st.revealedFishName = s.revealed?.name ?? '';
      st.revealedFishSpecialCondition = s.revealed?.specialCondition ?? '';
      st.revealedFishJson = s.revealed ? JSON.stringify(s.revealed) : '';
      st.dinkAvailableForRevealed = !s.dinkTakenForRevealed;
      st.revealedDifficultyDelta = s.revealedDifficultyDelta ?? 0;
    });

    if (outcome.outcome === 'caught' || outcome.outcome === 'pending_catch_choice' || outcome.outcome === 'revealed' || outcome.outcome === 'already_revealed') {
      this.state.lastRevealedFishName = outcome.fish.name;
    }

    if (outcome.outcome === 'given_away') {
      // Zdolność karty oddała rybę INNEMU graczowi (Misery Stalker:
      // największa liczba Regret; Scrat: losowy gracz przy niepowodzeniu)
      // — jego schemat publiczny (i prywatna ręka) trzeba zaktualizować
      // OSOBNO, bo `pub`/`p` w tym handlerze dotyczą TYLKO odkrywającego.
      const recipientInternal = this.internal.get(outcome.toPlayerId);
      const recipientPub = this.state.players.get(outcome.toPlayerId);
      const recipientClient = this.clientOf(outcome.toPlayerId);
      if (recipientInternal && recipientPub) {
        recipientPub.handFishCount = recipientInternal.engine.handFish.length;
        // POPRAWKA: bez tego odbiorca widział rybę dopiero po WŁASNEJ
        // kolejnej akcji (cokolwiek co akurat wysłałoby mu świeży
        // YOUR_HAND) — publiczny schemat (handFishCount) i tak by się
        // zsynchronizował przez onStateChange, ale PRYWATNA zawartość
        // ręki (nazwy/efekty kart) nie, dopóki nie wyślemy jej jawnie.
        if (recipientClient) this.sendYourHand(recipientClient, recipientInternal.engine);
        if (outcome.toPlayerId !== client.sessionId) recipientClient?.send('FISH_GIVEN_TO_YOU', { fish: outcome.fish, fromPlayerId: client.sessionId });
        this.broadcast('FISH_GIVEN', { fish: outcome.fish, fromPlayerId: client.sessionId, toPlayerId: outcome.toPlayerId });
      }
    }

    if (outcome.outcome === 'pending_catch_fish_discard_choice') {
      // Rekin JEST już złowiony (w handFish) — ale gracz musi jeszcze
      // wskazać, KTÓRĄ małą rybę odrzucić w konsekwencji. Blokujemy
      // dalsze FISH_ACTION/EAT_FISH (requireNoPendingDecisions) do
      // czasu rozstrzygnięcia — ta sama logika co peek Can of Worms.
      const internal = this.internal.get(client.sessionId)!;
      internal.pendingCatchFishDiscardChoice = { eligibleFishIds: outcome.eligibleFishIds, consumesTurnOnResolve: true };
    }
    if (outcome.outcome === 'pending_catch_choice') {
      this.internal.get(client.sessionId)!.pendingCatchChoice = outcome.options;
    }
    if (outcome.outcome === 'pending_catch_reveal_choice') {
      this.internal.get(client.sessionId)!.pendingOptionalReveal = { shoalIndices: outcome.shoalIndices, repeat: outcome.repeat };
    }
    if (outcome.outcome === 'pending_catch_item_discard_choice') {
      // Stoor Worm (onCatch, DISCARD_ITEM(1)) — ten sam wzorzec co wyżej,
      // ale dla przedmiotów (Rod/Reel/Supply) zamiast ryb.
      const internal = this.internal.get(client.sessionId)!;
      internal.pendingItemDiscardChoice = { items: outcome.eligibleItems, consumesTurnOnResolve: true };
    }
    // ZGŁOSZONA NOWA MECHANIKA: Slitmouth (onCatch, DRAW_REGRET(2)+
    // INCREMENT_DICE(1)) — ryba JEST już złowiona (w handFish), ale
    // gracz musi jeszcze wybrać, KTÓRĄ aktywną kość zwiększyć o 1.
    if (outcome.outcome === 'pending_catch_increment_dice_choice') {
      const internal = this.internal.get(client.sessionId)!;
      internal.pendingIncrementDiceChoice = { remaining: outcome.count, remainingEffects: outcome.remainingEffects, consumesTurnOnResolve: true };
    }
    if (outcome.outcome === 'pending_regret_give_choice') {
      // ZGŁOSZONA NOWA MECHANIKA: Sea Monkey (heads) — łowiący musi
      // WIELOKROTNIE wybrać (kolejka odbiorców, jedna karta na raz —
      // ta sama, kurcząca się ręka).
      const internal = this.internal.get(client.sessionId)!;
      internal.pendingRegretGiveQueue = outcome.recipientIds;
      client.send('PENDING_REGRET_GIVE_CHOICE', { recipientId: outcome.recipientIds[0], remaining: outcome.recipientIds.length });
    }
    if (outcome.outcome === 'pending_regret_take_choice') {
      // Sea Monkey (tails) — KAŻDY dawca dostaje WŁASNE, niezależne
      // okienko wyboru (nie kolejkowe — to RÓŻNE ręce, kolejność nie ma
      // znaczenia, w przeciwieństwie do 'give' wyżej).
      for (const donorId of outcome.donorIds) {
        const donorInternal = this.internal.get(donorId);
        if (donorInternal) donorInternal.pendingRegretTakeFor = client.sessionId;
        const donorClient = this.clientOf(donorId);
        donorClient?.send('PENDING_REGRET_TAKE_CHOICE', { takerId: client.sessionId });
      }
    }

    if (outcome.outcome === 'pending_peek_choice') {
      // Ryba (np. Eyefish) JEST już złowiona — ale gracz musi jeszcze
      // wybrać, KTÓRY Shoal podejrzeć (`count` razy). Blokuje dalsze akcje
      // do czasu rozstrzygnięcia, ten sam wzorzec co inne oczekujące decyzje.
      const internal = this.internal.get(client.sessionId)!;
      internal.pendingPeekChoice = { remaining: outcome.count, consumesTurnOnResolve: true };
    }
  }

  /** Wysyła prywatną rękę (ryby/Dinki/posiadane przedmioty) do KONKRETNEGO
   *  klienta — reużywalne, bo `withPlayer` robi to automatycznie tylko dla
   *  gracza, który WYSŁAŁ akcję. Gdy czyjaś ręka zmienia się z INNEGO powodu
   *  (np. Misery Stalker/Scrat oddają rybę INNEMU graczowi, Man O' War po
   *  RESOLVE_OPPONENT_CHOICE), trzeba to wywołać jawnie dla TEGO gracza —
   *  inaczej jego panel ręki pokazuje nieaktualne dane aż do jego WŁASNEJ
   *  kolejnej akcji (błąd znaleziony w praktyce: odbiorca nie widział
   *  otrzymanej ryby, dopóki sam czegoś nie złowił). */
  private sendYourHand(client: Client, engine: PlayerEngineState) {
    client.send('YOUR_HAND', {
      handFish: engine.handFish,
      attachedFish: engine.attachedFish,
      handDinks: engine.handDinks,
      ownedRods: engine.ownedRods,
      ownedReels: engine.ownedReels,
      ownedSupplies: engine.ownedSupplies,
      // ZGŁOSZONA NOWA MECHANIKA: "chcę widzieć wartości regret kart które
      // oddaję oraz ich opis" — TYLKO do właściciela (nigdy broadcast, ani
      // do innych graczy — p.18: "look at it in secret"). Klient POPRAWNIE
      // pokazuje to WYŁĄCZNIE we WŁASNYCH modalach wyboru (oferta Iron
      // Coffin, odrzucenie w Porcie), nigdy nie ujawnia innym.
      regretHand: engine.regretHand,
    });
  }

  /** Trofea i sprzęt w slotach karty gracza. Wołane po KAŻDEJ akcji, bo
   *  zmieniają je też efekty kart: Orca i podobne zostają przy graczu,
   *  Claw Hammer zdejmuje trofea, Stoor Worm zabiera sprzęt. */
  private syncPlayerBoardSlots(p: PlayerEngineState, pub: PlayerPublicState) {
    pub.equipOpen = p.location === 'sea' && this.internal.get(p.id)?.equipOpen === true;
    pub.gearAbilityUsed = [p.equippedRod, p.equippedReel].some((i) => !!i && p.oncePerDayItemUsage[i.id]);
    pub.equippedRodId = p.equippedRod?.id ?? '';
    pub.equippedRodName = p.equippedRod?.name ?? '';
    pub.equippedRodText = p.equippedRod?.description ?? '';
    pub.equippedRodEffectDsl = p.equippedRod?.parsedDescription ? JSON.stringify(p.equippedRod.parsedDescription) : '';
    pub.equippedReelId = p.equippedReel?.id ?? '';
    pub.equippedReelName = p.equippedReel?.name ?? '';
    pub.equippedReelText = p.equippedReel?.description ?? '';
    pub.equippedReelEffectDsl = p.equippedReel?.parsedDescription ? JSON.stringify(p.equippedReel.parsedDescription) : '';

    pub.attachedFishJson = JSON.stringify(p.attachedFish);

    const key = (id: string, slotId: string) => `${id}@${slotId}`;
    const now = p.mountedFish.map((m) => key(m.fish.id, m.slotId)).join();
    if (now === pub.mountedFish.map((m) => key(m.fishId, m.slotId)).join()) return;
    pub.mountedFish.clear();
    for (const entry of p.mountedFish) {
      const ref = new MountedFishRef();
      ref.fishId = entry.fish.id;
      ref.fishName = entry.fish.name;
      ref.multiplier = entry.multiplier;
      ref.value = entry.fish.value ?? 0;
      ref.type = entry.fish.type ?? '';
      ref.slotId = entry.slotId;
      pub.mountedFish.push(ref);
    }
  }

  /** Dinki, Supply i Life Preserver schodzą z ręki PRZED sprawdzeniem, czy
   *  akcja się uda. Gdy się nie uda (za mało kości lub pieniędzy), wracają. */
  private refundCardsOnError(p: PlayerEngineState, pub: PlayerPublicState, action: () => void) {
    const { hasLifePreserver } = p;
    const piles = [p.handDinks, p.ownedSupplies, this.dinkPile.discardPile, this.itemMarket?.supplyDeck ?? []] as unknown[][];
    const before = piles.map((pile) => [...pile]);
    const regretPile = { drawPile: [...this.regretPile.drawPile], discardPile: [...this.regretPile.discardPile] };
    const regretHands = [...this.internal.values()].map(({ engine }) => ({ engine, hand: [...engine.regretHand] }));
    try {
      action();
    } catch (err) {
      p.hasLifePreserver = hasLifePreserver;
      piles.forEach((pile, i) => pile.splice(0, pile.length, ...before[i]));
      Object.assign(this.regretPile, regretPile);
      for (const { engine, hand } of regretHands) engine.regretHand = hand;
      pub.regretCardCount = p.regretHand.length;
      pub.hasLifePreserver = hasLifePreserver;
      pub.handDinksCount = p.handDinks.length;
      pub.ownedSuppliesCount = p.ownedSupplies.length;
      throw err;
    }
  }

  private withPlayer(client: Client, fn: (p: PlayerEngineState, pub: PlayerPublicState) => void) {
    const internal = this.internal.get(client.sessionId);
    const pub = this.state.players.get(client.sessionId);
    if (!internal || !pub) return this.sendError(client, 'Player not found in this room');
    try {
      this.forgetSettledMessages();
      fn(internal.engine, pub);
      this.showCoinflip(client.sessionId, internal.engine);
      this.settleImpossibleDiceChoices();
      this.settleImpossiblePeek();
      this.settleOwedRegrets();
      this.endGameIfSeaEmpty();
      this.syncKnownTops();
      this.syncPlayerBoardSlots(internal.engine, pub);
      this.sendYourHand(client, internal.engine);
    } catch (err) {
      if (err instanceof EngineError) return this.sendError(client, err.message);
      // eslint-disable-next-line no-console
      console.error('[GameRoom] Nieoczekiwany błąd w handlerze:', err);
      return this.sendError(client, `Server error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Rzut Fishcoinem widzą wszyscy, niezależnie od tego, czy jego efekt czeka jeszcze na decyzję. */
  private showCoinflip(playerId: string, engine: PlayerEngineState) {
    const flip = engine.coinflip;
    if (!flip) return;
    engine.coinflip = undefined;
    this.broadcast('COINFLIP', { playerId, ...flip });
  }

  /** Wybór aktywnej kości nie może czekać na gracza, który nie ma żadnej
   *  odpowiedniej (przy podnoszeniu: poniżej maksimum). Pomija kości i wykonuje resztę efektu (np. odrzucenie Regret). */
  private settleImpossibleDiceChoices() {
    for (const [id, data] of this.internal) {
      const pub = this.state.players.get(id);
      const dice = data.engine.freshDice;
      const canIncrement = dice.some((d) => !isAtMax(d));
      const increment = canIncrement ? undefined : data.pendingIncrementDiceChoice;
      const reroll = dice.length > 0 ? undefined : data.pendingFreshDiceRerollChoice;
      if (!pub || (!increment && !reroll)) continue;
      if (increment) data.pendingIncrementDiceChoice = undefined;
      if (reroll) data.pendingFreshDiceRerollChoice = undefined;
      this.runEffectsAfterRefresh(id, data.engine, pub, [...(increment?.remainingEffects ?? []), ...(reroll?.remainingEffects ?? [])]);
      const client = this.clientOf(id);
      if (increment) client?.send('INCREMENT_DICE_CHOICE_RESULT', { remaining: 0, done: true });
      if (reroll) client?.send('FRESH_DICE_REROLL_CHOICE_RESULT', { values: [] });
      if (client) this.sendYourHand(client, data.engine);
      if (increment?.consumesTurnOnResolve && id === this.state.activePlayerId) this.consumeTurn(id);
    }
  }

  /** Nie ma (już) zakrytej karty do podejrzenia: podgląd przepada, zamiast blokować grę. */
  private settleImpossiblePeek() {
    for (const [id, data] of this.internal) {
      const pending = data.pendingPeekChoice;
      if (!pending || this.shoalStates.some((s, i) => s.hidden.length > 0 && !s.revealed && i !== pending.lastShoal)) continue;
      data.pendingPeekChoice = undefined;
      this.clientOf(id)?.send('RESOLVE_PEEK_CHOICE_RESULT', { fish: null, remaining: 0 });
      if (pending.consumesTurnOnResolve && id === this.state.activePlayerId) this.consumeTurn(id);
    }
  }

  private otherEngineStates(excludeSessionId: string): PlayerEngineState[] {
    return [...this.internal.entries()].filter(([id]) => id !== excludeSessionId).map(([, v]) => v.engine);
  }

  private sendError(client: Client, message: string) {
    client.send('ERROR', { message });
  }
}
