# @deep-regrets/shared — model danych Fish / Item / Dink

Pakiet współdzielony między `server` (Colyseus + XState) a `client` (React), zgodnie
z architekturą monorepo omówioną wcześniej. Zawiera:

- **typy domenowe** kart (`FishCard`, `ItemCard`, `DinkCard`),
- **parser mini-DSL-a** zdolności kart (kolumny `trigger_on_*` / `skill_effect_on_discard`
  w CSV) na drzewo `EffectNode`, które silnik reguł wykonuje bez parsowania stringów
  w runtime gry,
- **loadery CSV → JSON**, przetestowane na prawdziwych plikach z projektu
  (`Deep_Regrets__Fish.csv`, `Deep_Regrets__Items.csv`, `Deep_Regrets__Dinks.csv`).

## Wynik na prawdziwych danych projektu

```
npm run build:data
```

→ **39 ryb, 42 przedmioty, 25 dinków**, **0 nierozpoznanych efektów** (100% pokrycia
gramatyki DSL na dostarczonym zbiorze, łącznie z naprawą znanej literówki w
`Deep_Regrets__Dinks.csv` — nadmiarowy `)` na końcu kilku wierszy, np. `ADD_SHOP_COST(-2))`).

## Struktura

```
src/
  types/
    common.ts    — Depth, FishSize, FishType, ItemCategory
    effects.ts   — AST: EffectCall, EffectSequence, EffectChoice, EffectCoinflip,
                   EffectTriggerBinding, UnparsedEffect
    fish.ts      — FishCard + FishCsvRow
    item.ts      — ItemCard + ItemCsvRow
    dink.ts      — DinkCard + DinkCsvRow
  parser/
    tokenizer.ts       — tokenizacja stringów DSL
    effectParser.ts    — recursive-descent parser -> EffectNode
    __tests__/          — 18 testów jednostkowych (parser: 10, item abilities: 8; node:test)
  data/
    loaders.ts     — CSV -> typowane karty (Papaparse + parser efektów)
    fish.json, items.json, dinks.json   — wygenerowane z prawdziwych CSV
  rules/
    iconMap.ts     — mapowanie nazw efektów -> ikony z karty referencyjnej
scripts/
  build-data.ts    — czyta /mnt/project/*.csv, parsuje, raportuje, zapisuje JSON
```

## Gramatyka DSL (rozpoznawane wzorce)

Na podstawie realnych danych z CSV parser obsługuje:

| Wzorzec | Przykład z danych | AST |
|---|---|---|
| Proste wywołanie | `DRAW_REGRET(1)` | `EffectCall` |
| Wywołanie bez argumentów | `DISCARD_SELF` | `EffectCall` z `args: []` |
| Sekwencja (`\|`) | `INCREMENT_DICE(1) \| DISCARD_REGRET(2, RANDOM)` | `EffectSequence` |
| Wybór gracza | `CHOOSE(A OR B)`, `CHOOSE_ONE(A OR B)` | `EffectChoice` |
| Rzut Fishcoinem | `COINFLIP(HEADS:X \| TAILS:Y)` | `EffectCoinflip` |
| Warunek | `COND:SIZE=small`, `REQ:LOCATION=port` | `EffectArg{kind:'condition'}` |
| Podwójna grupa nawiasów | `ALL_PLAYERS(COND:...)(DISCARD_REGRET(1))` | argumenty z obu grup połączone |
| Nazwa złożona | `MODIFIER:PASSIVE(...)` | `name: 'MODIFIER:PASSIVE'` |
| Wiązanie triggera | `TRIGGER:X -> DRAW_REGRET(1)` | `EffectTriggerBinding` |
| Identyfikator jako argument | `RANDOM`, `SELF`, `MOUNTED_FISH` | `EffectArg{kind:'ident'}` |
| Zagnieżdżone wywołanie jako argument | `GIVE(SELF, PLAYER_WITH_MOST(REGRET))` | `EffectArg{kind:'effect'}` |

Cokolwiek nie pasuje do gramatyki, **nie wywala parsera** — trafia jako `UnparsedEffect
{ raw, reason }`, żeby żadna karta nigdy nie "zniknęła" po cichu; loader zbiera to jako
`warnings[]` do przeglądu.

## Opisowe zdolności Rod/Reel — jak to zaimplementowano

Kolumna "Column 4" w `Items.csv` (zdolności Rodów/Reeli, np. *"once per day, you may
reroll up to two of your fresh dice"*) jest wolnym tekstem, nie DSL-em. Zamiast pisać
osobną, bespoke funkcję dla każdej z 19 kart, opisy zostały **ręcznie przepisane na
ten sam DSL co Fish/Dink** (`src/data/itemDescriptionDsl.ts`) i przepuszczone przez
ten sam parser (`parsedDescription: EffectNode` na `ItemCard`). Dzięki temu silnik
potrzebuje tylko garstki **generycznych** funkcji wykonujących, a nie 19 bespoke:

- `rules/difficultyModifiers.ts` — interpretuje `ALL_FISH` / `FAIR_FISH` / `FOUL_FISH`
  / `SMALL_FISH` / `MIDDLING_FISH` / `LARGE_FISH` / `FIRST_CATCH_OF_DAY` opakowujące
  `ADD_DIFFICULTY(X)` — obsługuje 8 kart (Rody) jedną funkcją.
- `rules/oncePerDay.ts` — interpretuje `ONCE_PER_DAY(...)`, z opcjonalnym guardem
  `REQ:LOCATION=...` — obsługuje 9 kart (Reele) jedną funkcją.
- Oba przetestowane na **prawdziwych, sparsowanych kartach** z projektu (nie na
  mockach) w `src/rules/__tests__/itemAbilities.test.ts`, 18/18 zielone.

**Wynik: 23 z 24 opisowych kart (19 Rod/Reel + 4 Supply) w 100% wykonywalne przez
generyczny DSL.** Jedyny wyjątek to **Cloche** (i008) — własny slot montażowy
rozstrzygany dopiero w scoringu końcowym, zbyt specyficzny na DSL — zaimplementowany
jako pojedyncza, w pełni typowana funkcja w `rules/itemBespokeHandlers.ts`.
Nie ma ani jednej karty, której nie dałoby się zaimplementować — różnica jest tylko
w tym, czy przez generyczny interpreter, czy przez dedykowaną funkcję.

## Silnik reguł (engine/) — fishing, selling, mounting, scoring

Czyste funkcje TS (bez zależności od Colyseus/sieci — testowalne w izolacji,
zgodnie z wcześniej ustaloną architekturą "server/engine"):

- **`engine/executeEffect.ts`** — generyczny interpreter `EffectNode`, wspólny dla
  Fish/Item/Dink. Obsługuje: `DRAW_REGRET`, `DISCARD_REGRET` (z wariantem `RANDOM`),
  `INCREMENT_DICE`, `REFRESH_DICE`, `ADD_DIFFICULTY`, `ALL_PLAYERS`/`ALL_OTHER_PLAYERS`,
  `sequence`, `guard`, `coinflip` (przez wstrzykiwalny RNG), `choice` (zwraca
  `pending_choice` zamiast zgadywać za gracza). Efekty spoza tej listy (np. `GIVE`,
  `PLAYER_WITH_MOST`, `DISCARD_FISH`) **jawnie** zwracają `{status:'unsupported', name}`
  zamiast udawać wykonanie — silnik nigdy nie kłamie, że coś zrobił.
- **`engine/fishing.ts`** — `performFishingAction()`: 5 kroków z p.10-11 (REVEAL →
  TRIGGER → ~~DROP SINKERS~~ → PAY → CATCH). Krok 3 świadomie pominięty — wymaga
  pełnego stanu planszy, dokumentacja w komentarzu funkcji.
- **`engine/selling.ts`** — `sellFish()` / `applyMadnessValue()`: wartość ryby
  modyfikowana Madnessem (p.16, p.20-21), Foul Fish sygnalizuje wymóg dociągnięcia
  Regret.
- **`engine/mounting.ts`** — `mountFish()` (standardowe sloty x2/x3) oraz
  **`mountFishOnCloche()` / `resolveClocheAtGameEnd()`** (patrz niżej).
- **`engine/scoring.ts`** — `scoreGame()`: pełny scoring p.22, kara za najwyższy
  Regret Value (najtańsza mounted fish przy 2 graczach / najdroższa przy 3+),
  zintegrowana z Cloche.

Wszystko przetestowane end-to-end na **prawdziwych kartach z projektu**
(`src/engine/__tests__/engine.test.ts`, 17 testów) — np. Narwhal Rod realnie
obniża próg złapania Striped Marlina, Foul Fish realnie wymusza dociągnięcie
Regret przy sprzedaży, kara za najwyższy Regret Value realnie zdejmuje właściwą
rybę (najdroższą przy 3 graczach, najtańszą przy 2).

### Cloche — pełna implementacja

Cloche (i008) to jedyna karta w całym zbiorze bez generycznego DSL (patrz sekcja
wyżej). Zaimplementowana jako 3 funkcje w `engine/mounting.ts`:

```typescript
mountFishOnCloche(player, fishId)       // montaż: tylko small fish, tylko raz, nieodwracalne
resolveClocheAtGameEnd(fish, hasHighestRegretValue, valueAfterMadness)
  // -> { discarded: true, finalValue: 0 }                    gdy gracz ma najwyższy Regret Value
  // -> { discarded: false, finalValue: valueAfterMadness*2 }  w przeciwnym razie
```

`scoreGame()` wywołuje `resolveClocheAtGameEnd()` dla każdego gracza posiadającego
Cloche z zamontowaną rybą, **niezależnie** od standardowej kary za mounted fish —
to znaczy gracz z najwyższym Regret Value traci ZARÓWNO swoją najwartościowszą
zwykłą zamontowaną rybę, JAK I zawartość Cloche (dwie osobne klauzule na dwóch
osobnych kartach). To założenie interpretacyjne jest jawnie opisane w kodzie —
tekst karty nie precyzuje tej interakcji, więc warto potwierdzić względem
fizycznego errata/FAQ, jeśli istnieje.

## Znane ograniczenia modelu (do uzupełnienia w kolejnych krokach)

1. **`ItemCard.cost`** — CSV nie eksportuje ceny w Fishcoinach (widoczna tylko na
   grafice karty). Pole zostawione jako opcjonalne do czasu uzupełnienia z
   `Deep_Regrets__reference.pdf` lub ręcznego wpisania wg rulebooka (p.16-17).
2. **`FishCard.specialCondition`** — kolumna `conditions` (np. *"must be caught with
   exactly one die"*) zostaje jako wolny tekst, nie AST — zbyt naturalno-językowa,
   by kodować ją w DSL. Silnik reguł powinien mieć osobny rejestr `specialCases.ts`
   mapujący `id` karty na funkcję (por. Appendix rulebooka, p.27: *The Plug*, *Siren*,
   *All Sharks*, *Amulet of Agarta* itd. — to wszystko wyjątki spoza ogólnego wzorca).
3. ~~`ItemCard.description` jest wolnym tekstem niewykonywanym przez silnik~~ —
   **NIEAKTUALNE**, patrz sekcja "Opisowe zdolności Rod/Reel" niżej: 23 z 24 kart
   zostały jednak sprowadzone do tego samego DSL i są w pełni wykonywalne.
4. **Liczba slotów montażowych i ich mnożniki** (`engine/mounting.ts`,
   `DEFAULT_MOUNT_SLOTS`) — CSV tego nie zawiera (widoczne tylko na fizycznej
   planszy Anglera). Z przykładu scoringu w rulebooku wywnioskowano x2 i x3,
   przyjęto 2 sloty jako wartość domyślną — do potwierdzenia.
5. **Rozkład oczek na fizycznych kościach** (`engine/dice.ts`) — Player Dice
   i Tackle Dice (zielone/niebieskie/pomarańczowe) mają różne, niewyeksportowane
   do CSV rozkłady wartości. Model uproszczony do `1..maxValue`.
6. **Floor(0) przy sprzedaży/scoringu** (`engine/selling.ts`) — rulebook nie
   precyzuje explicite, czy wartość ryby po modyfikatorze Madness może być
   ujemna. Przyjęto floor na 0 jako założenie mechanicznie sensowne.
7. **`executeEffect()` nie obsługuje jeszcze** wywołań: `GIVE`, `PLAYER_WITH_MOST`,
   `DISCARD_FISH`, `PEEK_FISH`, `CATCH`, `CHOOSE_OPPONENT`, `DISPLAY_FACE_UP` i kilku
   innych rzadziej występujących w danych — zwraca `{status:'unsupported'}` zamiast
   fałszywie sygnalizować sukces. Lista kandydatów do rozbudowy w kolejnym kroku.
8. **DROP SINKERS** (krok 3 fishing action, ruch łódki między głębokościami) —
   pominięty w `performFishingAction()`, wymaga pełnego stanu planszy.
9. **Interakcja Cloche z ogólną karą za Regret Value** — założenie interpretacyjne,
   patrz sekcja "Cloche — pełna implementacja" wyżej.

## Użycie

```typescript
import { loadFishFromCsv, parseEffectString } from '@deep-regrets/shared';

const { cards, warnings } = loadFishFromCsv(csvText);
const mermaid = cards.find(f => f.name === 'Coelacanth');
// mermaid.abilities.onEaten -> EffectNode gotowy do wykonania przez silnik reguł
```
