import { Schema, type, MapSchema, ArraySchema } from '@colyseus/schema';

/**
 * UWAGA — kości gracza są tu jawne dla wszystkich (devVisibleFreshDice), żeby
 * ułatwić debugowanie z jednego okna przeglądarki — do zawężenia, gdy dojdzie
 * faktyczna potrzeba ukrywania informacji między graczami w PvP.
 */

export class MountedFishRef extends Schema {
  @type('string') fishId = '';
  @type('string') fishName = '';
  @type('number') multiplier = 0;
  /** Wartość z karty i typ: klient liczy z nich punkty przy bieżącym Madness. */
  @type('number') value = 0;
  @type('string') type = '';
  /** KTÓRY konkretnie slot (id z DEFAULT_MOUNT_SLOTS, np. 'mount_x2_a') —
   *  klient tego potrzebuje, żeby poprawnie pokazać, KTÓRY z trzech slotów
   *  (x2, x3, x2) jest już zajęty, a które wciąż wolne. */
  @type('string') slotId = '';
}

export class ShoalPublicState extends Schema {
  @type('number') depth = 1;
  @type('number') remainingCount = 0;
  /** Rozmiar WIERZCHNIEJ (jeszcze nieodkrytej) karty Shoala — small/middling/
   *  large. Na wyraźne żądanie: rewers karty ma się różnić w zależności od
   *  rozmiaru wierzchu (p.13 Fish Anatomy: "shadows on the back of each
   *  card" — small niemal całkowicie zakryte numerałem, middling niemal
   *  dotyka krawędzi, large wykracza poza krawędzie). To NIE ujawnia
   *  konkretnej ryby (nazwa/wartość/trudność pozostają tajne aż do REVEAL),
   *  tylko jej rozmiar — dokładnie zgodnie z fizycznym designem karty.
   *  Puste, gdy Shoal jest wyczerpany (brak wierzchu). */
  @type('string') topCardSize = '';
  /** Nazwa aktualnie odkrytej-ale-niezłowionej ryby (pusty = nic odkryte). */
  @type('string') revealedFishName = '';
  /** Wolnotekstowy warunek specjalny odkrytej ryby (np. Day Octopus: "must
   *  be caught with exactly one die") — pusty, gdy brak takiego warunku LUB
   *  nic nie jest odkryte. Gracz MUSI to widzieć, żeby wiedzieć, ile kości
   *  wskazać w FISH_ACTION (inaczej dostanie EngineError bez ostrzeżenia). */
  @type('string') revealedFishSpecialCondition = '';
  /** JSON.stringify(FishCard) pełnej odkrytej karty — WSZYSTKO na niej jest
   *  publiczne, skoro leży odkryta na stole (p.10: wszyscy gracze widzą
   *  odkrytą kartę). Używane do renderowania PEŁNEJ karty w UI (jak w ręce,
   *  z opisem efektów) zamiast kompaktowego boxa z samą nazwą. Puste, gdy
   *  nic nie jest odkryte. */
  @type('string') revealedFishJson = '';
  /** Czy koncesja (dink) jest jeszcze dostępna dla TEJ KONKRETNEJ odkrytej
   *  karty — false po tym, jak KTOKOLWIEK już raz zrezygnował z niej (nowy
   *  limit, zapobiega nieskończonemu farmieniu dinków z jednej, stojącej
   *  odkrytej ryby). Ryba wciąż daje się PRÓBOWAĆ złowić niezależnie od tego. */
  @type('boolean') dinkAvailableForRevealed = true;
  /** Suma modyfikatorów Difficulty z onReveal odkrytej karty (np. Fugu:
   *  UNTIL_END_OF_TURN(ADD_DIFFICULTY(-1))) — publiczna, bo wynika z efektu
   *  ODKRYTEJ karty, widocznego dla wszystkich. Klient potrzebuje tego, żeby
   *  poprawnie pokazać przekreśloną trudność bazową obok efektywnej (razem z
   *  modyfikatorami sprzętu gracza i wybranego Dinka, liczonymi lokalnie). */
  @type('number') revealedDifficultyDelta = 0;
}


export class PlayerPublicState extends Schema {
  @type('string') id = '';
  /** Imię wpisane przed dołączeniem. */
  @type('string') name = '';
  /** false, gdy gracz stracił połączenie. Jego miejsce czeka na powrót. */
  @type('boolean') connected = true;
  /** ZGŁOSZONA NOWA MECHANIKA: "każdy gracz ma inny kolor swoich kości,
   *  kolory są losowane na początku gry. Jest 5 kolorów: czerwony,
   *  niebieski, zielony, żółty, turkusowy." Losowane RAZ, przy tworzeniu
   *  gracza (bez powtórzeń między graczami w tej samej grze — patrz
   *  assignPlayerDieColor w GameRoom.ts). */
  @type('string') dieColor: 'red' | 'blue' | 'green' | 'yellow' | 'turquoise' = 'red';
  @type('string') location: 'sea' | 'port' = 'sea';
  /** DROP SINKERS (p.11) — na wyraźne żądanie ("zaimplementuj ryby z depth
   *  2 i 3"): głębokość, na jakiej aktualnie jest łódka gracza. Widoczne
   *  publicznie (jak location) — inni gracze widzą, jak głęboko kolega
   *  zanurkował. Reset do 1 przy powrocie do Portu. */
  @type('number') boatDepth: 1 | 2 | 3 = 1;
  /** Colossal Squid/Gloom Orphan: jedyna kolumna (0-2), w której gracz może
   *  łowić do końca tygodnia. -1 = bez ograniczeń. */
  @type('number') fishingColumn = -1;
  @type('number') fishbucks = 0;
  @type('number') regretCardCount = 0; // JAWNE (p.18: liczba kart jest publiczna)
  @type('number') handFishCount = 0; // JAWNA LICZBA — zawartość ręki jest prywatna, wysyłana osobno
  @type('number') handDinksCount = 0;
  /** Karty przyczepione do gracza na stałe (Orca itp.): JSON [{ id, name }]. */
  @type('string') attachedFishJson = '[]';
  @type([MountedFishRef]) mountedFish = new ArraySchema<MountedFishRef>();
  @type('boolean') clocheOccupied = false;
  @type('string') clocheFishName = '';
  @type('number') clocheFishValue = 0;
  @type('string') clocheFishType = '';
  /** Czy gracz może teraz zmieniać sprzęt (początek dnia na morzu). */
  @type('boolean') equipOpen = false;
  /** Zdolność „once per day” założonego sprzętu została już dziś użyta. */
  @type('boolean') gearAbilityUsed = false;
  @type('boolean') hasRolled = false; // czy rzucił już kośćmi na początku tego dnia
  @type('boolean') lifeboatFlipped = false;
  @type('boolean') canOfWormsFaceUp = true;
  @type('boolean') hasLifePreserver = false;
  @type('string') equippedRodName = '';
  @type('string') equippedReelName = '';
  /** Id kart (obrazki w slotach na karcie gracza). '' = pusty slot. */
  @type('string') equippedRodId = '';
  @type('string') equippedReelId = '';
  /** Opis z karty, widoczny dla każdego po kliknięciu sprzętu. */
  @type('string') equippedRodText = '';
  @type('string') equippedReelText = '';
  /** JSON.stringify(EffectNode) wyekwipowanego Roda/Reela — WŁASNE (tego
   *  gracza), więc bezpiecznie prywatne w tym sensie, ale i tak nieszkodliwe
   *  jako publiczne (efekt sprzętu nie jest tajemnicą). Klient potrzebuje
   *  tego, żeby lokalnie przeliczyć efektywną Difficulty (computeDifficultyModifier)
   *  do wyświetlenia przekreślonej trudności bazowej + efektywnej na karcie ryby. */
  @type('string') equippedRodEffectDsl = '';
  @type('string') equippedReelEffectDsl = '';
  /** Czy gracz JESZCZE nic dziś nie złowił — potrzebne klientowi do lokalnego
   *  przeliczenia efektywnej Difficulty dla Rodów ze scope'em FIRST_CATCH_OF_DAY
   *  (np. "first fish caught each day costs -1 difficulty"). Serwer i tak
   *  jest ostateczną władzą przy faktycznym FISH_ACTION — to tylko podgląd. */
  @type('boolean') isFirstCatchToday = true;
  /** Nowa mechanika: każdy z trzech sklepów odwiedzalny TYLKO RAZ DZIENNIE. */
  @type('boolean') rodShopVisitedToday = false;
  @type('boolean') reelShopVisitedToday = false;
  @type('boolean') supplyShopVisitedToday = false;
  @type('boolean') tackleDiceShopVisitedToday = false;
  @type('number') ownedRodsCount = 0;
  @type('number') ownedReelsCount = 0;
  @type('number') ownedSuppliesCount = 0;
  /** Limit "1 REVEAL_FISH na turę" (nowa reguła) — klient tego potrzebuje,
   *  żeby wyszarzyć przycisk "Odkryj" na WSZYSTKICH shoalach, nie tylko na
   *  tym, który akurat odkryto. Resetowane, gdy zaczyna się CZYJAŚ nowa
   *  tura (patrz syncSchemaFromActor) i na starcie każdego dnia. */
  @type('boolean') hasRevealedThisTurn = false;
  /** KTÓRY konkretnie Shoal gracz świeżo odkrył w tej turze (patrz komentarz
   *  przy InternalPlayer.revealedShoalIndexThisTurn w GameRoom.ts) — klient
   *  tego potrzebuje, żeby zablokować przyciski "Fish"/"Zrezygnuj" na
   *  WSZYSTKICH shoalach OPRÓCZ tego jednego. -1 = brak świeżego odkrycia w
   *  tej turze (Colyseus Schema nie obsługuje `number | undefined`, stąd
   *  sentinel zamiast normalnego optional). */
  @type('number') revealedShoalIndexThisTurn = -1;
  // DEV-ONLY: w finalnej wersji kości gracza są prywatne (widoczne tylko właścicielowi)
  @type(['number']) devVisibleFreshDice = new ArraySchema<number>();
  /** RÓWNOLEGŁA tablica do `devVisibleFreshDice` (ten sam indeks = ta sama
   *  kość) — na wyraźne żądanie: "W UI w każdym miejscu gdzie widać kości
   *  ma być widać które z aktywnych to są kości sprzętu i ich kolor".
   *  Wartość to 'player' dla zwykłej kości gracza, albo 'green'/'blue'/
   *  'orange' dla koloru kości Tackle. CELOWO osobne pole zamiast zmiany
   *  typu `devVisibleFreshDice` na tablicę obiektów — ta druga opcja
   *  wymagałaby przepisania dziesiątek istniejących odwołań w testach
   *  (`devVisibleFreshDice.length`, `.map(...)`, porównania wartości), które
   *  traktują je jako zwykłą tablicę liczb. */
  @type(['string']) devVisibleFreshDiceColors = new ArraySchema<string>();
  /** Równolegle do devVisibleFreshDice: czy kość ma już swoją najwyższą wartość. */
  @type(['boolean']) devVisibleFreshDiceAtMax = new ArraySchema<boolean>();
  /** Analogicznie do devVisibleFreshDice/Colors, ale dla Spent Pool (NIE
   *  eksponowanej wcześniej wcale) — potrzebne, żeby klient mógł pokazać
   *  modal REFRESH_DICE (wybór KTÓREJ nieaktywnej kości odzyskać, patrz
   *  resolveRefreshDiceChoice w shared/dice.ts). */
  @type(['number']) devVisibleSpentDice = new ArraySchema<number>();
  @type(['string']) devVisibleSpentDiceColors = new ArraySchema<string>();
}

export class GameStatePublic extends Schema {
  /** The Plug na stole (JSON karty) do końca gry. '' = jeszcze jej nie odkryto. */
  @type('string') plugFishJson = '';
  @type('string') phase = 'lobby'; // 'lobby' | 'start' | 'refresh' | 'declaration' | 'action.turns' | 'action.lastToPass' | 'gameEnd'
  @type('number') day = 1;
  @type('string') activePlayerId = '';
  @type('string') firstPlayerId = '';
  @type('string') lastToPassPlayerId = '';
  @type('number') lastToPassRemainingTurns = 0;
  @type(['string']) playerOrder = new ArraySchema<string>();
  @type({ map: PlayerPublicState }) players = new MapSchema<PlayerPublicState>();
  @type([ShoalPublicState]) shoals = new ArraySchema<ShoalPublicState>();
  @type('string') lastRevealedFishName = ''; // pusty = nic aktualnie odkrytego

  // ── PORT MARKET (p.16-17) ──
  /** Nowa mechanika sklepów (na wyraźne żądanie): kupuje się "w ciemno" z
   *  wierzchu talii za progi $1/$3/$5 — nie ma już widocznych kart do
   *  wyświetlenia, tylko rozmiar talii (orientacyjnie, ile jeszcze zostało). */
  @type('number') rodDeckSize = 0;
  @type('number') reelDeckSize = 0;
  @type('number') supplyDeckSize = 0;
  @type('number') tackleDiceBagSize = 0;

  // ── LIFE PRESERVER (p.8, p.10, p.17) ──
  /** Kto aktualnie musi zdecydować, komu dać Life Preserver (p.8: "gives it to
   *  another player of their choice") — puste, jeśli nikt nie czeka z decyzją. */
  @type('string') pendingLifePreserverDeciderId = '';
  @type('string') declaringPlayerId = ''; // kto teraz wybiera Morze albo Port
}
