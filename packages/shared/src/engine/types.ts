import type { EffectNode } from '../types/effects';
import { FishCard } from '../types/fish';
import { ItemCard } from '../types/item';
import { DinkCard } from '../types/dink';
import { RegretCard } from '../types/regret';
export type { RegretCard };
import { OncePerDayUsage } from '../rules/oncePerDay';

/**
 * Kość gracza/Tackle jako para (aktualna wartość, maksymalna WYDRUKOWANA
 * wartość) — potrzebne dla INCREMENT_DICE ("rotate to next highest printed
 * value", patrz ICON REFERENCE) i REFRESH_DICE (przerzut).
 *
 * Player Dice: dokładny rozkład oczek fizycznych kości gracza nie jest
 * potwierdzony względem materiałów projektu — tu wciąż uproszczony model
 * 1..maxValue (maxValue=6), do potwierdzenia.
 *
 * Tackle Dice i Omen Die: rozkład POTWIERDZONY (przekazany przez użytkownika
 * na podstawie fizycznych kości) — patrz `faces` poniżej i `TACKLE_DIE_FACES`
 * w tackleDice.ts. NIE są jednostajne 1..6.
 */
export interface EngineDie {
  value: number;
  maxValue: number;
  /** 'player' (startowe 3 kości) lub 'tackle' (kupione w Porcie, wracają do
   *  worka po wydaniu, p.10 NOTE — w przeciwieństwie do Player Dice). Omen
   *  Die (Appendix p.27: "Treat it exactly like a Player Die") używa
   *  kind='player' — różni się TYLKO obecnością `faces`. */
  kind: 'player' | 'tackle';
  /** Tylko dla kind==='tackle': kolor determinuje cenę (p.17) i — razem z
   *  `faces` — rozkład oczek. 'omen' oznacza kość z Amuletu z Agarty (p.15) —
   *  fizycznie zachowuje się jak Player Die (kind='player'), ale ma własny,
   *  ustalony zestaw oczek (faces), więc wciąż potrzebuje tego znacznika. */
  color?: 'green' | 'blue' | 'orange' | 'omen';
  /** Jeśli ustawione, kość ma NIERÓWNOMIERNY, POTWIERDZONY zestaw możliwych
   *  wyników (Tackle Dice wg koloru, Omen Die) — przy rzucie/przerzucie
   *  losujemy JEDNOSTAJNIE Z TEJ LISTY (powtórzone wartości = wyższe
   *  prawdopodobieństwo), zamiast jednostajnie 1..maxValue. Puste/undefined
   *  dla zwykłych Player Dice (wciąż uproszczony model, patrz wyżej). */
  faces?: number[];
}

export interface MountedFishEntry {
  fish: FishCard;
  /** Mnożnik slotu, w którym zamontowano rybę (x2 / x3 wg planszy Anglera). */
  multiplier: number;
  /** KTÓRY konkretnie slot (id z DEFAULT_MOUNT_SLOTS) — ZGŁOSZONY BŁĄD:
   *  wcześniejsza wersja liczyła TYLKO sumę zamontowanych ryb względem
   *  liczby slotów, nie śledząc KTÓRY slot jest zajęty — pozwalałoby to
   *  (błędnie) zamontować DWIE ryby w tym samym slocie (np. dwukrotnie
   *  slotIndex=0), zostawiając inny slot całkowicie nieużyty. */
  slotId: string;
}

/**
 * Karta Can of Worms — osobista, jednorazowa-na-dzień (p.6, p.8, p.10):
 * "peek at a Fish and decide to put it back on either the top or bottom
 * of the Shoal". Flipuje się na "użyte" po użyciu, wraca face-up przy
 * dniach Wed/Fri (Day effect, p.8) LUB przy Make Port (p.16).
 */
export interface CanOfWormsState {
  faceUp: boolean;
}

/** Karta Lifeboat — osobista, permanentnie zużywana (p.10-11, Abandon Ship). */
export interface LifeboatState {
  /** Raz odwrócona (użyta), nie da się już odwrócić z powrotem. */
  flipped: boolean;
}

/**
 * Stan gracza wystarczający do uruchomienia silnika reguł w izolacji (testy
 * jednostkowe bez Colyseus). W realnym serwerze mapuje się 1:1 na pola Schema
 * PlayerState — patrz wcześniejsza dyskusja o server/state/GameState.ts.
 */
export interface PlayerEngineState {
  id: string;
  location: 'sea' | 'port';

  /**
   * DROP SINKERS (p.11, krok 3 "How to Fish"): "Your Boat must be at the
   * same Depth or lower [głębiej] than the revealed Fish in order to catch
   * it. You may move your boat down one Depth by spending a die of any
   * Value. Your boat remains at this Depth until you return to Port."
   * Zgodnie z ikoną referencyjną DEPTH_OR_ABOVE ("Fish at this Depth or
   * above" = płycej/mniejszy numer) — "lower" w regule oznacza głębiej
   * (WIĘKSZY numer Depth), więc warunek złowienia to `boatDepth >=
   * fish.depth`. Startuje na 1 (p.6: "place each player's Boat at Depth I"),
   * resetuje się do 1 przy KAŻDYM powrocie do Portu (nie przy każdym nowym
   * dniu — jeśli gracz zostaje na morzu wiele dni z rzędu, głębokość łódki
   * PRZETRWA między dniami).
   */
  boatDepth: 1 | 2 | 3;
  /** Ostatni rzut Fishcoinem, jeszcze niepokazany graczom (warstwa sieciowa go rozsyła i czyści). */
  coinflip?: { result: 'heads' | 'tails'; effect: EffectNode; fishName?: string };

  freshDice: EngineDie[];
  spentDice: EngineDie[];

  /** ZGŁOSZONA NOWA MECHANIKA: "chcę widzieć wartości regret kart które
   *  oddaję oraz ich opis" — karty Regret na ręku, jako UKRYTE {value,
   *  text} z tyłu karty (p.18-19). Długość tej tablicy = "liczba kart
   *  Regret" (jawna, używana do Madness). Wcześniej tylko `number[]`
   *  (WYŁĄCZNIE wartość) — tekst danej karty był NIEODWRACALNIE gubiony
   *  już przy budowie talii (buildRegretPile brał TYLKO .value), więc nie
   *  dało się pokazać opisu KONKRETNEJ posiadanej karty. */
  regretHand: RegretCard[];

  /** RESTRICT_CATCH_COLUMN (Colossal Squid, Gloom Orphan): kolumna 0-2, w
   *  której złowiono tę rybę. Do końca tygodnia gracz łowi tylko w niej —
   *  także po pozbyciu się ryby. undefined = bez ograniczeń. */
  fishingColumn?: number;

  handFish: FishCard[];
  /** Karty MOUNT_TO_PLAYER(SELF) (Orca, Whispering Skull...): działają jak przedmiot,
   *  nie zajmują miejsca na trofeum i nie można ich sprzedać, zjeść ani odrzucić. */
  attachedFish: FishCard[];
  mountedFish: MountedFishEntry[];
  handDinks: DinkCard[];

  /** Ryba na karcie Cloche. Po użyciu karta schodzi z `ownedSupplies`. */
  clocheFish?: FishCard;
  /** Regrety do wzięcia od innych graczy, gdy talia Regret się skończyła. */
  owedRegrets?: number;
  /** Ile Regretów gracz musi jeszcze odrzucić z własnego wyboru ("discard N Regret" bez "random"). */
  regretsToDiscard?: number;

  /** Przedmioty POSIADANE (kupione), ale Rod/Reel trzeba jeszcze wyekwipować
   *  w fazie Declaration (p.9) — Supply jest gotowe do użycia od razu.
   *  UWAGA (nowa mechanika sklepów): Rod/Reel są TERAZ TYMCZASOWE — resetowane
   *  (tracone) przy Red Sky at Morning każdego dnia (dayStart.ts), zgodnie z
   *  "Pozostają tylko przez ten dzień". Supply NIE są tym objęte, zostają trwałe. */
  ownedRods: ItemCard[];
  ownedReels: ItemCard[];
  ownedSupplies: ItemCard[];
  equippedRod?: ItemCard;
  equippedReel?: ItemCard;

  /** Nowa mechanika sklepów: każdy z trzech sklepów (Rod&Reel, Supply,
   *  Tackle Dice) odwiedzalny TYLKO RAZ DZIENNIE — resetowane przy Red Sky
   *  at Morning. */
  shopsVisitedToday: { rod: boolean; reel: boolean; supply: boolean; tackleDice: boolean };

  canOfWorms: CanOfWormsState;
  lifeboat: LifeboatState;
  hasLifePreserver: boolean;

  fishbucks: number;
  /** Reset przy Red Sky at Morning — potrzebne dla FIRST_CATCH_OF_DAY (Lucky Pole). */
  caughtFishToday: number;
  /** @deprecated użyj `lifeboat.flipped` — zostawione dla kompatybilności ze
   *  scoreGame(), który już istniał przed dodaniem pełnego stanu Lifeboat. */
  lifeboatFlipped: boolean;

  /** Które przedmioty ONCE_PER_DAY(...) gracz już aktywował dzisiaj (p. Reel
   *  of Fortune, Manifold Reel...) — klucz to ItemCard.id. Reset przy Red Sky
   *  at Morning (nowy dzień = nowa szansa użycia). */
  oncePerDayItemUsage: OncePerDayUsage;
}

export interface RegretDrawPile {
  /** Koniec tablicy = wierzch talii. */
  drawPile: RegretCard[];
  discardPile: RegretCard[];
}

export interface DinkDrawPile {
  drawPile: DinkCard[];
  discardPile: DinkCard[];
}

/**
 * Shoal jako dwie odrębne strefy (p.10-11): ukryta talia (`hidden`, koniec
 * tablicy = wierzch) + NAJWYŻEJ JEDNA odkryta, jeszcze niezłowiona karta
 * (`revealed`). To rozróżnienie jest konieczne, żeby poprawnie obsłużyć:
 * "If any Fish are already revealed, you may choose to catch one of them
 * instead" (krok REVEAL) i "Ignore reveal abilities on previously revealed
 * Fish" (krok TRIGGER) i "Any uncaught Fish remain revealed until the end
 * of the Day, when they are discarded" (Red Sky at Morning, p.8).
 */
export interface ShoalState {
  depth: 1 | 2 | 3;
  hidden: FishCard[];
  revealed: FishCard | null;
  graveyard: FishCard[];
  /** Suma modyfikatorów ADD_DIFFICULTY z onReveal odkrytej ryby (np. Fugu:
   *  UNTIL_END_OF_TURN(ADD_DIFFICULTY(-1))) — MUSI przetrwać między krokiem
   *  REVEAL a krokiem PAY, bo od tej tury to DWIE OSOBNE akcje sieciowe
   *  (gracz najpierw widzi rybę, DOPIERO POTEM decyduje o kościach), nie
   *  jedno synchroniczne wywołanie jak wcześniej. Reset do 0 zawsze, gdy
   *  `revealed` się zmienia (nowe odkrycie albo koniec próby). Opcjonalne
   *  (nie wymagane przy konstrukcji) — silnik zawsze czyta `?? 0`, więc
   *  istniejące testy/fabryki konstruujące ShoalState bez tego pola nadal
   *  działają poprawnie (po prostu bez modyfikatora, jak dawniej). */
  revealedDifficultyDelta?: number;
  /** Czy koncesja (dink) została już wzięta z TEJ KONKRETNEJ odkrytej karty
   *  (resetowane do false przy KAŻDYM świeżym odkryciu, patrz revealFish).
   *  Bez tego limitu ta sama, stojąca odkryta ryba mogłaby być "farmowana"
   *  o nieskończoną liczbę dinków — każdy gracz mógłby wielokrotnie
   *  deklarować koncesję na TĘ SAMĄ kartę. Rulebook nie precyzuje tego
   *  wprost, ale bez limitu jest to oczywisty exploit; jedną kartę można
   *  wciąż PRÓBOWAĆ złowić dowolną liczbę razy — limit dotyczy WYŁĄCZNIE
   *  koncesji/dinka. */
  dinkTakenForRevealed?: boolean;
  /** Rod of the Dead: gracz zignorował zdolność reveal odkrytej ryby. */
  revealIgnored?: boolean;
}
