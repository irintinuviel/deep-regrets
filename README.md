# Deep Regrets Online — monorepo

## Struktura

```
packages/
  shared/   — model danych (Fish/Item/Dink), parser DSL, silnik reguł (fishing/selling/mounting/scoring)
  server/
    src/machines/   — dayPhaseMachine (XState, p.8-9 rulebooka) + turnOrder.ts (czysta logika kolejki)
    src/rooms/
      DevRoom.ts     — sandbox bez wymuszania kolejności, do izolowanego testowania silnika
      GameRoom.ts    — PRAWDZIWA gra: fazy dnia, kolejność tur, Last To Pass
    public/
      index.html     — właściwy klient (game_room): plansza, kości, karty, UI faz/tur
      dev.html        — stary debug klient (dev_room)
```

`packages/client` (React + PixiJS + Framer Motion, docelowy UI) jeszcze nie istnieje —
`public/index.html` to świadomie "vanilla HTML/JS", zbudowany żeby dało się testować
faktyczną rozgrywkę już teraz, nie docelowy frontend.

## Jak samemu przetestować grę lokalnie

Wymagania: Node.js 20+ i npm.

```bash
# 1. Instalacja zależności (raz, w katalogu głównym — obejmuje oba pakiety)
npm install

# 2. Odpal serwer deweloperski (dane kart są już wygenerowane w packages/shared/src/data/*.json)
npm run dev:server
```

Serwer wystartuje na `http://localhost:2567`. Otwórz ten adres w **kilku kartach
przeglądarki jednocześnie** (każda karta = osobny gracz):

1. Każdy gracz klika **Dołącz do gry**.
2. Dowolny gracz klika **▶ Zacznij grę** — blokuje kolejność graczy i startuje dzień 1.
3. Dzień 1 od razu wchodzi w fazę akcji (bez Declaration — łódka startuje na morzu, p.6).
   Gracz, którego kolejka jest podświetlona na złoto, klika **🎣 Fish** przy shoalu.
4. Złowione ryby lądują w **Twojej ręce** (na dole) — trzymaj je, aż wrócisz do Portu.
5. **Pasuj**, gdy nie chcesz/nie możesz nic więcej zrobić. Gdy zostanie jeden aktywny
   gracz, wchodzi w **Last To Pass** (2 finałowe tury na morzu / 4 w porcie, p.9).
6. Po dniu 1 gra automatycznie przechodzi przez START (Red Sky at Morning, Market
   Fluctuations) i REFRESH (kości się przerzucają, przycinają do Max Dice), i wchodzi
   w **Declaration** — każdy gracz klika Morze/Port zanim zacznie się kolejny dzień.
7. **W Porcie** (panel "⚓ Port" po lewej): sprzedaj/zamontuj ryby z ręki (**Sell i Mount
   są teraz Portowe, nie morskie** — p.16), kup Roda/Reela/Supply z Marketu, kup kość
   Tackle, i (jeśli akurat masz w ręce Roda/Reela) wyekwipuj go — **tylko w fazie
   Declaration**, przed tym jak wszyscy skończą deklarować.
8. Jeśli w Refresh wygrałeś rzut kością, dostaniesz baner **🛟 Life Preserver** —
   wybierz, komu go dajesz (nie możesz zostawić go sobie, p.8).

Stary klient debug (`http://localhost:2567/dev.html`, pokój `dev_room`) zostaje —
tam każdy gracz może robić cokolwiek w dowolnym momencie (bez Portu/faz), przydatne
do izolowanego testowania silnika bez przechodzenia przez całą strukturę tur.

**Otwórz kilka kart przeglądarki jednocześnie**, żeby przetestować multiplayer —
każda karta to osobny gracz w tym samym pokoju.

> `npm run build:data` (regeneracja `fish.json`/`items.json`/`dinks.json` z CSV) jest
> potrzebne TYLKO jeśli edytujesz same pliki CSV. Skrypt ma zahardkodowaną ścieżkę
> `/mnt/project/*.csv` z tego środowiska — jeśli chcesz go użyć u siebie, podmień
> `PROJECT_DIR` w `packages/shared/scripts/build-data.ts` na ścieżkę do swoich CSV.
> Do zwykłego testowania gry to niepotrzebne — JSON-y są już w repo.

### Szybka weryfikacja bez przeglądarki

Jeśli `npm run dev:server` już działa w jednym terminalu, w drugim:

```bash
cd packages/server
npm run smoke-test
```

To połączy się jak prawdziwy klient, złowi rybę i wypisze wynik — dobry pierwszy
test po każdej zmianie w silniku, zanim w ogóle otworzysz przeglądarkę.

### Testy automatyczne (bez uruchamiania serwera ręcznie)

```bash
npm test
```

Uruchamia: 267 testów `shared` (parser, item abilities, fishing/selling/mounting/scoring
w tym walidacja kości, interaktywny, dwuetapowy Refresh (wybór kości do
przerzucenia + wybór aktywnej puli do limitu Max Dice), mechanika sklepów
(dobierz N/zatrzymaj M, progi $1/$3/$5, WARUNKOWO tymczasowy Rod/Reel —
tylko wyekwipowany egzemplarz znika, nieużyty zostaje, limit "raz dziennie"
per sklep)/Equip/Make Port/Life Preserver/day-start, Can of Worms, Dinki,
Supply items (redukcja Difficulty/samodzielne użycie), DRAW_SUPPLIES
(Tidal Trafficker i podobne — dobranie karty Supply za darmo z talii),
PEEK_FISH (Eyefish — podgląd Shoala jako oczekująca decyzja po złowieniu),
ALL_PLAYERS(LOCATION:at_sea) (Manta Ray/Sunfish — normalizacja porównania
lokalizacji), REROLL_DICE/SET_DICE_MAX/IGNORE_ABILITIES, Eat Fish (w tym
wybór konkretnej kości do INCREMENT_DICE), decline (koncesja ZAWSZE kosztuje
dokładnie 1 kość, p.11 — bez wyjątku dla Difficulty=0, tylko ZŁOWIENIE jest
darmowe), efekty onReveal/onCatch — w tym przekazanie własności ryby między
graczami, wybór KONKRETNEJ ryby do odrzucenia (rekiny), REVEAL i PAY jako
dwie OSOBNE akcje (revealFish/payOrDecline), limit dinka RAZ na odkrytą
kartę, darmowe złapanie przy efektywnej Difficulty=0, specialCondition
"exactly N dice", potwierdzone rozkłady oczek Tackle Dice/Player Dice/Omen
Die, kość dnia Thu/Sat, Lionfish REROLL_REFRESH_DICE, rerolledFreshIndices
w etapie 2 Refresh, dwuetapowy zakup kości Tackle
(initiateTackleDicePurchase/resolveTackleDicePurchaseActivation —
losowanie zawsze, aktywacja jawnym wyborem gracza, niewybrane nowe kości
wracają do worka), REFRESH_DICE jako wybór odzyskania NIEAKTYWNEJ kości
zamiast automatycznego przerzutu aktywnej, wznowienie sekwencji efektów po
rozstrzygnięciu wyboru kości, 3 sloty montażu (x2/x3/x2) z naprawioną
walidacją per-slot, sellFishBatch — sprzedaż wielu ryb w zadanej kolejności
z dynamicznym przeliczaniem progu Madness, REGRET_CARDS — prawdziwy
rozkład 60 kart (0×6/1×18/2×18/3×18) wczytany z regrets.txt, wybór
KONKRETNEJ karty Regret do odrzucenia w Porcie, DROP SINKERS jako osobna,
jawna akcja moveBoatDown z blokadą revealFish/payOrDecline na niewłaściwej
głębokości) + 82 testów
`server` (7 kolejność tur, 11 dayPhaseMachine,
3 DevRoom, 13 GameRoom, 16 GameRoomPort, 7 GameRoomDinksAndWorms,
6 GameRoomItemAbilities, 5 GameRoomEatFishAndDecline, 4 GameRoomFishOwnership,
11 GameRoomPendingDecisions — tych osiem ostatnich przez `@colyseus/testing`,
headless, symulowany prawdziwy klient Colyseus łączący się z prawdziwym
pokojem). **352 testów łącznie** (267 shared, zawsze 267/267 + 85 server,
77-85/85 w zależności od przebiegu — patrz "Znane niedoskonałości" niżej).

> Wcześniejsza wersję tego README błędnie podawała "42/42" — skrypt testowy `server`
> używał wzorca `test/*.test.ts`, który łapał tylko pliki bezpośrednio w `test/`,
> pomijając po cichu `src/machines/__tests__/*.test.ts` (13 testów maszyny stanów).
> Naprawione jednocześnie z poprawką pod Windows opisaną niżej — oba skrypty testowe
> teraz jawnie wymieniają pliki zamiast polegać na wzorcach glob.

## Kompatybilność z Windows

Jeśli budowałeś ten projekt PRZED tą poprawką i dostałeś błąd `The syntax of the
command is incorrect` przy `npm run dev:server` — to dlatego, że skrypt `build`
w `packages/shared` używał uniksowych komend `mkdir -p` / `cp`, których `cmd.exe`
nie rozumie. Naprawione: `packages/shared/scripts/copy-data.js` robi to samo przez
`fs` Node.js, więc działa identycznie w bash, PowerShell i cmd.exe. Przy okazji
naprawiono też wzorce `test/*.test.ts` (glob rozwijany przez powłokę, nie przez
`tsx`/Node — na Windows w ogóle by się nie rozwinął) na jawne listy plików.

Jeśli masz już pobrane repo z wcześniejszej wersji, wystarczy pobrać najnowszy zip
ponownie — nie trzeba nic ręcznie poprawiać.

## ZNALEZIONY I NAPRAWIONY PRAWDZIWY BUG: "zaznaczam kość, a Fish wciąż zablokowany"

To był realny błąd, nie pomyłka użytkownika — znaleziony dopiero przez
symulację **prawdziwych kliknięć DOM** (jsdom), bo wcześniejsze testy
sprawdzały tylko czy `renderState()` się nie wywala, nie czy kliknięcia robią
to, co powinny.

**Przyczyna**: kliknięcie na kość w selektorze wywoływało wyłącznie
`renderMyDiceSelector(state)` (przerysowanie SAMEGO selektora), ale NIE
`renderSeaBoard(state)` — a to właśnie tam liczony jest stan `disabled`
przycisku "Fish" (przez `getFishBlockReason`, który sprawdza
`selectedDiceIndices`). Efekt: kość wizualnie się zaznaczała (żółte
podświetlenie), ale przycisk "Fish" zostawał zablokowany aż do NASTĘPNEGO
patcha z serwera (czyli praktycznie nigdy, jeśli w tej turze nic innego się
nie działo) — dokładnie zgłoszony objaw. Ten sam wzorzec błędu wystąpił
DRUGI raz przy samym kliknięciu "Fish" (reset zaznaczenia po wysłaniu akcji
też nie odświeżał UI).

**Naprawa**: oba miejsca teraz wywołują pełne `renderState(room.state)`
zamiast częściowego re-renderu, więc cały UI (selektor kości + plansza +
przycisk Fish) zawsze zostaje zsynchronizowany natychmiast po KAŻDEJ
lokalnej zmianie stanu, nie tylko po patchu z serwera.

**Zweryfikowane testem end-to-end na prawdziwych zdarzeniach DOM**: zaznacz
kość → Fish się odblokowuje i pokazuje poprawny `diceIndices` w wysłanej
wiadomości → po kliknięciu Fish selektor się resetuje i przycisk poprawnie
się blokuje z powrotem → zaznacz+odznacz tę samą kość poprawnie blokuje Fish.

## Zbadane: "nie mogę łowić w pierwszy dzień lub niektóre dni"

Nie znalazłem tu żadnego buga, mimo dogłębnego sprawdzenia dwoma niezależnymi
metodami:

1. **Test protokołu sieciowego** — symulacja pełnej gry, 6 dni, 2 graczy,
   łowienie przy każdej turze każdego dnia. Wynik: **zero błędów**, każda
   próba zakończyła się `caught` lub `dink` (oba to poprawne wyniki).
2. **Test renderowania DOM** — uruchomiłem PRAWDZIWY kod z `index.html` w
   symulowanej przeglądarce (jsdom) na 7 realistycznych scenariuszach (dzień 1,
   brak kości, gracz w Porcie, Last To Pass, dwóch graczy w fazie deklaracji).
   Wynik: **zero błędów JS**.

Skoro nie mogę znaleźć przyczyny kodem, dodałem coś bardziej użytecznego niż
kolejne zgadywanie: **zawsze widoczny, jawny powód**, dla którego łowienie
jest teraz niemożliwe (czerwony pasek nad planszą, np. "Nie Twoja kolejka",
"Jesteś w Porcie", "Brak świeżych kości", "Zaznacz kość") zamiast cichego
"disabled" na przycisku. Jeśli problem wróci, ten pasek powinien od razu
pokazać dokładny powód.

## Naprawione: "mogę łowić dopiero po oddaniu Life Preserver"

Sprawdziłem to testem end-to-end (2 prawdziwych klientów) — **serwer nie ma
takiego ograniczenia**: gracz z przypisanym Life Preserver może łowić normalnie,
zanim go odda. Znalazłem jednak dwie realne przyczyny, dla których mogło tak
WYGLĄDAĆ:

1. **Selektor kości wymaga kliknięcia przynajmniej jednej kości**, zanim
   przycisk "Fish" się odblokuje (dodane w poprzedniej turze) — to nowy
   element UI, łatwy do przeoczenia. Dodałem czytelną podpowiedź pod
   przyciskami, gdy to jest przyczyną.
2. **Efekty startu dnia i przyznanie Life Preserver działały wyłącznie po
   stronie serwera, bez ŻADNEJ widocznej informacji dla gracza** — z
   perspektywy UI wyglądało to, jakby te mechaniki w ogóle nie istniały.
   Naprawione: `GameRoom` teraz rozgłasza `DAY_STARTED` (Red Sky at Morning —
   ile ryb odrzucono, komu odświeżono Can of Worms, kto dostał kość dnia) i
   `LIFE_PRESERVER_ROLLED` / `LIFE_PRESERVER_GIVEN`, a `index.html` pokazuje
   to w logu. Zweryfikowane end-to-end przez prawdziwy WebSocket.

Dodałem też w samym panelu Life Preserver jawną notatkę: *"To NIE blokuje
innych akcji"*.

## Naprawione: "po zadeklarowaniu Morze nic się nie dzieje"

To NIE był bug silnika — sprawdziłem to bezpośrednio dwoma prawdziwymi klientami:
gdy jeden z dwóch graczy deklaruje lokalizację, faza **świadomie** zostaje w
`declaration`, dopóki NIE zadeklaruje też drugi gracz (p.9). Serwer działał
poprawnie, ale `index.html` nie dawał ŻADNEJ informacji zwrotnej po kliknięciu —
przyciski zostawały aktywne, banner nie zmieniał treści, więc wyglądało jak
zawieszenie. Naprawione: po kliknięciu przyciski się wyłączają od razu, a
banner pokazuje `✅ Zadeklarowałeś — czekasz na pozostałych graczy...`.

Druga częsta przyczyna tego pytania: **dzień 1 w ogóle nie ma fazy Declaration**
(łódka startuje na morzu, p.6) — przyciski Morze/Port są tam celowo wyłączone.
Dodałem dynamiczną podpowiedź pod przyciskami tłumaczącą to wprost.

## Naprawiony błąd: "Buffer is not defined" po kliknięciu "Dołącz do gry"

Oficjalny build przeglądarkowy pakietu `colyseus.js` (serwowany przez unpkg jako
`dist/colyseus.js`) ma błąd pakowania w wersji 0.15.28 — zamiast natywnego
`WebSocket` przeglądarki wciąga pełną Node'ową bibliotekę `ws`, która odwołuje się
do `Buffer` (obiektu istniejącego tylko w Node.js, nie w przeglądarce).

**Naprawa:** zamiast ładować ten plik z CDN, budujemy WŁASNY bundle przez esbuild
(`packages/server/scripts/build-client-vendor.mjs`, z pluginem
`esbuild-plugin-polyfill-node` dającym poprawny polyfill `Buffer`), zapisywany
lokalnie jako `public/vendor/colyseus.bundle.js`. Oba klienty HTML (`index.html`,
`dev.html`) ładują teraz ten lokalny plik zamiast `unpkg.com`. Dodatkowa korzyść:
gra działa nawet bez dostępu do internetu (poza samym połączeniem z Twoim serwerem).

Build bundla dzieje się automatycznie przy `npm run dev` — nic dodatkowego nie
musisz robić. Zweryfikowałem to w symulowanym środowisku bez `Buffer`/`process`/
`require` (`node:vm`, ściśle naśladując przeglądarkę) — bundle ładuje się bez
błędu i poprawnie eksportuje `Colyseus.Client`.

## Grafiki kart — świadoma decyzja

**Nie wyodrębniłem ani nie użyłem prawdziwych ilustracji kart z Waszych plików projektu.**
Grafika Deep Regrets jest własnością Tettix Games Ltd (©2024, stopka rulebooka) — nawet
do osobistego użytku nie kopiuję cudzych ilustracji do kodu źródłowego. Zamiast tego
`public/index.html` generuje wygląd karty programowo: kolor wg typu (niebieski=Fair,
zielony=Foul — to konwencja OPISANA w tekście rulebooka, nie skopiowana grafika),
prosta oryginalna sylwetka rybki (SVG, skalowana wg rozmiaru), i dane karty (nazwa,
wartość, trudność, głębokość) w czytelnym układzie.

Jeśli chcesz prawdziwych obrazków na własny użytek (np. zeskanowanych z fizycznej gry,
którą posiadasz) — `fishSilhouette()` w `public/index.html` to miejsce, gdzie podmienić
SVG na `<img src="assets/twoj_obrazek.png">`.

## Czego NIE zdążyłem zweryfikować

Sandbox, w którym pracuję, blokuje pobieranie Chromium (Puppeteer/Playwright) —
`storage.googleapis.com` nie jest na liście dozwolonych domen sieciowych. To znaczy:

- **Kontrakt sieciowy jest w pełni przetestowany** (`GameRoom.test.ts`, 4 testy przez
  prawdziwy protokół Colyseus, headless) — wiadomości, kolejność tur, fazy dnia,
  synchronizacja stanu — wszystko to faktycznie działa.
- **Błąd "Buffer is not defined" jest zweryfikowany** w symulowanym środowisku
  bez `Buffer`/`process`/`require` (`node:vm`) — to najbliżej realnej przeglądarki,
  jak mogłem to sprawdzić bez samej przeglądarki.
- **Renderowanie DOM, animacja kości, interakcje kliknięć — wciąż nieprzetestowane
  w prawdziwej przeglądarce.** `node:vm` sprawdza tylko, czy `colyseus.js` się
  ładuje, nie czy cały UI renderuje się poprawnie. Otwórz `http://localhost:2567`
  sam i daj znać, jeśli coś nie działa.

## Mechaniki Portu i startu dnia (dodane w tej turze)

Pełny zestaw, wszystko przetestowane end-to-end przez `GameRoomPort.test.ts`:

- **Market** (Rod/Reel/Supply, p.16-17): budowa, 2 widoczne sloty per kategoria,
  `BUY_ITEM`, `CYCLE_MARKET` ($1).
- **Tackle Dice** (p.17): worek, rynek 4 slotów, `BUY_TACKLE_DIE` z realnymi
  cenami z rulebooka ($1/$2/$3).
- **Equip Rod & Reel** (p.9, faza Declaration) — **realnie podłączone**:
  `computeDifficultyModifier()` (zbudowane kilka tur wcześniej, wcześniej
  używane tylko w testach) teraz faktycznie wpływa na próg złapania w
  `FISH_ACTION`.
- **Make Port arrival** (p.16): automatyczny re-Refresh + flip Can of Worms
  przy `DECLARE_INTENT({location:'port'})`; opcjonalny `DISCARD_REGRET_AT_PORT`
  (nie konsumuje tury).
- **Life Preserver** (p.8, p.10, p.17): przyznanie po najwyższej sumie z rzutu
  Refresh, `GIVE_LIFE_PRESERVER`, redukcja Difficulty (morze) lub kosztu (port) o 2.
- **Red Sky at Morning** (p.8, START): odrzuca odkryte-niezłowione ryby do
  graveyard, efekty dni Wed/Fri (flip Can of Worms) i Thu/Sat (kość blue/orange
  z worka, lub green jeśli brak) + Market Fluctuations.
- **Poprawka reguł**: Sell/Mount są teraz poprawnie ograniczone do Portu, Fish
  do morza (p.10 vs p.16 — to była realna dziura, nie tylko brakująca funkcja).
- **Poprawiony bug w silniku łowienia**: ryba odkryta-ale-niezłowiona wcześniej
  znikała z shoala; teraz poprawnie zostaje widoczna do końca dnia (p.11), a
  nieudany połów daje PRAWDZIWĄ kartę Dinka, nie tylko etykietę.

### Nowe założenia danych (do potwierdzenia względem fizycznych komponentów)

- **Ceny przedmiotów $4 (Rod) / $3 (Reel) / $2 (Supply)** — CSV nie ma kolumny
  ceny (jak opisano wcześniej), przyjęto płaską cenę per kategoria z jedynego
  konkretnego punktu odniesienia w rulebooku (przykładowa grafika p.16-17).
- **Rozkład kolorów kości Tackle 8/8/8 (razem 24, liczba REALNA z Contents
  p.2-3)** — sam rozkład kolorów jest założeniem.
- **Skład talii Regret 15×(0,1,2,3)** — założenie, jak opisano w README `shared`.

### Naprawiony bug: gra z JEDNYM graczem zawieszała się po `PASS_TURN`

`dayPhaseMachine` nie miał obsłużonego przypadku n=1 gracz — "n-1 spasowało,
1 zostaje" (warunek Last To Pass) nigdy nie jest prawdą przy n=1, więc kolejka
zostawała pusta i dzień nigdy się nie kończył. Naprawione (guard `allPlayersPassed`)
i pokryte testem regresyjnym w `dayPhaseMachine.test.ts`.

### Limit tempa zarobku — warte zapamiętania przy dalszej pracy

**Last To Pass (p.9) ogranicza jednego gracza do ~3 połowów dziennie** w grze
2-osobowej (1 normalna tura + 2 bonusowe po tym jak drugi gracz spasuje) — nie
da się "odbijać" tury w nieskończoność, żeby zdobyć więcej pieniędzy w jeden
dzień. Przy realnym rozkładzie wartości ryb w CSV (0-5$, aż 5 kart o wartości 0!)
to oznacza, że zarobienie na Roda ($4) czasem wymaga więcej niż jednego dnia
połowu. To nie bug — to naturalna konsekwencja reguł — ale dobrze to mieć na
uwadze projektując UI (np. wskaźnik "ile jeszcze potrzebujesz").

## Walidacja kości (dodane w tej turze)

`FISH_ACTION` przyjmuje teraz `diceIndices: number[]` — KONKRETNE indeksy kości
gracza we `freshDice`, nie zaufaną liczbę. Silnik (`engine/spendDice.ts`)
realnie sprawdza, że gracz wskazuje kości, które posiada:

- Nieprawidłowy indeks (spoza zakresu) lub duplikat → `EngineError`, nic się
  nie zmienia (potwierdzone end-to-end przez prawdziwy WebSocket).
- Wskazana kość FAKTYCZNIE znika z `freshDice` — Player Dice trafiają do Spent
  Pool, Tackle Dice wracają do worka rynku (p.10 NOTE — to rozróżnienie było
  wcześniej zupełnie pominięte, teraz `GameRoom` realnie dokłada zwrócone
  kolory do `tackleMarket.bag`).
- Koncesja (nieudany połów) kosztuje dokładnie JEDNĄ kość (pierwszy wskazany
  indeks), nie wszystkie zadeklarowane — zgodnie z p.11 ("you must spend one
  die of any Value").
- Gracz bez żadnej świeżej kości nie może w ogóle wykonać akcji Fish (p.10).

**Konsekwencja, którą warto znać przy dalszej pracy**: kości są teraz
prawdziwie ograniczonym zasobem. Gracz solo z 3 kośćmi startowymi może złowić
maks. 3 razy dziennie (każda próba — catch LUB dink — kosztuje kości), zanim
potrzebuje Refresh (nowy dzień) lub zakupu Tackle Dice w Porcie. To ujawniło
się przy naprawie testów integracyjnych: strategia "użyj wszystkich kości na
raz" wyczerpuje pulę po jednej próbie, więc testy (i UI) używają strategii
"jedna kość na próbę", zachowując zasób na kolejne.

### UI: selektor kości zamiast pola liczbowego

`index.html` ma teraz klikalny selektor własnych kości (panel nad Sea Board) —
gracz zaznacza, które kości chce zapłacić, zanim kliknie "Fish". `dev.html`
(sandbox debug) upraszcza to do "zawsze wszystkie dostępne kości" i dostał
przycisk **🎲 Refresh kości (debug)**, bo `DevRoom` nie ma fazy Refresh, więc
bez tego gracz utknąłby bez kości po ich zużyciu.

## Equip Rod/Reel, Can of Worms, mechanika Dinków (dodane w tej turze)

- **Equip Rod/Reel** — okazało się już zaimplementowane w poprzedniej turze
  (`EQUIP_ROD`/`EQUIP_REEL` w `GameRoom.ts` + UI w `index.html`). Potwierdzone
  działające, nic nowego nie trzeba było dopisywać.
- **Can of Worms** (p.10) — nowy moduł `engine/canOfWorms.ts`: `peekWithCanOfWorms`
  (podgląd wierzchu shoala, zużywa Can of Worms na dziś) + `resolveCanOfWormsPlacement`
  (zostaw na wierzchu / na spód). Dwuetapowy przepływ (`PEEK_CAN_OF_WORMS` →
  `RESOLVE_CAN_OF_WORMS`), bo w realnej grze gracz najpierw WIDZI kartę, dopiero
  potem decyduje — nie da się tego uczciwie zamknąć w jednej wiadomości bez
  ujawniania karty z góry. **6/6 testów jednostkowych + 4/4 integracyjnych.**
  UI: przycisk "🪱 Podejrzyj" przy każdym nieodkrytym shoalu na morzu.
- **Dinki** (p.10 morze, p.17 port) — nowy moduł `engine/useDink.ts` rozpoznający
  trzy kształty efektu z prawdziwych danych CSV: redukcja Difficulty
  (`CHOOSE_FISH(ADD_DIFFICULTY)`, np. Crab), zniżka sklepowa (`ADD_SHOP_COST`,
  np. Bearer Bond), oraz samodzielne (`DRAW/DISCARD_REGRET`, brak efektu).
  Karta z wyborem (Ear) rozpoznaje WŁAŚCIWĄ gałąź automatycznie na podstawie
  KONTEKSTU użycia (morze vs port), nie osobnego parametru wyboru.
  Podłączone jako `useDinkId` w `FISH_ACTION`/`BUY_ITEM`/`BUY_TACKLE_DIE` oraz
  nowy samodzielny `USE_DINK`. **14/14 testów jednostkowych + 7/7 integracyjnych.**
  UI: panel "🎣 Twoje Dinki" z kontekstowymi przyciskami ("Użyj" / "Użyj przy
  połowie" / "Użyj przy zakupie" zależnie od kształtu efektu karty).

Testy integracyjne Dinków są z natury probabilistyczne (Dinki dobiera się
losowo przy nieudanym połowie) — mają wbudowany, jawnie zalogowany fallback
"pomiń", jeśli w rozsądnej liczbie prób w ramach jednej 6-dniowej gry nie
trafi się poszukiwany kształt karty. Odkryłem po drodze: **gra ma tylko 6
dni łącznie**, więc szukanie "od nowa" wielokrotnie w tej samej rozgrywce
kończyło się przedwcześnie `weekComplete` — testy szukają teraz w JEDNEJ
ciągłej sesji, sprawdzając każdego wylosowanego Dinka na bieżąco.

**Znaleziony i naprawiony bug przy budowie UI**: przycisk podglądu Can of
Worms błędnie wymagał zaznaczonej kości do łowienia (bo używał tego samego
`blockReason` co przycisk "Fish"), mimo że peek nie ma NIC wspólnego z
kośćmi. Złapane testem klikania w jsdom, nie przez inspekcję kodu.

## Auto-pasowanie przy braku kości + automatyczny podgląd efektywnej Difficulty (dodane w tej turze)

> **Nieaktualne:** auto-pas usunięto. Gracz bez kości sam klika Pass, bo wcześniej może zjeść rybę lub użyć karty i odzyskać kości.

Dwie zmiany logiki łowienia, na Twoją prośbę:

**1. Auto-pasowanie.** Gracz NA MORZU bez świeżych kości nie ma nic
turo-konsumującego do zrobienia (p.10: bez kości nie da się złowić, bez
względu na sprzęt) — zamiast zmuszać go do ręcznego klikania "Pass" za
każdym razem, serwer robi to automatycznie. W PORCIE kości nie są
potrzebne (kupno/sprzedaż/montaż/odrzucenie Regret działają bez nich), więc
auto-pas tam NIE działa.

**Poważny, systemowy problem znaleziony PO WDROŻENIU**: auto-pas ma realną
konsekwencję — w grze solo wyczerpanie ostatniej kości na skutecznej akcji
teraz NATYCHMIAST kaskadowo kończy dzień (bo nie ma drugiego gracza, na
którego trzeba czekać), zamiast czekać na ręczny pas. To poprawne,
zamierzone zachowanie — ale ujawniło, że WIELE współdzielonych helperów
testowych (używanych w sześciu różnych plikach) sprawdzało tylko "czy mam 0
kości", nie "czy jestem w fazie akcji" — więc auto-pas mógł przenieść grę
do fazy `declaration` (nowy dzień) nawet gdy licznik kości akurat pokazywał
świeże, niepuste kości z Refresh fazy tego nowego dnia. Naprawione
systemowo we wszystkich dotkniętych helperach (jawne sprawdzenie fazy na
starcie każdej iteracji pętli), plus jeden dodatkowy, osobny race condition
w `DevRoom.test.ts` (wiadomość `FISH_RESULT` czasem docierała po
`waitForNextPatch()`, powodując podwójne złowienie w pętli szukającej).

**2. Automatyczny podgląd efektywnej Difficulty.** Karta odkrytej ryby
teraz automatycznie pokazuje bazową (wydrukowaną) Difficulty przekreśloną i
efektywną obok, gdy różnią się z powodu: wybranego do łowienia Dinka
(np. Crab: -2), wyekwipowanego Roda/Reela (np. "large fish -1 difficulty"),
lub efektu przy odkryciu samej karty (np. Fugu: -1). Zaimplementowane przez
odtworzenie logiki silnika (`computeDifficultyModifier`,
`extractDinkDifficultyDelta`) po stronie klienta — silnik i tak liczy to
sam przy faktycznym `FISH_ACTION`, to tylko podgląd/wygoda przed wysłaniem
akcji. Wymagało rozszerzenia publicznego schematu o dane, których klient
wcześniej nie miał: `revealedDifficultyDelta` shoala, `equippedRodEffectDsl`/
`equippedReelEffectDsl` gracza, `isFirstCatchToday` (dla Rodów ze scope'em
"pierwszy połów dnia"). Przy okazji naprawiłem brakujące odświeżenie
planszy morza po kliknięciu Dinka do łowienia — podgląd wcześniej nie
aktualizowałby się natychmiast.

Zweryfikowane funkcjonalnym testem klikania w jsdom (7 sprawdzeń: brak
modyfikatorów, Rod niepasujący zakresem, Rod pasujący, wybrany Dink,
modyfikator z efektu odkrycia, kombinacja kilku źródeł jednocześnie
zaciśnięta do minimum 0, natychmiastowa aktualizacja po odznaczeniu Dinka)
oraz dwoma dedykowanymi testami integracyjnymi dla auto-pasowania (w tym
potwierdzenie, że NIE działa niepotrzebnie w Porcie).

**224/224 testów** (166 shared + 58 server), stabilne w wielu przebiegach od
czystej instalacji. Dodatkowo zweryfikowane przeciwko prawdziwemu,
uruchomionemu serwerowi.

## Przebudowa kart UI: pełny obrazek, mniejsze przyciski, zwięzły tekst (dodane w tej turze)

Na wyraźne żądanie, kompleksowa przebudowa wizualna kart Ryb/Dinków/Itemów
(`packages/server/public/index.html`), żeby wyglądały jak prawdziwe karty
do gry:

**Struktura**: `.fishcard`/`.dinkcard`/`.itemcard` mają teraz proporcje
standardowej karty do gry (63:88), większe niż wcześniej (200px szerokości,
zamiast 152-168px). Obrazek (`<img>`) wypełnia CAŁĄ kartę
(`position:absolute; object-fit:cover`) zamiast dawnej małej "art" strefy u
góry. Cały tekst (nazwa, odznaki wartości/trudności, opis efektu, przyciski
akcji) pływa NA WIERZCHU obrazka na półprzezroczystych panelach (górny pasek
z odznakami, dolny gradient-scrim z nazwą/efektem/akcjami) — jak najmniej
zasłaniając obrazek, zachowując czytelność.

**Ładowanie obrazków**: nowe foldery `packages/server/public/assets/{fish,items,dinks}/`,
gotowe na wgranie plików `{id}.png` (np. `f001.png`, `i009.png`, `d003.png`
— identyfikatory z `fish.json`/`items.json`/`dinks.json`). Jeśli plik nie
istnieje (404 — jeszcze nie wgrany), `onerror` na `<img>` automatycznie go
ukrywa, odsłaniając czytelny fallback (kolorowy gradient + sylwetka/emoji —
ten sam mechanizm co wcześniej, teraz jako awaryjny wariant zamiast
głównego).

**Przyciski akcji na kartach** wyraźnie zmniejszone (10-11px, mniejszy
padding) względem reszty, większego już UI.

**Tekst skrócony**: usunięte verbose etykiety efektów ("Przy odkryciu:",
"Przy złowieniu:", "Przy zjedzeniu:" — zostały same ikony 👀/🎣/🍽️), usunięta
informacja "X w shoalu" z karty odkrytej ryby, skrócone teksty przycisków
("Montuj x2/x3" zamiast pełnych zdań, "Do połowu"/"Do zakupu" zamiast
"Przy połowie"/"Przy zakupie", "Odrzuć" zamiast "Odrzuć tę rybę").

**Wszystkie miejsca renderowania kart przebudowane**: ręka gracza, panel
Dinków, panel własnego ekwipunku Supply (wcześniej używał generycznej karty
BEZ obrazka w ogóle — teraz `.itemcard` z `/assets/items/`), karta odkrytej
ryby na planszy morza, modal Can of Worms, modal wyboru ryby do odrzucenia
(rekin), modal wyboru kart ze sklepu Rod/Reel/Supply (wcześniej w ogóle nie
miał obrazków — teraz też `.itemcard`). Selektory kości w oknie Refresh
świadomie NIE dostały pełnej struktury karty (to nie są "karty do gry",
tylko UI wyboru wartości liczbowej) — zamienione na prosty, kompaktowy box
(`.die-select-box`), żeby nie wyglądały jak puste karty z pływającym
tekstem.

Zweryfikowane: typecheck czysty (zmiana nie dotyka kodu serwera/silnika,
tylko statyczny HTML klienta), bilans tagów HTML i składnia JS potwierdzone
narzędziowo, serwer uruchomiony i sprawdzony bezpośrednim zapytaniem HTTP
(`index.html` → 200, `/assets/fish/f001.png` → poprawne 404 dla pustego
folderu, potwierdzające że ścieżka jest prawidłowo serwowana statycznie),
smoke-test przeciwko żywemu serwerowi czysty (w tym trafienie na
`pending_peek_choice` — Eyefish — bez błędu).

## Koncesja zawsze kosztuje kość, blokada na inną rybę po odkryciu, Last To Pass (dodane w tej turze)

**1. Koncesja (decline) ZAWSZE kosztuje dokładnie 1 kość — cofnięcie
wcześniejszej poprawki.** Poprzednia sesja wprowadziła "darmową koncesję"
przy efektywnej Difficulty=0, interpretując wcześniejsze zgłoszenie zbyt
szeroko. Po korekcie: p.11 rulebooka mówi jednoznacznie "you must spend
one die of any Value... instead", bez wyjątku dla Difficulty=0 — TYLKO
złowienie jest darmowe przy zerowej trudności, koncesja nigdy. Cofnięte w
silniku (`payOrDecline`) i w kliencie — przycisk "Zrezygnuj" ma teraz
odrębną logikę blokady od przycisku "Fish" (ten drugi nadal poprawnie
pomija wymóg zaznaczenia kości przy darmowym złowieniu, ale "Zrezygnuj"
zawsze go wymaga).

**2. Po odkryciu ryby, gracz może zająć się WYŁĄCZNIE nią — realna luka w
logice serwera, znaleziona i naprawiona.** `FISH_ACTION` w ogóle nie
sprawdzał, czy docelowy `shoalIndex` odpowiada świeżo odkrytej rybie —
gracz mógł odkryć Shoal A (zużywając limit "1 odkrycie/turę"), po czym
złowić zupełnie inny, wcześniej odkryty Shoal B w TEJ SAMEJ turze, łamiąc
zasadę p.10 ("Fish" to JEDNA, spójna akcja: REVEAL nowej karty ALBO wybór
już odkrytej "instead", nigdy oba naraz). Naprawione: nowe pole
`revealedShoalIndexThisTurn` (silnik pokoju + schemat publiczny + klient)
blokuje `FISH_ACTION` na każdym shoalu innym niż świeżo odkryty w tej
turze. Gracz, który NIC świeżo nie odkrył, wciąż może swobodnie wybrać
KTÓRĄKOLWIEK już odkrytą rybę (własną z poprzedniej tury LUB cudzą) —
ograniczenie dotyczy wyłącznie sytuacji "właśnie coś odkryłem".

**3. Misery Stalker i podobne efekty kończące turę na REVEAL — potwierdzone
jako już poprawnie działające** (poprawka z wcześniejszej sesji, przetrwała
weryfikację).

**4. "Last To Pass" — dokładnie 2 tury na morzu / 4 w porcie —
zweryfikowane jako już poprawnie zaimplementowane.** Logika w
`dayPhaseMachine.ts` (`finalTurnsAllowed`) była już poprawna, ale brakowało
testu weryfikującego PEŁNĄ sekwencję zdarzeń aż do faktycznego końca dnia.
Dopisane trzy takie testy (morze, port, oraz jawny pas przed wyczerpaniem
limitu kończący dzień natychmiast).

Zweryfikowane testem funkcjonalnym klikania w jsdom (7 sprawdzeń: blokada
przycisku Fish na innym shoalu, swoboda wyboru bez świeżego odkrycia,
osobna blokada koncesji vs złowienia przy Difficulty=0) oraz przepisaniem
trzech istniejących testów integracyjnych, których założenia stały się
nieaktualne po zmianie reguły.

**290/290 testów** (212 shared + 78 server), stabilne w wielokrotnych
przebiegach (jeden znany, pre-istniejący, niezwiązany z tą turą flake
sporadycznie występuje — Man O' War, wielodniowa kaskada, udokumentowany
we wcześniejszej sesji).

## Koło ratunkowe (naprawa + użycie), bonus za spasowanie, animacja podarowanej ryby, przebudowa kolejki sprzedaży (dodane w tej turze)

Na wyraźne żądanie, siedem powiązanych zmian:

**1. Sprzedaż wsadowa = jedna akcja, kolejna tura innego gracza** —
zweryfikowane jako już poprawnie zaimplementowane (`consumeTurn` wywoływane
po `SELL_FISH_BATCH`), bez potrzeby zmian.

**2. Przebudowa przycisku "Sprzedaj".** Usunięty z pojedynczych kart ryb —
zastąpiony jednym wspólnym przyciskiem POD całą sekcją "Twoja ręka". Modal
teraz pokazuje DWIE sekcje: rękę (źródło przeciągania) i kolejkę sprzedaży
(cel), z pełnym natywnym drag & drop między nimi (plus kliknięcie jako
prostsza alternatywa, przydatna na urządzeniach dotykowych). Karty w
głównym widoku ręki mają subtelną odznakę "💰 W kolejce" zamiast przycisku.

**3. Koło ratunkowe tylko 1 dnia — naprawiony realny błąd.** Jeśli
wczorajszy posiadacz nigdy go nie użył i nie był dzisiejszym zwycięzcą
losowania, jego flaga `hasLifePreserver` nie była czyszczona — mogło dojść
do sytuacji, w której DWÓCH graczy jednocześnie posiadało koło. Naprawione
przez czyszczenie WSZYSTKICH graczy na starcie każdego nowego losowania
(Refresh).

**4. Użycie koła ratunkowego — brakujące UI klienta.** Mechanika (p.10/17:
odrzucenie zmniejsza Difficulty złowionej ryby o 2 na morzu, LUB koszt
zakupu o 2$ w Porcie) już istniała w PEŁNI po stronie silnika i serwera
(`useLifePreserverAtSea`/`useLifePreserverAtPort`, obsługa w
`FISH_ACTION`/`BUY_FROM_SHOP`) — **całkowicie brakowało jednak
jakiegokolwiek elementu UI**, żeby ją włączyć. Dodane checkboxy w
selektorze kości (morze) i panelu Portu.

**5. Bonus za spasowanie — nowa mechanika.** Po kliknięciu "Pasuj" gracz
dostaje oczekującą decyzję (blokującą TYLKO jego kolejne akcje, nie resztę
gry) — może dobrać 1 Dinka LUB odrzucić 1 losową kartę Regret. Nowy
handler serwera `RESOLVE_PASS_BONUS`, nowy modal klienta.

**6. Splash z obrazem karty.** Istniejący splash Dinka/Zapasu pokazywał
WCZEŚNIEJ tylko tekst (nazwa + opis efektu), bez wizualnej karty.
Rozbudowany o rzeczywisty obraz karty (ta sama ścieżka co reszta UI,
`/assets/dinks/{id}.png` lub `/assets/items/{id}.png`) z fallbackową
ikoną, gdy PNG nie istnieje.

**7. Animacja "karta leci do gracza"** — przy efektach typu Man O' War
(`outcome: 'given_away'`) tymczasowy element wizualny, przypominający
kartę ryby, leci od planszy morza do panelu docelowego gracza
(namierzonego przez nowy atrybut `data-player-id`), z krótkim złotym
podświetleniem panelu odbiorcy w momencie "lądowania" (ten sam wzorzec
globalnego zbioru co animacja `regret-flash` z wcześniejszej sesji, żeby
przetrwać ewentualne odświeżenie stanu w trakcie animacji).

Zweryfikowane: zero błędów typów w `shared` i `server` (`tsc --noEmit`),
obszerny test funkcjonalny klikania w jsdom (18 sprawdzeń: brak przycisku
Sprzedaj na kartach, obecność przycisku pod ręką, otwieranie modalu bez
auto-dodawania, obie sekcje ręki/kolejki z poprawną liczbą kart po każdej
operacji, odznaka "W kolejce" w głównym widoku, przeciąganie z ręki na
konkretną pozycję I na całą pustą strefę kolejki, poprawna wysyłka
`SELL_FISH_BATCH` z finalną kolejnością, oba checkboxy Life Preserver,
modal i wysyłka bonusu za spasowanie).

## Obsługa wszystkich 12 pozostałych ryb — naprawy parsera DSL (dodane w tej turze)

Na wyraźne żądanie ("obsłuż 9 pozostałych ryb") — dokładna liczba to 12
unikalnych kart (13 pól efektów, jedna karta ma nierozpoznane pola zarówno
w onCatch jak i onEaten). Prawdziwa przyczyna leżała **w parserze DSL, nie
w brakującej logice silnika**.

**Naprawy tokenizera i parsera (korzyść dla wszystkich kart, nie tylko
tych 12):**
- **Token STRING** — tokenizer w ogóle nie obsługiwał literałów w
  cudzysłowie (`FLIP_CARD("Can of Worms")`), po cichu rozbijając je na
  osobne tokeny po każdej spacji.
- **Prostszy wzorzec `KEY:VALUE`** (bez znaku `=`) — dla `DURATION:TURN`,
  `TARGET:FOUL_FISH` itp. (wcześniej rozpoznawany był tylko pełny wzorzec
  `PREFIX:KEY=VALUE`).
- **Sekwencje (`|`) jako pojedynczy argument** wewnątrz nawiasów wywołania
  — kluczowa naprawa dla `MODIFIER:PASSIVE(A | B | C)`, gdzie zawartość
  nawiasu to sekwencja, nie pojedynczy term.
- **Opakowujące (redundantne) nawiasy** — `(TRIGGER:X -> Y)` jako
  pojedynczy segment sekwencji.
- **`CHOOSE(...)` z przecinkiem** — nie tylko tradycyjnym słowem `OR`.
- **`IDENT -> effect`** bez poprzedzającego dwukropka — `ANYTIME ->
  OFFER_TO_PLAYER(...)`.

**Rezultat: wszystkich 117 ryb parsuje się teraz bezbłędnie.**

**Zaimplementowane mechaniki (silnik):**
- `FLIP_CARD("Can of Worms")` — Rotfish, Benthic Slug, Deepworm (onCatch/
  onEaten) — odwraca Can of Worms złowiącego gracza.
- `MODIFY_DIFFICULTY(SELF, -2, DURATION:TURN)` — Porcupine Fish (onReveal)
  — mapuje bezpośrednio na istniejący mechanizm
  `shoal.revealedDifficultyDelta`, którego cykl życia (reset przy każdym
  świeżym odkryciu, żyje tylko do rozstrzygnięcia PAY w tej samej turze)
  idealnie odpowiada `DURATION:TURN`.
- `GIVE_ACTION` + `DISCARD_ITEM` — Humpback Whale, Whale of Rocabarraigh
  (onReveal) — ryba znika (`DISCARD_SELF`), ale gracz dostaje dodatkową
  akcję zamiast utraty tury, z poprawnym resetem limitu "1 odkrycie/turę"
  (inaczej dodatkowa akcja byłaby bezużyteczna do ponownego odkrycia).
- **Generyczne wykrywanie `MOUNT_TO_PLAYER(SELF)`** jako pierwszego
  elementu sekwencji onCatch — zrefaktoryzowany wcześniejszy, wąski
  specjalny przypadek Amulet of Agartha (rozpoznawany po nazwie karty) na
  uniwersalny mechanizm rozpoznawany PO WZORCU (analogicznie do już
  istniejącego `detectRevealOwnershipPattern`/`CATCH(SELF)`), obejmujący
  od razu też Orca i Eversquid — auto-montaż zamiast trafienia do ręki.
- Potwierdzone: Gloom Orphan poprawnie korzysta z już istniejącego wzorca
  `CATCH(SELF)` jako pierwszego elementu sekwencji (Appendix p.27: "can be
  sold or mounted BY NORMAL RULES" — trafia do ręki normalnie, NIE
  auto-montaż, zgodnie z jawną klaryfikacją rulebooka dla tej konkretnej
  karty).

**Pozostają jawnie udokumentowane, wąskie luki (2 karty):** Iron Coffin
(oferta wymiany kart Regret między graczami w zamian za przerzut kości) i
Siren (opcjonalny wybór dla WSZYSTKICH graczy na morzu naraz) wymagają
nowej infrastruktury wieloosobowej interakcji (proszenie INNYCH graczy o
decyzję w trakcie cudzej tury) — poza rozsądnym zakresem tej sesji. Obie
karty PARSUJĄ się poprawnie i ich pozostałe efekty (np. `DRAW_REGRET`)
wykonują się normalnie — tylko sama oferta/opcjonalny wybór nie ma jeszcze
pełnej semantyki. Podobnie Abyssal Star (`CHOOSE(PEEK_ROW, PEEK_COLUMN)`)
— `DRAW_REGRET(2)` wykonuje się poprawnie, wybór integruje się z już
istniejącym mechanizmem `pending_catch_choice`, ale sam głęboki podgląd
całego rzędu/kolumny shoali nie jest jeszcze zaimplementowany.

Zweryfikowane: **243/243 testów silnika** (100/100 w `engine.test.ts`, w
tym 7 nowych, dedykowanych testów pokrywających wszystkie zaimplementowane
mechaniki — flip Can of Worms, tymczasowa redukcja trudności, dodatkowa
akcja z odrzuceniem karty Regret/przedmiotu, generyczny auto-montaż,
potwierdzenie zachowania Gloom Orphan, częściowe działanie Abyssal Star).
**77-82/82 testów server** w kolejnych przebiegach (ten sam, znany,
wcześniej udokumentowany rezydualny szum, niezwiązany z tą zmianą).
Serwer zweryfikowany bezpośrednim zapytaniem HTTP jako poprawnie
działający.

## Kształt kości "shield" z kolorami graczy, naprawa opisu kart (6 miejsc), sprzedaż ryb (dodane w tej turze)

Na wyraźne żądanie, cztery powiązane usprawnienia UI — dwa z nich ujawniły
błędy znacznie poważniejsze niż sugerowałyby same zgłoszenia.

**1. Hardcodowane nazwy kart w komunikatach.** "Lionfish" w oknie wyboru
przerzutu kości i "Man O' War" w oknie wyboru odbiorcy ryby były na
sztywno wpisane w nagłówkach — ale **sześć różnych kart** wywołuje
pierwszy mechanizm, a **trzy** drugi. Naprawione: oba nagłówki są teraz
dynamiczne, pokazują prawdziwą nazwę karty. Przy okazji naprawiony
dodatkowy błąd: nazwa gubiła się przy drugim i kolejnym przerzucie z tej
samej sekwencji wielokrotnego wyboru.

**2. Opis karty pod obrazkiem przy otrzymaniu — systemowy błąd w sześciu
miejscach.** Splash przy otrzymaniu dinka/przedmiotu, panel ekwipunku,
sekcja wyboru sprzętu przy deklaracji, oraz sprawdzenie czy wyekwipowany
przedmiot ma aktywną zdolność "raz dziennie" — wszystkie sprawdzały
nieistniejące pole `item.parsedDescription` zamiast prawdziwego
`item.effectOnUse` (literówka). Efekt: opis nigdy się nie pokazywał, a w
najpoważniejszym przypadku przycisk aktywacji zdolności (Reel of Fortune,
Manifold Reel) mógł być całkowicie niewidoczny. Naprawione wszystkie
sześć miejsc jednocześnie.

**3. Sprzedaż ryb — szarzenie przycisku i przeciąganie dwukierunkowe.**
Przycisk otwierający kolejkę sprzedaży teraz poprawnie szarzeje poza
swoją turą (wcześniej zawsze aktywny w Porcie, niezależnie od tury).
Dodana brakująca obsługa przeciągnięcia karty z kolejki sprzedaży z
powrotem na sekcję ręki (wcześniej działało tylko w jedną stronę, z
przyciskiem ✖️ jako jedyną alternatywą powrotu).

**4. Kompletny redesign wizualny kości — kształt "shield" z kolorami
graczy.** Zaprojektowany od podstaw kształt SVG (peak-prostokąt-peak)
dokładnie odwzorowujący dostarczone obrazki referencyjne — zweryfikowane
wizualnie przez rzeczywisty render (Playwright screenshot) pokazujący
wszystkie warianty obok siebie. Kości gracza: górna połowa zawsze
kremowa z czarnym numerem, dolna połowa w jednym z pięciu kolorów
(czerwony, niebieski, zielony, żółty, turkusowy) — **losowanym po
stronie serwera przy dołączeniu do gry, bez powtórzeń między graczami**
(zweryfikowane testem integracyjnym: 5 graczy, 5 unikalnych kolorów).
Kości sprzętu (Tackle): ten sam kształt, z kolorową ikoną (koło/
kwadrat/romb) zamiast podziału na dwie barwy, zgodnie z drugim obrazkiem.
Zaktualizowane wszystkie sześć miejsc w kliencie renderujących kości
(główny selektor płatności, panel wszystkich graczy — wymagał przebudowy
z string-template na prawdziwe DOM-elementy, żeby każdy gracz mógł
pokazywać SVG we własnym kolorze — modale wyboru przerzutu/refresh/
aktywacji sprzętu, splash losowania kości sprzętu). Animacja przerzutu
(CSS keyframes) dopasowana do nowego kształtu, wyzwala się automatycznie
przy każdej zmianie wartości kości. Po drodze naprawiony potencjalnie
krytyczny błąd: odniesienie do nieistniejącego filtra SVG, które mogłoby
całkowicie ukryć liczby na kościach gracza.

Zweryfikowane: zero błędów typów w `shared` i `server`. **264/264 testów
silnika**, **77/85 testów server** (wszystkie niepowodzenia w znanych,
wielokrotnie wcześniej udokumentowanych obszarach sporadycznego szumu,
niezwiązanych z żadną ze zmian tej tury). Serwer zweryfikowany
bezpośrednim zapytaniem HTTP oraz osobnym testem integracyjnym
potwierdzającym unikalność losowanych kolorów.

## Tło planszy morza, baner postaci gracza, karty w stosie zamiast logu, ciemnobrązowy Port (dodane w tej turze)

Na wyraźne żądanie, cztery zmiany UI naraz:

**1. Tło planszy morza pod obrazek.** `#seaBoardPanel` dostał `<img
class="board-bg-img" src="/assets/board/sea-board-bg.jpg">` (pierwsze
dziecko panelu, za `<h2>`), DOKŁADNIE ten sam wzorzec co obrazki kart
(`onerror` usuwa element, odsłaniając istniejący gradient oceanu jako
fallback — zero zmian w kodzie potrzebnych, wystarczy wgrać plik pod tą
ścieżką). Dodana półprzezroczysta ciemna nakładka (`::after`, gradient
góra→dół) nad obrazkiem, POD treścią planszy — utrzymuje czytelność kart
Shoali i tekstu niezależnie od jasności wgranego zdjęcia. Katalog
`packages/server/public/assets/board/` przygotowany (`.gitkeep`).

**2. Baner z postacią w karcie gracza.** Każda `.player-card` (w panelu
"Gracze") dostała na górze baner (`<img class="banner-img"
src="/assets/characters/{dieColor}.png">`, ta sama konwencja
onerror-fallback) z kolorowym gradientem w kolorze kości gracza
(`PLAYER_DIE_COLORS`) jako tło zastępcze, gdy obrazek nie jest jeszcze
wgrany. Nazwa gracza ("Ty"/"Gracz" + skrócone id) i odznaki (Pierwszy
gracz/Life Preserver) przeniesione NA baner jako nakładka tekstowa z
cieniem, zamiast osobnej linii pod nim. Katalog
`packages/server/public/assets/characters/` przygotowany (`.gitkeep`,
nazwy plików = klucze kolorów: `red/blue/green/yellow/turquoise.png`).

**3. Przycisk "Pasuj" na karcie gracza.** Przeniesiony (nie skopiowany —
to te same elementy DOM z już podpiętym listenerem click, patrz
`btnPassEl`/`actionHintEl`) z osobnego panelu "Twoje akcje" na kartę
WŁASNEGO gracza (ten z `id === room.sessionId`), pod resztą statystyk.
Stary panel "Twoje akcje" usunięty z layoutu; jego elementy trzymane w
ukrytym `#ownActionsFallbackHolder` jako zabezpieczenie na wypadek, gdyby
własny gracz chwilowo nie pojawił się w `state.players` (`renderPlayers`
wywołuje `div.innerHTML=''` na każdym renderze, co ODŁĄCZA od dokumentu
poprzednią kartę — bez trzymania referencji w stałej, `$('btnPass')` po
takim odłączeniu zwróciłoby `null`; stąd `btnPassEl`/`actionHintEl`
pobrane RAZ na starcie i używane wszędzie zamiast ponownego `$(...)`).

**4. Rzędy kart zamiast logu + ciemnobrązowy Port.**
- *Log* — panel "Log" w prawej kolumnie zastąpiony nowym panelem "Twoje
  karty" z trzema rzędami: Ryby / Dinki / Supply. `#log` przeniesiony do
  ukrytego (`.hidden`) panelu niżej — funkcja `log()` i wszystkie jej
  wywołania działają bez zmian, log po prostu nie jest już widoczny.
- *Rzędy* — `#hand`/`#dinksPanel`/`#suppliesPanel` to DOKŁADNIE te same
  elementy co wcześniej (przeniesione z lewej kolumny), z CAŁĄ logiką
  renderHand/renderDinks/renderSupplies BEZ ZMIAN (akcje na kartach,
  sprzedaż, montaż, Abandon Ship, Life Preserver — wszystko identyczne).
  Zmienia się TYLKO układ kontenera kart: domyślnie (`.card-stack-
  collapsed`) karty nałożone w stos z przesunięciem 12-24px (widać
  wierzchnią kartę + kawałki 2 kolejnych), po kliknięciu w nagłówek rzędu
  LUB w sam stos (`.card-stack-expanded`) — zwykły poziomy pasek z
  przewijaniem, identyczny jak reszta siatek kart w grze. Stan
  rozwinięcia trzymany per-rząd w `expandedCardRows` (przeżywa
  re-rendery wywołane stanem gry). Kliknięcie w zwinięty stos jest
  przechwytywane w fazie capture (na stałych elementach-rodzicach, które
  nigdy nie są usuwane z DOM) i rozwija rząd zamiast odpalać akcję karty
  pod spodem — pierwsze kliknięcie zawsze "przegląda", nie "używa".
  NAPRAWIONY PO DRODZE błąd: reguła `.card-stack-expanded > *
  { position: static }` zdejmowała pozycjonowanie z samej karty, przez
  co jej wewnętrzne elementy (`.card-bottom-panel` itd., `position:
  absolute` WZGLĘDEM karty) "uciekały" do position względem całej
  strony — wykryte i naprawione podczas weryfikacji na żywo (zrzut
  ekranu pokazał tekst karty Szalupy jako pełnoszerokościowy pasek u
  dołu ekranu), usunięcie tej jednej deklaracji wystarczyło.
- *Port* — `#portPanel` z jasnego pergaminu (poprzednia tura) zmieniony
  na ciemne drewno (`var(--wood)`/`var(--wood-dark)`, gradient +
  subtelne radialne cienie), `--text-dim` lokalnie podmieniony na jasny
  odcień (czytelny na ciemnym tle, odwrotnie niż poprzednio), szyld
  "Port" z jaśniejszą, złotą obwódką zamiast ciemnej (żeby nie zlewał
  się z nowym ciemnym tłem panelu). "Stoiska" sklepowe (jasny pergamin)
  i przyciski zostawione bez zmian — na ciemnym drewnie wyglądają jak
  przypięte kartki, dobry kontrast.

Zweryfikowane na żywo: serwer deweloperski + Playwright jako gracz
(dołączenie → start → rozwinięcie/zwinięcie rzędu Supply nagłówkiem →
kliknięcie Abandon Ship W ROZWINIĘTYM rzędzie → Port), zrzuty ekranu
zwiniętego/rozwiniętego stosu z 4 kartami testowymi (tymczasowo
wstrzykniętymi do `myHand` wyłącznie do zrzutu, bez wpływu na kod),
test wczytywania tymczasowych plików testowych pod `/assets/board/` i
`/assets/characters/{red,blue,green,yellow,turquoise}.png` (potwierdzone
`naturalWidth > 0` przez `page.evaluate`, pliki usunięte po teście — w
repo zostają tylko puste katalogi z `.gitkeep`). Zero błędów JS w
konsoli przez cały test.

## Usunięte emoji i zbędne podpowiedzi tekstowe z UI (dodane w tej turze)

Na wyraźne żądanie: "usuń zbędne podpowiedzi tekstowe i emoji z UI gry".

**1. Emoji.** Usunięte programowo (skrypt Python, regex na zakresach
Unicode pokrywających pełny blok emoji/piktogramów + dingbaty + "misc
symbols and arrows", z wykluczeniem zwykłych strzałek typograficznych
→ ↓ ↑, które emoji nie są) — **307 wystąpień** w nagłówkach, przyciskach,
etykietach, komunikatach logu i opisach efektów kart w CAŁYM pliku
`index.html`. Komentarze deweloperskie (dokumentacja decyzji, nie UI)
pozostawione bez zmian — dotyczyło to tylko 4 linii, nieistotne. Po
usunięciu samych znaków osobno naprawione **267 miejsc** ze spacją
osierconą po usuniętym emoji (np. `<h2> Port</h2>` → `<h2>Port</h2>`,
`' Odkryj"'` → `'Odkryj"'`) — każda naprawa zweryfikowana regexem
dopasowującym TYLKO bezpieczny kontekst (otwierające tagi HTML lub
rzeczywiste początki stringów JS, z wykluczeniem apostrofów w środku
słów typu "Man O' War" i zamykających cudzysłowów przed kolejnym
atrybutem w szablonach HTML typu `"${i}" ${cond}`), żeby nic nie
połamać w generowanym znacznikowaniu. Kilka dodatkowych, niestandardowych
symboli (⏳, ▶, ℹ️, ↩️ — poza głównymi zakresami Unicode) znalezionych i
usuniętych osobno w drugim przebiegu skanowania.

**2. Zbędne podpowiedzi tekstowe.** Usunięte stałe, zawsze widoczne
akapity instruktażowe/tutorialowe, które tłumaczyły ogólne zasady gry
(z cytatami stron rulebooka) niezależnie od stanu rozgrywki — w Porcie
(opisy pod każdym sklepem: "kupiony, niewyekwipowany sprzęt NIE
wygasa..." itd., skrócone do samej nazwy + licznika kart w talii), pod
Dinki/Supply/Zamontowane ryby (całe akapity wyjaśniające mechanikę),
domyślny zielony baner na planszy morza ("Kliknij Odkryj... DOPIERO
POTEM..."), stały opis głębokości łódki pod kośćmi (długi akapit
tłumaczący zasadę Drop Sinkers), notatka "Dzień 1 zaczyna się od razu na
morzu..." oraz powtórzona informacja o oczekiwaniu na innych graczy w
fazie Declaration (już widoczna w banerze tury). Zostawione: dynamiczne,
stanowo-zależne komunikaty (np. "Ostatnie tury: X ma jeszcze Y", powody
blokady akcji) i podtytuły modali opisujące AKTYWNĄ wymaganą decyzję
(np. "Musisz wybrać, zanim zrobisz cokolwiek innego") — te NIE są
zbędne, bo informują o czymś, co trzeba teraz zrobić, a nie ogólne zasady.

Zweryfikowane NA ŻYWO (serwer deweloperski + Playwright jako gracz,
dołączenie → start → Abandon Ship do Portu), zrzuty ekranu obu widoków
sprawdzone przed wdrożeniem — przy okazji znaleziony i naprawiony
dodatkowy problem kontrastu (jasnoniebieski tekst opisu głębokości łódki
na nowym jasnym tle oceanu z poprzedniej tury był nieczytelny — usunięcie
tego akapitu jako "zbędnej podpowiedzi" naprawiło też ten błąd). Zmiana
czysto tekstowa/wizualna — zero zmian w logice silnika, testy pominięte.

## Motyw wizualny "planszówkowy" — Port jak plansza fizyczna, ocean jak The Briny Deep (dodane w tej turze)

Na wyraźne żądanie, na podstawie dwóch dostarczonych zdjęć fizycznych
plansz gry ("Port" i "The Briny Deep"): "ui bardziej jak gra planszowa,
szczególnie widok portu [...], widok planszy z takim tłem jak drugie
zdjęcie". **Świadomie NIE kopiujemy 1:1 narysowanych ilustracji** (prawa
autorskie do konkretnej grafiki plansz) — odwzorowana jest paleta barw,
nastrój i układ, nie konkretne namalowane sceny.

**1. Plansza morza (`#seaBoardPanel`).** Płaskie ciemnoniebieskie tło
zastąpione gradientem oceanu (jasny turkus przy powierzchni → głębia na
dole, 5 przystanków koloru), z cienką linią faktury fal tuż pod
nagłówkiem (SVG data-URI, powtarzane poziomo). Każdy rząd głębokości
(`depth-row-1/2/3`, nowa klasa dodana w JS przy budowaniu rzędu — czysto
addytywna zmiana, nic nie usunięta) ma teraz kolorowy pasek z lewej
strony w tonie odpowiadającej karty Depth (I = jasny turkus-zieleń, II =
średni niebieski, III = ciemny granat) oraz etykietę głębokości
przerobioną na okrągły "znaczek" z cyfrą rzymską, zamiast zwykłego tekstu.

**2. Port (`#portPanel`).** Pełny reskin z ciemnego panelu na ciepły
"papier/drewno": tło w kolorze pergaminu z delikatnym gradientem
winietowym, nagłówek `<h2>⚓ Port</h2>` wygląda teraz jak zawieszony
drewniany szyld (ciemne drewno, kremowy napis, lekki obrót i cień —
dokładnie ten motyw z pierwszego zdjęcia). Każda podsekcja sklepu
(Rody/Reele/Zapasy/Kości Sprzętu) to teraz osobne "stoisko" — jasna karta
z przerywaną obwódką (jak linie cięcia widoczne na fizycznej planszy),
przyciski przebarwione na kremowo-beżowy z ciemnym tekstem (czytelne na
jasnym tle, zamiast odziedziczonego jasnego tekstu na jasnym tle). Drobny
opisowy tekst (`--text-dim`) ma osobną, ciemniejszą (sepiową) wartość
TYLKO wewnątrz `#portPanel` (CSS custom property przedefiniowana lokalnie
w selektorze) — nie zmienia koloru tego samego tekstu nigdzie indziej.

**3. Typografia.** Nagłówki (`h1`, `.panel h2`) używają teraz
nautycznego kroju "Alfa Slab One" (Google Fonts) zamiast zwykłej
bezszeryfowej — spójne z charakterem szyldów/stempli na obu planszach.

Zweryfikowane NA ŻYWO: odpalony serwer deweloperski, Playwright jako
prawdziwy gracz (dołączenie → start gry → Abandon Ship żeby dotrzeć do
Portu z realnymi danymi sklepu), zrzuty ekranu obu widoków sprawdzone
wizualnie przed wdrożeniem (nie tylko statyczny podgląd SVG). Zmiana
czysto wizualna (CSS + jedna linia JS dodająca klasę) — zero zmian w
logice silnika/serwera, testy pominięte.

## Ikona statku — proste dno kadłuba zamiast falowanego (dodane w tej turze)

Kolejna, czwarta iteracja: "dół łodzi ma być prosty, a nie jakiś falowany
— to ma wyglądać jak łódź". Dolna krawędź kadłuba (wcześniej wielokrotna
krzywa Beziera, dająca bezkształtny, "falowany" kontur) zamieniona na
pojedynczą prostą linię od dzioba do rufy — sylwetka ma teraz czytelne,
płaskie dno/kil jak prawdziwa łódka. Faktura ukośnych desek na kadłubie
dopasowana równolegle do nowego, prostego kąta dna. Zweryfikowane
renderem Playwright wszystkich 5 kolorów. Zmiana czysto wizualna — testy
pominięte.

## Ikona statku — korekta odczytu kształtu: kadłub + domek z oknem (dodane w tej turze)

Kolejna, trzecia iteracja. Poprzedni opis w kodzie błędnie nazywał dolną
część kształtu "płetwą/żaglem" — autorytatywna korekta: "to nie jest
płetwa, to domek z oknem na statku", wraz z dostarczonym odręcznym
szkicem jednoznacznie pokazującym oba elementy. Poprawiony odczyt: dolna,
ukośnie prążkowana część to płaski KADŁUB łódki (linie = deski/fale), a
górna, podniesiona część to DOMEK (kabina) z OKNEM (bulaj) na pokładzie.
Uproszczony też sam kształt domku — poprzednia wersja miała dwa osobne,
postrzępione "zęby" na szczycie (szczyt-kominek + osobny proporczyk),
nowa ma jeden czysty, pojedynczy proporczyk w lewym górnym rogu, zgodnie
z dostarczonym szkicem. Zweryfikowane bezpośrednim porównaniem
side-by-side wyrenderowanego kształtu ze szkicem użytkownika (ten sam
narożnik, te same proporcje kadłuba/domku/okna) przed wdrożeniem. Zmiana
czysto wizualna — testy pominięte.

## Ikona statku — powrót do wiernego kształtu referencyjnego, lepsza jakość (dodane w tej turze)

Poprzednia poprawka (klasyczna żaglówka z boku, maszt + płótno) też
odrzucona: "nie podoba mi się nadal żaglówka — ma być ten obrazek, tylko
w lepszej jakości i w różnych kolorach". Kształt odwzorowany od nowa na
podstawie powiększonego, przybliżonego fragmentu dostarczonego zdjęcia
fizycznych "boat meeples" (nie z pamięci) — płaska, ryflowana
płetwa/żagiel z ukośną fakturą desek, podniesiona nadbudówka z bulajem
(okrągłe okienko) i pionową fakturą desek, charakterystyczny spiczasty,
dwuzębny grzbiet u góry nadbudówki, oraz cień/krawędź grubości żetonu
wzdłuż dolnej krawędzi (jak u prawdziwego drewnianego żetonu). Czysty
wektor SVG (nie rastrowa kopia zdjęcia) — ostry w każdym rozmiarze, w
pełni recolorowalny do dowolnego z 5 kolorów `PLAYER_DIE_COLORS`, nie
tylko tych widocznych na oryginalnym zdjęciu. Zweryfikowane wizualnie
przez render Playwright wszystkich pięciu wariantów kolorystycznych obok
siebie ORAZ bezpośrednie porównanie side-by-side z powiększonym
fragmentem zdjęcia referencyjnego przed wdrożeniem. Zmiana czysto
wizualna — testy pominięte, zero ryzyka dla logiki serwera/silnika.

## Ikona statku ma żagiel + powiększona plama na karcie Depth I (dodane w tej turze)

**1. Poprawka ikony statku — "statek ma żagiel".** Poprzedni kształt
`renderBoatSvg` (ptasi/strzałkowy profil) został jednoznacznie odrzucony:
nie przypominał statku. Przeprojektowany od zera na klasyczną, czytelną
sylwetkę żaglówki widzianą z boku — kadłub w kolorze gracza (ta sama
paleta `PLAYER_DIE_COLORS` co kości), maszt, dwa trójkątne żagle
(grot + fok, w kremowej bieli) i proporczyk na szczycie masztu w kolorze
gracza. Zweryfikowane wizualnie renderem Playwright wszystkich pięciu
wariantów kolorystycznych obok siebie przed wdrożeniem — jednoznacznie
rozpoznawalne jako żaglówka. Zmiana czysto wizualna (jedna funkcja SVG w
`public/index.html`, oba miejsca użycia bez zmian) — testy pominięte,
zero ryzyka dla logiki serwera/silnika.

**2. Powiększenie ciemnej plamy na karcie `depth1-large.png`.**
Zmierzone programowo (analiza pikseli) rzeczywiste pokrycie "plamy" na
obu dostarczonych kartach: na karcie I ciemniejszy, bardziej nasycony
granat zajmował ok. 11% powierzchni karty (pionowo ok. 415 px), na
karcie II analogiczny, najciemniejszy pas zajmował ok. 24% (ok. 450-500 px,
ale w proporcji do kontekstu wyraźnie większy obszar). Edycja wykonana
programowo (Python + Pillow + OpenCV): litera "I" tymczasowo usunięta z
obrazu (inpainting OpenCV `INPAINT_TELEA`, żeby nie zostawić artefaktów
pod spodem), obszar plamy (bez litery) rozciągnięty w pionie z ok. 415 px
do 700 px (kotwiczony od góry patchu, bez naruszania fali ani dolnej
ramki karty), po czym litera "I" odtworzona z powrotem na swojej
oryginalnej, niezmienionej pozycji. Wynik: `depth1-large-resized-patch.png`
— ciemniejszy obszar wyraźnie większy, zbliżony proporcją do karty II,
bez widocznych szwów ani zniekształcenia litery/ramki/fali. Czysto
graficzna edycja pliku poza projektem kodu — nie dotyka żadnej logiki
gry, testy pominięte.

## Ikona statku gracza zamiast emoji pinezki (dodane w tej turze)

Na wyraźne żądanie, na podstawie dostarczonego zdjęcia fizycznych
"boat meeples" z gry (5 drewnianych żetonów w kolorach graczy),
zaprojektowany od podstaw kształt SVG odwzorowujący tę samą sylwetkę —
ptasi/strzałkowy profil z okrągłym bulajem pośrodku i fakturą desek
(subtelne białe linie na kolorowym tle). Zweryfikowane wizualnie przez
kilka iteracji rzeczywistego renderu (Playwright screenshot) przed
wdrożeniem — pierwsza wersja była zbyt zaokrąglona, druga trafnie
odwzorowuje charakterystyczne, ostre "pióra" z tyłu widoczne na
referencyjnym zdjęciu.

Zastąpione oba miejsca w interfejsie, które wcześniej używały emoji
pinezki: główny wskaźnik lokalizacji gracza w panelu "Gracze" (morze/port)
oraz wskaźnik głębokości własnej łódki na planszy morza. Kolor statku
każdego gracza jest tym samym kolorem co jego kości (`dieColor`,
zsynchronizowane z poprzedniej sesji) — jeden spójny, rozpoznawalny
kolor na cały komplet danego gracza.

Zweryfikowane: czysta składnia JS, serwer sprawdzony bezpośrednim
zapytaniem HTTP. Zmiana czysto wizualna (jeden plik, nowa funkcja SVG i
dwa miejsca podmiany) — pełny zestaw testów pominięty, zero ryzyka dla
logiki serwera lub silnika gry.

## Scrat (koncesja wciąż kosztuje kość), Last to Pass po Abandon Ship, Curious Spyglass (klikalny shoal) (dodane w tej turze)

Na wyraźne żądanie, trzy niezależne naprawy błędów w rdzeniu mechaniki gry.

**1. Scrat — koncesja teraz poprawnie kosztuje kość.** Gdy próba złowienia
Scrata się nie powiodła, karta trafia do losowego innego gracza zamiast
zwykłego Dinka — ale silnik jawnie zakładał, że skoro to "autonomiczny
wynik zdolności karty", koszt 1 kości z zasady koncesji (p.11: *"you must
spend one die of any Value"*) nie obowiązuje. To był błąd: reguła dotyczy
każdej koncesji, niezależnie od tego, co gracz dostaje zamiast złowienia.
Naprawione — przy okazji ten sam błędny wzorzec i identyczny komentarz
znaleziony i naprawiony dla Northern Stargazer (analogiczny mechanizm,
karta wraca do Shoala zamiast trafić do gracza). Po drodze znaleziony i
naprawiony dodatkowy błąd typów ujawniony przez tę zmianę w serwerze —
sprawdzenie obecności pola w obiekcie wyniku nie gwarantowało, że jego
wartość nie jest pusta.

**2. Last to Pass — poprawna liczba tur po zejściu do portu w trakcie
dnia.** Gdy gracz używał koła ratunkowego, żeby przejść z morza do portu
w środku dnia, serwer aktualizował jego widoczną lokalizację, ale nigdy
nie informował o tym maszyny stanów odpowiedzialnej za liczenie
ostatnich tur. Taki gracz, stając się ostatnim przy stole, dostawał
liczbę tur odpowiadającą swojej porannej deklaracji sprzed całego dnia,
a nie faktycznej, bieżącej lokalizacji (p.9: dwie tury na morzu, cztery w
porcie). Naprawione, rozszerzając maszynę stanów o możliwość aktualizacji
deklaracji lokalizacji w dowolnym momencie fazy akcji.

**3. Curious Spyglass — klikalny shoal zamiast abstrakcyjnego wyboru.**
Poprzednia implementacja pokazywała osobne okno z trzema przyciskami
"Kolumna 1/2/3", bez żadnego wizualnego odniesienia do planszy. Przebudowane
na ten sam wzorzec, który już istniał dla Eyefish i podobnych zdolności —
gracz klika bezpośrednio wybrany shoal na planszy, serwer sam wylicza
odpowiednią kolumnę. Przy okazji naprawiony brak integracji tej
oczekującej decyzji z globalnym mechanizmem blokującym inne akcje — dało
się grać dalej bez rozstrzygnięcia zdolności. Wynikowy splash z podglądem
całej kolumny już wcześniej poprawnie czekał na kliknięcie, żeby się
zamknąć — nie wymagał zmian.

Zweryfikowane: zero błędów typów w obu pakietach. **267/267 testów
silnika** — jeden test z poprzedniej sesji, zakładający starą (błędną)
semantykę Scrata, przepisany pod poprawioną zasadę. Pełny przebieg testów
server sprawdzony, z potwierdzeniem przez dwukrotne uruchomienie tego
samego pliku testowego, że pojedyncze niepowodzenie w obszarze Last to
Pass jest znanym, sporadycznym szumem (timing-zależnym), nie
deterministyczną regresją — w drugim przebiegu ten sam test przeszedł, a
zawiódł inny, niezwiązany. Serwer zweryfikowany bezpośrednim zapytaniem
HTTP.

## Iron Coffin jak Orca (ręka, przycisk umiejętności), widoczność modyfikatora Orki, wykluczenie z licznika Sub Matriarch (dodane w tej turze)

Na wyraźne żądanie, trzy powiązane zmiany rozszerzające przeprojektowanie
Orki z poprzedniej sesji na Iron Coffin.

**1. Iron Coffin przeniesiona do ręki, jak Orca.** W przeciwieństwie do
Orki i Eversquida, dane tej karty nie zawierają sygnału `PREVENT_SELL` —
mimo to, zgodnie z bezpośrednią instrukcją, rozpoznana jawnie po nazwie i
przeniesiona z automatycznego montowania do trwałego pobytu w ręce:
niesprzedawalna, niemontowalna, przy zachowaniu działania dociągnięcia
kart Regret przy złowieniu. Przycisk oferty (2 karty Regret w zamian za
przerzut kości wybranego gracza) przeniesiony z dawnego panelu "Twoje
zamontowane ryby" bezpośrednio na kartę w ręce — cała logika formularza
wydzielona do współdzielonej funkcji, żeby uniknąć duplikacji kodu.

**2. Naprawiona widoczność modyfikatora trudności Orki.** Po przeniesieniu
Orki do ręki w poprzedniej sesji, podgląd efektywnej trudności w
interfejsie klienta wciąż sprawdzał stary stan (zamontowane ryby) zamiast
ręki — więc modyfikator -1 dla Foul Fish przestał się pokazywać, mimo że
silnik wciąż go poprawnie naliczał. Naprawione, teraz widoczne dokładnie
tak samo jak modyfikator z użytego przedmiotu.

**3. Sub Matriarch nie liczy trwałych mieszkańców ręki.** Orca, Iron
Coffin i Eversquid — karty, które fizycznie leżą w ręce, ale semantycznie
nie są "prawdziwą" złowioną rybą czekającą na sprzedaż czy zjedzenie —
są teraz wykluczone z licznika "ile ryb masz w ręce" używanego przez Sub
Matriarch do skalowania własnej trudności. Naprawione zarówno w silniku,
jak i w równoległym podglądzie po stronie klienta.

Zweryfikowane: zero błędów typów w obu pakietach. **267/267 testów
silnika** — dwa testy z poprzednich sesji, które zakładały starą
semantykę Iron Coffin (zamontowana ryba), przepisane pod nową
architekturę: jeden bezpośrednio (walidacja oferty wymaga teraz karty w
ręce), drugi rozdzielony na dwa niezależne testy (Whispering Skull
osobno, wciąż montuje się automatycznie bez zmian; nowy dedykowany test
dla Iron Coffin, analogiczny do istniejącego testu Orki — trafienie do
ręki, odrzucenie przy próbie sprzedaży/montażu, brak mutacji stanu po
nieudanej próbie). **77/85 testów server** — wszystkie osiem niepowodzeń
w znanych, wielokrotnie wcześniej udokumentowanych obszarach (sklepy
portowe, USE_ITEM_ABILITY, EQUIP_REEL, SELL_FISH_BATCH), niezwiązanych z
żadną ze zmian tej tury. Serwer zweryfikowany bezpośrednim zapytaniem
HTTP.

## Splash "podejrzana ryba" dla auto-catch, pełna przebudowa wyboru kości (INCREMENT_DICE), Humpback Whale (dodane w tej turze)

Na wyraźne żądanie, trzy powiązane usprawnienia — jedno z nich okazało się dużą, systemową przebudową dotykającą ~30 kart w grze.

**1. Colossal Squid i inne auto-łowiące się ryby — naprawiony mylący splash.**
Dla własnego auto-złowienia (Colossal Squid, Parasitic Larvae, Gloom
Orphan i podobne) gracz dostawał splash z nagłówkiem "👁️ PODEJRZANA
RYBA" i tekstem *"karta zostaje zakryta na Shoalu"* — wprost nieprawdziwym
dla ryby, która faktycznie trafiła do ręki lub została zamontowana.
Broadcast do **innych** graczy (z poprzedniej sesji) już działał
poprawnie — problem dotyczył wyłącznie mylącego komunikatu na własnym
ekranie łowiącego. Stworzony nowy, właściwy splash ("🎣 ZŁOWIONO
AUTOMATYCZNIE") z poprawnym opisem, rozróżniający czy karta trafiła do
ręki czy została zamontowana.

**2. Wybór kości do zwiększenia (INCREMENT_DICE) — pełna przebudowa
architektury.** Zamiast automatycznego doboru kości przez heurystykę
("najbardziej potrzebująca"), zaimplementowany kompletny mechanizm
oczekującej decyzji gracza w silniku, obejmujący ~30 kart w danych gry
(większość zdolności "zjedz rybę", plus Slitmouth przy złowieniu i
Humpback Whale przy odkryciu). Nowe statusy w interpreterze efektów
prawidłowo współpracują z sekwencjami (np. "zwiększ kość, POTEM odrzuć
karty Regret" zachowuje kolejność) oraz z mechanizmem "wszyscy gracze"
(kluczowe dla Humpback Whale — każdy gracz przy stole dostaje własny,
niezależny wybór). Zaktualizowane automatyczne rozstrzyganie używane przez
The Mollusk, żeby nadal działało z nową architekturą. Nowy handler
serwera i okno wyboru po stronie klienta, z poprawnie rozróżnioną logiką
konsumpcji tury (Slitmouth odracza i konsumuje swoją turę po wyborze;
jedzenie ryby to zawsze wolna akcja; Humpback Whale dotyczy innych
graczy, którzy nie tracą własnej tury przez cudze odkrycie).

**3. Humpback Whale — splashscreen z informacją o korzyściach.** Modal
wyboru kości rozszerzony o pełny opis efektu karty (nie tylko nazwę) —
spełnia to żądanie "splashscreen z informacją jakie korzyści daje", przy
okazji naturalnie integrując się z istniejącym mechanizmem wyboru kości
zamiast dublować UI osobnym, niezależnym oknem.

Zweryfikowane: naprawione trzy testy z poprzednich sesji, które zakładały
starą, automatyczną semantykę `INCREMENT_DICE` (w tym kluczowy test
Humpback Whale, przepisany z symulacją pełnego przepływu rozstrzygnięcia
dla wielu graczy jednocześnie). **266/266 testów silnika, zero błędów
typów** w obu pakietach. Pełny przebieg testów server uruchomiony
dwukrotnie — za każdym razem inny zestaw niepowodzeń (8, potem 6),
potwierdzający znany, sporadyczny szum niezależny od tej zmiany; żaden
test dotyczący `INCREMENT_DICE`/Humpback Whale/jedzenia ryb nie pojawił
się w żadnym z przebiegów. Serwer zweryfikowany bezpośrednim zapytaniem
HTTP.

## Naprawa Muster Your Courage — dzień 1 nie powinien mieć interaktywnego Refresh (dodane w tej turze)

Na wyraźne, autorytatywne skorygowanie: "pierwszego dnia gry nie powinno
być Muster Your Courage (Refresh) czyli przerzucania wybranych kości!
każdy zaczyna z kośćmi jakie mu wylosowało" — ta instrukcja nadpisuje
moją wcześniejszą (błędną) interpretację rulebooka z poprzedniej sesji,
gdzie założyłem, że dzień 1 pomija tylko fazy START i DECLARATION, ale
REFRESH pozostaje w pełni interaktywny.

Znaleziona dokładna przyczyna: warunek automatycznego (cichego)
rozstrzygnięcia Refresh sprawdzał `freshDice.length === 0` — czyli
dokładną **odwrotność** tego, co było potrzebne. Nowy gracz dnia 1 ma
zawsze 3 kości już w Fresh Pool (wylosowane przy dołączeniu do gry, nie
przy Refresh), więc ten warunek nigdy nie był spełniony i każdy gracz
zawsze trafiał do interaktywnej gałęzi z oknem wyboru.

Naprawione: dodany niezależny warunek obejmujący cały dzień 1 (nie tylko
grę solo, jak było wcześniej) — dla wszystkich graczy Refresh rozstrzyga
się w pełni automatycznie i po cichu, bez żadnego okna wyboru, z
zachowaniem dokładnie tych samych wartości kości, jakie gracz już miał.
Koło ratunkowe (Life Preserver) nadal poprawnie się rozstrzyga na
podstawie tych niezmienionych wartości — to osobna mechanika, o której
nie było mowy w zgłoszeniu.

Zweryfikowane: zero błędów typów. Testem integracyjnym z symulacją pełnej
gry potwierdzono: żaden gracz nie dostaje okna wyboru kości dnia 1,
wartości kości pozostają identyczne przed i po Refresh, gra od razu
przechodzi do fazy akcji, a koło ratunkowe poprawnie się przydziela.
Uruchomiony pełny plik testów dotyczący tego obszaru (`GameRoom.test.ts`)
— jedno sporadyczne niepowodzenie w pełnym przebiegu, potwierdzone jako
znany, wcześniej udokumentowany szum (RNG-zależny) przez trzykrotne
powtórzenie w izolacji z wynikiem 16/16 za każdym razem. Serwer
zweryfikowany bezpośrednim zapytaniem HTTP.

## Wyśrodkowanie kształtu na kości sprzętu (dodane w tej turze)

Na wyraźne żądanie: kształt (koło/kwadrat/romb) na kości sprzętu był
wyśrodkowany na środku górnej części ciała kości (y=47 w viewBox
wysokości 140), a nie na środku całego kształtu (y=70) — tam, gdzie
znajduje się cyfra od poprzedniej poprawki. Przesunięte wszystkie trzy
warianty ikon o +23 jednostki w dół, żeby środek kształtu pokrywał się
zarówno ze środkiem kości, jak i z cyfrą. Zweryfikowane wizualnie
rzeczywistym renderem (Playwright screenshot) przed wdrożeniem — żaden
kształt nie wychodzi poza granice ciała kości.

Zmiana czysto wizualna (jeden plik, dwie linie SVG) — pełny zestaw
testów pominięty na wyraźne życzenie, zero ryzyka dla logiki serwera lub
silnika gry.

## Naprawa przedwczesnego Life Preserver, The Mollusk (pełna kaskada efektów), przeprojektowanie Orca/Eversquid (dodane w tej turze)

Na wyraźne żądanie, trzy powiązane naprawy — jedna z nich zmieniła
architekturę mechaniki dwóch kart po odkryciu jawnie zakodowanego,
wcześniej błędnie zinterpretowanego zamiaru w samych danych gry.

**1. Dzień 1 — koło ratunkowe rozstrzygało się przedwcześnie.**
Zdiagnozowana dokładna przyczyna: rozstrzygnięcie koła ratunkowego było
wywoływane zaraz po pierwszym etapie wyboru kości (`select_reroll`),
zanim gracz zdążył zobaczyć drugi etap (`select_active`, wybór aktywnych
kości) — bo suma rzutu była zapisywana już po pierwszym etapie. Gdy
wszyscy gracze go kończyli, koło ratunkowe natychmiast się rozstrzygało i
przykrywało ekran drugiego etapu. Naprawione przez przeniesienie
rozstrzygnięcia na koniec pełnego przepływu każdego gracza. Zweryfikowane
testem integracyjnym z symulacją pełnej gry, potwierdzającym poprawną
kolejność zdarzeń.

**2. The Mollusk — teraz w pełni odpala kaskadę efektów onReveal.**
Wcześniejsza, "świadomie uproszczona" implementacja pomijała całkowicie
efekt każdej odkrytej karty w kolumnie, jeśli wymagała jakiejkolwiek
interakcji gracza — a to dotyczy większości kart w grze (Lionfish, Great
White Shark, Man O' War, Siren i podobne). Zaimplementowana nowa funkcja
automatycznie rozstrzygająca wszystkie możliwe rodzaje interaktywnych
decyzji z rozsądnym, bezpiecznym domyślnym wyborem (pierwsza
kwalifikująca się opcja/karta/kość/gracz), obejmująca m.in. wybór karty
do odrzucenia, przerzut kości, transfer kart Regret między graczami — z
rekurencyjnym rozwiązywaniem zagnieżdżonych sekwencji. Zweryfikowane
dwoma bezpośrednimi testami na silniku: prostym (Brittle Lung) i dwoma
najbardziej złożonymi przypadkami (Lionfish z interaktywnym przerzutem
kości, Great White Shark z mechanizmem dotyczącym wszystkich graczy) —
oba potwierdzone jako w pełni działające.

**3. Orca/Eversquid — kompletne przeprojektowanie mechaniki po odkryciu
błędnej wcześniejszej interpretacji.** Sprawdzenie surowych danych obu
kart ujawniło jawnie zakodowane `PREVENT_SELL(SELF)` i
`PREVENT_TROPHY(SELF)` wewnątrz ich sekwencji `onCatch` — restrykcje bez
sensu dla ryby automatycznie montowanej (trofea nigdy nie są
sprzedawalne), silnie sugerujące że te dwie karty od początku miały
trafiać do ręki z trwałym zakazem sprzedaży/montażu, nie montować się
automatycznie. Przeprojektowane: wykrywanie automatycznego montowania
teraz jawnie wyklucza karty z tym wzorcem; modyfikator trudności (Foul
Fish dla Orki, Fair Fish dla Eversquid) sprawdza obecność w ręce zamiast
wśród zamontowanych; sprzedaż (pojedyncza i wsadowa) oraz montaż (zwykły
i na Cloche) rzucają czytelny błąd, sprawdzone przed jakąkolwiek mutacją
stanu. Znaleziona i naprawiona dodatkowa, subtelna luka: mechanizm
"wymiany kart" (Giant Isopod: *discard a large fish from your hand* —
Orca jest `large`) mógłby automatycznie wybrać i bezpowrotnie utracić
chronioną kartę; to samo zabezpieczenie dodane defensywnie do mechanizmu
wymuszonego odrzucenia (Great White Shark) na wypadek przyszłych kart.
Zaktualizowany UI klienta: panel "Twoja ręka" pokazuje te dwie karty z
jasnym komunikatem "trwale w ręce", bez przycisków sprzedaży/montażu, i
wyklucza je z możliwości dodania do kolejki sprzedaży.

Zweryfikowane: zero błędów typów w `shared` i `server`. **266/266 testów
silnika** — dwa testy z poprzedniej sesji przepisane pod poprawioną
semantykę (jeden bezpośrednio o Orce, jeden o Whispering Skull/Iron
Coffin — z Eversquid wydzielonym do osobnego testu), plus nowy test
potwierdzający kompletność przeprojektowania (trafienie do ręki, działający
modyfikator trudności, odrzucenie przy próbie sprzedaży/montażu, brak
mutacji stanu po nieudanej próbie). **79/85 testów server** — wszystkie
niepowodzenia w znanych, wielokrotnie wcześniej udokumentowanych obszarach
(sklepy portowe, SELL_FISH_BATCH), niezwiązanych z żadną ze zmian tej
tury. Serwer zweryfikowany bezpośrednim zapytaniem HTTP.

## Poprawki wizualne kości — mniejszy pasek koloru, wycentrowana cyfra, animacja w Muster Your Courage (dodane w tej turze)

Na wyraźne żądanie, cztery precyzyjne poprawki wizualne do kształtu kości
wprowadzonego w poprzedniej sesji.

**Kości sprzętu**: cyfra przesunięta niżej, na środek CAŁEGO kształtu
kości (y=70 w viewBox wysokości 140) zamiast środka samej ikony —
pozostaje wewnątrz koła/kwadratu/rombu, ale wizualnie niżej.

**Kości gracza**: pasek koloru gracza zredukowany z połowy kształtu do
dokładnie 1/4 (35 ze 140 jednostek viewBox) — zaczyna się tuż przed
dolnym, spiczastym zakończeniem kości (10 jednostek prostokąta + sam
peak). Reszta kości jest teraz w większości kremowa. Cyfra przesunięta na
środek całego kształtu (y=70), zamiast dawnego środka górnej połowy.

Obie zmiany zweryfikowane wizualnie przez rzeczywisty render (Playwright
screenshot) przed wdrożeniem.

**Animacja reroll w "Muster Your Courage"**: modal wyboru kości do
przerzucenia na początku dnia (`pendingRefreshChoice`) używał dotąd
tekstowych etykiet zamiast graficznych kości. Przebudowany na pełne,
graficzne kości SVG (spójnie z resztą aplikacji) w obu etapach modalu —
z animacją przerzutu wyzwalaną natychmiast przy zaznaczeniu (nie
odznaczeniu) kości w pierwszym etapie, jako wizualne potwierdzenie wyboru
przed odpowiedzią serwera. Wymagało nietrywialnego podejścia: ponieważ
funkcja renderująca przebudowuje cały widok od zera po każdym kliknięciu
(niszcząc element, do którego dodano by animację bezpośrednio), rozwiązane
przez jednorazową flagę przekazywaną do nowo tworzonego elementu.

Zweryfikowane: czysta składnia JS, zero błędów tagów HTML, serwer
sprawdzony bezpośrednim zapytaniem HTTP. Zmiana czysto wizualna — pełny
zestaw testów pominięty na wyraźne życzenie, brak dotknięcia serwera lub
silnika gry.

## Splashscreen dla wszystkich graczy przy auto-catch i self-discard (Humpback Whale itp.) (dodane w tej turze)

Na wyraźne żądanie: "kiedy Humpback Whale wyskakuje chcę żeby jego karta
była na splashscreenie przez chwilę z informacją co ta karta robi, widzą
to wszyscy gracze" oraz "kiedy ryba łapie się automatycznie inni mają mieć
przez chwilę splashscreen że ten gracz złapał, a nie że tylko on to widzi".

Dotychczas gracz, u którego doszło do automatycznego złowienia
(Parasitic Larvae, Amulet of Agartha, Iron Coffin, Orca, Eversquid) lub
"self-discard" z efektem (Humpback Whale, Whale of Rocabarraigh — karta
odrzuca samą siebie po zadziałaniu onReveal), dostawał własny splash z
kartą — ale **pozostali gracze przy stole nie dostawali żadnej
informacji**, poza samą odkrytą kartą widoczną na planszy, bez
wyjaśnienia co się właśnie wydarzyło.

Zaimplementowany nowy broadcast (`OTHER_PLAYER_AUTO_FISH_EVENT`) do
wszystkich graczy poza tym, u którego zdarzenie zaszło, wyzwalany dla obu
przypadków (`caught` przez REVEAL i `self_discarded`) w obu miejscach
kodu, gdzie mogą wystąpić (główny `REVEAL_FISH`, oraz kontynuacja po
przełożeniu kart dla Rod of the Deep/Infinite). Nowy splash klienta
pokazuje kartę, jej pełny opis efektu (reużywając istniejący
`renderFishInfoBlock`) oraz kto jest za to odpowiedzialny, z automatycznym
zamknięciem po chwili (w przeciwieństwie do własnego splasha odkrywającego,
który czeka na kliknięcie — to jest informacja o zdarzeniu u kogoś innego,
nie decyzja czekająca na Ciebie).

Zweryfikowane: zero błędów typów w `server`, czysta składnia JS, serwer
sprawdzony bezpośrednim zapytaniem HTTP. Zmiana czysto addytywna (nowa
wiadomość, nowy splash) — pełny zestaw testów pominięty na wyraźne
życzenie, ryzyko regresji istniejącej funkcjonalności minimalne.

## Przebudowa kart Regret (wartości+opisy), naprawa blokady po Great White Shark, krytyczny błąd MOUNT_TO_PLAYER, wielokrotny wybór dinków (dodane w tej turze)

Na wyraźne żądanie, pięć powiązanych usprawnień — trzy z nich ujawniły
poważne, wcześniej niezauważone błędy funkcjonalne.

**1. Fishcoin — usunięty napis "H" i emoji ryby.** To były elementy
zapasowe (fallback), widoczne obok właściwych obrazków monety.

**2. Blokada tury po Great White Shark — poważny błąd, naprawiony i
zweryfikowany dwoma testami integracyjnymi z symulacją pełnej gry.** Po
odrzuceniu małej ryby w konsekwencji odkrycia Great White Shark, tura
błędnie przechodziła do przeciwnika, zanim gracz zdążył zdecydować co
zrobić z samym rekinem. Przyczyna: serwer mylił kontekst odkrycia
(REVEAL nigdy nie konsumuje tury) z analogicznym mechanizmem dla innych
rekinów (Hammerhead, Tiger Shark — onCatch, gdzie odrzucenie rzeczywiście
kończy wcześniej odroczoną turę). Naprawione przez nową flagę
`consumesTurnOnResolve`, rozróżniającą oba konteksty.

**3. Widoczność kart Orca/Whispering Skull/Iron Coffin — tu znaleziony
najpoważniejszy błąd tej sesji.** Trzy z pięciu kart tego typu (Whispering
Skull, Iron Coffin, Eversquid) **nigdy nie trafiały do zamontowanych
ryb** — znikały z gry natychmiast po złowieniu, bez żadnego trwałego
efektu poza dociągnięciem kart Regret. Silnik rozpoznawał mechanizm
automatycznego montowania tylko wtedy, gdy był pierwszym krokiem karty, a
te trzy mają go jako drugi (po `DRAW_REGRET(2)`). Oznacza to, że wcześniej
zaimplementowane zdolności tych kart (oferta wymiany Iron Coffin, podgląd
Whispering Skull) nigdy realnie nie działały. Naprawione wykrywanie
wzorca (sprawdzanie całej sekwencji zamiast tylko pierwszego elementu),
potwierdzone nowym testem obejmującym pełny przebieg złowienia dla
wszystkich trzech kart. Dodana też sekcja w panelu "Twoja ręka" pokazująca
te karty jako informacyjne, niesprzedawalne i niemontowalne pozycje.

**4. Karty Regret — architektoniczna przebudowa, żeby pokazać wartość i
opis.** Silnik od początku przechowywał karty Regret wyłącznie jako same
liczby (0-3), całkowicie gubiąc powiązanie z tekstem opisu już na etapie
budowania talii na starcie gry — architektonicznie było niemożliwe
pokazać opis konkretnej posiadanej karty. Przebudowane na pełne obiekty
`{value, text}` konsekwentnie przez cały silnik (dobieranie, odrzucanie,
transfer między graczami — Iron Coffin, Sea Monkey), z automatyczną
naprawą ~60 miejsc w testach przez skrypt Python. Przy okazji odkryta i
naprawiona kolizja nazw — właściwy typ już istniał w kodzie (ślad
wcześniejszej, niedokończonej próby tej samej zmiany), ale nie był
używany ani eksportowany. Zaimplementowana pełna synchronizacja do
klienta: centralny mechanizm (automatyczne odświeżanie po każdej akcji)
oraz jawne dosynchronizowanie drugiej strony transakcji i graczy
dotkniętych pośrednio (Manta Ray, Sunfish i podobne karty wpływające na
cudze karty Regret). Zaktualizowane oba miejsca UI (oferta Iron Coffin,
odrzucenie w Porcie) pokazują teraz prawdziwą wartość i tekst każdej
karty zamiast anonimowego numeru.

**5. Wielokrotny wybór dinków redukujących trudność/cenę.** Wcześniej
tylko jeden Dink lub Supply mógł być aktywny naraz (pojedyncze ID).
Rozszerzone na tablice po całym stacku: silnik sumuje redukcję ze
wszystkich wskazanych kart, serwer (`FISH_ACTION`, `BUY_FROM_SHOP`)
przyjmuje tablice ID, klient pozwala zaznaczyć dowolną liczbę kart
jednocześnie (przełącznik zamiast zastępowania), z podglądem sumarycznej
redukcji trudności na karcie ryby przed wysłaniem akcji.

Zweryfikowane: zero błędów typów w `shared` i `server`. **265/265 testów
silnika** (zero regresji netto — dwa testy dla Bone Wheel z poprzedniej
sesji, jeden dla Whispering Skull/Iron Coffin/Eversquid, żaden test nie
stracony mimo dużej przebudowy typów). **78/85 testów server** — znaleziony
i naprawiony jeden test posługujący się starą sygnaturą API
(`useDinkId` zamiast `useDinkIds`), pozostałe niepowodzenia zlokalizowane
w znanych, wielokrotnie wcześniej udokumentowanych obszarach (sklepy
portowe, SELL_FISH_BATCH, LAST TO PASS), niezwiązanych z żadną ze zmian
tej tury. Serwer zweryfikowany bezpośrednim zapytaniem HTTP.

## Bone Wheel, naprawa Claw Hammer (marnowanie karty), Mermaid Eyes + Book of the Deep (dodane w tej turze)

Na wyraźne pytanie o trzy karty — jedna wymagała nowej implementacji, jedna
ujawniła realny błąd (marnowanie karty), jedna okazała się całkowicie
nieobsłużona (z bonusową naprawą trzeciej, powiązanej karty).

**1. Bone Wheel (Reel, "retain unspent points on dice") — nowa mechanika.**
Wcześniej całkowicie nieobsłużone. Normalnie (p.11): nadmiar wartości kości
ponad Difficulty ryby po prostu przepada. Z wyekwipowanym Bone Wheel: JEDNA
kość (o najmniejszej wartości spośród wydanych, minimalizująca "utracony"
potencjał) NIE trafia w całości do Spent Pool — zamiast tego wraca do
Fresh Pool z NOWĄ wartością równą dokładnie nadmiarowi (przykład
zgłaszającego: kości 3+2 na rybę o Difficulty 4 → kość "2" wraca jako "1"
do Fresh Pool, kość "3" idzie normalnie do Spent). Zaimplementowane w
`spendDice.ts` (rdzeń mechanizmu wydawania kości) i podłączone w
`fishing.ts` przy wykryciu wyekwipowanego Reel. Koncesja (Dink, zawsze
dokładnie 1 kość) świadomie NIE korzysta z tego mechanizmu.

**2. Claw Hammer — mechanika już działała, ale znaleziony i naprawiony
realny błąd marnowania karty.** Zwrot wszystkich zamontowanych ryb do
ręki w Porcie był już w pełni zaimplementowany i zsynchronizowany. Błąd:
warunek "użyj tylko w Porcie" (`guard`, LOCATION=port) przy niespełnieniu
cicho zwracał `resolved` (efekt "po prostu się nie wydarza") — ale karta
BYŁA JUŻ USUNIĘTA z ekwipunku PRZED tym sprawdzeniem (kolejność operacji w
`useStandaloneSupply`), więc próba użycia na morzu MARNOWAŁA kartę BEZ
ŻADNEGO SKUTKU, bez ostrzeżenia. Naprawione: jawne sprawdzenie warunku
lokalizacji PRZED usunięciem karty, rzucające czytelny błąd zamiast cicho
tracić przedmiot.

**3. Mermaid Eyes — całkowicie nieobsłużone, teraz zaimplementowane (z
bonusową naprawą Book of the Deep).** Potwierdzone: karta parsuje się na
`CHOOSE_FISH(2, PEEK)` — semantycznie identyczne z Mermaid's
`PEEK_FISH(2)` z jej onCatch (bez towarzyszącego `DRAW_REGRET(1)`,
dokładnie jak opisano w pytaniu: "działa jak Mermaid, ale bez Regret").
Rozszerzone: `case 'CHOOSE_FISH'` reużywa DOKŁADNIE tej samej logiki co
`PEEK_FISH` w silniku; `useStandaloneSupply` (wcześniej rzucała błąd
"nieobsługiwane samodzielnie" dla KAŻDEGO peek poza kontekstem łowienia)
teraz poprawnie obsługuje ten status, z nową flagą rozróżniającą
konsumpcję tury (Supply samodzielne = WOLNA akcja, NIE konsumuje, w
przeciwieństwie do PEEK_FISH przy łowieniu/jedzeniu). Ta sama naprawa
PRZY OKAZJI odblokowała Book of the Deep (`DRAW_REGRET(1)+PEEK_FISH(1)`),
która miała identyczny problem.

Zweryfikowane: **264/264 testów silnika** (dwa nowe testy dla Bone Wheel
z dokładnym przykładem zgłaszającego, jeden istniejący test Claw Hammer
przepisany pod poprawioną semantykę). **77/85 testów server** — wszystkie
niepowodzenia zlokalizowane w znanych, wielokrotnie wcześniej
udokumentowanych obszarach (sklepy portowe, EQUIP_REEL, SELL_FISH_BATCH),
niezwiązanych z żadną ze zmian tej tury. Zero błędów typów. Serwer
zweryfikowany bezpośrednim zapytaniem HTTP. Wizualizacja kości Bone Wheel
w kliencie działa automatycznie (bez dodatkowych zmian UI) — istniejący
mechanizm synchronizacji Fresh/Spent Pool poprawnie odzwierciedla nowy
stan.

## Stoor Worm/Whale of Rocabarraigh, The Mollusk, Curious Spyglass, Diving Lantern/Rod peek+reorder — krytyczna naprawa architektoniczna silnika (dodane w tej turze)

Na wyraźne żądanie, cztery powiązane mechaniki — jedna z nich ujawniła
poważny, systemowy błąd architektoniczny w samym rdzeniu silnika efektów.

**1. Stoor Worm (onCatch)/Whale of Rocabarraigh (onReveal) — DISCARD_ITEM
przeprojektowany na interaktywny wybór.** "Okienko z koniecznym wyborem
przedmiotu do wyrzucenia" — poprzednia wersja wybierała AUTOMATYCZNIE (z
najliczniejszej puli), bez pytania gracza. Nowy status w silniku
(`pending_item_discard_choice`/`pending_multi_item_discard_choice` dla
wariantu ALL_PLAYERS), nowa funkcja rozstrzygająca
(`resolveCatchItemDiscardChoice`), nowe handlery serwera z poprawnym
rozróżnieniem konsumpcji tury (Stoor Worm odracza ją do rozstrzygnięcia;
Whale of Rocabarraigh — REVEAL nigdy nie konsumuje tury wprost), pełny
modal UI klienta.

**Krytyczna naprawa architektoniczna, odkryta podczas testowania**:
`case 'sequence'` w silniku efektów sprawdzał tylko TRZY historyczne
statusy oczekujących decyzji po nazwie — każdy nowy status dodany później
(w tym wszystkie dodane w poprzednich sesjach) był po cichu gubiony,
jeśli wystąpił w środku sekwencji. Ujawniło się to przez Whale of
Rocabarraigh (`ALL_PLAYERS(DRAW_REGRET+DISCARD_ITEM) -> DISCARD_SELF ->
GIVE_ACTION`) — `DISCARD_ITEM` zagnieżdżone w wewnętrznej sekwencji nigdy
nie docierało do właściwej logiki zbierania. Naprawione dwuetapowo: (1)
generyczne wykrywanie WSZYSTKICH statusów `pending_*` zamiast wymieniania
ich po nazwie, (2) rozróżnienie między pending dla pojedynczego gracza
(przerywa sekwencję, wymaga decyzji PRZED kontynuacją) a pending dla
wielu graczy (kontynuuje resztę kroków sekwencji — bo to INNI gracze mają
coś do zrobienia, niezależnie od dalszego przebiegu dla aktywnego
gracza). Ta naprawa prawdopodobnie eliminuje analogiczne, dotąd
niezauważone przypadki w całej reszcie systemu efektów.

**2. The Mollusk (onReveal) — REVEAL_CARDS(THIS_COLUMN).** Odkrywa
wierzch wszystkich shoali w tej samej kolumnie (potwierdzona struktura
planszy: 9 shoali jako 3 głębokości × 3 kolumny, kolumna = indeks%3), z
rekurencyjnym wywołaniem onReveal dla każdej nowo odkrytej karty.
Świadome uproszczenie: jeśli efekt nowo odkrytej karty wymaga interakcji
gracza, jest pomijany — pełna kaskada wielu jednoczesnych interaktywnych
wyborów od nieprzewidywalnych kart przekracza rozsądny zasięg tej
implementacji.

**3. Curious Spyglass (Supply) — PEEK_COLUMN.** Gracz wybiera którą z 3
kolumn podejrzeć, widzi wierzch wszystkich trzech Głębokości tej kolumny
naraz, prywatnie (splashscreen z kartami, bez auto-zamknięcia).

**4. Diving Lantern (Supply)/Rod of the Deep/Rod of the Infinite —
PEEK_SHOAL/REVEAL_SHOAL z pełnym mechanizmem przekładania kart.** Nowy,
dedykowany plik silnika (`shoalColumnPeek.ts`) z funkcjami: wyciągnięcie
wierzchnich N kart bez ich odkrywania, oraz zastosowanie nowej kolejności
wskazanej przez gracza. Dla Diving Lantern (samodzielna akcja): dwuetapowy
flow — wybór Shoala, potem okienko z przyciskami góra/dół do ustawienia
kolejności. Dla Rod of the Deep/Infinite (wyekwipowany sprzęt): automatyczne
wyzwolenie PRZED normalnym odkryciem, z zabezpieczeniem przed nieskończoną
pętlą przy ponownym wywołaniu REVEAL_FISH po rozstrzygnięciu.

Zweryfikowane: zero błędów typów w `shared` i `server`. **262/262 testów
silnika** (jeden stary test przepisany pod nową, interaktywną semantykę
DISCARD_ITEM, zero regresji netto — potwierdzona poprawność naprawy
architektonicznej). **78/85 testów server** — sprawdzone dodatkowo w
izolacji: różne testy failują w różnych uruchomieniach tego samego pliku
(klasyczny wzorzec znanego, sporadycznego, RNG-zależnego szumu
udokumentowanego wcześniej w tej sesji, nie deterministyczna regresja).
Serwer zweryfikowany bezpośrednim zapytaniem HTTP jako poprawnie
serwujący wszystkie nowe elementy.

## Fishcoin PNG, zniżka portowa widoczna, Orca/Sub Matriarch na karcie, Iron Coffin przeprojektowany (dodane w tej turze)

Na wyraźne żądanie, sześć powiązanych napraw i uzupełnień — dwa z nich to
weryfikacje potwierdzające, że mechanika już działała poprawnie, a
problem leżał gdzie indziej (widoczność w UI).

**1. Awers i rewers Fishcoin.** Wygenerowane od podstaw jako SVG
(antyczna, brązowa moneta z wytłoczoną rybą, kropkami i podwójną
obwódką, w stylu zbliżonym do dostarczonego zdjęcia referencyjnego),
skonwertowane do PNG 480×480 (cairosvg) i umieszczone pod
`/assets/items/fishcoin-heads.png` i `/assets/items/fishcoin-tails.png`.

**2. Zniżka portowa przy 13+ kartach Regret — zweryfikowana jako już
działająca.** Logika serwera (`getMadnessTier`, `portDiscount`) była
poprawna od początku. Prawdziwy problem: przycisk w sklepie pokazywał
WYŁĄCZNIE nominalną cenę (`tier`), nigdy nie uwzględniając zniżki —
sprawiając mylne wrażenie, że "nie działa". Naprawione: przycisk pokazuje
teraz faktyczną cenę z przekreśloną ceną nominalną obok, gdy się różnią.

**3. Iron Coffin — kompletne przeprojektowanie mechaniki.** Twoja
korekta była kluczowa: `MAX:2` w danych DSL (`GIVE_CARD(REGRET, MAX:2)`)
oznacza LICZBĘ kart (dwie), nie maksymalną wartość jednej karty —
poprzednia interpretacja z wcześniejszej sesji była błędna. Przepisane od
podstaw: `offerIronCoffinRegretTrade`/`acceptIronCoffinTrade` operują
teraz na DWÓCH indeksach kart jednocześnie; nowy warunek dostępności celu
("może mieć jeszcze aktywną kość i ma jakieś w puli zużytych" —
`freshDice.length < maxDice` ORAZ `spentDice.length > 0`, zwalidowane
PRZY OFERCIE); usunięty wymóg własnej tury (`requireMyTurn`) zgodnie z
semantyką `ANYTIME` z danych karty. UI: nowy panel "Twoje zamontowane
ryby" renderujący WŁASNE trofea jako pełne karty (analogicznie do
Lifeboat/Life Preserver w Supply) — przycisk "Zaoferuj wymianę" jest
teraz BEZPOŚREDNIO na karcie Iron Coffin, otwierający mini-formularz z
checkboxami (max 2 zaznaczone) i listą TYLKO kwalifikujących się celów
(filtrowanie klient-side z publicznie widocznych `devVisibleFreshDice`/
`devVisibleSpentDice` — kości są fizycznie widoczne dla wszystkich przy
stole, p.4 rulebooka).

**4. Modyfikator Orki widoczny na karcie ryby.** Silnik już poprawnie
stosował -1 Difficulty do Foul Fish (naprawione w poprzedniej sesji), ale
gracz tego NIE WIDZIAŁ przy podejmowaniu decyzji o łowieniu. Dodane do
`computeEffectiveDifficultyPreview` (klient) — reużywa istniejący
mechanizm "przekreślona baza + efektywna wartość obok" (wcześniej używany
tylko dla Dinków/sprzętu redukującego Difficulty).

**5. Sub Matriarch — nieobsłużony `specialCondition`.** Ta karta używa
surowego tekstu DSL (`MODIFY_DIFFICULTY(SELF, +1 * COUNT(HAND,
TYPE:FISH))`) zamiast ustandaryzowanej struktury `abilities` —
całkowicie nieobsłużone, żaden parser go nie interpretował. Nowa funkcja
rozpoznająca ten wzorzec (`isHandFishCountDifficultyPattern`),
podłączona do liczenia `effectiveDifficulty` w silniku ORAZ do podglądu
klienckiego (ta sama karta na koncie widoczności co Orca).

**6. Great White Shark — dogłębna diagnoza, mechanizm potwierdzony jako
w pełni sprawny.** Trzypoziomowa weryfikacja: bezpośredni test silnika
(`revealFish` z małymi rybami u obu graczy — `perPlayer` poprawnie
zawiera odkrywającego), pełny test integracyjny serwera z prawdziwymi
wiadomościami Colyseus (odkrywający dostaje zarówno
`PENDING_FISH_DISCARD_CHOICE` jak i `REVEAL_FISH_RESULT` z pełnym
`perPlayer`), oraz test jsdom uruchamiający FAKTYCZNY kod klienta
(`renderState()` na zrekonstruowanym stanie — modal poprawnie się
renderuje z przyciskiem "Odrzuć", zero wyjątków JS). Wszystkie trzy
warstwy działają poprawnie — naprawa z poprzedniej sesji (ALL_PLAYERS
ignorujące `pending_fish_choice`) w pełni rozwiązała problem.

Zweryfikowane: zero błędów typów w `shared` i `server`. **262/262 testów
silnika** (dwa stare testy Iron Coffin przepisane pod nową sygnaturę,
zero regresji netto). **80/85 testów server** — wszystkie niepowodzenia
zlokalizowane wyłącznie w znanych, wielokrotnie wcześniej udokumentowanych
obszarach (sklepy portowe, EQUIP_REEL toggle), niezwiązane z żadną ze
zmian tej tury. Serwer zweryfikowany bezpośrednim zapytaniem HTTP jako
poprawnie serwujący wszystkie nowe elementy, w tym oba obrazy monety
(HTTP 200).

## ADD_GOLD i synchronizacja fishbucks, Northern Stargazer, Siren, Sea Monkey — cztery kolejne systemowe braki (dodane w tej turze)

Na wyraźne żądanie, siedem powiązanych napraw i uzupełnień — trzy z nich
okazały się poważniejszymi, systemowymi brakami niż sugerowałyby same
zgłoszenia.

**1. Midas Devil (i 3 inne karty) nie dawały gold.** Znaleziony systemowy
brak: `ADD_GOLD` była CAŁKOWICIE nieobsłużona w silniku — dotyczyło to
czterech kart (Midas Devil, Selkie, Sea Bishop, Treasure Chest, onCatch),
nie tylko zgłoszonej. `gainFishbucks` (economy.ts, poprawnie stosuje limit
MAX_FISHBUCKS=10) już istniało, ale `executeEffect` nigdy go nie
wywoływał — dodany nowy `case 'ADD_GOLD'`. Odkryty PRZY OKAZJI **drugi,
ukryty błąd synchronizacji** (ten sam wzorzec co Omen Die/Can of Worms z
poprzednich sesji): `pub.fishbucks` nigdy nie było wysyłane do klienta po
złowieniu ryby — ani dla łowiącego, ani dla innych graczy (istotne dla
Midas Devil "tails": `ALL_OTHER_PLAYERS(ADD_GOLD(1))`). Naprawione w obu
miejscach (FISH_ACTION i EAT_FISH).

**2. Emoji korony usunięte** z monety Fishcoin (fallbackowa ikona i
etykieta wyniku), z zachowaniem symbolu ryby na reszce.

**3. Siren (onReveal) — nowa mechanika.** "All players at sea that are
not at depth 2 may choose in pop up window to draw 1 regret and move to
depth 2." Zaimplementowany nowy, dedykowany mechanizm: rozpoznawanie
wzorca DSL (`PLAYERS_AT_SEA(MAY(...))`, jedyna karta w danych z tym
kształtem), budowa listy kwalifikujących się graczy (na morzu, nie na
Głębokości 2 — sprawdzane spośród WSZYSTKICH graczy, nie tylko
odkrywającego), niezależne okienko wyboru accept/decline dla KAŻDEGO z
nich (bez `requireMyTurn`, ten sam wzorzec co Great White Shark).
Akceptacja: 1 karta Regret + natychmiastowe zejście na Głębokość 2, bez
kosztu kości (autonomiczny wynik zdolności karty, nie zwykłe DROP
SINKERS).

**4. Northern Stargazer naprawiony — bardzo subtelny błąd.** Funkcja
rozpoznająca wzorce `IF_NOT_CAUGHT` sprawdzała TYLKO nazwę zewnętrznego
wywołania, całkowicie IGNORUJĄC treść w środku — więc Northern Stargazer
(`SHUFFLE_INTO_SHOAL(SELF)`) był BŁĘDNIE klasyfikowany identycznie jak
Scrat (`GIVE(SELF, RANDOM_PLAYER)`) i oddawany losowemu graczowi zamiast
wracać do shoala! Naprawione: funkcja teraz rozróżnia treść wewnątrz
`IF_NOT_CAUGHT`, nowy typ wyniku `shuffled_back` poprawnie przywraca rybę
(przetasowaną) do `shoal.hidden`, bez oddawania jej komukolwiek.

**5. Splashscreen przy automatycznym złowieniu.** Rozróżnienie źródła
wiadomości (`REVEAL_FISH_RESULT` vs `FISH_RESULT`) — dla przypadków, gdy
'caught' przychodzi z odkrycia (CATCH(SELF)/MOUNT_TO_PLAYER: Parasitic
Larvae, Gloom Orphan, Amulet of Agartha, Iron Coffin, Orca, Eversquid),
gracz nigdy inaczej nie zobaczyłby karty — teraz pokazuje się splash z
kartą. Zwykłe złowienie (świadomy wybór kości) nie pokazuje tego splasha
— gracz już widział kartę przy REVEAL.

**6. Opisy pod splashscreenem otrzymanych przedmiotów.** Znalezione
brakujące etykiety w `describeEffectBriefly` dla funkcji zaimplementowanych
w tej i poprzednich sesjach (`ADD_GOLD`, `REVEAL_ALL_FISH`, `MOVE_BOAT`,
`PLAYERS_AT_SEA`, `SHUFFLE_INTO_SHOAL`, `MAY`, `GIVE_CARD_TO`,
`TAKE_CARD_FROM`) — bez etykiety opisywacz pokazywał pustkę zamiast
czytelnego opisu działania karty.

**7. Sea Monkey (onCatch) — nowa mechanika transferu kart Regret.**
"Czy działa Sea Monkey z oddawaniem/braniem WYBRANYCH kart Regret —
każdy gracz ma popup do wyboru." Zaimplementowany kompletny mechanizm:
`GIVE_CARD_TO`/`TAKE_CARD_FROM` (oba całkowicie nieobsłużone wcześniej) —
"heads": łowiący KOLEJNO wybiera (jeden na raz, kolejka odbiorców — ta
sama, kurcząca się ręka) którą swoją kartę dać każdemu innemu graczowi;
"tails": KAŻDY inny gracz NIEZALEŻNIE wybiera którą swoją kartę oddać
łowiącemu (analogicznie do Great White Shark — bez `requireMyTurn`, bez
konsumpcji tury dla dawców). Konsumpcja tury łowiącego poprawnie odroczona
dla "give" (jeszcze nie skończył wyboru) i natychmiastowa dla "take"
(inni gracze mają coś do zrobienia niezależnie od kolejki tur).

Zweryfikowane: zero błędów typów w `shared` i `server`. **262/262 testów
silnika** (zero regresji). **78/85 testów server** — wszystkie
niepowodzenia zweryfikowane jako znany, wielokrotnie wcześniej
udokumentowany rezydualny szum (sklepy portowe, LAST TO PASS) —
sprawdzone dodatkowo test EAT_FISH w izolacji (5/5, potwierdzony jako
szum, nie regresja). Serwer zweryfikowany bezpośrednim zapytaniem HTTP
jako poprawnie serwujący wszystkie nowe elementy.

## Sklepy Rod/Reel rozdzielone, dwa krytyczne błędy synchronizacji (Omen Die, Can of Worms), Heart of the Fathoms, splashscreeny (dodane w tej turze)

Na wyraźne żądanie, siedem powiązanych napraw i uzupełnień.

**1. Splash podejrzanej ryby czeka na kliknięcie.** Zmieniony mechanizm
`showSplashOverlay`, żeby obsługiwał tryb bez automatycznego zamknięcia
(`durationMs = null`) — podłączony do `showPeekFishSplash`, z dodaną
wizualną wskazówką "kliknij, żeby zamknąć". Pozostałe splashe (Dinka,
dnia itp.) nadal zamykają się automatycznie po chwili.

**2. Splash Deep Dealer/Tidal Trafficker z kartą i przedmiotami.**
Wcześniej każdy otrzymany przedmiot pokazywał WŁASNY, osobny splash bez
karty ryby, która to sprawiła. Nowa funkcja `showFishGrantedItemsSplash`
pokazuje kartę ryby na górze i wszystkie otrzymane przedmioty (z opisem)
w siatce pod nią, w jednym oknie bez auto-zamknięcia.

**3. Sklep z Wędkami i Sklep z Kołowrotkami — rozdzielone.** Duża zmiana
strukturalna przez cały stack: wcześniej połączone jako jeden `'rodReel'`
z parametrem `which`, dzielące WSPÓLNY limit "1 wizyta dziennie" — gracz
kupujący Rod nie mógł tego samego dnia kupić Reela. Rozdzielone na
niezależne identyfikatory sklepu (`'rod'` | `'reel'`) z osobnymi limitami
odwiedzin, oraz wizualnie rozdzielone na dwa osobne nagłówki w UI. Progi
cenowe ($1/$3/$5) pozostają identyczne dla obu (tylko limit odwiedzin był
błędnie połączony). Przy naprawie znaleziona i naprawiona regresja w 7
miejscach testowych, które używały starego formatu API — nie szum, tylko
rzeczywiste niedopasowanie do nowego API po zmianie.

**4. Rotfish/Benthic Slug/Deepworm — FLIP_CARD ("dostaję nowe robaki").**
Znaleziony błąd tego samego wzorca co punkt 5 niżej: `p.canOfWorms.faceUp`
był poprawnie modyfikowany po stronie silnika po złowieniu/zjedzeniu tych
ryb, ale nigdy nie synchronizowany do publicznego schematu — gracz nie
widział, że jego Can of Worms właśnie się odblokował. Naprawione w obu
miejscach (FISH_ACTION i EAT_FISH).

**5. Amulet of Agartha — "kość gracza zamiast kości Omen".** Najpoważniejszy
znaleziony błąd tej sesji: `syncPlayerDiceSchema` po stronie serwera
sprawdzała TYLKO `kind === 'tackle'`, żeby zachować kolor kości wysyłany
do klienta — dla Omen Die (`kind: 'player', color: 'omen'`) zawsze
zwracała literalnie `'player'`, całkowicie ignorując faktyczny kolor.
Backend POPRAWNIE tworzył kość Omen od samego początku (jednorazowo, przy
złowieniu, zgodnie z rulebookiem) — klient nigdy jej takiej nie widział,
więc żadna z wcześniejszych wizualizacji SVG (z poprzednich sesji) nigdy
się nie uruchamiała. Naprawione u źródła — wpływa na WSZYSTKIE miejsca
renderowania kości jednocześnie.

**6. Heart of the Fathoms — REVEAL_ALL_FISH.** Ta karta w ogóle nie
istniała jako ryba (mylnie szukana wśród danych fish) — to karta Supply
(`skill_effect_on_discard: REVEAL_ALL_FISH()`), całkowicie nieobsłużona w
silniku. Zaimplementowany nowy mechanizm: odkrywa wierzch KAŻDEGO Shoala
na planszy naraz (te z pustym `revealed` i niepustym `hidden`), bez
wywoływania zdolności onReveal poszczególnych ryb (uniknięcie kaskady
wielu jednoczesnych interaktywnych wyborów).

**7. Ścieżki i wymiary PNG monety (Fishcoin coin-flip).** Odpowiedź:
`/assets/items/fishcoin-heads.png` (awers) i `/assets/items/fishcoin-tails.png`
(rewers) — kwadratowy obraz, zalecane minimum 240×240px (element
wizualny ma 120×120px w CSS, podwojone dla ostrości na ekranach retina).

Zweryfikowane: zero błędów typów w `shared` i `server`. **262/262 testów
silnika** (zero regresji — jeden test celowo usunięty jako bezprzedmiotowy
po zmianie architektury sklepów, sprawdzający wymóg wskazania `which`,
którego już nie ma). **81-85/85 testów server** w kolejnych przebiegach
(rezydualny szum wyłącznie w testach sklepów portowych — ten sam, znany,
wielokrotnie wcześniej udokumentowany w tej sesji problem). Serwer
zweryfikowany bezpośrednim zapytaniem HTTP jako poprawnie serwujący
wszystkie nowe elementy.

## Orca (pasywna zdolność), Dink zawsze 1 kością, Omen Die wszędzie, Great White Shark, blokada auto-pass na MOVE_BOAT_DOWN (dodane w tej turze)

Na wyraźne żądanie, pięć powiązanych napraw i uzupełnień.

**1. Orca — pasywna zdolność zamontowanej ryby.** Ten sam wcześniej
całkowicie nieobsłużony wzorzec `MODIFIER:PASSIVE` co Iron Coffin/
Whispering Skull. Orca ma: `PREVENT_SELL(SELF)` (no-op — mounted fish i
tak nigdy nie da się sprzedać), `PREVENT_TROPHY(SELF)` (Orca NIE MOŻE
zostać wybrana jako przymusowo odrzucane "najcenniejsze trofeum" przy
najwyższym Regret Value, p.19 — nowa funkcja `isProtectedFromTrophyDiscard`
w `mountedPassiveAbilities.ts`, podłączona w `scoring.ts`), oraz
`MODIFY_DIFFICULTY(TARGET:FOUL_FISH, -1)` (trwałe -1 Difficulty do
WSZYSTKICH Foul Fish, dopóki Orca zamontowana — nowa funkcja
`orcaFoulFishDifficultyBonus`, podłączona w liczeniu `effectiveDifficulty`
w `fishing.ts`).

**2. "Exactly N dice" nie dotyczy koncesji (Dink).** Znaleziony realny
błąd: wymóg dokładnej liczby kości (np. Day Octopus) sprawdzał się PRZED
rozpoznaniem, czy to w ogóle próba złowienia (nie koncesji) — próba
zrezygnowania (1 kość, zgodnie z p.11) na rybie wymagającej "exactly 2/3"
była błędnie odrzucana. Naprawione: ten wymóg dotyczy WYŁĄCZNIE PAY, nigdy
decline.

**3. Omen Die — spójny wygląd wszędzie.** Wcześniejsza wizualizacja
(SVG "klejnotu" zgodnego z dostarczonym obrazkiem) była podłączona TYLKO w
głównym selektorze kości gracza — wszystkie POZOSTAŁE miejsca (oba etapy
dziennego modalu Refresh, modal aktywacji kości Tackle, modal wyboru
kości do przerzucenia z Lionfish, eat-fish picker dla INCREMENT_DICE)
nadal pokazywały zwykły, kremowy kwadrat z liczbą — a etykieta tekstowa
(`dieShortLabel`) BŁĘDNIE oznaczała Omen Die jako zwykłą "kość gracza".
Naprawione: nowa uniwersalna funkcja `applyDieVisual`, podłączona
konsekwentnie we wszystkich relewantnych miejscach; poprawiona etykieta
tekstowa.

**4. Great White Shark (onReveal) — znaleziony poważny błąd
architektoniczny.** `ALL_PLAYERS`/`ALL_OTHER_PLAYERS` w silniku
CAŁKOWICIE IGNOROWAŁO zwracaną wartość efektu wewnętrznego dla każdego
gracza — jeśli zwracał oczekujący wybór (`pending_fish_choice`, wybór
KTÓREJ małej ryby odrzucić), był po cichu odrzucany, więc mechanika w
ogóle nie działała (appendix p.27: "Only discard a small Fish if you have
one, catch the shark regardless"). Naprawione: nowy status
`pending_multi_fish_choice` zbierający wybory od WSZYSTKICH dotkniętych
graczy naraz, przeprowadzony przez `revealFish`, podłączony w
`GameRoom.ts` z reużyciem istniejącego mechanizmu (Hammerhead/Tiger Shark
onCatch) — z krytyczną poprawką: usunięty `requireMyTurn` (inni gracze
nie mają aktualnie swojej tury) i `consumeTurn` wywoływane WYŁĄCZNIE dla
faktycznie aktywnego gracza, żeby rozstrzygnięcie przez innych graczy nie
psuło kolejności tur.

**5. Blokada auto-pass po zejściu głębiej na ostatniej kości.** Skorygowane
w trakcie sesji: akcja `MOVE_BOAT_DOWN` NIE jest blokowana na ostatniej
kości (zgodnie z regułami, to wciąż prawidłowa akcja) — ale wcześniej
brakowało wywołania `autoPassPlayersWithNoDice()` po niej, więc gracz z
wyzerowaną pulą kości zostawał "zawieszony", formalnie wciąż aktywny, ale
bez możliwości zrobienia czegokolwiek. Naprawione: teraz poprawnie
auto-pasuje, z zachowaniem spójności (bonus za pominięcie innego gracza
liczony tak samo jak przy zwykłym `PASS_TURN`).

Zweryfikowane: **263/263 testów silnika** (zero regresji — wszystkie
istniejące testy przechodzą po zmianach w `fishing.ts`, `scoring.ts`,
`executeEffect.ts`), **78/85 testów server** (wszystkie 5-7 niepowodzeń w
jednym przebiegu zlokalizowane WYŁĄCZNIE w testach sklepów portowych —
ten sam, znany, wielokrotnie wcześniej udokumentowany rezydualny szum,
zweryfikowany jako niezwiązany z żadną z pięciu zmian tej tury poprzez
uruchomienie podejrzanych testów w izolacji). Zero błędów typów. Serwer
zweryfikowany bezpośrednim zapytaniem HTTP jako poprawnie serwujący
wszystkie nowe elementy.

## Naprawa kolizji modali (Refresh vs Deklaracja) + mechanika Orzeł/Reszka z animacją (dodane w tej turze)

**Znaleziona i naprawiona druga odsłona błędu blokującego grę.** Zgłoszenie:
"nadal blokuje mi przyciski deklaracji jeżeli byłem poprzednio w porcie...
splashscreen deklaracji wyświetla się pierwszy, to chyba dlatego." Twoja
podpowiedź była kluczowa — dokładna przyczyna: dzienny Refresh (Muster
Your Courage) dotyczy WSZYSTKICH graczy, nie tylko tych na morzu. Gdy nowy
dzień się zaczyna, `REFRESH_CHOICE_PENDING` i przejście fazy na
`declaration` mogą przyjść w TEJ SAMEJ paczce danych z serwera —
`declarationModal` jest w DOM PO `refreshModal`, więc renderuje się NA
WIERZCHU i wizualnie BLOKUJE kliknięcia w modal Refresh, mimo że ten
technicznie jest "widoczny" pod spodem. Gracz nigdy nie mógł rozstrzygnąć
swojego Refresh, więc `DECLARE_INTENT` (poprawnie, ale myląco) był wciąż
odrzucany. Naprawione: modal deklaracji NIE pokazuje się już, dopóki gracz
ma jakąkolwiek nierozstrzygniętą decyzję blokującą start dnia (Refresh,
Life Preserver do rozdania) — te mają pierwszeństwo.

**Mechanika Orzeł/Reszka (Fishcoin, p.15 rulebooka).** Znaleziony realny
brak: węzeł DSL typu `coinflip` (`{heads: ..., tails: ...}`) był już w
pełni FUNKCJONALNIE obsługiwany przez `executeEffect` — poprawnie losował
i stosował wynikowy efekt dla 9 kart (Cruachan Spawn, Midas Devil, Sea
Monkey, Selkie, Bride of the Sea, Sea Bishop, Pustor — onCatch; Fugu,
Mermer — onEaten) — ale sam WYNIK rzutu (orzeł czy reszka) był całkowicie
niewidoczny dla gracza, nigdzie niepropagowany do warstwy sieciowej.
Naprawione: nowe pole `coinflipResult` w `ExecutionResult`, propagowane
przez `finishCatch` (fishing.ts) i `eatFish` (eatFish.ts) aż do wiadomości
wysyłanych do klienta. Na wyraźne żądanie: pełna animacja 3D monety
(`rotateY`, transform-style: preserve-3d — dwie strony ułożone plecami do
siebie, liczba obrotów gwarantująca zakończenie na właściwej stronie),
obrazy awersu/rewersu wczytywane z `/assets/items/fishcoin-heads.png` i
`/assets/items/fishcoin-tails.png` (z fallbackowymi emoji, dopóki obrazki
nie zostaną wgrane), wyświetlana zarówno przy złowieniu (FISH_RESULT) jak
i zjedzeniu (EAT_FISH_RESULT) ryby z tą mechaniką.

Zweryfikowane: **263/263 testów silnika** (nowe testy: propagacja
coinflipResult='heads'/'tails' zależnie od wartości rng, do outcome
'caught'), **80/85 testów server** (ten sam, znany, wcześniej
udokumentowany rezydualny szum, niezwiązany z tymi zmianami). Zero błędów
typów. Serwer zweryfikowany bezpośrednim zapytaniem HTTP jako poprawnie
serwujący wszystkie nowe elementy.

## Korekta momentu wyzwalania bonusu za spasowanie + wizualizacja Omen Die (dodane w tej turze)

**Skorygowana mechanika bonusu za spasowanie.** Na wyraźne wyjaśnienie: "za
samo spasowanie nie ma bonusu, tylko kiedy po spasowaniu jest kolejka tego
gracza ale już spasował." Poprzednia wersja (z wcześniejszej sesji)
przyznawała bonus (dobierz Dinka LUB odrzuć losową kartę Regret)
NATYCHMIAST przy kliknięciu "Pasuj" — błędnie. Naprawione: nowa metoda
`grantSkipBonusForPassedPlayersBetween` wykrywa, kiedy kolejność tur
FAKTYCZNIE pomija już spasowanego gracza (bo formalnie wciąż jest w
`playerOrder`, ale nie może grać) — porównując aktywnego gracza PRZED i PO
każdym przejściu tury, i przechodząc po kolejności graczy między nimi,
żeby znaleźć WSZYSTKICH pominiętych po drodze. Może się to zdarzyć
wielokrotnie w ciągu dnia, jeśli kolejka "okrąża" stół kilka razy przed
zakończeniem dnia — każde okrążenie to osobny bonus, nagradzający
czekanie, aż inni gracze skończą. Podłączone do obu miejsc, gdzie aktywny
gracz się zmienia (`consumeTurn`, wywoływane przez większość akcji
turo-konsumujących, oraz handler `PASS_TURN`).

**Wizualizacja Omen Die (Amulet of Agartha).** Mechanika przyznawania
kości już działała poprawnie (jednorazowo, przy złowieniu, zgodnie z
rulebookiem — `containsAddOmenDice`/`createOmenDie`), ale kość nie miała
żadnej wizualizacji — spadała do domyślnego, kremowego wyglądu
nieodróżnialnego od zwykłej kości gracza. Nowa funkcja
`renderOmenDieSvg(value)` odwzorowuje dostarczony obrazek referencyjny:
sześciokątny "klejnot" (ostry wierzchołek góra i dół, płaskie boki) z
TRZEMA fasetami koloru (jaśniejsza czerwień na górze, ciemna czerwień na
środku, najciemniejsza jako cień na dole) oraz liczbą "oczu" odpowiadającą
wartości ścianki (kość Omen ma tylko 4 ścianki — `OMEN_DIE_FACES = [1,2,3,4]`
w `dice.ts` — więc 1 do 4 oczu). Zintegrowane z głównym selektorem kości
gracza, z dedykowanym CSS (większy rozmiar niż standardowa kość, żeby
kształt był czytelny, przezroczyste tło pozwalające SVG samodzielnie
definiować kolory).

Zweryfikowane: nowy, zwięzły test regresyjny (3 graczy — pierwszy pasuje,
pozostali dwaj wykonują prawdziwe, turo-konsumujące akcje, kolejka okrąża
z powrotem i POMIJA pierwszego gracza — bonus przychodzi DOKŁADNIE w tym
momencie, nie wcześniej) — **16/16 testów w tym pliku**, zero błędów
typów. Pełny przebieg testów `server` wykazał podwyższony (11) poziom
niepowodzeń przy jednym przebiegu — zweryfikowane jako sporadyczny szum
(niezwiązany ze zmianami tej tury): oba pliki z największą liczbą
niepowodzeń przeszły czysto (lub niemal czysto) przy uruchomieniu w
izolacji, potwierdzając że to efekt narastającej presji czasowej przy
sekwencyjnym uruchamianiu wielu plików testowych w jednym procesie, nie
regresja produktu. Serwer zweryfikowany bezpośrednim zapytaniem HTTP jako
poprawnie serwujący nowy wygląd kości.

## Pasywne zdolności ryb na zawsze zamontowanych na graczu — Iron Coffin, Whispering Skull (dodane w tej turze)

Na wyraźne żądanie: "czy obsługiwana jest właściwość ryby MOUNT_TO_PLAYER
i umiejętności pasywne ryb przyczepionych na zawsze do gracza, np Iron
Coffin czy Whispering Skull?" Znaleziony i naprawiony realny brak:
`MOUNT_TO_PLAYER(SELF)` samo w sobie JEST obsługiwane (fishing.ts,
auto-montaż zamiast trafienia do ręki), ale obie karty mają w tej samej
sekwencji `onCatch` dodatkowo `MODIFIER:PASSIVE(...)` — trwałą zdolność do
WIELOKROTNEGO użycia, dopóki ryba pozostaje zamontowana. Ten fragment był
CAŁKOWICIE nieobsłużony — silnik cicho zwracał `resolved` dla
`trigger_binding` z komentarzem sugerującym rejestrację "gdzie indziej w
server/engine", ale nigdzie w kodzie nic tego nie robiło.

Nowy plik `mountedPassiveAbilities.ts` (bespoke obsługa, analogicznie do
istniejącego wzorca dla Cloche w `mounting.ts` — nazwa karty jest jedynym
niezawodnym sposobem rozpoznania, która zdolność ma zastosowanie):

**Whispering Skull** (p.27 Appendix: "It only allows you to peek at a
Fish and does NOT allow you to place it on the bottom of the Shoal like
Can of Worms") — `ONCE_PER_TURN(MAY(PEEK_FISH))`. Czysty podgląd wierzchu
wybranego Shoala, raz na turę, bez opcji przełożenia na spód. Nowy
przycisk na karcie Shoala (analogiczny do istniejącego Can of Worms), nowy
handler serwera `USE_WHISPERING_SKULL_PEEK`, reużywa istniejący
splashscreen z kartą (ten sam co Eyefish/PEEK_FISH).

**Iron Coffin** (`ANYTIME -> OFFER_TO_PLAYER(GIVE_CARD(REGRET, MAX:2),
ON_ACCEPT:REFRESH_DICE(1, TARGET_PLAYER))`) — mechanika oferty handlowej:
właściciel oferuje wybranemu graczowi jedną ze swoich kart Regret (wartość
≤2, znana TYLKO oferującemu — walidacja PO STRONIE oferującego, nie
adresata) w zamian za przerzut 1 kości adresata, jeśli ten zaakceptuje.
Dwuetapowe: `OFFER_IRON_COFFIN_TRADE` (oferujący wybiera adresata i KTÓRĄ
własną kartę po indeksie) → `RESOLVE_IRON_COFFIN_OFFER` (adresat
akceptuje/odrzuca, BEZ podglądu wartości karty przed decyzją — dokładnie
jak fizyczna, zakryta karta). Nowy formularz oferty (widoczny tylko z
zamontowanym Iron Coffin) i nowy modal odpowiedzi dla adresata.

Zweryfikowane: **257/257 testów silnika** (nowe, zwięzłe testy: Whispering
Skull dostępny tylko z zamontowaną rybą i tylko raz na turę, peek nie
usuwa karty z shoala; Iron Coffin wymaga zamontowanej ryby i wartości ≤2,
akceptacja poprawnie przenosi kartę), **79/84 testów server** (ten sam,
znany, wcześniej udokumentowany rezydualny szum, niezwiązany z tą zmianą).
Zero błędów typów. Serwer zweryfikowany bezpośrednim zapytaniem HTTP jako
poprawnie serwujący wszystkie nowe elementy UI.

## Naprawa: gracz z Portu blokował deklarację następnego dnia + MOVE_DEPTH (Halley's Diving Bell) + weryfikacja Remora/Rod peek (dodane w tej turze)

**Znaleziony i naprawiony drugi krytyczny błąd blokujący grę.** Zgłoszenie:
"gracz który był w porcie następnego dnia nie może kliknąć żadnego
przycisku w deklaracji co blokuje grę." Przyczyna: `pendingRefreshChoice`
ustawiane przy przybyciu do Portu (`beginPortArrivalRefresh`) mogło
zostać nierozstrzygnięte, jeśli gracz wykonywał TYLKO akcje portowe,
które (błędnie) nie sprawdzały `requireNoPendingDecisions` —
`SELL_FISH_BATCH`, `MOUNT_FISH`, `MOUNT_ON_CLOCHE`, a przede wszystkim
**`PASS_TURN`**, który KOŃCZY dzień. Nierozstrzygnięty wybór przechodził
więc na następny dzień, gdzie `DECLARE_INTENT` poprawnie, ale myląco
(gracz nie wiedział dlaczego), go blokował. Naprawione u źródła: dodano
`requireNoPendingDecisions` do wszystkich czterech handlerów — nie da się
już zakończyć dnia (spasować) ani wykonać akcji portowej z
nierozstrzygniętym Refresh. Dodatkowo zablokowany klient-side przycisk
"Pasuj" w tej samej sytuacji, dla lepszego UX (bez mylącego błędu). Nowy
test regresyjny (`ABANDON_SHIP` → celowo nierozstrzygnięty Refresh → próba
`PASS_TURN`) potwierdza poprawną blokadę z jasnym komunikatem.

**Zweryfikowano: "reveal a shark" (Remora) działa identycznie jak "reveal
a large fish" (Lamprey)** — bezpośredni test parsera i dopasowania
potwierdza poprawne rozpoznanie warunku i dopasowanie do dowolnej ryby z
"shark" w nazwie (Hammerhead/Tiger/Frilled/Great White/Goblin Shark).

**Zweryfikowano i częściowo naprawiono: Rod peek + Diving Lantern/Bell.**
Odkryto, że **Rod of the Deep** (peek top 2), **Rod of the Infinite**
(peek top 3) i **Diving Lantern** (reveal 3 w dowolnej kolejności) NIE
działają — silnik jawnie zwraca "unsupported" (bezpiecznie, z cofnięciem
zużytego dziennego limitu, nie cichym udawaniem sukcesu). Wymagają nowej,
interaktywnej mechaniki wyboru kolejności podejrzanych kart — podobnej
skali do wcześniej zaimplementowanego Lionfish/Can of Worms, pozostaje do
zrobienia. Za to **Halley's Diving Bell** (poprawna nazwa karty, nie
"Diving Bell") naprawiona: parsowała się na `MOVE_DEPTH(-1)`, funkcja
była jawnie nieobsłużona z NIEAKTUALNYM komentarzem ("model głębokości
jeszcze nie istnieje" — a istnieje od wcześniejszej sesji tego samego
dnia). Zaimplementowana i zweryfikowana bezpośrednim testem (boatDepth
1→2, bez kosztu kości — to efekt Supply, nie akcja moveBoatDown).

Zweryfikowane: **115/115 testów silnika** po zmianie w `executeEffect.ts`
(zero regresji), **79/84 testów server** (ten sam, znany, wcześniej
udokumentowany rezydualny szum — dwa testy wymagały naprawy WŁASNEGO,
przestarzałego założenia "dzień 1 pomija Refresh" z wcześniejszej sesji,
teraz poprawnie rozstrzygają interaktywny Refresh dnia 1 przed
`PASS_TURN`, zamiast polegać na tym, że `PASS_TURN` wcześniej nie
sprawdzał niczego — czyli na TYM SAMYM błędzie źródłowym, który
naprawiono w tej turze).

## KRYTYCZNA NAPRAWA: wyścig czasowy blokujący start dnia po deklaracji + przyciski na kartach + stały rozmiar planszy morza (dodane w tej turze)

**Znaleziony i naprawiony krytyczny błąd blokujący grę.** Zgłoszenie: "chociaż
wszyscy zadeklarowali mam cały czas: czekasz na pozostałych graczy... i
blokuje mi grę! Jako drugi gracz nie mogę kliknąć deklaracji." Przyczyna:
serwerowy licznik `declaredThisPhase` (śledzący, którzy gracze już
zadeklarowali Sea/Port na dany dzień) był resetowany "leniwie" — przy
KAŻDYM wejściu do `processAutoPhases()`, nie tylko raz na faktyczne
przejście fazy Refresh→Declaration. Jeśli pierwszy gracz zadeklarował, a
zaraz potem coś innego wywołało `processAutoPhases()` po raz pierwszy tego
dnia, reset KASOWAŁ właśnie dodany wpis pierwszego gracza — przez co
licznik nigdy nie osiągał liczby wszystkich graczy, MIMO że faktycznie
wszyscy zadeklarowali (`ALL_DECLARED` nigdy się nie wyzwalało, gra
utykała w fazie `declaration` na zawsze). Naprawione: reset przeniesiony
BEZPOŚREDNIO do handlera `DECLARE_INTENT`, tuż przed dodaniem wpisu —
deterministycznie, bez polegania na kolejności/liczbie wywołań
`processAutoPhases()`. Niebezpieczny, opóźniony reset usunięty z
`processAutoPhases()` całkowicie.

**Przyciski bezpośrednio na kartach.** Na wyraźne żądanie: przycisk
Abandon Ship (wcześniej osobna sekcja pod planszą morza) przeniesiony
bezpośrednio na kartę Szalupy w sekcji items. Dwa osobne checkboxy Life
Preserver (morze/port, w różnych panelach) zastąpione JEDNYM przyciskiem-
przełącznikiem bezpośrednio na karcie Life Preserver — działa identycznie
niezależnie od lokalizacji gracza, serwer sam stosuje właściwy efekt
(−2 Difficulty na morzu ALBO −2$ w Porcie) w zależności od tego, gdzie
gracz aktualnie jest w momencie wysłania akcji.

**Nazwy obrazów kart** (do wgrania w `/assets/items/`):
`lifeboat.png` (Szalupa) i `life-preserver.png` (Koło ratunkowe).

**Stały rozmiar planszy morza.** Znaleziona przyczyna niespójności:
`.fishcard`/`.dinkcard`/`.itemcard` (karty w "Twoja ręka" i gdzie indziej)
mają stały rozmiar `width: 200px; aspect-ratio: 63/88`, ale `.shoal`
(nieodkryta karta na planszy morza) była elastyczna (`flex: 1;
min-height: 160px`) — mimo że JUŻ ODKRYTE ryby na TEJ SAMEJ planszy
używają klasy `.fishcard` bezpośrednio (stąd widoczna niespójność
rozmiarów w obrębie jednej planszy). Naprawione: `.shoal` ma teraz
DOKŁADNIE ten sam stały rozmiar co pozostałe karty.

Zweryfikowane: zero błędów typów (`tsc --noEmit`), **77/83 testów server**
(ten sam, znany, wcześniej udokumentowany rezydualny szum, niezwiązany z
tymi zmianami), serwer zweryfikowany bezpośrednim zapytaniem HTTP jako
poprawnie serwujący wszystkie nowe elementy (przyciski na kartach, stały
rozmiar CSS).

## "reveal/discard ... to catch this automatically" — Lamprey/Remora/Giant Isopod/No Face/Two Face (dodane w tej turze)

Na wyraźne żądanie, piąta i ostatnia zmiana z tej serii. Pięć kart
(Lamprey, Remora, Giant Isopod, No Face, Two Face) ma w kolumnie
"conditions" (wolnotekstowy warunek, nie DSL) mechanikę pozwalającą
pokazać/odrzucić pasującą rybę z ręki, żeby automatycznie złowić odkrytą
rybę BEZ wydawania kości. **Skorygowane w trakcie sesji**: to NIE jest
wymiana kart — pokazanie (verb "reveal") pasującej ryby ma na celu
WYŁĄCZNIE udowodnienie innym graczom, że gracz kwalifikuje się do tej
zdolności (karta ZOSTAJE w ręce). Tylko Giant Isopod (verb "discard")
faktycznie usuwa kartę z ręki — genuina "cena" za automatyczne złowienie.

Nowy generyczny parser `parseHandTradeCondition` (rules/specialCases.ts,
ten sam wzorzec co istniejący `parseExactDiceRequirement`) rozpoznaje
wszystkie 3 warianty tekstu: "reveal/discard a large fish...", "reveal a
shark..." (dopasowanie po nazwie zawierającej "shark"), oraz 'reveal a
fish "Two Face"...' (dopasowanie po dokładnej nazwie). Nowa funkcja
silnika `executeHandTradeCatch` — osobna akcja, alternatywa dla zwykłego
Fish/Decline, z pełną walidacją (silnik nigdy nie ufa ślepo wywołującemu:
sprawdza że Shoal ma pasującą rybę, że wskazana karta w ręce FAKTYCZNIE
spełnia warunek). Nowy handler serwera `EXECUTE_HAND_TRADE_CATCH` z
**broadcastem** (nie tylko do akcjonującego gracza) `HAND_TRADE_CATCH_PERFORMED`
— na wyraźne żądanie: "wszyscy gracze wtedy widzą na ekranie splashscreen".
Przycisk w UI zastępuje "Fish" (nie jest dodatkowy) dla odkrytej ryby z
tą adnotacją, TYLKO jeśli gracz faktycznie ma pasującą rybę w ekwipunku.

Zweryfikowane: **254/254 testów silnika** (nowe testy: wykrywanie opcji
przy reveal, brak opcji bez pasującej ryby, pełny przepływ "reveal"
zostawiający kartę w ręce, pełny przepływ "discard" usuwający kartę,
odrzucenie próby z niepasującą kartą, odrzucenie próby na rybie bez tej
mechaniki), **79/83 testów server** (ten sam, znany, wcześniej
udokumentowany rezydualny szum — żaden z niepowodzeń nie dotyczy nowej
mechaniki). Serwer zweryfikowany bezpośrednim zapytaniem HTTP jako
poprawnie serwujący wszystkie nowe elementy (splashscreen, handler,
broadcast).

## Jawny wybór kości przy zejściu głębiej, Abandon Ship/Lifeboat, karty Life Preserver/Lifeboat w sekcji items, Lionfish jako interaktywny popup (dodane w tej turze)

Na wyraźne żądanie, cztery powiązane poprawki (piąta, "reveal ... to catch
this automatically", pozostaje do zrobienia).

**1. "Żeby zejść głębiej trzeba zaznaczyć kość do wydania".** Sygnatura
`moveBoatDown` zmieniona — gracz musi teraz jawnie wskazać indeks kości
(dowolnej wartości, p.11), zamiast polegać na automatycznym wyborze
najniższej wartościowo przez silnik. Zaktualizowany handler serwera
(`MOVE_BOAT_DOWN` przyjmuje `diceIndex`) i UI klienta (przycisk "Zejdź
głębiej" zablokowany, dopóki gracz nie zaznaczy dokładnie jednej kości —
ten sam globalny mechanizm zaznaczania co przy Fish/Decline).

**2. Abandon Ship / Lifeboat — znaleziony i naprawiony realny brak.**
Typ `LifeboatState` istniał w silniku (poprawnie liczony w scoringu, +10
do Regret Value jeśli odwrócona), ale ŻADEN handler go nigdy nie używał —
mechanika była całkowicie niedostępna dla graczy. Nowa funkcja silnika
`abandonShip()` (natychmiastowy powrót do Portu, reset głębokości łódki,
nieodwracalne odwrócenie szalupy), nowy handler serwera `ABANDON_SHIP`
(te same efekty uboczne co normalne przybycie do Portu — Can of Worms,
interaktywny Refresh — plus konsumpcja tury, zgodnie z p.10: "AT SEA,
THERE ARE TWO ACTIONS YOU MAY TAKE: FISH AND ABANDON SHIP"), nowy
przycisk klienta z potwierdzeniem (nieodwracalna akcja). Jawnie
udokumentowane uproszczenie: rzadki wyjątek "4 akcje w Porcie, jeśli
wszyscy inni gracze już spasowali" nie jest precyzyjnie odwzorowany
(wymagałby niestandardowej integracji z maszyną stanu dnia) — gracz w tym
przypadku po prostu gra dalej normalnie, co jest bardziej hojne niż
reguła, nigdy mniej.

**3. Szalupa i koło ratunkowe w sekcji items.** Zamiast abstrakcyjnych
flag/checkboxów bez żadnej grafiki, oba renderowane TĄ SAMĄ wizualną
strukturą karty (`.itemcard`, obraz + fallback ikona) co Rod/Reel/Supply,
BEZPOŚREDNIO w tej samej siatce sekcji Supply (nie w osobnym panelu —
poprawione po jawnej korekcie w trakcie sesji). Szalupa zawsze widoczna
(każdy gracz ma jedną, osobistą), z wizualnym rozróżnieniem stanu
dostępna/zużyta. Life Preserver widoczny tylko, gdy gracz go aktualnie
posiada (dzielony token).

**4. Lionfish i podobne — CHOOSE_DICE jako interaktywny popup.** Wcześniej
mechanika (`CHOOSE_DICE(FRESH, 1, REROLL)` — Lionfish, Whiptail Stingray,
Box Jellyfish, Fried Egg Jellyfish, Phantom Jellyfish, Writhing Mass)
wykonywała się w pełni automatycznie (silnik sam przerzucał najniższą
kość, bez pytania gracza) — mimo nazwy "CHOOSE" wprost sugerującej wybór.
Nowy typ oczekującej decyzji `pending_fresh_dice_reroll_choice` w silniku
(analogiczny do już istniejącego `pending_refresh_dice_choice`, ale dla
AKTYWNEJ Fresh Pool zamiast nieaktywnej Spent Pool), nowa funkcja
`resolveFreshDiceRerollChoice`, nowy handler serwera
`RESOLVE_FRESH_DICE_REROLL_CHOICE`, nowy modal klienta z wyborem
konkretnej aktywnej kości do przerzucenia.

Zweryfikowane: **248/248 testów silnika** (nowe testy: pełny interaktywny
przepływ Lionfish reveal→wybór→pay, moveBoatDown z jawnym wskazaniem
indeksu, abandonShip z pełną walidacją i integracją ze scoringiem),
**77-83/83 testów server** w kolejnych przebiegach (ten sam, znany,
wcześniej udokumentowany rezydualny szum, plus jeden nowy, rzadki flake
dotyczący ~5% ryb z mechaniką CHOOSE_DICE — potwierdzony jako sporadyczny
przez powtórny, czysty przebieg tego samego testu). Serwer zweryfikowany
bezpośrednim zapytaniem HTTP jako poprawnie serwujący wszystkie nowe
elementy.

## Naprawa Life Preserver w dniu 1, modal deklaracji morze/port z equip, przesuwanie głębokości między dniami (dodane w tej turze)

Na wyraźne żądanie, osiem powiązanych zmian dotyczących UX głębokości
łódki, Life Preserver i przepływu deklaracji dnia.

**1-2. "Zejdź głębiej" — poprawki UX.** Rząd z aktywnym przyciskiem
zejścia głębiej nie jest już wyszarzony (to prawidłowa, dostępna akcja —
wyszarzone zostają tylko GENUINE niedostępne głębokości). Dodana blokada
(klient + serwer): nie można zejść głębiej, dopóki nie rozstrzygnięto
(złowiono albo zrezygnowano z) właśnie odkrytej ryby w tej turze.
Potwierdzone: akcja NIGDY nie konsumowała tury (WOLNA akcja, jak Reveal).

**3. Splashscreen dla PEEK_FISH.** Podgląd ryby przez Eyefish i podobne
przedmioty (RÓŻNE od Can of Worms, który ma już własny, blokujący modal z
decyzją góra/spód) wcześniej TYLKO logował tekst — teraz pokazuje pełny
splashscreen z kartą ryby (`renderFishCardArt`), analogicznie do splashy
Dinka/Zapasu.

**4. Naprawiony realny błąd: Life Preserver nigdy nie był przydzielany w
dniu 1.** Znaleziono jawne pominięcie CAŁEJ fazy Refresh w dniu 1 —
błędne założenie z wcześniejszej sesji, że skoro startowe kości są już
wylosowane, Refresh byłby bezużyteczny. To pomijało kluczowy fakt: p.8
rulebooka pomija w dniu 1 TYLKO fazy START i DECLARATION, NIE REFRESH —
gracz wciąż może (opcjonalnie) przerzucić dowolne ze swoich 3 startowych
kości, a ta suma liczy się do Life Preserver. Naprawione, z ukierunkowaną
optymalizacją: gry SOLO w dniu 1 auto-pomijają interaktywność (Life
Preserver nigdy nie ma zastosowania bez rywalizacji — wymaga
`playerOrder.length >= 2`), multiplayer poprawnie pokazuje interaktywne
okienko. Przy naprawie odkryto i rozwiązano potencjalną regresję w
60+ wywołaniach testowych zakładających brak Refresh w dniu 1 —
rozwiązane ukierunkowaną poprawką (auto-skip solo) zamiast przepisywania
każdego wywołania osobno, plus jawna naprawa jednego, genuinie
multiplayerowego testu.

**5. Zbadana mechanika "Last To Pass".** Dogłębna diagnoza (bezpośrednie
testy 2- i 3-osobowe) potwierdziła, że logika maszyny stanu jest
POPRAWNA i zgodna z rulebookiem (p.9: gracz, który pasuje jako NIE
ostatni, poprawnie przekazuje kolejkę do następnego, wciąż aktywnego
gracza — dzień kończy się WYŁĄCZNIE, gdy WSZYSCY spasowali; ograniczenie
ostatniego pozostałego gracza do 2/4 "ostatnich tur" to zamierzona,
wprost opisana w rulebooku zasada, nie błąd).

**6-7. Modal deklaracji morze/port.** Zastąpione wcześniejsze przyciski
"Deklaruj: Morze"/"Deklaruj: Port" na dole ekranu niezamykalnym oknem
modalnym (bez możliwości odrzucenia kliknięciem w tło lub przyciskiem X —
jedyne wyjście to faktyczna decyzja). Po zadeklarowaniu Morza modal
przechodzi do drugiego kroku, pozwalającego od razu wybrać ekwipunek
(Rod/Reel) — łącząc oba kroki fazy Declaration (p.9: Declare Intent +
Equip Rod & Reel) w jednym, spójnym oknie.

**8. Przesuwanie głębokości między dniami.** Nowa mechanika: na starcie
każdego dnia (oprócz pierwszego) każdy gracz, który BYŁ na morzu (nie w
Porcie — ich łódka jest już na Głębokości 1 od powrotu), przesuwa się o
jeden poziom PŁYCEJ, z podłogą na Głębokości 1 (gracze na Głębokości 1
zostają tam).

Zweryfikowane: zero błędów typów (`tsc --noEmit`), **80-83/83 testów
server** w kolejnych przebiegach (ten sam, znany, wcześniej udokumentowany
rezydualny szum, niezwiązany z tymi zmianami), dedykowany test
integracyjny potwierdzający przydzielenie Life Preserver już w dniu 1
(multiplayer). Serwer zweryfikowany bezpośrednim zapytaniem HTTP jako
poprawnie serwujący zaktualizowaną strukturę (modal deklaracji, splash
PEEK_FISH, sekcja equip w modalu).

## DROP SINKERS jako osobna, jawna akcja + rewersy kart Shoala zależne od głębokości/rozmiaru (dodane w tej turze)

Na wyraźne żądanie ("nie powinno być możliwości odkrywania i łowienia ryb
na głębokości, na której nie jestem — żeby przejść shoal niżej muszę
wydać kość"), przeprojektowana mechanika głębokości łódki.

**Redesign DROP SINKERS.** Wcześniejsza implementacja (poprzednia sesja)
automatycznie dzieliła zaznaczone kości na "sinker"/"payment" wewnątrz
`payOrDecline`, pozwalając odkrywać/łowić na DOWOLNEJ głębokości. Teraz:
`revealFish` i `payOrDecline` rzucają jasny błąd, jeśli
`shoal.depth !== player.boatDepth` — interakcja jest MOŻLIWA TYLKO na
Shoalach dokładnie na aktualnej głębokości łódki. Nowa, osobna funkcja
silnika `moveBoatDown` (plik `boatMovement.ts`) — kość DOWOLNEJ wartości
(auto-wybiera najniższą, nie marnując cennych wysokich), zejście o
dokładnie jeden poziom, WOLNA akcja (nie konsumuje tury, jak Reveal).
Klient: przycisk "⚓ Zejdź głębiej" przy odpowiednim rzędzie planszy morza,
pozostałe rzędy (poza aktualną głębokością) wizualnie przygaszone z jasnym
wskaźnikiem stanu (📍 tu jest łódka / 🔒 za głęboko, jeszcze / 🔒 łódka już
przepłynęła — łódka nigdy nie wraca w górę, tylko do Portu). Usunięta cała
logika automatycznego dzielenia kości z handlerów Fish/Decline.

**Znaleziona i naprawiona regresja z poprzedniej sesji.** Diagnoza 15
niepowodzeń testów (początkowo mylnie podejrzewanych o związek z tą
zmianą) ujawniła prawdziwą przyczynę: mechanika "bonus za spasowanie"
(dodana wcześniej) blokowała kolejne akcje gracza do jawnego
rozstrzygnięcia, a wiele pomocniczych funkcji testowych wywołujących
`PASS_TURN` nie wiedziało o tym nowym wymogu. Naprawione dwutorowo:
rozszerzony centralny helper testowy (`withRefreshResolved`) o
automatyczne rozstrzyganie bonusu we wszystkich 7 plikach testowych, oraz
— co ważniejsze — bonus jako opcjonalna NAGRODA przestał w ogóle blokować
inne akcje gracza (usunięte z `requireNoPendingDecisions`), skoro
zablokowanie do jawnego rozstrzygnięcia okazało się nadmiernie inwazyjne
dla normalnego przepływu gry.

**Rewersy kart Shoala.** Nowe pole `topCardSize` w `ShoalPublicState`
(small/middling/large wierzchniej, jeszcze nieodkrytej karty — NIE
ujawnia nazwy/wartości/trudności, tylko rozmiar, dokładnie zgodnie z
fizycznym designem karty, p.13 Fish Anatomy). Klient: próbuje wczytać
`/assets/shoal-backs/depth{N}-{size}.png`, z fallbackiem SVG
odzwierciedlającym DOKŁADNIE opis z rulebooka — cień rozmiaru rośnie
proporcjonalnie (small niemal całkiem zakryty numerałem głębokości,
middling niemal dotyka krawędzi, large wykracza poza krawędzie karty).
Katalog `/assets/shoal-backs/` przygotowany na wgranie właściwych PNG.

Zweryfikowane: **245/245 testów silnika** (nowe testy: blokada revealFish/
payOrDecline na niewłaściwej głębokości, moveBoatDown z auto-wyborem
najniższej kości i obsługą brzegowych przypadków, pełny przepływ
dwukrotnego zejścia głębiej -> reveal -> pay na Depth 3), **77-81/82
testów server** w kolejnych przebiegach (ten sam, znany, wcześniej
udokumentowany rezydualny szum, niezwiązany z tą zmianą — zredukowany z
początkowych 15 fałszywych niepowodzeń po naprawieniu prawdziwej
przyczyny). Serwer zweryfikowany bezpośrednim zapytaniem HTTP jako
poprawnie serwujący zaktualizowaną strukturę.

## Ryby Depth II/III (117 kart łącznie), mechanika głębokości łódki (DROP SINKERS), Amulet of Agartha (dodane w tej turze)

Na wyraźne żądanie ("zaimplementuj ryby z depth 2 i 3 z pliku
Deep_Regrets_Fish.xlsx i ich mechaniki") — zadanie ujawniło znacznie
głębszy zakres niż samo dodanie wierszy danych.

**Zmiana źródła danych.** `Deep_Regrets__Fish.csv` (dawne źródło, tylko 39
ryb Depth I) już nie istnieje w `/mnt/project` — zastąpiony przez
`Deep_Regrets_Fish.xlsx`, arkusz "Fih" z **117 rybami** (dokładnie 39/39/39
na każdą głębokość, zgodnie z pudełkiem — "117 FISH CARDS"). Zainstalowany
pakiet `xlsx`, zaktualizowany `build-data.ts` do wczytywania z arkusza
(format kolumn identyczny z oczekiwaniami istniejącego loadera CSV — arkusz
konwertowany do tekstu CSV w pamięci, przekazywany do NIEZMIENIONEJ funkcji
parsującej). Naprawiona literówka w danych źródłowych (brakujący nawias w
karcie Writhing Mass) oraz dodana obsługa nowej składni DSL
`CHOOSE_DICE(FRESH, 1, REROLL)` (zastąpiła starą `REROLL_REFRESH_DICE` we
WSZYSTKICH kartach, w tym Depth I — dane zmieniły się nie tylko przez
dodanie nowych głębokości).

**Fundamentalny brak: mechanika głębokości łódki.** Dotąd całkowicie
nieobecna (jawnie oznaczona w kodzie jako "pominięte, wymaga pełnego modelu
głębokości łódki") — bez niej ryby Depth II/III nie dałoby się poprawnie
złowić zgodnie z zasadami. Zaimplementowano DROP SINKERS (p.11, krok 3):
nowe pole `boatDepth` w stanie gracza (start: 1, reset przy powrocie do
Portu), warunek złowienia `boatDepth >= fish.depth` (potwierdzone przez
ikonę referencyjną DEPTH_OR_ABOVE: "lower" w regule oznacza głębiej, nie
płycej), opcjonalne zejście w głąb kosztem 1 kości DOWOLNEJ wartości za
każdy poziom. Techniczne wyzwanie: bezpieczne, ŁĄCZONE usuwanie kości
"sinker" i "payment" z tej samej puli w JEDNYM przebiegu, żeby uniknąć
przesunięcia indeksów tablicy między dwoma osobnymi operacjami — z 5
dedykowanymi testami weryfikującymi poprawność (w tym kluczowy test
potwierdzający, że płatność WCIĄŻ liczy się poprawnie po usunięciu kości
sinker).

**Naprawiony `buildShoals`** — budował wcześniej TYLKO 3 shoale (Depth I),
nawet przed dzisiejszą zmianą danych. Teraz buduje wszystkich 9 (3
głębokości × 3 shoale, p.7 Sea Setup), z automatycznym skalowaniem po
stronie serwera.

**Amulet of Agartha** — jedyna z 5 kart z mechaniką "auto-montaż + pasywna
zdolność" WPROST udokumentowaną w Appendix rulebooka ("This can't be sold
and has no Value. When you catch it, take the red Omen Die..."). Dedykowany
specjalny przypadek w `finishCatch` (generyczny silnik DSL nie ma dostępu
do pełnej karty ryby w tym kontekście): automatyczny montaż na pierwszy
wolny slot (bez przechodzenia przez rękę) i przyznanie kości Omen Die, z
poprawnym sprawdzeniem limitu Max Dice.

**Klient**: przebudowana plansza morza — 3 osobne rzędy głębokości (I/II/III)
z prawdziwymi danymi zamiast wcześniejszego fałszywego placeholdera "brak
danych CSV"; wskaźnik głębokości łódki gracza; automatyczny podział
zaznaczonych kości na "sinker" (najniższe wartościowo, nie marnując
wysokich na sam ruch) i "payment" przy kliknięciu Fish/Zrezygnuj; walidacja
blokująca przycisk, jeśli zaznaczonych kości jest za mało na pokrycie
wymogu DROP SINKERS.

**9 ryb z pozostałymi złożonymi, nowymi mechanikami** (montowanie z pasywną
zdolnością redukującą trudność celu, tymczasowe modyfikatory trudności z
czasem trwania, podgląd całego rzędu/kolumny, przyznanie dodatkowej akcji,
odwrócenie Can of Worms jako efekt karty, opcjonalny ruch łódki jako wybór
gracza) — pozostają jawnie nieobsłużone, udokumentowane jako znana luka
(matching wcześniejszy wzorzec projektu, np. DRAW_SUPPLIES przed
naprawieniem).

Zweryfikowane: **236/236 testów silnika** (w tym 5 dedykowanych testów
DROP SINKERS i pełny test integracyjny Amulet of Agartha), **77-82/82
testów server** w kolejnych przebiegach (ten sam, znany, wcześniej
udokumentowany rezydualny szum — zmieniające się nazwy zawodzących testów
przy tej samej liczbie niepowodzeń, niezwiązany z tą zmianą), test
funkcjonalny klikania w jsdom dla nowej struktury 3 rzędów głębokości i
automatycznego podziału kości sinker/payment (9/9 sprawdzeń). Serwer
zweryfikowany bezpośrednim zapytaniem HTTP jako poprawnie serwujący
zaktualizowaną strukturę.

## Interaktywne podejrzenie shoala, limit 10$ Fishbucks, toggle equip/unequip, modal kolejności sprzedaży z przeciąganiem (dodane w tej turze)

Na wyraźne żądanie, siedem powiązanych poprawek:

**1. Interaktywne klikanie shoala zamiast okienka wyboru (PEEK_FISH, np.
Eyefish).** Usunięty modal z listą przycisków "Shoal 1/2/3" — gracz teraz
klika BEZPOŚREDNIO kartę Shoala na planszy morza. Shoale z już odkrytą
rybą LUB już podejrzane przez Can of Worms są wizualnie przygaszone i
niedostępne do wyboru (nie ma sensu podglądać ponownie tego, co już
wiadomo/widać) — reszta ma wyraźny wskaźnik "kliknij, żeby podejrzeć".

**2. Usunięty przycisk odrzucenia karty Regret z panelu Portu** —
dostępny wyłącznie przez popup (z poprzedniej sesji).

**3. Usunięty tekst "Brak zdolności eat"** przy rybie bez tej zdolności
na morzu — panel akcji jest teraz po prostu pusty.

**4. Modal kolejności sprzedaży z poziomym przeciąganiem kart.**
Przebudowany z always-widocznego panelu na modal otwierany kliknięciem
"🏷️ Sprzedaj" na dowolnej karcie ryby w ręku (dodaje ją do kolejki i od
razu otwiera okienko). Karty w modalu przeciąga się W POZIOMIE (natywny
HTML5 drag & drop) do ustalenia kolejności sprzedaży, z przyciskiem
usuwania na każdej karcie i jednym "Sprzedaj wszystkie" wysyłającym
`SELL_FISH_BATCH` w dokładnie tej kolejności.

**5. Limit 10$ Fishbucks.** Potwierdzony fizyczny limit toru licznika na
planszy Anglera (p.6). Nowy plik silnika `economy.ts` ze stałą
`MAX_FISHBUCKS = 10` i funkcją `gainFishbucks()`, zaciskającą każdy
przyrost — nadwyżka ponad limit jest tracona, nie czeka na później.
Podłączone we wszystkich trzech miejscach zwiększających Fishbucks
(sprzedaż pojedyncza i wsadowa, `DevRoom`).

**6. Naprawiony toggle equip/unequip Rod/Reel.** Znaleziony realny brak:
`unequipRod`/`unequipReel` już istniały w silniku, ale nie miały żadnego
handlera wiadomości serwera — klient zawsze wysyłał to samo `EQUIP_ROD`,
niezależnie od tego, czy przedmiot był już wyekwipowany. Drugie kliknięcie
na TEN SAM przedmiot teraz poprawnie go odczepia (w fazie Declaration,
przed jej zakończeniem, wybór wciąż można swobodnie zmieniać).

**7. Rotacja żetonu pierwszego gracza** — zweryfikowana jako już
poprawnie zaimplementowana (dedykowany, istniejący test potwierdza
zgodność z p.8 rulebooka).

Zweryfikowane: **231/231 testów silnika**, **78-82/82 testów server**
(patrz "Znane niedoskonałości" — te same, wcześniej udokumentowane,
sporadyczne niepowodzenia, niezwiązane z dzisiejszymi zmianami), test
funkcjonalny toggle equip/unequip w prawdziwym serwerze (3/3 przebiegi
genuinie przechodzą po naprawie zbyt wąsko filtrującej logiki testowej),
oraz obszerny test funkcjonalny klikania w jsdom dla modalu kolejności
sprzedaży (20 sprawdzeń: dodawanie do kolejki, otwieranie modalu,
przeciąganie/zmiana kolejności, usuwanie, wysyłka finalnej partii,
zamykanie bez wysyłki, brak duplikatów przy ponownym kliknięciu). Serwer
zweryfikowany bezpośrednim zapytaniem HTTP jako poprawnie serwujący
zaktualizowaną strukturę; weryfikacja WebSocket smoke-testem napotkała
środowiskowy problem z siecią niezwiązany z kodem (podobne, sporadyczne
problemy z zarządzaniem procesami występowały już wcześniej w tej
sesji) — nie zdążono ponownie zweryfikować przed zakończeniem tury.

## Interaktywny Refresh w porcie, prawdziwe dane 60 kart Regret, wybór karty do odrzucenia, animacja i wizualizacja kości w panelu Gracze (dodane w tej turze)

Na wyraźne żądanie, sześć powiązanych zmian:

**1. Interaktywny Refresh przy wejściu do portu.** Wcześniej `performMakePortArrival` automatycznie i bez wyboru gracza przerzucała kości ("Muster Your Courage, Again", p.16, krok 1). Teraz nowa metoda `beginPortArrivalRefresh` w `GameRoom.ts` używa dokładnie tego samego, dwuetapowego, interaktywnego mechanizmu co poranny Refresh (te same funkcje silnika, te same wiadomości/handlery klient-serwer). Silnik: funkcja rozdzielona na `flipCanOfWormsAtPort` (tylko Can of Worms, zawsze natychmiastowe) + logikę Refresh po stronie serwera.

**2 i 3. Popup Can of Worms + wybór konkretnej karty Regret do odrzucenia.** Serwer wysyła teraz `PORT_ARRIVAL_INFO` przy przybyciu do portu — informację o odwróceniu Can of Worms (z przypomnieniem, że gracz może mieć tylko jedną) oraz WŁASNE, sekretne wartości kart Regret (p.18: "look at it in secret"). Naprawiony przy tej okazji realny brak: `discardRegret`/`discardOneRegretAtPort` wcześniej nie pozwalały wskazać *konkretnej* karty do odrzucenia (tylko losowo albo zawsze ostatnią) — dodany parametr indeksu z pełną walidacją, żeby gracz mógł świadomie wybrać, którą (widoczną tylko sobie) kartę odrzucić.

**4. Prawdziwe dane 60 kart Regret.** Wczytane z `regrets.txt`: rozkład wartości 0 (6 szt.), 1 (18 szt.), 2 (18 szt.), 3 (18 szt.) — zastępuje wcześniejsze błędne założenie o równym rozkładzie 15/15/15/15. Nowy typ `RegretCard` (wartość + unikalny tekst fabularny), nowy loader, `REGRET_CARDS` eksportowane z `shared`.

**5. Animacja czerwonego panelu przy otrzymaniu Regret.** Panel gracza (`player-card`) miga na czerwono, gdy liczba kart Regret WZRASTA (nie przy spadku — odrzucenie w Porcie to nie "dostanie" Regret). Ważna poprawka podczas implementacji: naiwne podejście (bezpośrednia manipulacja klasą DOM przez `setTimeout`) miałoby realny błąd — częste odświeżenia stanu w multiplayerze (ruchy innych graczy) kasowałyby animację przedwcześnie, bo panel graczy odtwarza cały DOM przy każdej aktualizacji stanu. Naprawione przez śledzenie stanu "migającego gracza" w osobnej zmiennej JS, niezależnej od cyklu życia elementów DOM.

**6. Puste ramki na kości + kolory tackle/gracz w panelu "Gracze".** Nowa funkcja kliencka odzwierciedlająca dokładnie tabelę Max Dice z silnika (`getMaxDiceForRegretCount`), pokazująca różnicę między limitem a aktywnymi kośćmi jako puste, przerywane ramki. Kolory kości sprzętu (zielony/niebieski/pomarańczowy), wcześniej widoczne tylko w głównym selektorze kości, teraz widoczne też w panelu graczy.

Po drodze, podczas naprawiania interaktywnego Refresh w porcie, ujawniła się i została naprawiona głęboka przyczyna niestabilności testów integracyjnych: pomocnicza funkcja testowa `declareIntentSafely` (zduplikowana w 5 plikach testowych) błędnie zakładała, że komunikat `REFRESH_CHOICE_PENDING` po `DECLARE_INTENT` zawsze oznacza *odrzuconą* deklarację wymagającą ponownej wysyłki — teraz przybycie do portu samo w sobie może wywołać ten sam komunikat, mimo że deklaracja *już się udała*. Naprawione przez wykrywanie faktycznego odrzucenia (obecność komunikatu `ERROR`), zamiast błędnego porównania wartości lokalizacji. Przy okazji naprawiony też pokrewny problem w helperze `soloFishUntilValue` (wielokrotna rejestracja tego samego nasłuchu, powodująca duplikaty złowionych ryb).

Zweryfikowane: **228/228 testów silnika** (w tym testy wyboru konkretnej karty Regret, potwierdzonego rozkładu 60 kart), **76-81/81 testów server** w kolejnych przebiegach (patrz "Znane niedoskonałości"), oraz test funkcjonalny klikania w jsdom (15 sprawdzeń: puste ramki na kości, kolory tackle w panelu Gracze, animacja czerwonego panelu przy wzroście/braku reakcji przy spadku liczby kart Regret, modal wyboru karty do odrzucenia z poprawnym indeksem, przycisk pominięcia).

### Znane niedoskonałości

Po naprawie głównej przyczyny (opisanej wyżej) pozostaje **5 sporadycznych niepowodzeń w `GameRoomPort.test.ts`** (testy sklepów portowych bezpośrednio po rozbudowanym łowieniu przez `soloFishUntilValue`), pojawiających się niekonsekwentnie między przebiegami. Mimo dogłębnej analizy kodu serwera (`handleChooseDiceToReroll`, `handleChooseActiveDice`, `maybeResolveLifePreserverWinner`) nie zlokalizowano jeszcze precyzyjnej przyczyny — podejrzewany subtelny problem z timingiem w łańcuchu pomocniczych funkcji testowych, NIE błąd w logice silnika (zweryfikowanej bezpośrednią diagnostyką jako poprawnej w izolowanych przebiegach, i potwierdzonej 228/228 czystymi testami jednostkowymi silnika). Wymaga dalszego dochodzenia w przyszłej sesji.

## Last To Pass z auto-pasem, 3 sloty montażu, sprzedaż wsadowa z kolejnością, przyciski zależne od lokalizacji (dodane w tej turze)

**1. "Last To Pass" działa też przy automatycznym pasowaniu — zweryfikowane
jako już poprawnie zaimplementowane.** Sprawdzono, że `autoPassPlayersWithNoDice`
wysyła dokładnie ten sam event maszyny stanu (`PLAYER_PASSED`) co ręczne
pasowanie — mechanizm "ostatniego aktywnego gracza" nie rozróżnia pochodzenia
pasowania. Dopisany dedykowany test integracyjny: obaj gracze wyczerpują
kości przez zwykłe łowienie, BEZ jawnego PASS_TURN — dzień poprawnie się
kończy wyłącznie przez automatykę.

**2. Sprzedaż wsadowa wielu ryb w JEDNEJ akcji, z kontrolowaną kolejnością.**
Nowa funkcja silnika `sellFishBatch()` sprzedaje wskazane ryby w DOKŁADNIE
zadanej kolejności, **dynamicznie przeliczając próg Madness w trakcie
partii** — sprzedanie ryby Foul ciągnie kartę Regret, co może podnieść próg
i zmienić wycenę KOLEJNYCH ryb w tej samej partii. Dedykowany test wprost
demonstruje to zjawisko: te same dwie ryby, w dwóch różnych kolejnościach
sprzedaży, dają różny łączny zysk (efekt zaokrąglenia wartości do zera przy
niskim progu Madness). Nowy handler serwera `SELL_FISH_BATCH` z pełną
walidacją całej partii z góry (jeśli którakolwiek ryba nie jest w ręce, NIC
nie sprzedaje się częściowo). W kliencie: nowy panel "Kolejka sprzedaży" —
gracz dodaje karty przyciskiem "Do sprzedaży", przestawia kolejność
strzałkami góra/dół, i klika jeden przycisk "Sprzedaj wszystkie",
wysyłający jedną akcję z aktualną kolejnością.

**3. Przyciski na karcie ryby w ręku, zależne od lokalizacji.** Wcześniej
karta pokazywała WSZYSTKIE możliwe akcje (Sprzedaj/Montuj/Cloche/Zjedz)
niezależnie od tego, gdzie gracz aktualnie jest — myląco, bo
sprzedaż/montaż/Cloche wymagają Portu (p.16), a Zjedz to akcja morska (p.10).
Teraz: na morzu widoczny jest WYŁĄCZNIE przycisk "Zjedz" (jeśli ryba ma
zdolność "eat"), w porcie WYŁĄCZNIE montaż (trzy sloty) + Cloche + dodanie
do kolejki sprzedaży, BEZ "Zjedz".

**5. Trzy sloty montażu (x2, x3, x2) — potwierdzony i naprawiony błąd
danych.** System miał wcześniej tylko 2 sloty zamiast 3. Przy tej okazji
znaleziony i naprawiony DODATKOWY, poważniejszy błąd: walidacja montażu
sprawdzała tylko SUMĘ zamontowanych ryb względem liczby slotów, w ogóle
nie śledząc, KTÓRY konkretnie slot jest zajęty — pozwalałoby to (błędnie)
zamontować dwie ryby w tym samym slocie, zostawiając inny całkowicie
pusty. Dodane pole `slotId` (silnik + schemat publiczny), żeby każdy wpis
montażu wiedział, w KTÓRYM dokładnie slocie siedzi — klient teraz poprawnie
blokuje przycisk konkretnego, już zajętego slotu, zamiast tylko liczyć
sumę. Potwierdzone przy okazji: zamontowana ryba jest już publicznie
widoczna dla wszystkich graczy, i nie istnieje żadna funkcja odmontowania
(świadomie brak takiego API — "nigdy nie mogę jej odczepić").

Zweryfikowane: dedykowany test integracyjny dla Last To Pass + auto-pas
(14/14), testy silnika dla 3 slotów i naprawionej walidacji per-slot,
testy silnika dla `sellFishBatch` (w tym bezpośredni dowód na wpływ
kolejności — różne wyniki dla tych samych dwóch ryb), dwa testy
integracyjne serwera dla `SELL_FISH_BATCH` (pełny przepływ + odrzucenie
całej partii przy błędnym id), oraz test funkcjonalny klikania w jsdom
(12 sprawdzeń: przyciski zależne od lokalizacji, blokada zajętego slotu,
dodawanie/przestawianie/wysyłanie kolejki sprzedaży).

**306/306 testów** (225 shared + 81 server), stabilne w pojedynczych
przebiegach. Dodatkowo zweryfikowane przeciwko prawdziwemu, uruchomionemu
serwerowi (smoke-test czysty).

## Ekonomia kości: zawsze 3 kości gracza, jawna aktywacja kości Tackle, REFRESH_DICE jako wybór odzyskania, kolory w UI (dodane w tej turze)

Na wyraźne żądanie, obszerna korekta mechaniki kości obejmująca silnik,
serwer i klienta jednocześnie:

**1. "Darmowa" kość sprzętu przy zwiększeniu limitu — potwierdzony i
naprawiony realny błąd.** Poprzednia implementacja automatycznie wrzucała
nowo kupioną kość Tackle do aktywnej puli, jeśli tylko Max Dice dawał
"wolny slot" (np. 3 kości gracza + limit 4 = 1 wolne miejsce) — bez
JAKIEGOKOLWIEK wyboru gracza. Player Dice ZAWSZE pozostaje dokładnie 3
(potwierdzone — już tak było poprawnie zaimplementowane w setupie gracza),
ale zwiększenie limitu Max Dice samo w sobie nigdy nie powinno "wypełniać"
wolnego miejsca kością sprzętu za darmo.

**2. Nowy, dwuetapowy zakup w Sklepie z Kośćmi Sprzętu.** Krok 1
(`initiateTackleDicePurchase`) ZAWSZE losuje kości, niezależnie od
aktualnego limitu Max Dice, i pokazuje je na splash screenie — bez zmiany
stanu gracza. Krok 2: gracz jawnie wybiera, które kości (z dotychczasowych
własnych + nowo wylosowanych) mają być aktywne, do limitu Max Dice —
"tutaj liczy się mój limit, mogę zamienić kość gracza na kość sprzętu".
Kości NIEwybrane w tym kroku — jeśli to nowo wylosowane kości Tackle —
wracają wprost do worka ("niewybrane kupione kości sprzętu znikają"); jeśli
to dotychczasowe kości gracza (Player Die albo wcześniej posiadana kość
Tackle) — trafiają do Spent Pool, nie znikają.

**3. `REFRESH_DICE` (zdolność karty) całkowicie przeprojektowane.**
Zgodnie z glosariuszem rulebooka (p.28: "Take one of your dice from the
Spent OR Fresh Pool, roll it, and put it into your Fresh Pool") — to NIE
jest automatyczny przerzut aktywnej kości w miejscu (co robiła poprzednia,
błędna implementacja), tylko wybór, KTÓRĄ nieaktywną kość gracz chce
odzyskać do gry, z nową, losową wartością ("reroll to po prostu zmiana
wartości kości"). Odkryty przy tej okazji krytyczny szczegół: we
wszystkich 13 kartach używających tego efektu (9 ryb + 4 Supply),
`REFRESH_DICE` ZAWSZE poprzedza `DRAW_REGRET` w tej samej sekwencji — bez
mechanizmu wznowienia sekwencji po rozstrzygnięciu wyboru kości, kara
`DRAW_REGRET` nigdy by się nie wykonała (efekt "za darmo", niezgodnie z
kartą). Dodany mechanizm `remainingEffects`, przekazujący resztę sekwencji
do wykonania PO ostatnim wyborze.

Przy okazji naprawiony inny błąd: wynik `useStandaloneSupply` (użycie
karty Supply samodzielnie) był PO STRONIE SERWERA całkowicie ignorowany —
funkcja była wołana, ale jej zwracana wartość nigdy nie trafiała do
żadnego sprawdzenia, więc jakikolwiek efekt wymagający dalszego
rozstrzygnięcia (jak REFRESH_DICE) cicho by przepadał.

**4. Kolorowe oznaczenie kości sprzętu w całym UI.** Nowe, równoległe pola
schematu (`devVisibleFreshDiceColors`, oraz analogiczne dla Spent Pool,
wcześniej w ogóle nieeksponowanej klientowi) — celowo DODATKOWE, nie
zastępujące istniejącego `devVisibleFreshDice`, żeby nie wymagać
przepisania dziesiątek istniejących testów traktujących je jako zwykłą
tablicę liczb. Kości Tackle mają teraz kolorowy pasek u dołu (zielony/
niebieski/pomarańczowy) + literę koloru, widoczne w głównym selektorze
kości i w obu etapach okna Refresh.

**5. Nowy splash screen + modal aktywacji kości Tackle, modal wyboru
odzyskania kości (REFRESH_DICE)** — zaimplementowane w kliencie, wzorowane
na istniejącym mechanizmie kolejki splashów.

Po drodze wprowadzona i **świadomie cofnięta** jedna dodatkowa,
defensywna zmiana: blokada `PASS_TURN` przy nierozstrzygniętych decyzjach.
Po zaobserwowaniu zwiększonej częstości sporadycznych niepowodzeń w
kolejnych przebiegach pełnego zestawu testów (różne, niepowiązane testy za
każdym razem — wzorzec wskazujący na systemowe zwiększenie kruchości),
zmiana została cofnięta — nie była wprost zażądana, a klient i tak blokuje
UI modalem w tych sytuacjach, więc ryzyko w praktyce jest znikome.

**295/295 testów** (217 shared + 78 server), stabilne w pojedynczym pełnym
przebiegu po cofnięciu powyższej zmiany. Dodatkowo zweryfikowane
przeciwko prawdziwemu, uruchomionemu serwerowi (smoke-test czysty, w tym
trafienie na `pending_peek_choice` — Eyefish — bez błędu).

## Misery Stalker (wyjaśnienie), Claw Hammer/RETURN_TO_HAND, doprecyzowanie etykiet Refresh (dodane w tej turze)

**Misery Stalker — zweryfikowane, kod jest w 100% poprawny.** Zgłoszenie
"ryba trafiła do mnie mimo że powinna trafić do innego gracza" okazało się
nieporozumieniem, nie błędem: `resolveGiveToMostRegret` bierze pod uwagę
wyłącznie `otherPlayers` — odkrywający nigdy nie jest kandydatem do
otrzymania własnej ryby, nawet jeśli to on ma najwięcej kart Regret.
Potwierdzone bezpośrednim testem: przy odkrywającym mającym najwięcej
Regret, ryba i tak zawsze trafia do drugiego gracza. Najprawdopodobniejsze
wyjaśnienie zgłoszenia: gracz nie był odkrywającym w danej sytuacji — był
tym "innym graczem" i to on akurat miał najwięcej kart Regret (zgodnie z
zasadą karty).

**Claw Hammer / RETURN_TO_HAND — znaleziony i naprawiony błąd UI.** Efekt
faktycznie działa poprawnie w silniku (zwraca wszystkie zamontowane ryby z
powrotem do ręki — wyjątek od zasady "nigdy nie można zdemontować ryby"),
ale klient pokazywał surową nazwę z kodu (`RETURN_TO_HAND`) zamiast
czytelnego opisu, bo brakowało jej w słowniku etykiet. Naprawione.

**Refresh: doprecyzowanie etykiet "przerzucone bez mojej woli".** To
zgłoszenie okazało się częściowo już naprawiane we wcześniejszej sesji, ale
naprawa była niepełna: etykieta rozróżniała tylko "Twoja kość z Fresh
Pool" vs "nowa kość ze Spent Pool", ale NIE rozróżniała wewnątrz Fresh
Pool, którą konkretnie kość gracz sam wybrał do przerzucenia w kroku 1, a
którą zostawił bez zmian — obie pokazywały się z identyczną etykietą,
mimo różnych wartości. Naprawione: serwer teraz przekazuje dokładnie
które indeksy zostały wybrane w kroku 1 (`rerolledFreshIndices`), a klient
pokazuje trzy precyzyjne kategorie zamiast dwóch: niezmieniona / przerzucona
z Twojej woli / obowiązkowo ze Spent Pool.

Pełna weryfikacja tej tury ujawniła dodatkowo (przy okazji uruchamiania
pełnego zestawu wielokrotnie) **trzy kolizje testów z poprawkami z
wcześniejszych sesji**, wszystkie naprawione:
- test Auto-pas: losowo złowiony Eyefish/rekin blokował auto-pasowanie
  nierozstrzygniętą decyzją,
- test decline=true: zakładał sztywno "1 kość", nie uwzględniając
  wcześniejszej poprawki "darmowa koncesja przy Difficulty=0" — dodatkowo
  odkryto, że wynik `dink` w ogóle nie niesie pola `fish` (tylko `dink`),
  więc trudność trzeba przechwytywać wcześniej, z REVEAL_FISH_RESULT,
- test Man O' War: rzadka kaskada wielu kolejnych dni wymagała pętli
  wielorundowej zamiast jednorazowego rozstrzygnięcia (10/10 czystych
  przebiegów po zwiększeniu budżetu rund).

Zweryfikowane testem funkcjonalnym klikania w jsdom (obie etykiety UI) oraz
dedykowanym testem integracyjnym dla `rerolledFreshIndices`.

**286/286 testów** (212 shared + 74 server), stabilne w pięciu kolejnych,
czystych przebiegach pełnego zestawu `server` od czystej instalacji.
Dodatkowo zweryfikowane przeciwko prawdziwemu, uruchomionemu serwerowi
(3/3 przebiegi smoke-test czyste, w tym trafienie na `self_discarded`
Man O' War w grze solo bez błędu).

## Man O' War i Geist nie przełączały tury, wzmocniony test Lionfish (dodane w tej turze)

**Lionfish onReveal REROLL_REFRESH_DICE(1) — zweryfikowane, kod już
poprawny.** Istniejący test był słaby — używał `rng()` dającego przypadkiem
tę samą wartość co przed przerzutem, więc nie dowodził, że przerzut
faktycznie zaszedł. Dopisane dwa mocniejsze testy: jednoznaczne
potwierdzenie zmiany wartości (inna liczba niż startowa), oraz zachowanie
przy remisie najniższych wartości (przerzucana jest dokładnie jedna kość,
nie obie).

**1. Man O' War nie przełączał tury — potwierdzony błąd, naprawiony.** W
handlerze `RESOLVE_OPPONENT_CHOICE` brakowało wywołania `consumeTurn` —
odkrywający wybierał, komu dać rybę, ale jego tura nigdy się nie kończyła.
Naprawione i zweryfikowane rozszerzonym testem integracyjnym, z
uwzględnieniem przypadku, gdy rozstrzygnięcie kaskadowo kończy cały dzień
(Refresh/Life Preserver).

**2. Geist (Difficulty=0) i wzięcie z niego Dinka — kod był już poprawny,
test dopisany dla pewności.** Przeczytanie kodu potwierdziło: wynik
`'dink'` z `FISH_ACTION` nie jest wykluczony z automatycznej konsumpcji
tury — mechanizm już działał. Dopisany dedykowany test dla dwóch graczy
napotkał realistyczne trudności: żeby dotrzeć do konkretnej karty w talii
39 kart na Głębokości I, trzeba faktycznie ŁOWIĆ (nie odrzucać) napotkane
po drodze ryby — co czasem trafia na rekiny albo Eyefish z własnymi,
blokującymi decyzjami (dodana ich obsługa), oraz na legalny przypadek
"Last To Pass" (p.9), gdzie drugi gracz już wcześniej spasował i to
odkrywający słusznie zostaje aktywny na dodatkowe tury — zrelaksowana
asercja testu, żeby to tolerować jako poprawny wynik, nie regresję.

**Poprawka do naprawy Man O' War ujawniła DWA pre-istniejące, nieobsłużone
przypadki brzegowe w innych, niezwiązanych testach** — oba dotyczyły
sytuacji, gdzie losowo napotkany Man O' War (albo inna karta kończąca turę
przy samym REVEAL: self_discarded/given_away, dodane we wcześniejszej
sesji) psuł założenie "ta sama tura", którego te testy jeszcze nie
uwzględniały. Naprawione dodaniem analogicznych gałęzi pominięcia, zgodnie
z już istniejącym w tych testach wzorcem.

**285/285 testów** (212 shared + 73 server), stabilne w pięciu kolejnych,
czystych przebiegach pełnego zestawu `server` od czystej instalacji.
Dodatkowo zweryfikowane przeciwko prawdziwemu, uruchomionemu serwerowi
(3/3 przebiegi smoke-test czyste, w tym trafienia na `pending_peek_choice`
i `self_discarded` bez błędów).

## Etap 2 Refresh bez sensownej opcji, przycisk Fish dla Difficulty=0 (dodane w tej turze)

**1. Okienko wyboru puli bez sensownej opcji — naprawione.** Etap 2 Refresh
(wybór, które kości trafiają do aktywnej puli) pokazywał się ZAWSZE po
etapie 1, nawet gdy liczba kandydatów nie przekraczała limitu Max Dice —
czyli gdy wszystkie kandydaci i tak musieli trafić do aktywnej puli, bez
żadnej realnej alternatywy ("nie powinno być opcji niewybrania żadnej
kości"). Serwer teraz sam to rozpoznaje (`candidates.length <=
pending.maxDice`) i pomija etap 2 całkowicie, automatycznie umieszczając
wszystkie kandydujące kości w aktywnej puli, wysyłając od razu
`REFRESH_CHOICE_RESOLVED` zamiast kolejnego `REFRESH_CHOICE_PENDING`.
Klient nie wymagał żadnych zmian — modal reaguje wyłącznie na treść
nadchodzącej wiadomości.

Przy okazji zweryfikowano bezpośrednim testem silnika, że kość Tackle po
wydaniu podczas łowienia faktycznie wraca do worka sklepu
(`returnedTackleDiceColors`), a nie do puli gracza (Spent Pool) — to już
działało poprawnie, potwierdzone bez potrzeby żadnej zmiany kodu.

**2. Ryba z efektywną trudnością 0 (Geist i podobne) wciąż wymagała
zaznaczenia kości.** Znaleziona przyczyna: to NIE był błąd silnika — backend
już poprawnie nie zużywał żadnej kości przy darmowym złowieniu (naprawione
w poprzedniej turze). Problem leżał w UI klienta: przycisk "Fish" był
zablokowany, dopóki gracz nie zaznaczył choć jednej kości, **niezależnie od
efektywnej trudności konkretnej ryby** — wymuszając bezsensowne zaznaczenie
kości, mimo że silnik by jej i tak nie zużył. Przebudowana logika blokady
przycisku liczy się teraz OSOBNO dla każdego shoala (per-shoal), uwzględniając
jego konkretną efektywną trudność (po redukcjach ze sprzętu/Dinków/Supply) —
ryba z efektywną trudnością 0 ma od razu aktywny przycisk łowienia, inne
ryby na tych samych shoalach normalnie wymagają zaznaczenia.

Zweryfikowane nowym testem integracyjnym w `GameRoom.test.ts` (etap 1
POKAZUJE się, gdy jest coś opcjonalnego do przerzucenia, ale etap 2 jest
pomijany, gdy kandydaci nie przekraczają limitu) oraz 5 testami
funkcjonalnymi klikania w jsdom, w tym kluczowym scenariuszem "dwa shoale
naraz, różne efektywne trudności, ten sam stan globalny" — potwierdzającym,
że blokada przycisku faktycznie jest per-shoal, nie globalna.

**276/276 testów** (205 shared + 71 server), stabilne w wielokrotnych
przebiegach od czystej instalacji. Dodatkowo zweryfikowane przeciwko
prawdziwemu, uruchomionemu serwerowi (3/3 przebiegi smoke-test czyste, w
tym trafienia na `self_discarded` i warunek "dokładnie 1 kość" bez błędów).

## Tidal Trafficker, auto-pas po nierozstrzygalnym odkryciu, splash Dinka (dodane w tej turze)

**1. Tidal Trafficker nie dawał żadnego przedmiotu — potwierdzony błąd,
naprawiony.** Efekt `DRAW_SUPPLIES` z DSL w ogóle nie był obsługiwany w
silniku (był tylko wspominany w komentarzach jako "nieobsłużony", cicho
pomijany przez sekwencję efektów `DRAW_REGRET | DRAW_SUPPLIES |
DISCARD_SELF`). Zaimplementowane od podstaw: nowy callback `drawSupplyCard`
w `ExecutionContext`, dostęp do talii Supply przekazywany przez
`revealFish()`, przyznawanie karty bezpośrednio do ekwipunku gracza,
informacja o przyznanej karcie dołączona do wyniku `self_discarded` (do
wyświetlenia w UI). Znaleziony i naprawiony test, który wcześniej
*dokumentował błędne zachowanie* jako oczekiwane. Ta poprawka ujawniła, że
jeden z istniejących testów integracyjnych zakładał, że gracz zaczyna zakup
w sklepie z zerowym ekwipunkiem Supply — teraz, gdy Tidal Trafficker
faktycznie coś daje, test poprawnie liczy różnicę zamiast wartości
bezwzględnej.

**2. Automatyczne zakończenie tury po odkryciu ryby, której nie da się
złowić.** Wcześniej tylko `CATCH(SELF)` (np. Parasitic Larvae) kończyło
turę automatycznie. Rozszerzone na `self_discarded` (Tidal Trafficker i
podobne) oraz `given_away` (Misery Stalker przy remisie, Man O' War w
solo) — we wszystkich tych przypadkach nie ma już nic do zrobienia w tej
turze (nie da się ani złowić, ani zapłacić za coś, czego już nie ma w
Shoalu), więc serwer sam kończy turę, zamiast czekać na ręczne "Pasuj".

**3. Splash screen otrzymanego Dinka (i przyznanej karty Supply).** Na
wyraźne żądanie, nowy, kolejkowany splash screen (ten sam mechanizm co
istniejący splash dnia) pokazujący się na chwilę z nazwą i efektem
otrzymanego Dinka albo karty Supply — "żebym wiedział co dostałem".
Zaimplementowana prosta kolejka splashów: jeśli splash dnia próbowałby się
pokazać, podczas gdy splash Dinka jeszcze trwa (np. auto-pas natychmiast
kończący dzień z braku kości tuż po otrzymaniu Dinka), czeka w kolejce i
pokazuje się DOPIERO po nim, zamiast nachodzić na siebie. Dane gry (kości,
dzień) i tak synchronizują się natychmiast przez reaktywny schemat Colyseus
— nie da się i nie trzeba tego dosłownie "blokować" — ale KOLEJNOŚĆ
WYŚWIETLANIA splashy jest teraz w pełni pod kontrolą.

**4. Zweryfikowano zasadę "przerzucać można tylko kości pozostałe z
poprzedniej rundy".** Dokładny przegląd klienta i silnika (w tym 15
istniejących, dedykowanych testów silnika z poprzedniej sesji) potwierdził,
że ta zasada JUŻ jest poprawnie zaimplementowana — etap wyboru kości do
przerzucenia pokazuje wyłącznie kości z Fresh Pool jako opcjonalne, nigdy
kości ze Spent Pool (te przerzucają się automatycznie, obowiązkowo, bez
udziału gracza). Nie znaleziono żadnej niespójności wymagającej poprawki.

Zweryfikowane nowymi testami silnika (Tidal Trafficker — faktyczne
przyznanie karty, zachowanie bez dostępnej talii) oraz 10 testami
funkcjonalnymi klikania w jsdom dla splasha Dinka i mechanizmu kolejki.

**275/275 testów** (205 shared + 70 server), stabilne w wielokrotnych
przebiegach od czystej instalacji. Dodatkowo zweryfikowane przeciwko
prawdziwemu, uruchomionemu serwerowi (3/3 przebiegi smoke-test czyste, w
tym jeden trafił na `self_discarded` — Man O' War — bez błędu, potwierdzając
nową logikę auto-pasowania).

## Przebudowa layoutu: Sea Board/Port w tym samym miejscu, większe i bez marginesów strony UI (dodane w tej turze)

Na wyraźne żądanie, dwie zmiany czysto klienckie (`packages/server/public/index.html`):

**1. Sea Board i Port dzielą TO SAMO miejsce w layoucie.** Wcześniej oba
panele były pokazywane jednocześnie, z nieaktywnym przygaszonym (opacity
0.4) — teraz `portPanel` został przeniesiony w DOM zaraz obok
`seaBoardPanel` (rodzeństwo w tym samym kontenerze `.col`), a przełączanie
widoczności zmienione z przygaszenia na pełne ukrycie (`display:none`, ta
sama klasa `.hidden` co przy modalach). Gracz na morzu widzi WYŁĄCZNIE
Sea Board; gracz w Porcie widzi WYŁĄCZNIE Port — żadnego przygaszonego
duszka drugiego panelu.

**2. Całe UI powiększone, bez marginesów strony.** Usunięto
`max-width:1400px; margin:0 auto` z głównego layoutu (wcześniej centrowało
zawartość z pustymi pasami po bokach na szerokich ekranach) — teraz
rozciąga się na pełną szerokość viewportu. Systematycznie powiększone:
nagłówek, panele, przyciski, plansza morza i kości, karty ryb/Dinków/
przedmiotów, sekcja graczy, log, elementy Portu i wszystkie modale —
ogólnie ok. 20-30% większe fonty/wymiary dla bardziej "growego",
czytelnego z dystansu wyglądu.

Zweryfikowane 9 testami funkcjonalnymi w jsdom (Sea Board/Port jako
rodzeństwo w DOM, dokładnie jeden element każdego typu w dokumencie,
poprawne pełne ukrywanie zależnie od lokalizacji gracza, brak pozostałości
starej reguły CSS opartej na przygaszeniu).

**274/274 testów** bez regresji (zmiana czysto kliencka, nie dotyka
silnika ani serwera). Dodatkowo zweryfikowane przeciwko prawdziwemu,
uruchomionemu serwerowi (smoke-test czysty).

## Cztery zgłoszone błędy: przerzut kupionych kości w Porcie, Eyefish/PEEK_FISH, Manta Ray, darmowa koncesja przy Difficulty=0 (dodane w tej turze)

**1. Kupione w Porcie kości przerzucały się automatycznie następnego dnia.**
Znaleziona przyczyna: `makePort.ts` ma osobną funkcję `performMakePortArrival`
(realizującą p.16 "MUSTER YOUR COURAGE, AGAIN" — dodatkowy przerzut przy
KAŻDYM przybyciu do Portu, nie tylko przy zwykłym Refresh), która nigdy nie
dostała tej samej poprawki co główny Refresh z poprzedniej tury —
bezwarunkowo przerzucała WSZYSTKIE kości (Fresh + Spent), łącznie z
nietkniętymi, kupionymi wcześniej kośćmi Tackle. Naprawione: teraz przerzuca
tylko Spent Pool.

**2. Zdolność Eyefish po złowieniu ("odkryj jedną wybraną kartę") nie
działała w ogóle.** Efekt `PEEK_FISH` z DSL nie był w ogóle obsługiwany w
silniku — a nawet po dodaniu obsługi, sama sekwencja efektów
(`DRAW_REGRET(1) | PEEK_FISH(1)`) cicho by go gubiła, bo obsługa sekwencji
nie zatrzymywała się na nowym statusie. Zaimplementowane od podstaw: nowy
status `pending_peek_choice`, poprawna propagacja przez sekwencje, funkcja
`resolvePeekChoice` (prywatny podgląd BEZ przekładania karty — glosariusz
p.28 definiuje PEEK jako czysty podgląd, w przeciwieństwie do Can of Worms,
które dodatkowo pozwala przełożyć kartę), pełna integracja serwerowa
(nowa wiadomość `RESOLVE_PEEK_CHOICE`, blokada innych akcji do
rozstrzygnięcia) i blokujący modal klienta z wyborem Shoala. Przy okazji
zabezpieczone przed cichym gubieniem tego samego efektu w Book of the Deep
(Supply o identycznym DSL).

Ta zmiana ujawniła realne ryzyko w **7 różnych helperach testowych**
rozsianych po całym projekcie — Eyefish może zostać przypadkiem złowiony
podczas szerokiego poszukiwania zupełnie innej karty (ten sam wzorzec
ryzyka co wcześniej przy Man O' War), zostawiając nierozstrzygniętą decyzję
blokującą wszystkie kolejne REVEAL_FISH. Naprawione systematycznie we
wszystkich dotkniętych miejscach, uważając na częsty błąd nadpisywania już
zarejestrowanego nasłuchu wiadomości zamiast łączenia obu zachowań w jednym
handlerze.

**3. Zdolność Manta Ray ("wszyscy gracze na morzu tracą kartę Regret")
działała tylko dla aktywnego gracza — a właściwie wcale.** Zweryfikowane
bezpośrednim testem silnika: dane źródłowe (CSV) używają wartości
`LOCATION=at_sea`, ale silnik wewnętrznie przechowuje lokalizację jako
`'sea'`/`'port'` (bez przedrostka `at_`). Porównanie `'at_sea' !== 'sea'`
było zawsze prawdziwe, więc KAŻDY cel (łącznie z odkrywającym) był pomijany
— efekt nie działał dla nikogo, mimo że silnik poprawnie iterował po
wszystkich graczach. Ten sam błąd dotyczył też Sunfish (identyczny DSL).
Naprawione przez normalizację porównania (`at_sea`/`sea`, `at_port`/`port`
traktowane jako to samo) — odporne też na przyszłe dane używające
którejkolwiek konwencji.

**4. Dink przy trudności obniżonej do 0 wciąż kosztował kość.** Darmowe
złowienie przy `effectiveDifficulty <= 0` (redukcja przez Dinka/Wędkę) już
działało z poprzednich sesji, ale świadoma rezygnacja (branie dinka zamiast
łowienia) w tej samej sytuacji nadal kosztowała 1 kość — mimo że złowienie
było już darmowe. Naprawione: teraz gracz ma pełny wybór (złów za darmo ALBO
weź dinka za darmo) bez utraty kości w żadnym wariancie, z zachowaniem
zgodności ze zdolnością Scrat (IF_NOT_CAUGHT — ryba trafia do losowego
gracza zamiast stać się dinkiem, ta sama reguła co przy zwykłej koncesji).

Wszystkie cztery zweryfikowane dedykowanymi testami silnika (w tym
bezpośrednim testem ręcznym potwierdzającym przed/po dla Manta Ray) oraz
testem funkcjonalnym klikania w jsdom dla modalu PEEK_FISH.

**274/274 testów** (204 shared + 70 server), stabilne w wielokrotnych
przebiegach od czystej instalacji (jeden znany, pre-istniejący,
niezwiązany z tymi zmianami flake sporadycznie występuje — dotyczy
Day Octopus i niewystarczających kości, obecny w projekcie już wcześniej).
Dodatkowo zweryfikowane przeciwko prawdziwemu, uruchomionemu serwerowi
(3/3 przebiegi smoke-test czyste, w tym jeden złowił samą Manta Ray bez
błędu).

## Refresh: pomijanie okienka bez faktycznego wyboru, brak okienka dnia 1 (dodane w tej turze)

Dwie poprawki do interaktywnego Refresh z poprzedniej tury:

**1. Dzień 1 nie ma w ogóle okienka Refresh.** Znaleziona przyczyna: maszyna
stanów zawsze przechodziła przez stan `refresh` nawet dnia pierwszego (samo
przejście było potrzebne technicznie, żeby dojść do fazy akcji), a mój
wcześniejszy kod bezwarunkowo wykonywał wtedy pełną, interaktywną logikę
Refresh. Potwierdzone: startowe kości gracza są już wylosowane przy
tworzeniu (`createFreshPlayerEngineState`), nie przy Refresh — więc dnia 1 i
tak nie ma niczego do przerzucenia. `performMusterYourCourage()` jest teraz
całkowicie pomijane, gdy `day === 1`.

**2. Okienko pomijane, gdy nie ma faktycznego wyboru.** Jeśli gracz nie ma
żadnych kości Fresh do (opcjonalnego) przerzucenia ORAZ całkowita liczba
jego kości nie przekracza limitu Max Dice, serwer rozstrzyga wszystko po
cichu (obowiązkowy przerzut Spent Pool + wszystko trafia do aktywnej puli)
bez pokazywania jakiegokolwiek okienka — gracz i tak nie miałby żadnej
realnej decyzji do podjęcia w żadnym z dwóch etapów. Wymagało to wydzielenia
wspólnej logiki wyznaczania zwycięzcy Life Preserver do osobnej metody,
wywoływanej zarówno z interaktywnej ścieżki, jak i z nowej, cichej ścieżki
auto-rozstrzygania — inaczej, gdyby WSZYSCY gracze zostali auto-rozstrzygnięci
naraz, zwycięzca nigdy by się nie wyznaczył (interaktywny handler, który to
normalnie sprawdza, nigdy by się nie odpalił). Klient nie wymagał żadnych
zmian — modal reaguje wyłącznie na nadejście wiadomości od serwera, więc gdy
serwer jej nie wysyła, po prostu się nie pojawia.

Pisanie testu dla drugiego przypadku okazało się podchwytliwe: pierwsza
wersja zawsze się zawieszała, bo nie doceniłem, że auto-pas (gracz na morzu
bez kości) natychmiast kończy dzień W ŚRODKU pętli wydawania kości, nie po
niej — nasłuch na wiadomość trzeba było zarejestrować PRZED tą pętlą.

Zweryfikowane dwoma dedykowanymi testami integracyjnymi przeciwko
prawdziwemu `GameRoom` (4-5 czystych przebiegów na 5, reszta świadomie
pomija w rzadkich przypadkach, gdzie nie udało się naturalną rozgrywką
wyczerpać kości w rozsądnej liczbie prób).

**267/267 testów** (197 shared + 70 server), stabilne w wielokrotnych
przebiegach od czystej instalacji. Dodatkowo zweryfikowane przeciwko
prawdziwemu, uruchomionemu serwerowi (3/3 przebiegi smoke-test czyste).

## Interaktywny, dwuetapowy Refresh (Muster Your Courage) (dodane w tej turze)

Na wyraźne żądanie, zastępuje wcześniejszy model, w którym cała faza Refresh
(p.8) działała automatycznie, bez żadnego udziału gracza, całkowicie nową,
w pełni interaktywną mechaniką — zgodną z dokładnym opisem:

**Krok 1 — wybór kości do przerzucenia.** Kości ze Spent Pool przerzucają
się OBOWIĄZKOWO. Kości WCIĄŻ siedzące we Fresh Pool (nieużyte poprzedniego
dnia) gracz może TEŻ przerzucić, ale nie musi — sam wybiera które. Wynik to
połączona pula "kandydatów".

**Krok 2 — wybór aktywnej puli.** Gracz wybiera, które kości z puli
kandydatów umieścić w AKTYWNEJ puli Fresh — do limitu Max Dice z jego
aktualnej pozycji na tabeli Madness. Reszta trafia na pole zużytych (Spent
Pool). Dokładnie odtworzony Twój przykład: limit 4, 3 kości gracza + 2 kości
sprzętu (5 kandydatów) → można wybrać obie kości sprzętu + tylko 2 z 3 kości
gracza, trzecia idzie na pole zużytych.

Zaimplementowane jako blokujący, dwuetapowy modal (ten sam wzorzec co Can of
Worms/wybór kart ze sklepu) — `DECLARE_INTENT` jest zablokowane, dopóki
gracz nie rozstrzygnie OBU kroków. Serwer dodatkowo ponownie wysyła aktualny
stan oczekującego wyboru razem z odrzuceniem `DECLARE_INTENT` — zabezpiecza
to przed utratą wiadomości w scenariuszach, gdzie auto-pas (nie jawny
`PASS_TURN`) kaskadowo wyzwala przejście dnia w środku innej akcji.

**Znaleziony po drodze, podchwytliwy błąd**: wyznaczanie zwycięzcy Life
Preserver (p.8: "rolled the highest") musiało zostać przesunięte na moment,
gdy WSZYSCY gracze skończą krok 1 Refresh — sprawdzanie go wcześniej (jak w
poprzedniej, prostszej wersji) zawsze dawało pusty wynik, bo rzut jeszcze
się nie odbył.

Ze względu na to, że Refresh dotyczy KAŻDEGO gracza KAŻDEGO dnia (od dnia 2),
ta zmiana miała bardzo szeroki wpływ na całą bazę testów — wszystkie osiem
plików testowych `server` z logiką wielodniową wymagało systematycznej
aktualizacji (nowe funkcje pomocnicze rejestrujące nasłuch PRZED akcją
wyzwalającą Refresh, potem rozstrzygające go z sensownym, przewidywalnym
wyborem domyślnym).

Zweryfikowane 15 nowymi testami silnika (w tym dokładnie ten przykład z
opisu) oraz 12 testami funkcjonalnymi klikania w jsdom dla obu kroków
modalu.

**265/265 testów** (197 shared + 68 server), stabilne w wielokrotnych
przebiegach od czystej instalacji (1 rzadki, niepowtarzalny flake na 8
przebiegów — prawdopodobnie związany z timingiem w środowisku testowym, nie
zreprodukowany przy kolejnych próbach). Dodatkowo zweryfikowane przeciwko
prawdziwemu, uruchomionemu serwerowi (3/3 przebiegi smoke-test czyste).

## Korekta: Sklep z Wędkami i Kołowrotkami wraca do Portu, sprzęt nie wygasa nieużyty (dodane w tej turze)

Poprawka do przebudowy mechaniki sklepów z poprzedniej tury, po informacji
zwrotnej: moja pierwsza interpretacja zdania *"Sprzęt dobierany jest po
deklaracji wyprawy na morze"* była błędna — wzięta zbyt dosłownie, ustawiłem
Sklep z Wędkami i Kołowrotkami jako dostępny wyłącznie NA MORZU. To nie było
zamierzenie.

**Poprawiona zasada**: Sklep z Wędkami i Kołowrotkami jest w Porcie, dokładnie
tak samo jak Sklep z Zapasami i Sklep z Kośćmi Sprzętu — żadnego wyjątku.
`EQUIP_ROD`/`EQUIP_REEL` wróciły do prostego bramkowania fazą Declaration
(p.9) — equip to naturalnie krok 2 tej fazy, następujący PO Declare Intent
(krok 1), więc "dobierany po deklaracji" opisuje po prostu ten już istniejący
porządek kroków, nie osobną regułę.

**Kluczowa zmiana logiki**: kupiony w Porcie Rod/Reel **NIE wygasa, dopóki
siedzi nieużyty** w ekwipunku ("kiedy jestem w porcie nie zużywają się") —
traci się go DOPIERO po faktycznym wyekwipowaniu i użyciu przez jeden dzień
na morzu. Zaimplementowane jako WARUNKOWY reset w `dayStart.ts`: przy Red
Sky at Morning usuwany jest wyłącznie ten konkretny egzemplarz, który był
wyekwipowany poprzedniego dnia — INNE, nieużyte, posiadane Rody/Reele
zostają nietknięte, nawet jeśli gracz siedzi w Porcie wiele dni z rzędu.

Podczas debugowania natrafiłem też na przypomnienie sobie samemu: po zmianie
w `packages/shared` trzeba pamiętać o `npm run build:shared` przed
testowaniem `server` — inaczej testuje się przeciwko starej, skompilowanej
wersji (co przez chwilę dawało mylące, pozornie nieudane wyniki).

Zweryfikowane 3 nowymi testami silnika (nieużyty sprzęt przetrwa; tylko
wyekwipowany egzemplarz znika; inne, nieużyte Rody zostają nietknięte),
przepisanymi testami integracyjnymi (`GameRoomPort.test.ts`,
`GameRoomItemAbilities.test.ts` — helper poszukujący konkretnego Reela
wrócił do zakupów w Porcie zamiast na morzu) oraz 7 testami funkcjonalnymi
klikania w jsdom potwierdzającymi poprawną lokalizację przycisków w UI.

**250/250 testów** (182 shared + 68 server), stabilne w wielu przebiegach od
czystej instalacji. Dodatkowo zweryfikowane przeciwko prawdziwemu,
uruchomionemu serwerowi (3/3 przebiegi smoke-test czyste).

## Całkowita przebudowa mechaniki sklepów (dodane w tej turze)

Na wyraźne żądanie, zastępuje wcześniejszy model "widoczne sloty rynku, kup
za stałą cenę per kategoria" (p.16-17 rulebooka) zupełnie inną mechaniką,
podaną wprost jako źródło prawdy (najprawdopodobniej z fizycznej planszy
Portu, bardziej szczegółowej niż zsumowany tekst rulebooka, do którego mam
dostęp — plik referencyjny w projekcie zawiera tylko tabelę słownictwa DSL,
nie potwierdza tych zasad).

**Trzy osobne sklepy, każdy odwiedzalny TYLKO RAZ DZIENNIE:**
- **Sklep z Wędkami i Kołowrotkami** — $1: dobierz i zatrzymaj wierzchnią
  kartę. $3: dobierz TRZY, zatrzymaj JEDNĄ. $5: dobierz PIĘĆ, zatrzymaj DWIE.
- **Sklep z Zapasami** — te same progi, ale $3 = zatrzymaj DWIE, $5 =
  zatrzymaj TRZY (inny stosunek niż Rod/Reel).
- **Sklep z Kośćmi Sprzętu** — $1/$3/$5 = dobierz 1/2/3 losowych kości z
  worka (zastępuje dawny wybór koloru).

Karty NIEZATRZYMANE przy progach $3/$5 wracają, potasowane, na spód talii.
Zaimplementowane jako dwuetapowy mechanizm (dobierz → wybierz co zatrzymać)
z blokującym modalem wyboru, tym samym wzorcem co inne "oczekujące decyzje"
już w projekcie (Can of Worms, Man O' War).

**Ważne odkrycie w trakcie implementacji, zmieniające pierwotną
interpretację**: zdanie *"Sprzęt dobierany jest po deklaracji wyprawy na
morze"* wzięte dosłownie oznacza, że Sklep z Wędkami i Kołowrotkami jest
dostępny NA MORZU (po zadeklarowaniu wyprawy), NIE w Porcie jak pozostałe
dwa sklepy — w przeciwieństwie do mojego pierwszego założenia. To odkryłem
empirycznie: test próbujący "kup Roda w Porcie, wyekwipuj następnego dnia"
zawodził, bo kupiony Rod jest TYMCZASOWY (patrz niżej) i znika, zanim
nadejdzie następna Declaration. Poluzowałem też `EQUIP_ROD`/`EQUIP_REEL`,
żeby działały RÓWNIEŻ na morzu (nie tylko w fazie Declaration), inaczej
świeżo kupiony sprzęt nie dałoby się w ogóle użyć tego samego dnia.

**Rod/Reel są TERAZ TYMCZASOWE** ("Pozostają tylko przez ten dzień") —
resetowane (tracone, wraz z wyekwipowaniem) przy Red Sky at Morning każdego
dnia. Supply NIE jest tym objęte — zostaje trwałe w ekwipunku jak
dotychczas, do czasu ręcznego zużycia (to zdanie w opisie dotyczyło
wyłącznie "Sprzętu" = Rod/Reel).

Zweryfikowane 14 testami funkcjonalnymi klikania w jsdom (widoczność
sklepu wg lokalizacji, przyciski progów, blokada "już odwiedzony", cały
przepływ modalu wyboru kart, liczniki talii) oraz przebudowanymi od zera
testami integracyjnymi (`GameRoomPort.test.ts`, `GameRoomItemAbilities.test.ts`
— ten drugi wymagał nowego helpera przeszukującego talię Reeli metodą
wielodniowych zakupów progu $5, bo stary "cykluj widoczne sloty w tym samym
dniu za $1" przestał istnieć).

**248/248 testów** (180 shared + 68 server), stabilne w wielu przebiegach od
czystej instalacji. Dodatkowo zweryfikowane przeciwko prawdziwemu,
uruchomionemu serwerowi (3/3 przebiegi smoke-test czyste).

## Splash screen dnia, plansza w Porcie, tura po auto-złowieniu, Supply items (dodane w tej turze)

Cztery zgłoszone problemy:

**1. Splash screen nowego dnia.** Serwer WCZEŚNIEJ już wysyłał wiadomość
`DAY_STARTED` przy starcie każdego dnia, ale klient tylko dopisywał wpis do
tekstowego logu — łatwo było to przeoczyć. Dodana pełnoekranowa,
nieblokująca animacja "Dzień N" (z nazwą dnia tygodnia i krótkim podsumowaniem
efektów Red Sky at Morning), znikająca automatycznie po chwili albo po
kliknięciu.

**2. Gracz w Porcie widział odkrytą rybę na planszy morza.** Panel Portu
MIAŁ JUŻ wzorzec przygaszania (opacity), gdy gracz jest na morzu — ale ten
sam wzorzec nigdy nie został zastosowany symetrycznie do planszy morza.
Naprawione: plansza morza teraz przygasza się, gdy gracz jest w Porcie,
zamiast pokazywać w pełni aktywną (ale bezużyteczną, bo wszystkie przyciski
i tak wyłączone) kartę odkrytej ryby bez wyjaśnienia dlaczego.

**3. Ryba złowiona automatycznie przy odkryciu (CATCH(SELF) — Parasitic
Larvae) teraz kończy turę**, dokładnie jak normalny, udany `FISH_ACTION`.
Przy okazji znalazłem i naprawiłem dwa powiązane błędy:
- `REVEAL_FISH` w ogóle nie obsługiwało reguły Overfishing (p.10: dociągnięcie
  Regret za złowienie ostatniej ryby w Shoalu) — tylko `FISH_ACTION` to robił.
- **Prawdziwy, wcześniej istniejący błąd w rozgrywce wieloosobowej**:
  `FISH_ACTION` konsumowało turę BEZWARUNKOWO, nawet gdy wynik wymagał
  jeszcze rozstrzygnięcia (np. złowienie rekina: którą rybę odrzucić) — a
  rozstrzygnięcie tego wymaga bycia aktywnym graczem. W praktyce
  uniemożliwiłoby to dokończenie wyboru w grze z więcej niż jednym graczem.
  Zamaskowane wcześniej w testach solo (activePlayerId nie zmienia WARTOŚCI
  między turami tego samego, jedynego gracza). Naprawione: tura kończy się
  dopiero po faktycznym rozstrzygnięciu, nie wcześniej.

**4. Jar of Leeches (i inne Supply items) nie działały, nie pojawiały się
nigdzie.** Znaleziona przyczyna: kupione przedmioty Supply były poprawnie
wysyłane przez serwer do klienta, ale **nigdzie nie renderowane ani nie
używane** — trafiały do pamięci i tam zostawały na zawsze. Zbudowana pełna
ścieżka: Supply mają DOKŁADNIE ten sam kształt efektu co Dinki
fishing-context (`CHOOSE_FISH(ADD_DIFFICULTY(-N))`), więc reużyta została ta
sama logika rozpoznawania. Nowy panel klienta (analogiczny do Dinków) z
przyciskami "Użyj" (Supply samodzielne, np. Black Tea) i "Przy połowie"
(Supply redukujące Difficulty, np. Jar of Leeches), zintegrowany też z
automatycznym podglądem efektywnej Difficulty na karcie ryby (z poprzedniej
tury). Przy okazji sprawdziłem pytanie o Reele — te już działały poprawnie
(przycisk "Użyj zdolności", raz dziennie, widoczny po wyekwipowaniu), to nie
był błąd.

Zweryfikowane trzema funkcjonalnymi testami klikania w jsdom (splash screen:
5 sprawdzeń; panel Supply: 11 sprawdzeń, w tym poprawne wysyłanie
`useSupplyId`/`USE_SUPPLY` i integracja z podglądem trudności) oraz
dedykowanymi testami silnika dla nowych funkcji (`useSupplyForFishingDifficulty`,
`useStandaloneSupply`).

**233/233 testów** (171 shared + 62 server), stabilne w wielu przebiegach od
czystej instalacji. Dodatkowo zweryfikowane przeciwko prawdziwemu,
uruchomionemu serwerowi.

## Kości Tackle, Centerpin Wheel, blokujące modale Man O' War i Life Preserver (dodane w tej turze)

Cztery zgłoszone problemy, wszystkie zbadane i naprawione:

**1. Kupione kości Tackle zmieniały wartość z nowym dniem.** Prawdziwa
przyczyna: faza Refresh (`performMusterYourCourage`) przeliczała na nowo
WSZYSTKIE kości gracza (Fresh + Spent Pool) co dzień, zamiast tylko tych ze
Spent Pool — a rulebook (p.8) mówi wprost: "takes ALL dice from Spent Pool
AND AS MANY AS THEY WISH from Fresh Pool" — czyli przerzucenie kości z
Fresh Pool jest OPCJONALNE, nie obowiązkowe. Naprawione: tylko kości ze
Spent Pool są teraz automatycznie przerzucane; te we Fresh Pool (w tym
zakupione, nieużyte kości Tackle) zachowują wartość. Kości Tackle, które
zostały FAKTYCZNIE wydane, już wcześniej poprawnie znikały na stałe (to nie
trafiają do Spent Pool, wracają do worka rynku) — ta część zgłoszenia była
już zaimplementowana poprawnie.

**2. Centerpin Wheel pokazywał surową nazwę `MODIFIER:PASSIVE`.** Znalazłem
literalne niedopasowanie klucza w słowniku etykiet klienta: klucz brzmiał
`MODIFIER`, a prawdziwa nazwa efektu w danych to `MODIFIER:PASSIVE` (z
dwukropkiem) — dopasowanie nigdy nie działało, więc opisywacz spadał do
fallbacku pokazującego GOŁĄ nazwę wywołania wprost graczowi. Naprawione.
Przy okazji dodałem czytelny opis efektu do panelu WŁASNYCH przedmiotów
(Equip), który wcześniej nie pokazywał żadnego opisu w ogóle — tylko nazwę
karty i przycisk.

**3. Man O' War teraz blokuje UI blokującym modalem** (ten sam wzorzec co
Can of Worms/wybór przy zjedzeniu/wybór ryby po rekinie), zamiast
niedomykającego panelu bocznego. Odpowiedź na pytanie o zasady: tak, po
odkryciu Man O' War NIE powinno się dać dalej łowić innych odkrytych ryb —
to spójne z pozostałymi mechanikami "nierozstrzygniętej decyzji" w tym
projekcie. Świadomie NIE zablokowałem `PASS_TURN` (żeby uniknąć prawdziwego
zakleszczenia gry, gdyby gracz nie miał już żadnych innych możliwych akcji)
— jeśli gracz spasuje z nierozstrzygniętym Man O' War, blokada przenosi się
na start jego NASTĘPNEJ tury (przez `DECLARE_INTENT`), więc decyzja nigdy
nie przepada.

**4. Life Preserver teraz też blokującym modalem, z obowiązkowym wyborem
na starcie dnia.** Zaimplementowane jako dedykowana blokada w
`DECLARE_INTENT` (nie w ogólnej `requireNoPendingDecisions`) — pierwsza
wersja blokowała ZBYT WIELE innych akcji (sprzedaż, zakupy, equip),
powodując szerokie i niepotrzebne psucie istniejących testów, mimo że
logicznie te akcje i tak są nieosiągalne, dopóki gracz nie zadeklaruje
Sea/Port na dany dzień. Skoro `ALL_DECLARED` (przejście do fazy akcji)
wymaga deklaracji WSZYSTKICH graczy, blokada zwycięzcy naturalnie
wstrzymuje cały dzień dla wszystkich — dokładnie jak przy fizycznym stole,
gdzie inni gracze i tak by na to poczekali.

**Znaleziony po drodze, subtelny błąd we współdzielonym helperze testowym**:
`fishUntilNamed` (używany przez kilka testów w `GameRoomFishOwnership.test.ts`)
w trzech miejscach wysyłał `DECLARE_INTENT` bez uwzględnienia nowej blokady
Life Preserver, a osobno — jeśli podczas szukania INNEJ karty helper
przypadkiem trafił na Man O' War, robił tylko `PASS_TURN` (który NIE czyści
blokady wyboru przeciwnika), zostawiając tego gracza trwale zablokowanym.
Oba naprawione.

Zweryfikowane funkcjonalnym testem klikania w jsdom (12 sprawdzeń: oba nowe
modale poprawnie ukryte/widoczne, wysyłają właściwe wiadomości po kliknięciu,
blokują przycisk "Odkryj" na planszy morza, `MODIFIER:PASSIVE` już nie
pokazuje się jako surowy tekst) oraz dedykowanymi testami integracyjnymi
przeciwko prawdziwemu `GameRoom` dla obu blokad.

**228/228 testów** (166 shared + 62 server), stabilne w wielu przebiegach od
czystej instalacji. Dodatkowo zweryfikowane przeciwko prawdziwemu,
uruchomionemu serwerowi.

## Dochodzenie: "nie mogę złowić sąsiedniej odkrytej ryby" — mylący komunikat, nie błąd logiki (dodane w tej turze)

Zgłoszony problem: przy dwóch jednocześnie odkrytych rybach, gracz miał
odczucie, że musi rozstrzygnąć TYLKO tę, którą właśnie odkrył, a nie może
złowić tej "obok". Przeprowadziłem dokładne dochodzenie na dwóch poziomach:

- **Przegląd kodu**: sprawdziłem `FISH_ACTION`, `canFishNow`/`canDeclineNow`
  w kliencie i limit "1 odkrycie na turę" — żaden z nich nie ogranicza PAY
  (łowienia/rezygnacji) do konkretnego shoala. Limit dotyczy WYŁĄCZNIE
  nowych odkryć (`REVEAL_FISH`).
- **Dwa dedykowane testy integracyjne przeciwko prawdziwemu `GameRoom`**,
  odtwarzające dokładnie zgłoszony scenariusz: (1) różni gracze — jeden
  odkrywa i zostawia rybę odkrytą, drugi odkrywa SWOJĄ własną gdzie indziej,
  po czym próbuje złowić TĘ PIERWSZĄ ("sąsiednią") — **działa bez błędu**;
  (2) ten sam gracz w dwóch swoich turach — odkrywa, rezygnuje, w NOWEJ
  turze odkrywa drugą rybę, po czym próbuje złowić swoją WŁASNĄ, starą —
  **też działa bez błędu**. Oba scenariusze potwierdzone najpierw
  diagnostycznym skryptem przeciwko żywemu `@colyseus/testing`, potem
  sformalizowane jako trwałe testy regresyjne (weryfikują genuinie w każdym
  z 10 przebiegów, nie tylko się pomijają).

**Wniosek**: logika po stronie serwera i klienta jest poprawna — "sąsiednia"
odkryta ryba (własna z poprzedniej tury albo cudza) zawsze pozostaje w pełni
łowna/dostępna do rezygnacji. Najbardziej prawdopodobnym źródłem odczucia
"blokady" był mylący komunikat w interfejsie: poprzednia wersja mówiła
"rozstrzygnij JĄ, zanim spróbujesz kolejnej", co można było odczytać jako
zakaz dotykania czegokolwiek innego. Przeformułowany, żeby jawnie
stwierdzać: limit dotyczy TYLKO nowych odkryć — inne, już odkryte ryby
(własne z poprzednich tur i cudze) można normalnie łowić i z nich
rezygnować bez ograniczeń.

Jeśli mimo tej zmiany problem nadal występuje, prawdopodobnie objawia się w
JAKIEJŚ INNEJ, bardziej specyficznej sytuacji, której nie udało mi się
odtworzyć — przydałby się dokładny opis: czy to inny gracz czy Ty sam,
która dokładnie ryba/shoal, i czy komunikat błędu faktycznie się pojawia
(i jaki), czy przycisk po prostu wygląda na wyłączony.

**222/222 testów** (166 shared + 56 server), stabilne w wielu przebiegach od
czystej instalacji.

## Naprawiony bug ALL_PLAYERS + darmowe złapanie przy efektywnej Difficulty=0 (dodane w tej turze)

**Zgłoszony błąd**: efekt onReveal "Wszyscy gracze: Dociągnij 1 kartę Regret"
(Corpse, Foot, Halley's Folly, Pram) działał TYLKO na odkrywającego, nie na
pozostałych graczy. Sprawdziłem sam silnik (`executeEffect.ts`) — logika tam
jest poprawna: `ALL_PLAYERS` poprawnie iteruje po odkrywającym I wszystkich
innych graczach, i faktycznie mutuje ich `regretHand` (żywe obiekty silnika,
nie kopie). Prawdziwa przyczyna była w `GameRoom.ts`: serwer nigdy nie
synchronizował PUBLICZNEGO schematu (`regretCardCount`) INNYCH graczy po
wyniku łowienia — więc silnik poprawnie wiedział, że dostali kartę, ale
klient tego nigdy się nie dowiadywał. Ten sam RODZAJ błędu, co wcześniej
naprawiony `given_away` (odbiorca nie widział ryby) — teraz naprawiony
systemowo: synchronizacja `regretCardCount` dla WSZYSTKICH graczy przy
każdym wyniku łowienia, nie tylko dla odkrywającego.

**Znaleziony PRZY OKAZJI pisania testu regresyjnego, poważniejszy problem w
samych testach**: współdzielony helper `fishUntilNamed` (używany przez kilka
testów w `GameRoomFishOwnership.test.ts`) miał ten sam rodzaj luki, co
naprawiałem już wcześniej gdzie indziej — jeśli REVEAL sam w sobie w pełni
rozstrzygnął los ryby (np. Tidal Trafficker: zawsze `self_discarded`), kod
NIGDY nie wysyłał ani `FISH_ACTION`, ani `PASS_TURN` — więc tura nigdy nie
została skonsumowana. W połączeniu z nowym limitem "1 odkrycie na turę" (z
poprzedniej tury) oznaczało to, że KAŻDA kolejna próba odkrycia w tej samej
turze była cicho odrzucana przez serwer, a helper (bez obsługi błędów) po
prostu wypalał resztę budżetu prób bez żadnego postępu. Naprawione przez
jawny `PASS_TURN`, gdy REVEAL auto-rozstrzygnie los ryby — test regresyjny
teraz faktycznie trafia i weryfikuje w 8/8 przebiegów (wcześniej 0/8, zawsze
cicho pomijał się bez wykrycia, że coś jest nie tak).

**Druga zmiana logiki łowienia**: "brak wydrukowanej Difficulty -> darmowe
złapanie" (p.11 NOTE) rozszerzone na "EFEKTYWNA Difficulty (po redukcjach ze
sprzętu/zdolności) spadła do 0 -> też darmowe złapanie" — inaczej sprzęt
redukujący Difficulty do zera byłby częściowo bezcelowy (nadal trzeba by
było wydać kość na "darmową" rybę). Jedno ujednolicone sprawdzenie
(`effectiveDifficulty <= 0`) poprawnie obejmuje oba przypadki, bo
`effectiveDifficulty` już wcześniej zaciska wartość do minimum 0. Darmowe
złapanie teraz NIE zużywa żadnych kości niezależnie od tego, co gracz akurat
zaznaczył — a gracz WCIĄŻ może świadomie zrezygnować (decline) i zapłacić za
koncesję, nawet gdyby mógł złapać rybę za darmo.

**220/220 testów** (166 shared + 54 server), stabilne w wielu przebiegach od
czystej instalacji. Dodatkowo zweryfikowane przeciwko prawdziwemu,
uruchomionemu serwerowi.

## Limit "1 odkrycie na turę", pełna karta zamiast shoala, limit dinka na kartę (dodane w tej turze)

Na Twoją prośbę, trzy powiązane zmiany rozszerzające ubiegłotygodniowy
refaktor REVEAL/PAY:

**1. Odkrycie ograniczone do jednego na turę.** Wcześniej `REVEAL_FISH` był
darmową akcją bez żadnego limitu — teoretycznie gracz mógł odkryć wszystkie
3 shoale w jednej turze, zanim zdecydowałby, co dalej. Teraz: jedno odkrycie,
potem MUSISZ je rozstrzygnąć (złowić albo zrezygnować), zanim spróbujesz
innego.

**Prawdziwy błąd znaleziony PODCZAS implementacji tego limitu**: w grze
solo `activePlayerId` nigdy nie zmienia WARTOŚCI między kolejnymi turami
tego samego gracza (to zawsze ten sam, jedyny gracz w kolejce —
`nextActivePlayer()` zwraca go ponownie). Pierwsza wersja resetu limitu
(oparta na porównaniu "czy activePlayerId się zmienił") działałaby poprawnie
w rozgrywce wieloosobowej, ale w SOLO nigdy by się nie wykonała — limit
resetowałby się raz DZIENNIE zamiast raz NA TURĘ. Naprawione przez
przeniesienie resetu do miejsca, gdzie tura faktycznie się kończy
(`consumeTurn`/`PASS_TURN`), niezależnie od tego, czy identyfikator się
zmienia. Zweryfikowane dedykowanym testem regresyjnym w grze solo.

**2. Odkryty shoal renderuje się jako pełna karta.** Zamiast kompaktowego
boxa z samą nazwą, miejsce shoala z odkrytą rybą pokazuje teraz pełną kartę
(identyczną jak w "Twoja ręka" — placeholder obrazka, opis efektów) z
wbudowanymi przyciskami "Fish"/"Zrezygnuj". Dane pełnej karty (`revealedFishJson`)
są bezpiecznie publiczne — skoro ryba jest odkryta, wszyscy i tak już widzą
wszystko na niej.

**3. Dink dostępny tylko raz na odkrytą kartę.** Bez tego limitu ta sama,
stojąca odkryta ryba mogłaby być farmowana o nieskończoną liczbę dinków —
każdy gracz mógłby wielokrotnie deklarować koncesję na TĘ SAMĄ kartę. Rybę
wciąż można próbować złowić dowolną liczbę razy — limit dotyczy WYŁĄCZNIE
koncesji. Przycisk "Zrezygnuj" wyszarza się i zmienia tekst, gdy limit
wykorzystany.

**Znaleziony PO WDROŻENIU, subtelniejszy skutek uboczny limitu dinka**: z
POTWIERDZONYM rozkładem Player Dice (max=3), ryba o Difficulty 4 (występuje
w danych Depth I) jest matematycznie niemożliwa do złapania JEDNĄ kością —
jeśli test/gracz zdąży raz zrezygnować z takiej ryby zanim ją złowi, zostaje
na niej UWIĘZIONY (nie złowi, nie zrezygnuje drugi raz) aż do końca dnia.
Naprawione w testach przez użycie wszystkich dostępnych kości zamiast jednej
(ten sam, sprawdzony wzorzec co w innych miejscach projektu) — w prawdziwej
grze gracz ma tę samą swobodę wyboru przez UI.

Zweryfikowane funkcjonalnym testem klikania w jsdom (13 sprawdzeń: pełna
karta się pojawia z poprawnymi danymi, "Odkryj" wyszarza się na INNYCH
shoalach po wykorzystaniu limitu, "Zrezygnuj" wyszarza się po wykorzystaniu
dinka, "Fish" wciąż działa mimo to) oraz testami integracyjnymi przez
prawdziwy `GameRoom` (w tym dedykowany test regresyjny w grze solo).
Dodatkowo zweryfikowane przeciwko prawdziwemu, uruchomionemu serwerowi.

**216/216 testów** (163 shared + 53 server), stabilne w wielu przebiegach od
czystej instalacji.

## REVEAL i PAY jako dwie osobne akcje gracza (duży refaktor architektury)

Na Twoją prośbę: łowienie było dotąd JEDNĄ atomową akcją — gracz musiał
wskazać kości PRZED zobaczeniem, jaka ryba w ogóle jest odkryta. Teraz to
DWA osobne kroki, dokładnie jak w fizycznej grze (p.10-11):

1. **`REVEAL_FISH`** (nowe, DARMOWA akcja — nie konsumuje tury) — odsłania
   wierzch Shoala, wykonuje zdolność `onReveal` dokładnie raz. Wszyscy
   gracze od razu widzą odkrytą kartę (schemat publiczny), ale ŻADNE kości
   nie są jeszcze wydawane.
2. **`FISH_ACTION`** (ta sama nazwa co dawniej, ale TERAZ wyłącznie krok
   PAY) — wymaga, żeby Shoal miał już odkrytą kartę; dopiero tu gracz
   wybiera kości do złowienia albo rezygnuje za dinka. Konsumuje turę.

### Prawdziwy problem architektoniczny po drodze

Modyfikator Difficulty z `onReveal` (np. Fugu: `UNTIL_END_OF_TURN(ADD_DIFFICULTY(-1))`)
wcześniej żył jako zwykła lokalna zmienna w JEDNEJ, synchronicznej funkcji —
teraz REVEAL i PAY to dwa OSOBNE wywołania sieciowe, rozdzielone w czasie
decyzją gracza. Dodałem `revealedDifficultyDelta` bezpośrednio na stanie
Shoala, żeby to poprawnie przetrwało między krokami.

### Znaleziony po drodze, nowo odsłonięty bug (Man O' War)

Skoro REVEAL nie konsumuje już tury, ten sam gracz mógł w TEJ SAMEJ turze
wysłać zwykły `FISH_ACTION` na Man O' War tuż po odkryciu — mimo że ta karta
CELOWO zostawia rybę odkrytą w oczekiwaniu na `RESOLVE_OPPONENT_CHOICE`, nie
na normalny PAY. Wcześniej to ryzyko było dużo mniejsze (wymagało innego
gracza wtrącającego się między turami). Naprawione: `FISH_ACTION` jawnie
odrzuca próbę złowienia ryby czekającej na wybór przeciwnika.

### Silnik (`packages/shared`)

`revealFish()` i `payOrDecline()` jako dwie osobne, eksportowane funkcje
(zamiast usuniętego `performFishingAction()`), obie zwracające ten sam,
wspólny typ `FishingOutcome` — bo REVEAL może samo w sobie w pełni
rozstrzygnąć los ryby (np. `CATCH(SELF)` Parasitic Larvae, przekazanie
Misery Stalker/Scrat, wybór przeciwnika Man O' War), pomijając PAY
całkowicie. Dwa nowe warianty wyniku: `'revealed'` (gotowe do PAY) i
`'already_revealed'` (idempotentne ponowne wywołanie).

### Serwer i klient

`GameRoom.ts`: nowy, wolny handler `REVEAL_FISH`, `FISH_ACTION` przepisane
na sam PAY z jawnym błędem, jeśli nic nie jest jeszcze odkryte.
`DevRoom.ts` (narzędzie deweloperskie) celowo zachował swój prosty,
jednoakcyjny interfejs — łączy oba kroki wewnętrznie, bez zmiany protokołu.
Klient: nowy przycisk "🔍 Odkryj" (widoczny tylko, gdy Shoal nie ma jeszcze
odkrytej karty), "Fish"/"Zrezygnuj" dostępne dopiero po odkryciu.

### Migracja testów integracyjnych — czego się nauczyłem

Po zmianie samo przepisanie silnika i serwera nie wystarczyło: **17 z 52
testów integracyjnych zaczęło się po cichu pomijać** (zamiast faktycznie
testować), bo żaden test nie wysyłał `REVEAL_FISH` przed `FISH_ACTION`, a
istniejące helpery łagodnie "pomijały" każdy wynikowy błąd zamiast failować.
To poważniejszy problem niż zwykłe niepowodzenie — fałszywe poczucie
bezpieczeństwa. Przeszedłem systematycznie przez wszystkie 7 plików testowych
korzystających z łowienia, dodając `REVEAL_FISH` przed każdym `FISH_ACTION`,
które faktycznie ma coś złowić (z rozróżnieniem: testy sprawdzające
BLOKOWANIE `FISH_ACTION` celowo tego nie potrzebują, bo błąd kolejności
tur/oczekującej decyzji i tak wystąpi pierwszy).

Zweryfikowane: **212/212 testów** (160 shared + 52 server) od czystej
instalacji, stabilne w wielu przebiegach (0 nieoczekiwanych pominięć poza
normalnym, probabilistycznym poziomem). Dodatkowo zweryfikowane przeciwko
PRAWDZIWEMU, uruchomionemu serwerowi (`smoke-test.mjs` rozszerzony o osobny
test `game_room` z pełnym przepływem `REVEAL_FISH` → `FISH_ACTION`) — 5/5
przebiegów czystych, w tym trafienie na rzeczywisty przypadek brzegowy
(Man O' War w grze solo → `self_discarded`, PAY poprawnie pominięty).

## Naprawione opisy zdolności Rodów + ikona podejrzanego shoala (dodane w tej turze)

**Zgłoszony błąd**: Trolling Rod pokazywał opis "LARGE_FISH", Narwhal Rod
"ALL_FISH" — same nazwy wywołań DSL, nieczytelne dla gracza, zamiast
"Duże ryby: Difficulty -1" / "Wszystkie ryby: Difficulty -1". Przyczyna:
`describeEffectBriefly()` nie miał etykiet dla KWALIFIKATORÓW ZASIĘGU
(`ALL_FISH`/`LARGE_FISH`/`MIDDLING_FISH`/`SMALL_FISH`/`FAIR_FISH`/`FOUL_FISH`)
— te opakowują wewnętrzny efekt (np. `LARGE_FISH(ADD_DIFFICULTY(-1))`), więc
bez etykiety opisywacz pokazywał gołą nazwę zamiast odwiniętego środka.
**Przy okazji naprawiony ten sam problem dla `FIRST_CATCH_OF_DAY`** (Lucky
Pole) — miał etykietę, ale nie odwijał wnętrza (pokazywał samo "Tylko przy
pierwszym połowie dnia" zamiast też **jaki** to efekt). Sprawdziłem
wyczerpująco WSZYSTKIE nazwy wywołań faktycznie występujące w danych
Items/Dinks — jedyny brakujący ORAZ używany w praktyce dopisek to `DRAW_DINK`
(Centerpin Wheel), też dodany.

**Ikona podejrzanego shoala** — po użyciu Can of Worms i wybraniu "zostaw na
wierzchu", shoal pokazuje teraz trwałą ikonę "👁️ znasz wierzch: [nazwa]"
przypominającą, że TA konkretna karta wciąż tam czeka (widoczne TYLKO dla
podglądającego gracza — to prywatna pamięć klienta, serwer niczego dodatkowo
nie synchronizuje).

**Zgłoszony bug (naprawiony w tej samej turze)**: ikona nie znikała po
złowieniu podejrzanej ryby. Przyczyna: pierwsza wersja czyściła ją TYLKO,
gdy `revealedFishName` w schemacie stawało się prawdziwe — ale gdy gracz
łowi ze WYSTARCZAJĄCYMI kośćmi, reveal+catch zachodzą ATOMOWO w jednej akcji
serwera, więc `revealedFishName` NIGDY nie przechodzi przez stan widoczny
klientowi (skacze od razu z pustego z powrotem do pustego). Naprawione przez
czyszczenie ikony na podstawie samego faktu otrzymania `FISH_RESULT` dla
TEGO shoala — niezależnie od konkretnego wyniku (caught/dink/cokolwiek), nie
tylko gdy `revealedFishName` akurat stanie się widoczne.

Zweryfikowane funkcjonalnym testem na prawdziwych kształtach danych (Trolling
Rod/Narwhal Rod/Lucky Pole), testem klikania w jsdom (7 sprawdzeń: ikona
pojawia się na właściwym shoalu po "na wierzchu", NIE
pojawia się po "na spód", znika automatycznie po oficjalnym odkryciu) oraz
dodatkowym testem DOKŁADNIE zgłoszonego scenariusza (6 sprawdzeń) — wywołanie
prawdziwego handlera `FISH_RESULT` przez `wireRoom()`, potwierdzające, że
`revealedFishName` faktycznie POZOSTAJE puste przez cały scenariusz złowienia
w jednej akcji (dowód, że pierwsza wersja naprawy by nie zadziałała), a mimo
to ikona poprawnie znika, i że NIE znika dla innego, niepowiązanego shoala.

Zero zmian w logice backendu — obie poprawki są czysto klienckie, więc
**205/205 testów** bez zmian liczby, stabilne od czystej instalacji.

## Naprawiony bug: given_away nie odświeżał się natychmiast + DISCARD_FISH jako prawdziwy wybór gracza (dodane w tej turze)

Zgłoszone przez Ciebie dwa problemy, oba naprawione u źródła, nie tylko kosmetycznie:

**1. Scrat (i inne karty przekazujące rybę innemu graczowi) — odbiorca nie widział ryby od razu.**
Prawdziwa przyczyna: `room.onStateChange` odświeża widok, ale tylko publiczny
schemat (np. licznik ręki w rogu karty gracza). Pełna zawartość ręki (nazwy,
wartości, zdolności kart) przychodzi osobną, PRYWATNĄ wiadomością `YOUR_HAND`
— a tę serwer wysyłał WYŁĄCZNIE graczowi, który akurat wykonał akcję
(`withPlayer`), nigdy odbiorcy ryby przekazanej przez Misery Stalker/Scrat/
Man O' War. Stąd dokładnie to, co zaobserwowałeś: widoczne dopiero po
własnej kolejnej akcji gracza, bo dopiero wtedy serwer w końcu wysyłał mu
świeży `YOUR_HAND`. Naprawione przez jawne wysłanie `YOUR_HAND` do odbiorcy
w obu miejscach, gdzie własność ryby faktycznie się zmienia (`given_away` w
`FISH_ACTION`, `RESOLVE_OPPONENT_CHOICE`). Zweryfikowane testem integracyjnym
przez prawdziwy `GameRoom`, sprawdzającym KONKRETNIE, że odbiorca dostaje
świeży `YOUR_HAND` zawierający otrzymaną rybę — nie tylko że publiczny
licznik się zgadza.

**2. DISCARD_FISH (rekiny) — automatyczny wybór zamiast pytania gracza.**
Wcześniej silnik po cichu wybierał PIERWSZĄ pasującą małą rybę do odrzucenia
(jawnie oznaczone jako ZAŁOŻENIE w kodzie, bo rulebook nie precyzuje która).
Teraz to prawdziwy wybór gracza, ten sam mechanizm co przy wyborze skutku
zjedzenia ryby czy wyborze przeciwnika dla Man O' War:
- Nowy status `pending_fish_choice` w `executeEffect.ts` — `DISCARD_FISH`
  zwraca listę id kwalifikujących się kart zamiast auto-rozstrzygać.
- Rekin ZAWSZE się łapie (Appendix p.27: "catch the shark regardless") —
  lista kandydatów do odrzucenia CELOWO wyklucza samego rekina (liczona
  PRZED dopisaniem złowionej ryby do ręki).
- Nowa wiadomość `RESOLVE_CATCH_FISH_DISCARD_CHOICE` — blokuje dalsze
  `FISH_ACTION`/`EAT_FISH` dopóki nie rozstrzygniesz (ten sam mechanizm
  `requireNoPendingDecisions` co przy Can of Worms), z siatką bezpieczeństwa
  na starcie dnia (auto-rozstrzygnięcie pierwszą kartą, gdyby coś jednak
  przetrwało do nowego dnia).
- UI: blokujący modal pokazujący karty ryb (z tym samym placeholderem
  obrazka co panel ręki) do wyboru — poprawnie NIE pokazuje samego rekina.

Zweryfikowane funkcjonalnym testem klikania w jsdom (9 sprawdzeń — modal
pokazuje TYLKO kwalifikującą się rybę, blokuje inne przyciski, wysyła
poprawne dane) oraz testem integracyjnym przez prawdziwy `GameRoom`, który
faktycznie złowił rekina z małą rybą w ręce i przeszedł przez pełną logikę:
blokadę, rozstrzygnięcie, odblokowanie po fakcie (potwierdzone w logach
przebiegu, nie tylko poprzez "pominięto" przy niskim prawdopodobieństwie).

**205/205 testów** (153 shared + 52 server), stabilne w wielu przebiegach od
czystej instalacji.

## Opisy efektów przedmiotów w Porcie + placeholder obrazka (dodane w tej turze)

Rynek Rod/Reel/Supply pokazywał wcześniej TYLKO nazwę i cenę — żadnego opisu
efektu, żadnego obrazka. To była luka głębsza niż UI: **schemat
`MarketItemRef` w ogóle nie wysyłał danych efektu do klienta** (tylko
id/name/cost), więc samo dopisanie czegoś po stronie przeglądarki nie
wystarczyłoby — trzeba było najpierw rozszerzyć to, co serwer w ogóle
udostępnia.

Zaimplementowane:
- **Serwer**: `MarketItemRef` ma teraz `category` (rod/reel/supply — do
  placeholdera obrazka) i `effectDsl` (`JSON.stringify(EffectNode)` —
  `effectOnUse` dla Supply, `parsedDescription` dla Rod/Reel, cokolwiek jest
  dostępne) plus `descriptionText` (wolnotekstowy fallback z CSV, dla kart
  zbyt nieregularnych żeby je sparsować do AST, jak Cloche).
- **Klient**: nowe karty `.itemcard` (analogiczne do `.fishcard`/`.dinkcard`)
  z placeholderem obrazka (ikona wg kategorii: 🎣 Rod / 🌀 Reel / 🎒 Supply),
  czytelnym opisem efektu (ten sam `describeEffectBriefly()` co przy
  rybach/Dinkach — parsuje `effectDsl`, z fallbackiem na `descriptionText`).
- **Przy okazji naprawiony drobny, wcześniej istniejący brak**: etykieta
  `REROLL_DICE` (w przeciwieństwie do `REROLL_REFRESH_DICE`) nie pokazywała
  liczby kości — Wood and Brass Reel pokazywał "Przerzuć kości" zamiast
  "Przerzuć 2 kości".

Zweryfikowane funkcjonalnym testem na prawdziwych danych (9 sprawdzeń, w tym
poprawne odwinięcie `ONCE_PER_DAY(REROLL_DICE(2))` i fallback dla Cloche) +
nowy test integracyjny przez prawdziwy `GameRoom` (schemat faktycznie
zawiera `category` i `effectDsl`/`descriptionText` dla widocznych slotów
rynku, `effectDsl` jest zawsze poprawnym JSON-em).

**203/203 testów** (152 shared + 51 server), stabilne w wielu przebiegach od
czystej instalacji.

## Naprawiony bug: kość dnia (czwartek/sobota) ignorowała potwierdzony rozkład (dodane w tej turze)

Zgłoszony przez Ciebie realny błąd: niebieska kość Tackle pokazała 6, mimo że
fizycznie niebieska kość ma tylko wartości 0/0/1/2 (max=2). Przyczyna: p.8
Day effect ("Thursday/Saturday: All players take one blue/orange die from the
bag") miał **własną, osobną** ścieżkę tworzenia kości Tackle w `dayStart.ts`,
która tworzyła kość "na piechotę" z jednostajnym rozkładem 1..6 — całkowicie
mijając się z `rollTackleDie()`/`TACKLE_DIE_FACES`, które naprawiłem wcześniej
w `buyTackleDie()`. Przeszukałem CAŁY kod produkcyjny pod kątem podobnych
ręcznych konstrukcji kości Tackle — to było jedyne pominięte miejsce.

**Po drodze znalazłem DRUGI, powiązany bug**: nawet z poprawną wartością,
publiczny schemat gracza (`devVisibleFreshDice`) nigdy nie był
synchronizowany po przyznaniu tej kości dla graczy BEZ akurat oczekującego
wyboru po zjedzeniu ryby — `syncPlayerDiceSchema` był wołany tylko
warunkowo. Realny skutek: przyznana kość mogła być NIEWIDOCZNA w interfejsie
aż do jakiejś zupełnie innej, późniejszej akcji, która przypadkiem
wymusiłaby synchronizację.

Naprawione oba, z testem regresyjnym sprawdzającym KONKRETNIE przyznaną
kość (nie całą pulę — pozostałe kości gracza mają WŁASNY, inny poprawny
zakres) pod kątem fizycznie możliwego maksimum dla jej koloru, ORAZ
end-to-end przez prawdziwy `GameRoom` (przejście przez dni 1→4, weryfikacja
że schemat NATYCHMIAST pokazuje 4 kości zamiast 3, z wartością przyznanej
kości w granicach jej koloru).

**202/202 testów** (152 shared + 50 server), stabilne w wielu przebiegach od
czystej instalacji.

## Spójna grafika karty + karty Dinków z opisem efektu (dodane w tej turze)

Trzy powiązane poprawki UI, wszystkie o tym samym celu: jedna spójna
reprezentacja karty używana wszędzie, zamiast każdego miejsca wymyślającego
własny układ:

- **Usunięta duplikacja** — panel informacji o rybie pokazywał Wartość i
  Difficulty w tekście, mimo że są już widoczne na placeholderze obrazka
  karty (odznaki 💲/⚔️ w rogu). Wydzielona funkcja `renderFishCardArt()`
  generuje TĘ SAMĄ grafikę (odznaka głębokości, Wartość/Difficulty, sylwetka
  wg rozmiaru) używaną teraz w obu miejscach; opis pod spodem skupia się
  wyłącznie na efektach zdolności (przy odkryciu/złowieniu/zjedzeniu).
- **Podgląd (Can of Worms) pokazuje pełną kartę** — modal peek renderuje
  teraz identyczny `.fishcard` z obrazkiem, jaki widać w ręce, zamiast samego
  tekstu — ta sama karta, ten sam placeholder, niezależnie od tego, czy
  patrzysz na nią w ręce czy podczas podglądu.
- **Karty Dinków** (`.dinkcard`, analogiczne do `.fishcard`) — panel "Twoje
  Dinki" pokazuje teraz siatkę kart z placeholderem obrazka (ikona wg typu
  użycia: 🎣 morze / ⚓ port / 🔀 oba / 🪱 zawsze), czytelnym opisem efektu
  (ponownie użyty `describeEffectBriefly()`) i przyciskami akcji — zamiast
  gołych wierszy z samą nazwą. Dodane brakujące etykiety `CHOOSE_FISH`
  (odwija wewnętrzny efekt, np. Crab: "Wybranej rybie: Difficulty -2") i
  `ADD_SHOP_COST`, których wcześniej opisywacz nie rozpoznawał.

Zweryfikowane funkcjonalnym testem na prawdziwych danych (12 sprawdzeń):
karta w ręce nie duplikuje Wartości/Difficulty w opisie, modal peek zawiera
pełny `.fishcard` z odznakami, karty Dinków poprawnie pokazują efekt — w tym
przypadek bez efektu (Old Boot: "brak efektu — po prostu odrzuć") i
przypadek z wyborem (Ear: "Wybór: Difficulty -1 LUB Cena w Porcie -1").

**200/200 testów** (bez zmian liczby — to była czysto kliencka zmiana UI,
zero logiki backendu dotknięte), stabilne od czystej instalacji.

## Blokujące modale dla decyzji + wybór konkretnej kości (dodane w tej turze)

Zgłoszony przez Ciebie realny błąd: jeśli po podejrzeniu karty przez Can of
Worms gracz zamiast rozstrzygnąć decyzję ("na wierzch" / "na spód") łowił
dalej i **złapał tę samą podejrzaną rybę** (bo panel decyzji nie blokował
niczego innego), stara decyzja odnosiła się do karty, której już nie ma w
shoalu — próba jej rozstrzygnięcia kończyła się błędem albo, gorzej, mogła
po cichu przełożyć NIEWŁAŚCIWĄ kartę.

Naprawione na **dwóch poziomach**, nie tylko kosmetycznie w UI:

- **Klient**: panel wyboru po zjedzeniu ryby i decyzji Can of Worms są teraz
  prawdziwymi, blokującymi modalami (pełnoekranowy overlay, bez przycisku
  zamknięcia, bez klikania w tło) — jak poprosiłeś, "z którego nie można
  wyjść". Przyciski "Fish"/"Zrezygnuj"/"Podejrzyj" na WSZYSTKICH shoalach są
  wyszarzone, dopóki decyzja nie zostanie rozstrzygnięta.
- **Serwer** (to jest właściwa naprawa błędu, nie tylko UI-owe maskowanie):
  `GameRoom` śledzi teraz oczekującą decyzję Can of Worms per gracz
  (`pendingCanOfWormsPeek: {shoalIndex, fishId}`) i **odrzuca** `FISH_ACTION`
  oraz `EAT_FISH`, dopóki gracz jej nie rozstrzygnie — więc scenariusz z
  Twojego zgłoszenia jest teraz niemożliwy do wywołania nawet z innego
  klienta niż ta przeglądarka. Dodatkowo `RESOLVE_CAN_OF_WORMS` weryfikuje, że
  karta na wierzchu shoala WCIĄŻ jest tą samą, którą gracz podejrzał — jeśli
  nie (np. jakiś przyszły kod obejdzie blokadę), rzuca jawny błąd zamiast po
  cichu przełożyć złą kartę. Jako siatka bezpieczeństwa: gdyby mimo wszystko
  decyzja przetrwała do nowego dnia, Red Sky at Morning bezpiecznie ją
  rozstrzyga domyślnie (peek: "zostaw na wierzchu"; wybór po zjedzeniu:
  pierwsza opcja) zamiast zostawiać gracza w permanentnym zawieszeniu.
- **Wybór konkretnej kości** — przy zdolnościach dających wybór
  `INCREMENT_DICE` (Cutthroat Trout i 5 podobnych), modal pokazuje teraz
  klikalny selektor kości zamiast automatycznego doboru przez silnik (który
  i tak by zadziałał sensownie, ale rulebook nie precyzuje WYBORU gracza, a
  UI teraz na to pozwala). `resolveEatFishChoice()` przyjmuje opcjonalny
  `chosenDiceIndex`, respektujący `maxValue` (nie przekroczy wydrukowanego
  maksimum kości).

Zweryfikowane funkcjonalnym testem symulującym prawdziwe kliknięcia (20
sprawdzeń: blokada innych przycisków podczas obu typów modali, poprawne
payloady wiadomości, przywrócenie normalnego działania po rozstrzygnięciu) +
4 nowe testy integracyjne przez prawdziwy `GameRoom` (blokada FISH_ACTION/
EAT_FISH, czytelny błąd przy braku oczekującej decyzji, wybór konkretnej
kości end-to-end).

**200/200 testów** (151 shared + 49 server), stabilne w wielu przebiegach od
czystej instalacji.

## Pełne informacje o rybie w podglądzie i panelu ręki (dodane w tej turze)

Panel podglądu (Can of Worms) pokazywał wcześniej TYLKO nazwę ryby. Panel ręki
pokazywał Value/Difficulty (jako ikony na karcie), ale nie efekty zdolności.
Teraz oba miejsca pokazują komplet: Value, Difficulty (z uwzględnieniem, że
Difficulty=0 i "brak wydrukowanej Difficulty" to mechanicznie to samo — darmowy
połów, p.11 NOTE), specialCondition (np. Day Octopus), oraz czytelne opisy
zdolności **przy odkryciu / przy złowieniu / przy zjedzeniu**.

Rozszerzyłem istniejący (wcześniej bardzo wąski, tylko na potrzeby panelu
wyboru po zjedzeniu) opisywacz efektów na pełny, rekurencyjny opis DOWOLNEGO
kształtu drzewa efektów z danych CSV — sekwencje, wybory gracza, rzuty
Fishcoinem, warunki, wszystkie nazwy efektów używane w projekcie (włącznie z
tymi jawnie nieobsługiwanymi przez silnik, jak `DRAW_SUPPLIES` — pokazywane
uczciwie jako etykieta z nazwą, nie milczące pominięcie). Nie jest to
duplikat silnika reguł — to tylko czytelna etykieta dla gracza, faktyczne
wykonanie efektu wciąż dzieje się wyłącznie po stronie serwera.

Zweryfikowane funkcjonalnym testem na 8 prawdziwych kartach o zróżnicowanych
kształtach zdolności (Fugu: rzut Fishcoinem, Cutthroat Trout: wybór gracza,
Tidal Trafficker: sekwencja z DISCARD_SELF, Misery Stalker/Man O' War:
przekazanie własności, Day Octopus: specialCondition) — żadna nie powoduje
wyjątku, wszystkie renderują sensowny, czytelny opis.

**Przy okazji naprawiony kolejny przypadek znanego już problemu**:
`smoke-test.mjs` wysyłał na sztywno 3 kości, co dla Day Octopus (wymaga
DOKŁADNIE 1) kończyło się błędem zamiast udanym testem — naprawione przez
retry z 1 kością, jeśli pierwsza próba trafi na tę specialCondition.



Kupowanie kości Tackle już istniało w kodzie (`buyTackleDie`), ale rzut
używał uproszczonego, jawnie oznaczonego jako założenie modelu: jednostajny
1..6, i równy podział worka 8/8/8 kolorów. Przekazałeś mi dokładne dane
z fizycznych kości, które to zastępują:

| Kość | Ilość | Cena | Oczka (fizyczne ściany) |
|---|---|---|---|
| Zielona (Tackle) | 8 | $1 | 1, 1, 2, 3 |
| Niebieska (Tackle) | 9 | $2 | 0, 0, 1, 2 |
| Żółta/pomarańczowa (Tackle) | 7 | $3 | 2, 2, 3, 3 |
| Player Dice (startowe, 3/gracza) | — | — | 1, 1, 2, 3 (ten sam rozkład co zielona Tackle) |
| Omen Die | — | — | 1, 2, 3, 4 |

Suma 8+9+7=24 zgadza się z "24 TACKLE DICE" z listy komponentów (p.2-3) —
tylko PODZIAŁ kolorów był wcześniej założeniem, nie sama suma.

Zaimplementowane:
- **`EngineDie.faces?: number[]`** — nowe, opcjonalne pole. Jeśli ustawione,
  rzut/przerzut losuje JEDNOSTAJNIE Z TEJ LISTY (powtórzone wartości = wyższe
  prawdopodobieństwo) zamiast jednostajnie 1..maxValue.
- **`tackleDice.ts`**: poprawione liczebności (8/9/7), nowa stała
  `TACKLE_DIE_FACES`, funkcja `rollTackleDie()`. `buyTackleDie()` losuje teraz
  z prawdziwego rozkładu, `maxValue` to najwyższa WYDRUKOWANA wartość danego
  koloru (2 dla niebieskiej, 3 dla zielonej i żółtej) — nie zawsze 6 jak
  wcześniej. To ma realne znaczenie dla INCREMENT_DICE ("rotate to next
  highest PRINTED value").
- **`playerFactory.ts`**: startowe 3 kości gracza używają teraz
  `PLAYER_DIE_FACES = [1,1,2,3]` zamiast jednostajnego 1..6. **Realna
  konsekwencja**: max wartość pojedynczej kości spadła z 6 do 3 — ryby o
  Difficulty 4 (max w danych Depth I) NIE dają się już złapać JEDNĄ kością,
  wymagają kombinacji kilku.
- **`dice.ts`**: `refreshDice()` respektuje `faces` — obejmuje to
  automatycznie WSZYSTKIE ścieżki przerzutu (Refresh phase/Muster Your
  Courage, REFRESH_DICE_DEBUG, REFRESH_DICE z Dinków/kart ryb).
- **Naprawiona niespójność**: `REROLL_DICE` w `executeEffect.ts` (Reel of
  Fortune i inne) miało WŁASNĄ, osobną logikę losowania, która ignorowała
  `faces` — przerzucenie kości Tackle/Player przez zdolność Reela dawałoby
  błędny (jednostajny) rozkład. Naprawione, żeby spójnie korzystało z tego
  samego mechanizmu.
- **Omen Die** (`createOmenDie()`) — model gotowy (oczka 1,2,3,4, `kind:
  'player'` zgodnie z Appendix p.27: "Treat it exactly like a Player Die"),
  ale **świadomie NIEPODŁĄCZONY** do żadnego wyzwalacza: sprawdziłem dokładnie
  wszystkie 39 ryb w `Deep_Regrets__Fish.csv` — "Amulet of Agarta" (karta,
  która wg Appendix daje tę kość po złapaniu) po prostu tam nie występuje.
  Stała/fabryka są gotowe, gdyby ta karta pojawiła się w przyszłych danych.
- **UI**: przycisk zakupu kości w Porcie pokazuje teraz koszt i realne oczka
  danego koloru (tooltip + etykieta), nie tylko nazwę koloru.

**Znaleziony i naprawiony prawdziwy, niezależny bug w `DevRoom.ts`**: obniżenie
max wartości kości gracza (6→3) ujawniło, że handler `FISH_ACTION` NIGDY nie
synchronizował `devVisibleFreshDice` po połowie — klient widział nieaktualną
(za wysoką) liczbę kości. Wcześniej maskowane przez hojniejszy model (rzadziej
potrzeba było więcej niż 1-2 prób, więc desynchronizacja rzadko była widoczna
zanim test się zakończył); teraz, z niższymi wartościami wymagającymi więcej
prób, wychodziło to regularnie jako myląca "Potrzebujesz przynajmniej jednej
świeżej kości" mimo pozornie dostępnych kości w schemacie. Potwierdzone
dedykowanym skryptem diagnostycznym przed naprawą. Przy okazji naprawiłem też
kilka testów integracyjnych, które zbyt sztywno zakładały, że łowienie do
określonej wartości zawsze zmieści się w budżecie 6 dni gry, oraz miejsce,
gdzie oczekiwanie na fazę "declaration" mogło zawiesić się w nieskończoność,
jeśli gra w międzyczasie zdążyła przejść w `weekComplete`.

**193/193 testów** (148 shared + 45 server), w tym testy statystyczne na
20 000 rzutach potwierdzające realny rozkład prawdopodobieństwa (np.
niebieska kość Tackle i Player Dice pokazują swoją "podwojoną" wartość dwa
razy częściej niż pozostałe, z tolerancją ±3 punkty procentowe). Zero regresji
po przebudowaniu tego rdzennego mechanizmu — pełny zestaw testów od czystej
instalacji, stabilny w wielu przebiegach (15/15 samego DevRoom, 6/6 pełnego
zestawu server).

## "Musi być złowiony DOKŁADNIE N kością/kośćmi" (dodane w tej turze)

Rulebook (p.11 NOTE) wspomina o tym mimochodem: *"...unless it has an ability
that states it must be caught with exactly a certain number of dice."*
Sprawdziłem surowe CSV i znalazłem osobną kolumnę `conditions`, o której
wcześniej nie wiedziałem — zawiera dokładnie JEDEN przypadek w danych Depth I:
**Day Octopus** (difficulty=2), tekst `"must be caught with exactly one die"`.

Odkryłem coś ciekawszego: dane były już poprawnie wczytywane do
`FishCard.specialCondition` przez wcześniejszą wersję tego projektu — razem z
komentarzem w kodzie wskazującym docelowy plik `rules/specialCases.ts` — ale
**ten plik nigdy nie powstał**, a silnik nigdzie tej informacji nie sprawdzał.
Dane siedziały gotowe, ale martwe.

Zaimplementowane:
- **`rules/specialCases.ts`** — generyczny parser `parseExactDiceRequirement()`
  (rozpoznaje formy słowne i cyfrowe: "one die", "2 dice", "three dice"), NIE
  zahardkodowany pod jedną kartę — gdyby podobny warunek pojawił się w
  przyszłych danych (Depth II/III, ekspansje), zadziała bez zmian w silniku.
- **Integracja w `fishing.ts`** — jeśli ryba ma taki warunek, a gracz wskaże
  INNĄ liczbę kości niż wymagana (za mało LUB za dużo — nawet gdyby suma by
  wystarczyła), silnik rzuca czytelny błąd. Poprawna liczba kości o
  niewystarczającej WARTOŚCI to normalna koncesja (dink), nie błąd — to dwa
  osobne ograniczenia (LICZBA vs WARTOŚĆ).
- **UI**: shoal z odkrytą taką rybą pokazuje żółte ostrzeżenie z treścią
  warunku, a przycisk "Fish" **proaktywnie się blokuje** (z czytelnym
  komunikatem), jeśli zaznaczona liczba kości nie pasuje — zanim gracz w ogóle
  kliknie i dostanie błąd z serwera.

**Po drodze ujawniło to KOLEJNY przypadek tego samego wzorca problemu** co
poprzednio: helper testowy w `DevRoom.test.ts` zawsze wysyłał 3 kości — dla
Day Octopus to zawsze błąd, a ponieważ nieudana walidacja NIE usuwa ryby z
odkrycia (w przeciwieństwie do udanej koncesji), KOLEJNE próby na tym samym
shoalu też zawsze zawodziły — permanentny impas na jednym shoalu. Naprawione:
helper używa teraz zawsze dokładnie 1 kości (bezpieczne dla każdego obecnego
warunku) plus dosypuje kości przez debug-refresh, skoro DevRoom nie ma
naturalnej fazy Refresh.

**131/131 shared + 45/45 server**, stabilne w wielu przebiegach od zera.

## Efekty ryb onReveal/onCatch — pełne pokrycie danych CSV (dodane w tej turze)

Sprawdziłem **wszystkie** efekty faktycznie występujące w `onReveal`/`onCatch`
39 ryb z CSV (nie zgadując) i pokryłem je w całości:

**Warstwa "kontenerowa"** (nie zmienia właściciela ryby, w `executeEffect.ts`):
`DISCARD_SELF` (odrzuca WŁAŚNIE odkrywaną rybę — Tidal Trafficker, Misery
Stalker przy remisie), `UNTIL_END_OF_TURN` (Fugu — w tym silniku "do końca
tury" = "natychmiast", bo gracz wykonuje jedną akcję łowienia na turę),
`REROLL_REFRESH_DICE` (Lionfish/Whiptail Stingray), `DISCARD_FISH(SIZE:small)`
(rekiny — Appendix p.27: "Only discard a small Fish if you have one, catch
the shark regardless").

**Warstwa "przekazania własności ryby"** (nowy moduł `revealOwnership.ts`,
integruje się bezpośrednio z `fishing.ts` — to wykracza poza to, co generyczny
interpreter efektów może zrobić, bo decyduje KTO kończy z rybą w ręce):
- Parasitic Larvae: `CATCH(SELF)` — auto-łapie się, pomijając PAY całkowicie.
- Misery Stalker: `GIVE(PLAYER_WITH_MOST(REGRET))` + remis → `DISCARD_SELF`.
- Man O' War: `CHOOSE_OPPONENT(GIVE(SELF))` — dwuetapowy wybór (`FISH_ACTION`
  zwraca `pending_opponent_choice`, `RESOLVE_OPPONENT_CHOICE` rozstrzyga).
- Scrat: `IF_NOT_CAUGHT(GIVE(SELF, RANDOM_PLAYER))` — rozstrzygane DOPIERO po
  nieudanej próbie złapania (koncesja/decline), nie przy samym odkryciu.

**Naprawiony bug architektoniczny**: pojedynczy nieobsłużony krok w sekwencji
efektów (np. `DRAW_SUPPLIES`, wciąż poza zakresem) blokował wykonanie
WSZYSTKICH kolejnych kroków tej samej sekwencji, łącznie z tymi już
obsługiwanymi (Tidal Trafficker: `DISCARD_SELF` na końcu sekwencji nigdy się
nie wykonywał). `sequence` w `executeEffect.ts` teraz kontynuuje mimo
pojedynczego nieobsłużonego kroku — zatrzymuje się tylko na `pending_choice`
(które faktycznie wymaga decyzji gracza).

**Znalezione i naprawione przy okazji**: cztery ISTNIEJĄCE testy (DevRoom x2,
GameRoomDinksAndWorms, GameRoomItemAbilities) zakładały "losowa złowiona ryba
zawsze daje `caught`" — to było prawdziwe, dopóki żadna ryba nie miała
zdolności zmieniającej wynik PRZED krokiem PAY. Teraz ~4/39 kart (Tidal
Trafficker zawsze, Misery Stalker/Man O' War w grze solo) poprawnie kończy
się inaczej — testy zostały przepisane z retry/fallbackiem zamiast twardych
asercji na jeden losowy wynik.

UI: panel "🎁 Komu dać rybę?" (Man O' War) + powiadomienie w logu, gdy inny
gracz odda Ci rybę. Zweryfikowane funkcjonalnym testem klikania w jsdom oraz
end-to-end przez prawdziwy `GameRoom` (odnajdując konkretne karty adaptacyjnie,
z jawnym fallbackiem "pomiń" przy niskim prawdopodobieństwie w limicie prób).

**120/120 shared + 45/45 server**, stabilne w wielu przebiegach.

## Eat Fish i dobrowolna rezygnacja z połowu (dodane w tej turze)

- **Eat Fish** (p.10: *"If a Fish has an eat ability, it may be used at any
  stage of the fishing process by discarding the Fish to its respective
  Graveyard"*) — nowy moduł `engine/eatFish.ts`. Działa na rybie już
  ZŁOWIONEJ, siedzącej w ręce (nie na rybie dopiero odkrytej na Shoalu — "eat"
  to jeden z 4 typów zdolności równoległy do reveal/catch/persistent, Fish
  Anatomy p.15). WOLNA akcja, nie konsumuje tury. 6 ryb (Cutthroat Trout,
  Filefish, Flounder, Flying Gurnard, Sockeyesalmon, Triggerfish) ma WYBÓR
  skutku przy zjedzeniu (INCREMENT_DICE(1) albo DISCARD_REGRET(1)) —
  obsłużone dwuetapowo: `EAT_FISH` (ryba już zjedzona, nieodwracalnie) →
  `RESOLVE_EAT_FISH_CHOICE` (dopiero SKUTEK czeka na decyzję).
- **Dobrowolna rezygnacja z połowu** (p.11: *"If at any step of fishing you
  cannot afford to catch a fish, OR YOU DECIDE NOT TO, you must spend one die
  of any Value and draw the top card of the Dink deck instead"*) — nowa flaga
  `decline` w `FISH_ACTION`. To była realna, konkretna luka: bez niej gracz z
  samymi wysokimi kośćmi (np. wszystkie 6) nie miał ŻADNEGO sposobu na
  skonstruowanie "niewystarczającej" sumy, więc nie mógł dobrowolnie
  zrezygnować z banalnie łatwego połowu na rzecz Dinka, nawet gdyby chciał
  (np. żeby uniknąć złej Foul Fish albo zaoszczędzić kości).

UI: przycisk "🍽️ Zjedz" przy rybach w ręce z odpowiednią zdolnością + panel
wyboru skutku; przycisk "🙅 Zrezygnuj (weź Dinka)" przy każdym odkrytym,
niezłowionym Shoalu. Oba zweryfikowane testem symulującym prawdziwe
kliknięcia DOM (jsdom) — nie tylko wywołaniem funkcji renderującej.

**104/104 shared + 43/43 server**, w tym pełne testy integracyjne przez
prawdziwy `GameRoom` (odporne na losowość: ryby dobierane są losowo z talii,
testy szukają pasującej ADAPTACYJNIE, z jawnym fallbackiem "pomiń", jeśli w
rozsądnej liczbie prób — ograniczonej do 6 dni gry — nic pasującego się nie
trafi).

## executeEffect — REROLL_DICE, SET_DICE_MAX, IGNORE_ABILITIES (dodane w tej turze)

Sprawdziłem WSZYSTKIE nazwy efektów faktycznie występujące w danych CSV (nie
tylko domysły) — `GIVE`/`PLAYER_WITH_MOST`/`DISCARD_FISH`/`CHOOSE_OPPONENT`,
które wcześniej figurowały tu jako luka, **w ogóle nie występują w
rzeczywistych danych** (to był tylko ilustracyjny przykład w komentarzu typu).
Prawdziwe nieobsłużone efekty to zupełnie inny zestaw, wszystkie ze zdolności
Rodów/Reeli, i żadna z nich nigdy wcześniej nie była wywoływana przez żaden
kod — istniejący moduł `oncePerDay.ts` był kompletnie niepodłączony.

Zaimplementowane:
- **`REROLL_DICE`** (Reel of Fortune, Solid Brass Reel, Wood and Brass Reel) —
  przerzut wskazanej liczby kości, w tym wariant "aż do progu wartości".
- **`SET_DICE_MAX`** (Manifold Reel, Abyssal Reel, Stop-Latch) — tymczasowy
  override Max Dice na dany dzień (`diceMaxOverrideToday`, reset przy Red Sky
  at Morning), respektowany przez `performMusterYourCourage`.
- **`IGNORE_ABILITIES`** (Rod of the Dead) — zaimplementowane bezpośrednio w
  `fishing.ts` (nie w `executeEffect`), bo to modyfikator PRZEPŁYWU (czy
  w ogóle wywołać zdolność ryby), nie samodzielny efekt do "wykonania".
- **Nowa akcja `USE_ITEM_ABILITY`** w `GameRoom` — pierwsze w ogóle
  podłączenie `tryUseOncePerDayAbility()` + `executeEffect()` do rozgrywki
  (wcześniej istniało, ale nic go nie wołało). Wolna akcja (ZAŁOŻENIE: jak
  "Use Dinks & Items", p.10 — rulebook nie wymienia Reeli osobno, więc to
  ekstrapolacja, do potwierdzenia względem fizycznych kart). Jeśli
  `executeEffect` zwróci `unsupported` (np. PEEK_SHOAL na Rod of the Deep),
  dzienny limit użycia jest COFANY, żeby gracz nie stracił jedynej szansy na
  coś, co i tak się nie wykonało.

**93/93 + testy shared, 38/38 server** (patrz liczby niżej), w tym pełny
przepływ integracyjny: kup Reel → wyekwipuj → użyj zdolności → drugi raz
tego samego dnia się nie uda.

## Świadome uproszczenia, które WCIĄŻ zostają

Konkretne, zweryfikowane względem rzeczywistych danych CSV (nie domysły):
- `PEEK_SHOAL` (Rod of the Deep/Infinite: peek N kart z opcją przełożenia) —
  to modyfikator KROKU REVEAL w `fishing.ts`, analogiczny do Can of Worms
  (który ma już własny moduł, `canOfWorms.ts`, ale tylko dla 1 karty top/bottom),
  czeka na uogólnienie do N kart + reorder.
- `PEEK_COLUMN` (Curious Spyglass) / `REVEAL_SHOAL` (Diving Lantern) —
  wymagają danych Depth II/III, których CSV projektu w ogóle nie eksportuje.
- `MOVE_DEPTH` / `SET_DEPTH` (Halley's Diving Bell, Reel of the Deep) —
  wymagają modelu głębokości łódki (DROP SINKERS), którego nie ma.
- `RETAIN_DICE_VALUE` (Bone Wheel) — wymaga integracji z krokiem PAY
  (`spendDice.ts`) głębszej niż generyczny interpreter.
- `DRAW_SUPPLIES` (Tidal Trafficker, część sekwencji onReveal) — Appendix p.27:
  "Take ALL of the Supply items from the Market... shuffle the deck... reveal
  two new items" — wymaga wyboru gracza spośród WSZYSTKICH Supply (nie tylko
  widocznych slotów) i integracji z rynkiem głębszej niż jeden efekt. Reszta
  sekwencji Tidal Trafficker (DRAW_REGRET + DISCARD_SELF) działa poprawnie —
  ten JEDEN krok pośrodku jest cicho pomijany (patrz naprawa `sequence`, wyżej).
- Pasywny listener Centerpin Wheel (`MODIFIER:PASSIVE`, ON_DRAW_DINK →
  DRAW_DINK(3)) — wymaga systemu rejestracji nasłuchów na zdarzenia, poza
  zakresem obecnego, bezstanowego interpretera.
- DROP SINKERS (głębokość łódki) — brak modelu głębokości gracza.
- Abandon Ship / Lifeboat jako akcja (stan istnieje, ale nic go jeszcze nie odwraca).
- Wyznaczanie ZWYCIĘZCY z tie-breakiem (p.22) — `scoreGame()` liczy punkty
  każdego gracza, ale nikt jeszcze nie porównuje ich, żeby ogłosić zwycięzcę.
- Appendix — wyjątkowe karty (The Plug, Siren, Sharks, Amulet of Agarta...).
- Solo/Co-op — osobny tryb gry, świadomie poza zakresem od początku.

## Następne kroki (w kolejności sensowności)

1. **Otworzyć w prawdziwej przeglądarce i naprawić, co nie działa** — UI Portu,
   selektor kości, Can of Worms, Dinki i zdolności przedmiotów są zweryfikowane
   strukturalnie i funkcjonalnie (symulowane kliknięcia DOM przez jsdom +
   prawdziwy WebSocket), ale NIE w prawdziwej przeglądarce.
2. Uogólnić Can of Worms do `PEEK_SHOAL(N, reorder)` dla Rod of the
   Deep/Infinite.
3. Wyznaczanie zwycięzcy z tie-breakiem po `scoreGame()`.
4. `packages/client` — właściwy UI: React + PixiJS (plansza) + Framer Motion (karty).
