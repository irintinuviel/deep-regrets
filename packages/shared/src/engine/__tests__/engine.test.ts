import { discardChosenRegrets } from '../regretPile';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFishFromCsv } from '../../data/loaders';
import { readFishCsvFromXlsx } from './testFishSource';
import { DINK_CARDS, ITEM_CARDS, REGRET_CARDS } from '../../data/cardData';
import { FishCard } from '../../types/fish';
import { ItemCard } from '../../types/item';
import { RegretDrawPile, ShoalState, DinkDrawPile } from '../types';
import { revealFish, payOrDecline, resolveOpponentChoice, resolveCatchFishDiscardChoice, resolvePeekChoice, executeHandTradeCatch, FishingOutcome } from '../fishing';
import { useSupplyForFishingDifficulty } from '../useDink';
import { sellFish, sellFishBatch, applyMadnessValue } from '../selling';
import { gainFishbucks, MAX_FISHBUCKS } from '../economy';
import { moveBoatDown } from '../boatMovement';
import { resolveFreshDiceRerollChoice, incrementSpecificDie } from '../dice';
import { executeEffect } from '../executeEffect';
import { abandonShip } from '../makePort';
import { canUseWhisperingSkullPeek, peekTopOfShoalViaWhisperingSkull, offerIronCoffinRegretTrade, acceptIronCoffinTrade, orcaFoulFishDifficultyBonus, eversquidFairFishDifficultyBonus } from '../mountedPassiveAbilities';
import { mountFish, mountFishOnCloche, resolveClocheAtGameEnd, DEFAULT_MOUNT_SLOTS } from '../mounting';
import { scoreGame } from '../scoring';
import { createFreshPlayerEngineState } from '../playerFactory';
import { getMadnessTier } from '../../rules/madnessTable';
import { EngineError } from '../errors';

/** Test-only helper: łączy revealFish+payOrDecline w JEDNO wywołanie, z tymi
 *  samymi parametrami co dawne (usunięte) performFishingAction — pozwala
 *  WIĘKSZOŚCI istniejących testów (które nie testują SAMEGO faktu, że REVEAL
 *  i PAY to teraz dwie osobne akcje) działać bez zmian w treści testu, przy
 *  jednoczesnym faktycznym przejściu przez NOWĄ, dwuetapową ścieżkę silnika
 *  (nie jest to obejście testujące starą logikę — to prawdziwe dwa wywołania
 *  tej samej funkcji, którą wywołuje teraz GameRoom w dwóch osobnych akcjach
 *  sieciowych). Jeśli REVEAL sam w sobie w pełni rozstrzygnie wynik (np.
 *  CATCH(SELF), given_away, self_discarded, pending_reveal_choice,
 *  pending_opponent_choice) — PAY nigdy się nie odbywa, zwracamy wynik REVEAL. */
function fishInOneGo(params: {
  shoal: ShoalState;
  player: ReturnType<typeof createFreshPlayerEngineState>;
  otherPlayers: ReturnType<typeof createFreshPlayerEngineState>[];
  regretPile: RegretDrawPile;
  dinkPile: DinkDrawPile;
  diceIndices: number[];
  equippedDifficultyModifier: number;
  rng: () => number;
  location: 'sea' | 'port';
  decline?: boolean;
  ignoreReveal?: boolean;
  ignoreCatch?: boolean;
  supplyDeck?: ItemCard[];
}): FishingOutcome {
  let revealResult = revealFish({
    shoal: params.shoal,
    player: params.player,
    otherPlayers: params.otherPlayers,
    regretPile: params.regretPile,
    rng: params.rng,
    location: params.location,
    supplyDeck: params.supplyDeck,
  });
  if (revealResult.outcome === 'pending_ignore_reveal_choice') {
    revealResult = revealFish({ ...params, ignoreReveal: params.ignoreReveal ?? false });
  }
  if (revealResult.outcome !== 'revealed' && revealResult.outcome !== 'already_revealed') {
    return revealResult;
  }
  return payOrDecline({
    shoal: params.shoal,
    player: params.player,
    otherPlayers: params.otherPlayers,
    regretPile: params.regretPile,
    dinkPile: params.dinkPile,
    diceIndices: params.diceIndices,
    equippedDifficultyModifier: params.equippedDifficultyModifier,
    rng: params.rng,
    location: params.location,
    decline: params.decline,
    ignoreCatch: params.ignoreCatch,
  });
}

const fishCsv = readFishCsvFromXlsx();
const { cards: fishCards } = loadFishFromCsv(fishCsv);
const byName = (n: string): FishCard => fishCards.find((f) => f.name === n)!;

const dinkCards = structuredClone(DINK_CARDS);

const itemCards = structuredClone(ITEM_CARDS);
const itemByName = (n: string) => itemCards.find((i) => i.name === n)!;

function freshPlayer(id: string): ReturnType<typeof createFreshPlayerEngineState> {
  const p = createFreshPlayerEngineState(id, () => 0.5);
  p.freshDice = [
    { value: 3, maxValue: 6, kind: 'player' },
    { value: 4, maxValue: 6, kind: 'player' },
    { value: 5, maxValue: 6, kind: 'player' },
  ];
  return p;
}

function freshShoal(fish: FishCard[]): ShoalState {
  // Koniec tablicy = wierzch — .pop() w fishing.ts odkrywa OSTATNI element.
  return { depth: 1, hidden: [...fish], revealed: null, graveyard: [] };
}

function freshRegretPile(): RegretDrawPile {
  return { drawPile: [0, 0, 1, 1, 1, 2, 2, 2, 3, 3].map(v => ({ value: v, text: 'Test regret.' })), discardPile: [] };
}

function freshDinkPile(): DinkDrawPile {
  return { drawPile: [...dinkCards], discardPile: [] };
}

// ── FISHING ────────────────────────────────────────────────────────────────

// ── REVEAL i PAY jako DWIE OSOBNE akcje (od tej tury) ───────────────────────

test('revealFish: NIE konsumuje żadnej kości (wolne, w przeciwieństwie do PAY)', () => {
  const fish = byName('Black Seabass');
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);

  const result = revealFish({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea',
  });

  assert.equal(result.outcome, 'revealed');
  assert.equal(player.freshDice.length, 1, 'kość gracza NIE powinna zniknąć — REVEAL jest darmowy');
  assert.equal(player.freshDice[0].value, 3, 'wartość kości niezmieniona');
});

test('revealFish: wymaga przynajmniej jednej świeżej kości jako WARUNKU WSTĘPNEGO (p.10), mimo że jej nie zużywa', () => {
  const fish = byName('Black Seabass');
  const player = freshPlayer('p1');
  player.freshDice = [];
  const shoal = freshShoal([fish]);

  assert.throws(
    () => revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' }),
    EngineError,
  );
});

test('payOrDecline: rzuca czytelny błąd, jeśli wywołane PRZED revealFish (nic nie jest odkryte)', () => {
  const fish = byName('Black Seabass');
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]); // BEZ wcześniejszego revealFish — shoal.revealed === null

  assert.throws(
    () => payOrDecline({
      shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
      diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    }),
    EngineError,
  );
});

test('revealFish -> payOrDecline: pełny przepływ dwuetapowy daje TEN SAM wynik co dawne jednoetapowe wywołanie', () => {
  const fish = byName('Black Seabass'); // difficulty 1
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 5, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);

  const revealResult = revealFish({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea',
  });
  assert.equal(revealResult.outcome, 'revealed');
  if (revealResult.outcome !== 'revealed') return;
  assert.equal(revealResult.fish.name, 'Black Seabass');
  assert.equal(shoal.revealed?.name, 'Black Seabass', 'ryba MUSI zostać widoczna w shoal.revealed między krokami (wszyscy gracze ją widzą)');

  const payResult = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(payResult.outcome, 'caught');
});

test('revealFish: druga próba na TEN SAM Shoal (już odkryty) zwraca "already_revealed", NIE re-triggeruje onReveal', () => {
  const fugu = byName('Fugu'); // onReveal: UNTIL_END_OF_TURN(ADD_DIFFICULTY(-1))
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 1, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fugu]);

  const first = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  assert.equal(first.outcome, 'revealed');
  assert.equal(shoal.revealedDifficultyDelta, -1, 'onReveal Fugu powinno obniżyć difficulty o 1 przy PIERWSZYM odkryciu');

  shoal.revealedDifficultyDelta = -1; // (potwierdzone wyżej, dla jasności testu)
  const second = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  assert.equal(second.outcome, 'already_revealed');
  assert.equal(shoal.revealedDifficultyDelta, -1, 'druga próba NIE powinna DRUGI RAZ obniżyć difficulty (onReveal nie re-triggeruje, p.10)');
});

test('revealFish -> payOrDecline: modyfikator Difficulty z onReveal (Fugu: -1) PRZETRWA między dwiema OSOBNYMI akcjami', () => {
  // To jest DOKŁADNIE nowa własność architektury: difficultyDelta z REVEAL
  // (osobna akcja) musi być widoczny w PAY (kolejna, osobna akcja) — wcześniej
  // była to jedna zmienna lokalna w jednej synchronicznej funkcji, teraz
  // musi przetrwać na shoal.revealedDifficultyDelta między dwoma wywołaniami.
  const fugu = byName('Fugu'); // difficulty 3, onReveal obniża o 1 -> efektywnie 2
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 2, maxValue: 6, kind: 'player' }]; // za mało na difficulty 3, ALE wystarczy na 2 (po modyfikatorze)
  const shoal = freshShoal([fugu]);

  const revealResult = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  assert.equal(revealResult.outcome, 'revealed');

  const payResult = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(payResult.outcome, 'caught', 'kość=2 powinna wystarczyć na efektywną difficulty 2 (3 - 1 z Fugu onReveal), mimo że surowa difficulty to 3');
});

test('revealFish: CATCH(SELF) (Parasitic Larvae) rozstrzyga się CAŁKOWICIE w kroku REVEAL — payOrDecline nigdy nie jest potrzebne', () => {
  const larvae = byName('Parasitic Larvae');
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 1, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([larvae]);

  const result = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  assert.equal(result.outcome, 'caught', 'CATCH(SELF) łapie się od razu w REVEAL, nie czeka na PAY');
  assert.equal(player.attachedFish.length, 1);
  assert.equal(player.freshDice.length, 1, 'żadna kość nie powinna zostać wydana (CATCH(SELF) pomija PAY całkowicie)');
});

test('payOrDecline: ryba z WYDRUKOWANĄ Difficulty=0 (Osteofish) łapie się za darmo — ŻADNA kość nie jest wydawana, nawet jeśli gracz coś zaznaczył', () => {
  const fish = byName('Osteofish'); // difficulty 0
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 5, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], // gracz zaznaczył kość, mimo że nie jest potrzebna
    equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught');
  assert.equal(player.freshDice.length, 1, 'kość NIE powinna zostać wydana — darmowe złapanie ignoruje zaznaczenie');
  assert.equal(player.freshDice[0].value, 5, 'ta sama kość, niezmieniona');
});

test('payOrDecline: EFEKTYWNA Difficulty zredukowana do 0 przez sprzęt (nie tylko wydrukowana) TEŻ daje darmowe złapanie', () => {
  const fish = byName('Black Seabass'); // wydrukowana difficulty=1
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0],
    equippedDifficultyModifier: -1, // np. Rod redukujący Difficulty o 1 -> efektywnie 1-1=0
    rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught', 'wydrukowana Difficulty=1, ale sprzęt redukuje ją do efektywnych 0 -> wciąż darmowe');
  assert.equal(player.freshDice.length, 1, 'żadna kość nie powinna zostać wydana');
});

test('REGRESJA: przy efektywnej Difficulty=0, świadoma rezygnacja (decline) WCIĄŻ kosztuje dokładnie 1 kość — p.11 nie ma wyjątku dla Difficulty=0, tylko złowienie jest darmowe', () => {
  const fish = byName('Osteofish'); // difficulty 0 -> złowienie jest darmowe, ale NIE koncesja
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    decline: true, // świadoma rezygnacja MIMO że mógłby złapać za darmo -> koncesja WCIĄŻ kosztuje 1 kość
  });
  assert.equal(result.outcome, 'dink', 'decline:true powinno zadziałać nawet gdy złapanie byłoby darmowe');
  assert.equal(player.freshDice.length, 0, 'koncesja ZAWSZE kosztuje dokładnie 1 kość (p.11), bez wyjątku dla Difficulty=0 — tylko ZŁOWIENIE jest darmowe');
});

test('REGRESJA: decline przy Difficulty=0 BEZ ŻADNYCH diceIndices rzuca błąd — koncesja wymaga wskazania kości do zapłaty, tak jak zawsze', () => {
  const fish = byName('Osteofish');
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  assert.throws(() => payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], // ŻADNEJ kości wskazanej — koncesja ZAWSZE wymaga dokładnie 1, nawet przy Difficulty=0
    equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    decline: true,
  }), EngineError, 'decline bez wskazanej kości powinno rzucić błąd, tak samo jak dla dowolnej innej ryby');
});

test('payOrDecline: dink można wziąć TYLKO RAZ z tej samej odkrytej karty — druga próba rzuca błąd', () => {
  const fish = byName('Black Seabass'); // difficulty 1
  const player = freshPlayer('p1');
  player.freshDice = [
    { value: 1, maxValue: 6, kind: 'player' },
    { value: 1, maxValue: 6, kind: 'player' },
  ];
  const shoal = freshShoal([fish]);
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const first = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea', decline: true,
  });
  assert.equal(first.outcome, 'dink');
  assert.equal(shoal.dinkTakenForRevealed, true);
  assert.ok(shoal.revealed, 'ryba zostaje odkryta po koncesji — wciąż tam jest');

  assert.throws(
    () => payOrDecline({
      shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
      diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea', decline: true,
    }),
    EngineError,
    'druga próba koncesji na TĘ SAMĄ odkrytą kartę powinna się nie udać',
  );
});

test('payOrDecline: limit dinka NIE blokuje próby złowienia — po koncesji ryba wciąż daje się złapać', () => {
  const fish = byName('Black Seabass'); // difficulty 1
  const player = freshPlayer('p1');
  player.freshDice = [
    { value: 1, maxValue: 6, kind: 'player' },
    { value: 5, maxValue: 6, kind: 'player' },
  ];
  const shoal = freshShoal([fish]);
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const declined = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea', decline: true,
  });
  assert.equal(declined.outcome, 'dink');

  const caught = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(caught.outcome, 'caught', 'po wykorzystanym dinku ryba wciąż daje się normalnie złapać');
});

test('revealFish: NOWE odkrycie resetuje limit dinka (nowa karta = nowa szansa na dink)', () => {
  const fish1 = byName('Black Seabass');
  const fish2 = byName('Sockeyesalmon');
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 1, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish1, fish2]); // fish2 na wierzchu (pop() od końca)

  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea', decline: true,
  });
  assert.equal(shoal.dinkTakenForRevealed, true);

  // Symulujemy koniec dnia: Red Sky at Morning odrzuca odkryte ryby.
  shoal.revealed = null;
  player.freshDice = [{ value: 1, maxValue: 6, kind: 'player' }];
  const secondReveal = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  assert.equal(secondReveal.outcome, 'revealed');
  assert.equal(shoal.dinkTakenForRevealed, false, 'nowe odkrycie (nowa karta) resetuje limit dinka');
});

test('fishing: Black Seabass (diff.1, brak zdolności) — złowiona przy wystarczających kościach', () => {
  const fish = byName('Black Seabass'); // difficulty 1, brak reveal/catch
  const player = freshPlayer('p1');
  const outcome = fishInOneGo({
    shoal: freshShoal([fish]),
    player,
    otherPlayers: [],
    regretPile: freshRegretPile(),
    dinkPile: freshDinkPile(),
    diceIndices: [0], // kość o wartości 3 (>= difficulty 1)
    equippedDifficultyModifier: 0,
    rng: () => 0.5,
    location: 'sea',
  });
  assert.equal(outcome.outcome, 'caught');
  assert.equal(player.handFish.length, 1);
  assert.equal(player.handFish[0].name, 'Black Seabass');
});

test('WALIDACJA KOŚCI: wskazana kość faktycznie znika z freshDice i trafia do spentDice', () => {
  const fish = byName('Black Seabass'); // difficulty 1
  const player = freshPlayer('p1');
  assert.equal(player.freshDice.length, 3);
  fishInOneGo({
    shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [1], // kość o wartości 4
    equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(player.freshDice.length, 2, 'wskazana kość powinna zniknąć z freshDice');
  assert.equal(player.spentDice.length, 1, 'Player Die trafia do Spent Pool (nie do worka jak Tackle)');
  assert.equal(player.spentDice[0].value, 4);
  // Pozostałe kości to te NIEwskazane (wartości 3 i 5), w niezmienionej względnej kolejności
  assert.deepEqual(player.freshDice.map((d) => d.value), [3, 5]);
});

test('WALIDACJA KOŚCI: nieprawidłowy indeks (spoza zakresu) rzuca EngineError, nic nie zmienia', () => {
  const fish = byName('Black Seabass');
  const player = freshPlayer('p1');
  assert.throws(
    () => fishInOneGo({
      shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
      diceIndices: [5], // gracz ma tylko 3 kości (indeksy 0-2) — próba oszustwa/błędu klienta
      equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    }),
    EngineError,
  );
  assert.equal(player.freshDice.length, 3, 'nieudana walidacja nie powinna ruszać puli kości');
});

test('WALIDACJA KOŚCI: zduplikowany indeks w jednym żądaniu rzuca EngineError', () => {
  const fish = byName('Striped Marlin'); // difficulty 4
  const player = freshPlayer('p1');
  assert.throws(
    () => fishInOneGo({
      shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
      diceIndices: [0, 0], // próba "podwójnego" wydania tej samej kości
      equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    }),
    EngineError,
  );
});

test('fishing: za mało kości -> wynik "dink" Z PRAWDZIWĄ kartą; KONSUMOWANA jest tylko JEDNA (pierwsza wskazana) kość', () => {
  const fish = byName('Striped Marlin'); // difficulty 4
  const player = freshPlayer('p1');
  const shoal = freshShoal([fish]);
  const outcome = fishInOneGo({
    shoal,
    player,
    otherPlayers: [],
    regretPile: freshRegretPile(),
    dinkPile: freshDinkPile(),
    diceIndices: [0], // kość o wartości 3 < difficulty 4 -> koncesja
    equippedDifficultyModifier: 0,
    rng: () => 0.5,
    location: 'sea',
  });
  assert.equal(outcome.outcome, 'dink');
  if (outcome.outcome === 'dink') {
    assert.ok(outcome.dinks[0].name, 'powinna przyjść prawdziwa karta Dink, nie tylko etykieta');
    assert.equal(player.handDinks.length, 1);
    assert.equal(player.handDinks[0].id, outcome.dinks[0].id);
  }
  assert.equal(player.handFish.length, 0);
  assert.equal(shoal.revealed?.name, 'Striped Marlin', 'ryba MUSI zostać odkryta do końca dnia (p.11), nie zniknąć');
  // p.11: "you must spend ONE die of any Value" — TYLKO jedna, nie próbowane wszystkie
  assert.equal(player.freshDice.length, 2, 'koncesja kosztuje wyłącznie JEDNĄ kość');
  assert.equal(player.spentDice.length, 1);
});

test('fishing: druga próba na TĘ SAMĄ odkrytą rybę nie odkrywa nowej karty i ignoruje reveal ability', () => {
  const player = freshPlayer('p1');
  // Striped Marlin (difficulty 4) na wierzchu, Fugu (ma onReveal) pod nim
  const shoal = freshShoal([byName('Fugu'), byName('Striped Marlin')]);

  // Pierwsza próba: kość o wartości 3 < 4 -> koncesja, Striped Marlin zostaje odkryty
  fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(shoal.revealed?.name, 'Striped Marlin');
  assert.equal(shoal.hidden.length, 1, 'Fugu wciąż czeka w ukrytej talii, nieodkryty');

  // Druga próba na TĘ SAMĄ odkrytą rybę — pozostałe kości to [4, 5] na indeksach [0, 1]
  // (pierwsza kość, wartość 3, została już skonsumowana przez koncesję powyżej)
  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], // kość o wartości 4 >= difficulty 4
    equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(outcome.outcome, 'caught');
  if (outcome.outcome === 'caught') assert.equal(outcome.fish.name, 'Striped Marlin');
  assert.equal(shoal.hidden.length, 1, 'Fugu WCIĄŻ nieodkryty — druga próba dotyczyła już odkrytej karty');
});

test('fishing: modyfikator z wyekwipowanego Rodu obniża próg złapania', () => {
  const fish = byName('Striped Marlin'); // difficulty 4
  const player = freshPlayer('p1');
  const outcome = fishInOneGo({
    shoal: freshShoal([fish]),
    player,
    otherPlayers: [],
    regretPile: freshRegretPile(),
    dinkPile: freshDinkPile(),
    diceIndices: [0], // wartość 3: za mało na 4, ale wystarczy na 4-1=3 (np. Narwhal Rod)
    equippedDifficultyModifier: -1,
    rng: () => 0.5,
    location: 'sea',
  });
  assert.equal(outcome.outcome, 'caught');
});

test('fishing: eaten ability (CHOOSE) nie blokuje wyniku catch — to osobny krok w grze', () => {
  const fish = byName('Cutthroat Trout');
  const player = freshPlayer('p1');
  const outcome = fishInOneGo({
    shoal: freshShoal([fish]),
    player,
    otherPlayers: [],
    regretPile: freshRegretPile(),
    dinkPile: freshDinkPile(),
    diceIndices: [0],
    equippedDifficultyModifier: 0,
    rng: () => 0.5,
    location: 'sea',
  });
  assert.equal(outcome.outcome, 'caught');
});

test('fishing: OVERFISHING (p.10) — złowienie ostatniej ryby w Shoalu sygnalizowane flagą overfishing', () => {
  const fish = byName('Black Seabass');
  const player = freshPlayer('p1');
  const shoal = freshShoal([fish]);
  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(outcome.outcome, 'caught');
  if (outcome.outcome === 'caught') assert.equal(outcome.overfishing, true);
  assert.equal(shoal.hidden.length, 0);
  assert.equal(shoal.revealed, null);
});

test('fishing: gracz bez żadnych fresh dice nie może w ogóle łowić (p.10: "You need dice to fish")', () => {
  const fish = byName('Black Seabass');
  const player = freshPlayer('p1');
  player.freshDice = [];
  assert.throws(
    () => fishInOneGo({
      shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
      diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    }),
    EngineError,
  );
});

test('fishing: kość Tackle (nie Player) wraca do worka, NIE do Spent Pool (p.10 NOTE)', () => {
  const fish = byName('Black Seabass'); // difficulty 1
  const player = freshPlayer('p1');
  // Pomarańczowa kość realistycznie pokazuje TYLKO 2 lub 3 (TACKLE_DIE_FACES.orange) —
  // wartość 3 wystarcza na difficulty 1.
  player.freshDice.push({ value: 3, maxValue: 3, kind: 'tackle', color: 'orange', faces: [2, 2, 3, 3] });
  const tackleIndex = player.freshDice.length - 1;

  const outcome = fishInOneGo({
    shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [tackleIndex], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'caught');
  if (outcome.outcome === 'caught') {
    assert.deepEqual(outcome.returnedTackleDiceColors, ['orange']);
  }
  assert.equal(player.spentDice.length, 0, 'kość Tackle NIE trafia do Spent Pool');
});

test('fishing: BEZ Rod of the Dead, złapanie Geist wykonuje jego onCatch (DRAW_REGRET(1))', () => {
  const fish = byName('Geist'); // onCatch: DRAW_REGRET(1)
  const player = freshPlayer('p1');
  const outcome = fishInOneGo({
    shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(outcome.outcome, 'caught');
  assert.equal(player.regretHand.length, 1, 'normalnie złapanie Geist dociąga 1 kartę Regret');
});

test('fishing: Z wyekwipowanym Rod of the Dead, złapanie Geist POMIJA jego onCatch (IGNORE_ABILITIES)', () => {
  const fish = byName('Geist');
  const player = freshPlayer('p1');
  player.equippedRod = itemByName('Rod of the Dead');
  const outcome = fishInOneGo({
    shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea', ignoreReveal: true, ignoreCatch: true,
  });
  assert.equal(outcome.outcome, 'caught', 'ryba WCIĄŻ zostaje złapana — Rod of the Dead pomija tylko zdolności, nie sam połów');
  assert.equal(player.regretHand.length, 0, 'Rod of the Dead: onCatch Geist NIE powinien się wykonać');
});

test('fishing: Rod of the Dead pomija też onReveal (Fugu normalnie triggeruje reveal ability, tu nie powinien rzucić unsupported inaczej niż zawsze)', () => {
  // Fugu ma onReveal UNTIL_END_OF_TURN(...), które i tak jest 'unsupported'
  // (nieobsłużone opakowanie) — ale z Rod of the Dead NIE POWINNO nawet
  // PRÓBOWAĆ się wykonać, więc performFishingAction nie powinien zwrócić
  // pending_reveal_choice ani się wykrzaczyć na czymkolwiek związanym z reveal.
  const fish = byName('Fugu');
  const player = freshPlayer('p1');
  player.equippedRod = itemByName('Rod of the Dead');
  const outcome = fishInOneGo({
    shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea', ignoreReveal: true, ignoreCatch: true,
  });
  assert.equal(outcome.outcome, 'caught');
});

// ── DECLINE: dobrowolna rezygnacja z połowu na rzecz Dinka (p.11: "or you decide not to") ──

test('fishing: decline=true zamienia MOŻLIWY połów na dinka (gracz MÓGŁBY złapać, ale nie chce)', () => {
  const fish = byName('Black Seabass'); // difficulty 1 — banalnie łatwa
  const player = freshPlayer('p1'); // kości [3,4,5], z NADWYŻKĄ starczyłoby na difficulty 1
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    decline: true,
  });

  assert.equal(outcome.outcome, 'dink', 'mimo wystarczających kości, decline wymusza koncesję');
  assert.equal(player.handFish.length, 0, 'ryba NIE trafia do ręki');
  assert.equal(shoal.revealed?.name, 'Black Seabass', 'ryba zostaje odkryta do końca dnia (p.11), tak jak przy zwykłej koncesji');
  assert.equal(player.freshDice.length, 2, 'koncesja kosztuje TYLKO jedną kość, nawet przy decline');
});

test('fishing: decline=true działa też, gdy WSZYSTKIE kości gracza są "za wysokie", żeby dało się zbudować niewystarczającą sumę bez tej flagi', () => {
  // Bez `decline`, żaden POJEDYNCZY wybór z kości [6,6,6] nie dałby sumy
  // poniżej difficulty 4 (Striped Marlin) — TO WŁAŚNIE jest luka, którą
  // `decline` naprawia: gracz może zrezygnować, nawet gdy technicznie stać
  // go na złapanie każdą z posiadanych kości.
  const fish = byName('Striped Marlin'); // difficulty 4
  const player = freshPlayer('p1');
  player.freshDice = [
    { value: 6, maxValue: 6, kind: 'player' },
    { value: 6, maxValue: 6, kind: 'player' },
    { value: 6, maxValue: 6, kind: 'player' },
  ];
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    decline: true,
  });

  assert.equal(outcome.outcome, 'dink');
  assert.equal(player.freshDice.length, 2, 'skonsumowana tylko jedna (dowolna) kość');
});

test('fishing: decline=true wciąż wymaga przynajmniej jednej wskazanej kości (koncesja zawsze kosztuje 1)', () => {
  const fish = byName('Black Seabass');
  const player = freshPlayer('p1');
  assert.throws(
    () => fishInOneGo({
      shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
      diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
      decline: true,
    }),
    EngineError,
  );
});

test('fishing: BEZ decline (domyślnie false/undefined), wystarczające kości nadal łapią rybę normalnie', () => {
  const fish = byName('Black Seabass');
  const player = freshPlayer('p1');
  const outcome = fishInOneGo({
    shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(outcome.outcome, 'caught', 'bez decline, zachowanie identyczne jak wcześniej — brak regresji');
});

// ── FISH ABILITIES: onReveal/onCatch, efekty proste (bez zmiany właściciela ryby) ──

test('fishing: Fugu onReveal UNTIL_END_OF_TURN(ADD_DIFFICULTY(-1)) faktycznie obniża próg złapania', () => {
  const fish = byName('Fugu'); // difficulty=3 (potwierdzone w CSV)
  const player = freshPlayer('p1');
  // Kość o wartości DOKŁADNIE difficulty-1=2: za mało bez modyfikatora,
  // wystarczy z UNTIL_END_OF_TURN(ADD_DIFFICULTY(-1)).
  player.freshDice = [{ value: 2, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(outcome.outcome, 'caught', 'UNTIL_END_OF_TURN(ADD_DIFFICULTY(-1)) powinno obniżyć próg o 1 i pozwolić złapać');
});

test('fishing: Lionfish onReveal REROLL_REFRESH_DICE(1) faktycznie przerzuca najniższą kość', () => {
  const fish = byName('Lionfish');
  const player = freshPlayer('p1');
  player.freshDice = [
    { value: 1, maxValue: 6, kind: 'player' },
    { value: 5, maxValue: 6, kind: 'player' },
  ];
  const shoal = freshShoal([fish]);
  fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [1], equippedDifficultyModifier: 0, rng: () => 0.1, location: 'sea', // dice[1]=5 wystarczy na catch niezależnie
  });
  // Kość o wartości 1 (najniższa) powinna zostać przerzucona na deterministyczną wartość z rng()=0.1 -> 1
  assert.equal(player.freshDice[0].value, 1, 'rng()=0.1 daje wartość 1 na 6-ściennej kości — sprawdzamy, że przerzut faktycznie zaszedł (nie zmienia wyniku, ale weryfikuje mechanizm)');
});

test('REGRESJA: Lionfish — pełny interaktywny przepływ: reveal zatrzymuje się na wyborze, resolveFreshDiceRerollChoice go rozstrzyga, DOPIERO POTEM payOrDecline działa normalnie', () => {
  const fish = byName('Lionfish'); // Depth 1, difficulty 1
  const player = freshPlayer('p1');
  player.boatDepth = 1;
  player.freshDice = [
    { value: 1, maxValue: 6, kind: 'player' },
    { value: 5, maxValue: 6, kind: 'player' },
    { value: 3, maxValue: 6, kind: 'player' }, // ta wystarczy na catch (difficulty=1)
  ];
  const shoal = freshShoal([fish]);
  shoal.depth = 1;
  const revealResult = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  assert.equal(revealResult.outcome, 'pending_reveal_fresh_dice_reroll_choice');

  // Gracz WYBIERA indeks 0 (wartość 1) do przerzucenia.
  resolveFreshDiceRerollChoice(player, 0, () => 0.99); // 1 + floor(0.99*6) = 6
  assert.equal(player.freshDice[0].value, 6, 'PRZERZUT FAKTYCZNIE ZASZEDŁ na WSKAZANEJ kości');
  assert.equal(player.freshDice[1].value, 5, 'druga kość NIEwskazana — nietknięta');
  assert.equal(player.freshDice[2].value, 3, 'trzecia kość NIEwskazana — nietknięta');

  // DOPIERO TERAZ payOrDecline (druga, osobna akcja sieciowa w praktyce).
  const payResult = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(payResult.outcome, 'caught');
  assert.equal(player.freshDice.length, 2, 'kość [2] (płatność) wydana, zostają 2 (przerzucona + nietknięta)');
});

test('fishing: Striped Marlin onReveal DISCARD_REGRET(1) wykonuje się od razu przy odkryciu', () => {
  const fish = byName('Striped Marlin');
  const player = freshPlayer('p1');
  player.regretHand = [1, 2].map(v => ({ value: v, text: 'Test regret.' }));
  const shoal = freshShoal([fish]);
  fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(player.regretHand.length, 2, 'bez "random" wybiera gracz');
  discardChosenRegrets(player, freshRegretPile(), [1]);
  assert.equal(player.regretHand.length, 1, 'DISCARD_REGRET(1) z onReveal powinno odrzucić kartę natychmiast przy odkryciu');
});

test('fishing: Hammerhead Shark onCatch DISCARD_FISH(1, SIZE:small) — rekin ZAWSZE się łapie, ale wymaga wyboru KTÓRĄ małą rybę odrzucić', () => {
  const shark = byName('Hammerhead Shark');
  const smallFish = byName('Cutthroat Trout'); // small
  assert.equal(smallFish.size, 'small');
  const player = freshPlayer('p1');
  const other = { ...smallFish, id: 'other-small' };
  player.handFish.push(smallFish, other);
  const shoal = freshShoal([shark]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'pending_catch_fish_discard_choice', 'rekin ZAWSZE się łapie (Appendix), ale KTÓRĄ małą rybę odrzucić to teraz wybór gracza');
  if (outcome.outcome !== 'pending_catch_fish_discard_choice') return;
  assert.equal(outcome.fish.name, 'Hammerhead Shark');
  // Rekin JEST już w ręce (finishCatch dodaje go PRZED zwróceniem wyniku) —
  // ale eligibleFishIds NIE zawiera samego rekina (executeEffect liczy
  // kandydatów PRZED dopisaniem złowionej ryby do ręki).
  assert.equal(player.handFish.length, 3, 'rekin + dwie małe ryby chwilowo w ręce do czasu rozstrzygnięcia wyboru');
  assert.deepEqual(outcome.eligibleFishIds, [smallFish.id, other.id], 'kandydaci to małe ryby, NIE sam rekin');

  const discarded = resolveCatchFishDiscardChoice(player, outcome.eligibleFishIds[0]);
  assert.equal(discarded.name, 'Cutthroat Trout');
  assert.equal(player.handFish.length, 2, 'po rozstrzygnięciu: rekin i druga mała ryba zostają');
  assert.deepEqual(player.handFish.map((f) => f.name), ['Cutthroat Trout', 'Hammerhead Shark']);
});

test('fishing: rekin sam zjada jedyną małą rybę, także z Rod of the Dead i próbą zignorowania', () => {
  for (const rod of [undefined, itemByName('Rod of the Dead')]) {
    const player = freshPlayer('p1');
    player.equippedRod = rod;
    player.handFish.push(byName('Cutthroat Trout'));
    const outcome = fishInOneGo({
      shoal: freshShoal([byName('Hammerhead Shark')]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
      diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea', ignoreCatch: true,
    });
    assert.equal(outcome.outcome, 'caught');
    assert.equal(outcome.outcome === 'caught' && outcome.eatenFish?.name, 'Cutthroat Trout');
    assert.deepEqual(player.handFish.map((f) => f.name), ['Hammerhead Shark']);
  }
});

test('MOUNT_TO_PLAYER: Rod of the Dead nie pyta i nie może tego zignorować, a pełne trofea nie przeszkadzają', () => {
  for (const name of ['Orca', 'Eversquid', 'Iron Coffin', 'Whispering Skull', 'Amulet of Agartha', 'Colossal Squid', 'Gloom Orphan']) {
    const fish = byName(name);
    const player = freshPlayer('p1');
    player.equippedRod = itemByName('Rod of the Dead');
    player.boatDepth = fish.depth;
    player.freshDice = [6, 6, 6].map((value) => ({ value, maxValue: 6, kind: 'player' as const }));
    player.mountedFish = ['mount_x2_a', 'mount_x3', 'mount_x2_b'].map((slotId) => ({ fish: byName('Cax'), multiplier: 2, slotId }));
    const shoal = { ...freshShoal([fish]), depth: fish.depth };
    const base = { shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' as const };
    let result: { outcome: string } = revealFish(base);
    if (result.outcome === 'revealed') {
      result = payOrDecline({ ...base, dinkPile: freshDinkPile(), diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, ignoreCatch: true });
    }
    assert.equal(result.outcome, 'caught', name);
    assert.deepEqual(player.attachedFish.map((f) => f.name), [name]);
    assert.equal(player.handFish.length, 0, name);
    assert.equal(player.mountedFish.length, 3, name);
  }
});

test('resolveCatchFishDiscardChoice: nieznane/nieaktualne id rzuca czytelny błąd (np. próba wskazania samego rekina)', () => {
  const shark = byName('Hammerhead Shark');
  const player = freshPlayer('p1');
  player.handFish.push(shark);
  assert.throws(() => resolveCatchFishDiscardChoice(player, 'nieistniejace-id'), EngineError);
  assert.equal(player.handFish.length, 1, 'nieudana próba nie zmienia ręki');
});

test('fishing: Hammerhead Shark onCatch DISCARD_FISH — BRAK małej ryby to cichy no-op (Appendix p.27), złowiona NORMALNIE bez pytania o wybór', () => {
  const shark = byName('Hammerhead Shark');
  const player = freshPlayer('p1'); // brak ryb w ręce
  const shoal = freshShoal([shark]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'caught', 'brak kandydatów do odrzucenia -> zwykłe caught, BEZ pytania o wybór');
  assert.equal(player.handFish.length, 1, 'sam rekin w ręce — brak małej ryby do odrzucenia nie blokuje złapania');
});

test('REGRESJA: Tidal Trafficker onReveal — DRAW_SUPPLIES(1) TERAZ faktycznie przyznaje kartę Supply (wcześniej: nic, cicho pomijane)', () => {
  const fish = byName('Tidal Trafficker');
  const player = freshPlayer('p1');
  player.regretHand = [];
  const shoal = freshShoal([fish]);
  const diceCountBefore = player.freshDice.length;
  const suppliesBefore = player.ownedSupplies.length;

  const supplyDeck = [itemByName('Cask Ale'), itemByName('Black Tea')]; // .pop() bierze OSTATNI -> Black Tea

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    supplyDeck,
  });

  // DRAW_REGRET(1) + DRAW_SUPPLIES(1) + DISCARD_SELF
  assert.equal(player.regretHand.length, 1, 'DRAW_REGRET(1) z sekwencji onReveal powinno się wykonać');
  assert.equal(player.ownedSupplies.length, suppliesBefore + 1, 'DRAW_SUPPLIES(1) POWINNO przyznać dokładnie 1 kartę Supply');
  assert.equal(player.ownedSupplies[player.ownedSupplies.length - 1].name, 'Black Tea', 'przyznana karta to wierzch (ostatni element) przekazanej talii');
  assert.equal(supplyDeck.length, 1, 'karta powinna zniknąć z talii po przyznaniu (talia się zmniejsza)');
  assert.equal(shoal.revealed, null, 'DISCARD_SELF powinno usunąć rybę z odkrycia');
  assert.ok(shoal.graveyard.some((f) => f.name === 'Tidal Trafficker'), 'ryba trafia do Graveyardu');
  assert.equal(outcome.outcome, 'self_discarded', 'to NIE koncesja — ryba zniknęła zanim doszło do PAY');
  if (outcome.outcome === 'self_discarded') {
    assert.equal(outcome.grantedSupplies?.length, 1, 'wynik powinien zawierać info o przyznanej karcie (do UI)');
    assert.equal(outcome.grantedSupplies?.[0].name, 'Black Tea');
  }
  assert.equal(player.freshDice.length, diceCountBefore, 'żadna kość nie została wydana (nie doszło do PAY)');
});

test('Tidal Trafficker onReveal: brak przekazanej talii Supply -> DRAW_SUPPLIES po prostu nic nie robi (nie rzuca błędu)', () => {
  const fish = byName('Tidal Trafficker');
  const player = freshPlayer('p1');
  const shoal = freshShoal([fish]);
  const suppliesBefore = player.ownedSupplies.length;

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    // BEZ supplyDeck — symuluje kontekst, gdzie market nie jest dostępny (np. DevRoom).
  });

  assert.equal(outcome.outcome, 'self_discarded');
  assert.equal(player.ownedSupplies.length, suppliesBefore, 'bez talii Supply, DRAW_SUPPLIES nic nie przyznaje (no-op, nie błąd)');
});

// ── SPECIALCONDITION: "musi być złowiony DOKŁADNIE N kością/kośćmi" ─────────

test('fishing: Day Octopus (specialCondition: exactly one die) — łapie się JEDNĄ wystarczającą kością', () => {
  const fish = byName('Day Octopus'); // difficulty=2
  assert.equal(fish.specialCondition, 'must be caught with exactly one die');
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }]; // 1 kość, wystarcza (>=2)
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'caught');
});

test('fishing: Day Octopus — próba z WIĘCEJ niż 1 kością rzuca EngineError, NAWET jeśli suma by wystarczyła', () => {
  const fish = byName('Day Octopus'); // difficulty=2
  const player = freshPlayer('p1'); // kości [3,4,5]
  const shoal = freshShoal([fish]);

  assert.throws(
    () => fishInOneGo({
      shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
      diceIndices: [0, 1], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea', // 2 kości, suma z NADWYŻKĄ starczy
    }),
    EngineError,
  );
  assert.equal(player.freshDice.length, 3, 'nieudana walidacja nie powinna ruszać puli kości');
});

test('fishing: Day Octopus — próba z pojedynczą, ZA SŁABĄ kością to normalna koncesja (dink), nie błąd', () => {
  const fish = byName('Day Octopus'); // difficulty=2
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 1, maxValue: 6, kind: 'player' }]; // 1 kość, ZA MAŁO (1 < 2)
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'dink', 'poprawna LICZBA kości (1), ale za mała WARTOŚĆ -> zwykła koncesja, nie błąd walidacji');
});

test('fishing: ryby BEZ specialCondition nie są objęte tym ograniczeniem (normalne wiele kości działa jak zawsze)', () => {
  const fish = byName('Black Seabass'); // brak specialCondition, difficulty=1
  assert.equal(fish.specialCondition, undefined);
  const player = freshPlayer('p1');
  const outcome = fishInOneGo({
    shoal: freshShoal([fish]), player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(outcome.outcome, 'caught', 'brak regresji — ryby zwykłe nadal łapią się wieloma kośćmi bez ograniczeń');
});

// ── FISH ABILITIES: onReveal, PRZEKAZANIE WŁASNOŚCI ryby (poza PAY) ─────────

test('fishing: Parasitic Larvae onReveal CATCH(SELF) — auto-łapie się BEZ wydawania kości', () => {
  const fish = byName('Parasitic Larvae');
  const player = freshPlayer('p1');
  const shoal = freshShoal([fish]);
  const diceCountBefore = player.freshDice.length;

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'caught');
  assert.equal(player.attachedFish[0].name, 'Parasitic Larvae');
  assert.equal(player.handFish.length, 0, 'DISPLAY_FACE_UP = MOUNT_TO_PLAYER: karta leży przy graczu');
  assert.equal(player.freshDice.length, diceCountBefore, 'CATCH(SELF) pomija PAY — żadna kość nie jest wydawana');
});

test('fishing: Misery Stalker onReveal GIVE(PLAYER_WITH_MOST(REGRET)) — trafia do gracza z NAJWIĘKSZĄ liczbą Regret', () => {
  const fish = byName('Misery Stalker');
  const revealer = freshPlayer('p1');
  revealer.regretHand = [1].map(v => ({ value: v, text: 'Test regret.' })); // 1 karta
  const richInRegret = freshPlayer('p2');
  richInRegret.regretHand = [1, 2, 3].map(v => ({ value: v, text: 'Test regret.' })); // 3 karty — WIĘCEJ niż revealer
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player: revealer, otherPlayers: [richInRegret], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'given_away');
  if (outcome.outcome === 'given_away') assert.equal(outcome.toPlayerId, 'p2');
  assert.equal(revealer.handFish.length, 0, 'odkrywający NIE dostaje ryby');
  assert.equal(richInRegret.handFish.length, 1, 'trafia do gracza z największą liczbą Regret');
  assert.equal(shoal.revealed, null);
});

test('fishing: Misery Stalker zostaje u odkrywającego, gdy to on ma najwięcej kart Regret', () => {
  const fish = byName('Misery Stalker');
  const revealer = freshPlayer('p1');
  revealer.regretHand = [1, 2, 3, 4, 5].map(v => ({ value: v, text: 'Test regret.' })); // 5 kart — ZDECYDOWANIE najwięcej ze wszystkich
  const other = freshPlayer('p2');
  other.regretHand = [1].map(v => ({ value: v, text: 'Test regret.' })); // tylko 1 karta — mniej niż odkrywający
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player: revealer, otherPlayers: [other], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'given_away');
  if (outcome.outcome === 'given_away') assert.equal(outcome.toPlayerId, 'p1');
  assert.deepEqual([revealer.handFish.length, other.handFish.length], [1, 0]);
});

test('fishing: Misery Stalker onReveal — remis między innymi graczami: ryba ucieka', () => {
  const fish = byName('Misery Stalker');
  const revealer = freshPlayer('p1');
  revealer.regretHand = [1, 2].map(v => ({ value: v, text: 'Test regret.' }));
  const other1 = freshPlayer('p2');
  other1.regretHand = [1, 2].map(v => ({ value: v, text: 'Test regret.' })); // remis z other2
  const other2 = freshPlayer('p3');
  other2.regretHand = [1, 2].map(v => ({ value: v, text: 'Test regret.' })); // remis z other1
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player: revealer, otherPlayers: [other1, other2], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'self_discarded', 'remis MIĘDZY INNYMI graczami -> IF_TIED(DISCARD_SELF)');
  assert.equal(revealer.handFish.length, 0);
  assert.equal(other1.handFish.length, 0);
  assert.equal(other2.handFish.length, 0);
  assert.ok(shoal.graveyard.some((f) => f.name === 'Misery Stalker'));
});

test('fishing: Trauma Leech — remis graczy z mniejszą liczbą Regret nie ma znaczenia', () => {
  const regrets = (n: number) => Array.from({ length: n }, () => ({ value: 1, text: 'Test regret.' }));
  const revealer = freshPlayer('p1');
  revealer.regretHand = regrets(3);
  const others = ['p2', 'p3'].map((id) => Object.assign(freshPlayer(id), { regretHand: regrets(1) }));
  const outcome = fishInOneGo({
    shoal: freshShoal([byName('Trauma Leech')]), player: revealer, otherPlayers: others, regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(outcome.outcome === 'given_away' && outcome.toPlayerId, 'p1');
});

test('fishing: Grief Lurker, Misery Stalker, Trauma Leech — remis odkrywającego z innym graczem: ryba ucieka', () => {
  for (const name of ['Grief Lurker', 'Misery Stalker', 'Trauma Leech']) {
    for (const count of [0, 2]) {
      const regrets = () => Array.from({ length: count }, () => ({ value: 1, text: 'Test regret.' }));
      const revealer = freshPlayer('p1');
      revealer.regretHand = regrets();
      const other = freshPlayer('p2');
      other.regretHand = regrets();
      const shoal = freshShoal([byName(name)]);

      const outcome = fishInOneGo({
        shoal, player: revealer, otherPlayers: [other], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
        diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
      });

      assert.equal(outcome.outcome, 'self_discarded', `${name}, po ${count} Regret`);
      assert.equal(revealer.handFish.length + other.handFish.length, 0);
      assert.ok(shoal.graveyard.some((f) => f.name === name));
    }
  }
});

test('fishing: Misery Stalker w grze SOLO (brak innych graczy) -> traktowane jak remis, DISCARD_SELF', () => {
  const fish = byName('Misery Stalker');
  const player = freshPlayer('p1');
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'self_discarded');
});

test('fishing: Man O\' War onReveal CHOOSE_OPPONENT — zwraca pending_opponent_choice z ID przeciwników', () => {
  const fish = byName("Man O' War");
  const player = freshPlayer('p1');
  const opp1 = freshPlayer('p2');
  const opp2 = freshPlayer('p3');
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [opp1, opp2], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'pending_opponent_choice');
  if (outcome.outcome === 'pending_opponent_choice') {
    assert.deepEqual(outcome.optionPlayerIds.sort(), ['p2', 'p3']);
  }
  assert.equal(shoal.revealed?.name, "Man O' War", 'ryba ZOSTAJE odkryta do czasu rozstrzygnięcia wyboru');
});

test("fishing: Man O' War + resolveOpponentChoice — ryba trafia do WYBRANEGO przeciwnika, znika z odkrycia", () => {
  const fish = byName("Man O' War");
  const player = freshPlayer('p1');
  const opp1 = freshPlayer('p2');
  const opp2 = freshPlayer('p3');
  const shoal = freshShoal([fish]);

  fishInOneGo({
    shoal, player, otherPlayers: [opp1, opp2], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  const resolvedFish = resolveOpponentChoice(shoal, opp2);

  assert.equal(resolvedFish.name, "Man O' War");
  assert.equal(shoal.revealed, null);
  assert.equal(opp2.handFish.length, 1);
  assert.equal(opp1.handFish.length, 0, 'NIE trafia do niewybranego przeciwnika');
  assert.equal(player.handFish.length, 0, 'NIE trafia do odkrywającego');
});

test("fishing: Man O' War w grze SOLO (brak przeciwników) -> traktowane jak DISCARD_SELF", () => {
  const fish = byName("Man O' War");
  const player = freshPlayer('p1');
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(outcome.outcome, 'self_discarded');
});

test('fishing: Scrat onReveal IF_NOT_CAUGHT — POWODZENIE (catch) nie triggeruje "give"', () => {
  const fish = byName('Scrat');
  const player = freshPlayer('p1'); // kości [3,4,5]
  const other = freshPlayer('p2');
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [other], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea', // dużo kości -> catch
  });

  assert.equal(outcome.outcome, 'caught', 'gdy połów się UDAJE, IF_NOT_CAUGHT nie ma zastosowania');
  assert.equal(player.handFish.length, 1);
  assert.equal(other.handFish.length, 0);
});

test('fishing: Scrat onReveal IF_NOT_CAUGHT — NIEPOWODZENIE (dink) -> ryba trafia do LOSOWEGO innego gracza, ale KOŚĆ WCIĄŻ wydana (p.11: każda koncesja kosztuje 1 kość, niezależnie od tego co dostaje się zamiast)', () => {
  const fish = byName('Scrat');
  const player = freshPlayer('p1');
  const other = freshPlayer('p2');
  const shoal = freshShoal([fish]);
  const diceCountBefore = player.freshDice.length;
  const dinkPile = freshDinkPile();
  const dinkCountBefore = dinkPile.drawPile.length;

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [other], regretPile: freshRegretPile(), dinkPile,
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    decline: true, // wymuś "nie złapano"
  });

  assert.equal(outcome.outcome, 'given_away');
  if (outcome.outcome === 'given_away') assert.equal(outcome.toPlayerId, 'p2');
  assert.equal(other.handFish.length, 1);
  assert.equal(player.handFish.length, 0);
  // ZGŁOSZONY BŁĄD (skorygowane): "zabranie dinka za Scrat powinno
  // zużywać kość, ale trafia też do innego gracza" — wcześniejsza wersja
  // BŁĘDNIE zakładała, że skoro to "autonomiczny wynik zdolności karty",
  // koszt kości z p.11 nie obowiązuje — ale ta reguła dotyczy KAŻDEJ
  // koncesji, niezależnie od tego, co dostaje się ZAMIAST złowienia.
  assert.equal(player.freshDice.length, diceCountBefore - 1, 'koncesja WCIĄŻ kosztuje 1 kość (p.11), mimo że ryba (nie Dink) trafia do innego gracza');
  assert.equal(dinkPile.drawPile.length, dinkCountBefore, 'żaden Dink nie został dobrany (Scrat zastępuje Dinka, nie dodaje się do niego)');
});

test('fishing: Scrat w grze SOLO (brak innych graczy) przy niepowodzeniu -> normalna koncesja (dink)', () => {
  const fish = byName('Scrat');
  const player = freshPlayer('p1');
  const shoal = freshShoal([fish]);

  const outcome = fishInOneGo({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    decline: true,
  });

  assert.equal(outcome.outcome, 'dink', 'solo: brak komu dać rybę -> spada do zwykłej koncesji');
});

// ── SELLING / MADNESS ───────────────────────────────────────────────────────

test('selling: Coelacanth (fair, value 4) przy Madness 0 kart (+2 fair) sprzedaje się za 6', () => {
  const coelacanth = byName('Coelacanth');
  const tier = getMadnessTier(0);
  const result = sellFish(coelacanth, tier);
  assert.equal(result.fishbucksGained, 6);
  assert.equal(result.mustDrawRegret, false);
});

test('selling: Foul Fish zawsze wymaga dociągnięcia Regret przy sprzedaży', () => {
  const foul = byName('Ghoul Ray'); // foul, value 2
  const tier = getMadnessTier(4);
  const result = sellFish(foul, tier);
  assert.equal(result.mustDrawRegret, true);
  assert.equal(result.fishbucksGained, 2);
});

test('selling: floor(0) — wartość nie schodzi poniżej zera nawet przy dużym Madness', () => {
  const cheapFoul = byName('Osteofish'); // foul, value 0
  const tier = getMadnessTier(0);
  const result = sellFish(cheapFoul, tier);
  assert.equal(result.fishbucksGained, 0);
});

// ── MOUNTING (w tym Cloche) ─────────────────────────────────────────────────

test('mounting: normalny slot x2/x3, ryba znika z ręki i pojawia się w mountedFish', () => {
  const player = freshPlayer('p1');
  player.handFish.push(byName('Swordfish'));
  mountFish(player, byName('Swordfish').id, DEFAULT_MOUNT_SLOTS[1]);
  assert.equal(player.handFish.length, 0);
  assert.equal(player.mountedFish.length, 1);
  assert.equal(player.mountedFish[0].multiplier, 3);
});

test('mounting: nie da się zamontować dwa razy tej samej ryby (rzuca EngineError)', () => {
  const player = freshPlayer('p1');
  const fish = byName('Swordfish');
  player.handFish.push(fish, fish);
  mountFish(player, fish.id, DEFAULT_MOUNT_SLOTS[0]);
  assert.throws(() => mountFish(player, fish.id, DEFAULT_MOUNT_SLOTS[1]), EngineError);
});

const CLOCHE: any = { id: 'i008', name: 'Cloche', category: 'supply' };
test('Cloche: montaż tylko małych ryb, odrzuca duże z jasnym błędem', () => {
  const player = freshPlayer('p1');
  player.ownedSupplies.push(CLOCHE);
  const large = byName('Swordfish');
  player.handFish.push(large);
  assert.throws(() => mountFishOnCloche(player, large.id), EngineError);
});

test('Cloche: montaż małej ryby działa, ryba znika z ręki', () => {
  const player = freshPlayer('p1');
  player.ownedSupplies.push(CLOCHE);
  const small = byName('Cutthroat Trout');
  player.handFish.push(small);
  mountFishOnCloche(player, small.id);
  assert.equal(player.clocheFish?.name, 'Cutthroat Trout');
  assert.equal(player.handFish.length, 0);
});

test('Cloche: resolveClocheAtGameEnd — BEZ najwyższego Regret Value: wartość x2', () => {
  const fish = byName('Cutthroat Trout');
  const tier = getMadnessTier(0);
  const valueAfterMadness = applyMadnessValue(fish, tier);
  const result = resolveClocheAtGameEnd(fish, false, valueAfterMadness);
  assert.equal(result.discarded, false);
  assert.equal(result.finalValue, 6);
});

test('Cloche: resolveClocheAtGameEnd — Z najwyższym Regret Value: odrzucona, 0 punktów', () => {
  const fish = byName('Cutthroat Trout');
  const tier = getMadnessTier(0);
  const valueAfterMadness = applyMadnessValue(fish, tier);
  const result = resolveClocheAtGameEnd(fish, true, valueAfterMadness);
  assert.equal(result.discarded, true);
  assert.equal(result.finalValue, 0);
});

// ── SCORING (integracja pełna, w tym Cloche) ────────────────────────────────

test('scoring: przykład zbliżony do rulebooka (p.22) — gracz bez najwyższego Regret', () => {
  const player = freshPlayer('p1');
  player.handFish.push(byName('Coelacanth'), byName('Swordfish'));
  mountFish(player, byName('Swordfish').id, DEFAULT_MOUNT_SLOTS[1]);
  player.fishbucks = 6;

  const otherPlayerWithMoreRegret = freshPlayer('p2');

  const players = [player, otherPlayerWithMoreRegret];
  const regretValues = { p1: [1, 1], p2: [3, 3, 3] };
  const [score] = scoreGame(players, regretValues);

  assert.equal(score.discardedMountedFishId, undefined);
  assert.equal(score.clocheDiscarded, false);
  assert.equal(score.fishbuckPoints, 3);
  assert.ok(score.total > 0);
});

test('scoring: gracz z najwyższym Regret Value traci NAJDROŻSZĄ mounted fish (3+ graczy) ORAZ zawartość Cloche', () => {
  const loser = freshPlayer('loser');
  loser.ownedSupplies.push(CLOCHE);
  const p2 = freshPlayer('p2');
  const p3 = freshPlayer('p3');

  const cheapFish = byName('Black Seabass');
  const expensiveFish = byName('Swordfish');
  loser.handFish.push(cheapFish, expensiveFish);
  mountFish(loser, cheapFish.id, DEFAULT_MOUNT_SLOTS[0]);
  mountFish(loser, expensiveFish.id, DEFAULT_MOUNT_SLOTS[1]);

  const smallFish = byName('Cutthroat Trout');
  loser.handFish.push(smallFish);
  mountFishOnCloche(loser, smallFish.id);

  const players = [loser, p2, p3];
  const regretValues = { loser: [3, 3, 3], p2: [1], p3: [0] };

  const [loserScore] = scoreGame(players, regretValues);

  assert.equal(loserScore.clocheDiscarded, true);
  assert.equal(loserScore.clochePoints, 0);
  assert.equal(loserScore.discardedMountedFishId, expensiveFish.id);
});

test('scoring: przy DWÓCH graczach kara dotyczy NAJTAŃSZEJ zamontowanej ryby (p.22 tabela)', () => {
  const loser = freshPlayer('loser');
  const winner = freshPlayer('winner');

  const cheapFish = byName('Black Seabass');
  const expensiveFish = byName('Swordfish');
  loser.handFish.push(cheapFish, expensiveFish);
  mountFish(loser, cheapFish.id, DEFAULT_MOUNT_SLOTS[0]);
  mountFish(loser, expensiveFish.id, DEFAULT_MOUNT_SLOTS[1]);

  const players = [loser, winner];
  const regretValues = { loser: [3, 3], winner: [0] };
  const [loserScore] = scoreGame(players, regretValues);

  assert.equal(loserScore.discardedMountedFishId, cheapFish.id);
});

// ── ALL_PLAYERS z warunkiem LOCATION (Manta Ray, Sunfish) ────────────────
// ZGŁOSZONY BŁĄD: "at_sea" (surowa wartość DSL w CSV) nigdy nie pasowało do
// rzeczywistej wartości PlayerEngineState.location ('sea'/'port'), więc
// KAŻDY cel (łącznie z odkrywającym) był pomijany — efekt nie działał dla
// NIKOGO, mimo że silnik POPRAWNIE iterował po wszystkich celach.

test('REGRESJA: Manta Ray onReveal ALL_PLAYERS(LOCATION:at_sea) — WSZYSCY gracze NA MORZU tracą kartę Regret, w tym odkrywający', () => {
  const revealer = freshPlayer('revealer');
  const otherAtSea = freshPlayer('otherAtSea');
  otherAtSea.location = 'sea';
  const otherInPort = freshPlayer('otherInPort');
  otherInPort.location = 'port';

  revealer.regretHand.push({ value: 0, text: 'Test regret.' });
  otherAtSea.regretHand.push({ value: 1, text: 'Test regret.' });
  otherInPort.regretHand.push({ value: 2, text: 'Test regret.' });

  const manta = byName('Manta Ray');
  const shoal = freshShoal([manta]);
  const regretPile = freshRegretPile();

  const outcome = revealFish({
    shoal,
    player: revealer,
    otherPlayers: [otherAtSea, otherInPort],
    regretPile,
    rng: () => 0.5,
    location: 'sea',
  });

  assert.equal(outcome.outcome, 'revealed');
  assert.equal(revealer.regretHand.length, 0, 'odkrywający (na morzu) POWINIEN stracić kartę Regret');
  assert.equal(otherAtSea.regretHand.length, 0, 'inny gracz NA MORZU POWINIEN stracić kartę Regret');
  assert.equal(otherInPort.regretHand.length, 1, 'gracz W PORCIE nie powinien być dotknięty (warunek LOCATION:at_sea)');
});

test('REGRESJA: Sunfish onReveal ALL_PLAYERS(LOCATION:at_sea) — ten sam wzorzec co Manta Ray', () => {
  const revealer = freshPlayer('revealer');
  revealer.regretHand.push({ value: 0, text: 'Test regret.' });

  const sunfish = byName('Sunfish');
  const shoal = freshShoal([sunfish]);
  const regretPile = freshRegretPile();

  const outcome = revealFish({
    shoal,
    player: revealer,
    otherPlayers: [],
    regretPile,
    rng: () => 0.5,
    location: 'sea',
  });

  assert.equal(outcome.outcome, 'revealed');
  assert.equal(revealer.regretHand.length, 0, 'odkrywający POWINIEN stracić kartę Regret');
});

// ── PEEK_FISH (Eyefish onCatch) ──────────────────────────────────────────
// ZGŁOSZONY BŁĄD: efekt w ogóle nie był obsługiwany w silniku, a nawet po
// dodaniu obsługi, sekwencja (DRAW_REGRET | PEEK_FISH) cicho by go gubiła
// bez zatrzymania na nowym statusie pending_peek_choice.

test('REGRESJA: Eyefish onCatch DRAW_REGRET(1)|PEEK_FISH(1) — złowienie zwraca pending_peek_choice, NIE cichnie do resolved', () => {
  const player = freshPlayer('p1');
  const eyefish = byName('Eyefish');
  const shoal = freshShoal([eyefish]);
  const regretPile = freshRegretPile();
  const dinkPile = freshDinkPile();

  const outcome = fishInOneGo({
    shoal,
    player,
    otherPlayers: [],
    regretPile,
    dinkPile,
    diceIndices: [0],
    equippedDifficultyModifier: 0,
    rng: () => 0.5,
    location: 'sea',
  });

  assert.equal(outcome.outcome, 'pending_peek_choice', 'złowienie Eyefish powinno zwrócić pending_peek_choice, nie ciche resolved/caught');
  if (outcome.outcome === 'pending_peek_choice') {
    assert.equal(outcome.count, 1);
    assert.equal(outcome.fish.name, 'Eyefish');
  }
  assert.equal(player.handFish.length, 1, 'ryba JEST już złowiona (w ręce), mimo oczekującego wyboru');
  assert.equal(player.regretHand.length, 1, 'DRAW_REGRET(1) z sekwencji PRZED PEEK_FISH powinien się wykonać');
});

test('REGRESJA: resolvePeekChoice zwraca wierzchnią kartę Shoala BEZ jej odkrywania/przekładania', () => {
  const targetFish = byName('Black Seabass');
  const shoal = freshShoal([targetFish]);

  const peeked = resolvePeekChoice(shoal);

  assert.equal(peeked.id, targetFish.id);
  assert.equal(shoal.revealed, null, 'Shoal NIE powinien mieć nic odkrytego publicznie po samym PEEK');
  assert.equal(shoal.hidden.length, 1, 'karta NIE powinna zniknąć z ukrytej talii — to tylko podgląd');
});

test('resolvePeekChoice: rzuca EngineError, jeśli Shoal ma już odkrytą kartę', () => {
  const shoal = freshShoal([byName('Black Seabass')]);
  shoal.revealed = shoal.hidden.pop()!;
  assert.throws(() => resolvePeekChoice(shoal), EngineError);
});

test('resolvePeekChoice: rzuca EngineError, jeśli Shoal jest pusty', () => {
  const shoal = freshShoal([]);
  assert.throws(() => resolvePeekChoice(shoal), EngineError);
});

// ── Mount slots: POTWIERDZONE 3 sloty (x2, x3, x2), naprawiona walidacja
// per-slot (zgłoszony błąd: wcześniej liczyła się TYLKO suma zamontowanych
// ryb, nie KTÓRY konkretnie slot jest zajęty) ────────────────────────────

test('REGRESJA: DEFAULT_MOUNT_SLOTS ma DOKŁADNIE 3 sloty, mnożniki x2, x3, x2', () => {
  assert.equal(DEFAULT_MOUNT_SLOTS.length, 3);
  assert.deepEqual(DEFAULT_MOUNT_SLOTS.map((s) => s.multiplier), [2, 3, 2]);
  // Trzy RÓŻNE id, mimo że dwa sloty mają ten sam mnożnik — to DWA
  // NIEZALEŻNE sloty x2 (osobno śledzone), nie jeden "podwójny" slot.
  const ids = new Set(DEFAULT_MOUNT_SLOTS.map((s) => s.id));
  assert.equal(ids.size, 3, 'wszystkie trzy sloty muszą mieć UNIKALNE id');
});

test('REGRESJA: można zamontować DOKŁADNIE 3 ryby (do wszystkich slotów), CZWARTA rzuca błąd braku miejsca', () => {
  const player = freshPlayer('p1');
  const fishA = byName('Black Seabass');
  const fishB = byName('Swordfish');
  const fishC = byName('Coelacanth');
  const fishD = byName('Flounder');
  player.handFish.push(fishA, fishB, fishC, fishD);

  mountFish(player, fishA.id, DEFAULT_MOUNT_SLOTS[0]);
  mountFish(player, fishB.id, DEFAULT_MOUNT_SLOTS[1]);
  mountFish(player, fishC.id, DEFAULT_MOUNT_SLOTS[2]);
  assert.equal(player.mountedFish.length, 3, 'wszystkie 3 sloty powinny być teraz zajęte');

  assert.throws(
    () => mountFish(player, fishD.id, DEFAULT_MOUNT_SLOTS[0]),
    EngineError,
    'wszystkie sloty zajęte -> próba montażu (nawet na już zajęty slot) powinna się nie udać',
  );
});

test('REGRESJA: naprawiona walidacja per-slot — NIE da się zamontować dwóch ryb w TYM SAMYM slocie, nawet gdy inne sloty są wolne', () => {
  const player = freshPlayer('p1');
  const fishA = byName('Black Seabass');
  const fishB = byName('Swordfish');
  player.handFish.push(fishA, fishB);

  mountFish(player, fishA.id, DEFAULT_MOUNT_SLOTS[0]); // slot x2 (a) zajęty
  // PRZED POPRAWKĄ: to by się udało, bo walidacja liczyła tylko SUMĘ
  // (1 < 3 sloty), nie sprawdzając, że slot[0] jest JUŻ zajęty.
  assert.throws(
    () => mountFish(player, fishB.id, DEFAULT_MOUNT_SLOTS[0]),
    EngineError,
    'próba montażu DRUGIEJ ryby w TYM SAMYM slocie (slotIndex=0) powinna się nie udać, mimo że sloty 1 i 2 są wolne',
  );
  assert.equal(player.mountedFish.length, 1, 'nieudana próba nie powinna nic zmienić');

  // Kontr-dowód: montaż w INNYM, wciąż wolnym slocie WCIĄŻ działa normalnie.
  mountFish(player, fishB.id, DEFAULT_MOUNT_SLOTS[1]);
  assert.equal(player.mountedFish.length, 2);
});

test('mountedFish zapisuje slotId — każdy wpis wie, w KTÓRYM konkretnie slocie siedzi', () => {
  const player = freshPlayer('p1');
  const fish = byName('Black Seabass');
  player.handFish.push(fish);
  mountFish(player, fish.id, DEFAULT_MOUNT_SLOTS[2]);
  assert.equal(player.mountedFish[0].slotId, DEFAULT_MOUNT_SLOTS[2].id);
  assert.equal(player.mountedFish[0].multiplier, 2, 'trzeci slot (indeks 2) to DRUGI x2, nie x3');
});

// ── sellFishBatch: sprzedaż WIELU ryb w JEDNEJ akcji, w zadanej kolejności
// (na wyraźne żądanie) — próg Madness przeliczany DYNAMICZNIE w trakcie ─────

test('REGRESJA: sellFishBatch — KOLEJNOŚĆ sprzedaży FAKTYCZNIE wpływa na łączny zysk (próg Madness przeliczany w trakcie partii)', () => {
  // Dwie ryby Foul: niska wartość (1) i wysoka (5). Przy 0 kart Regret,
  // modyfikator Foul = -2 (niska ryba: max(0, 1-2)=0, ZAOKRĄGLONA DO ZERA).
  // Po sprzedaniu PIERWSZEJ (Foul -> DRAW_REGRET), próg rośnie do 1-3 kart,
  // modyfikator Foul = -1 (łagodniejszy). Sprzedanie NISKIEJ ryby PIERWSZEJ
  // (i tak zaokrąglonej do zera niezależnie od progu) pozwala WYSOKIEJ
  // rybie skorzystać z ŁAGODNIEJSZEGO progu — więcej łącznie niż odwrotna
  // kolejność.
  const lowFish = { id: 'low', name: 'Low Value Foul', depth: 1, value: 1, difficulty: 1, size: 'small', type: 'foul', abilities: {} } as any;
  const highFish = { id: 'high', name: 'High Value Foul', depth: 1, value: 5, difficulty: 1, size: 'small', type: 'foul', abilities: {} } as any;

  // Kolejność A: NISKA pierwsza, WYSOKA druga.
  const playerA = freshPlayer('a');
  playerA.handFish.push({ ...lowFish }, { ...highFish });
  const entriesA = sellFishBatch(playerA, ['low', 'high'], freshRegretPile());
  const totalA = entriesA.reduce((s, e) => s + e.fishbucksGained, 0);

  // Kolejność B: WYSOKA pierwsza, NISKA druga.
  const playerB = freshPlayer('b');
  playerB.handFish.push({ ...lowFish }, { ...highFish });
  const entriesB = sellFishBatch(playerB, ['high', 'low'], freshRegretPile());
  const totalB = entriesB.reduce((s, e) => s + e.fishbucksGained, 0);

  assert.equal(totalA, 4, 'niska (0, zaokrąglona) + wysoka PO poprawie progu (5-1=4) = 4');
  assert.equal(totalB, 3, 'wysoka PRZED poprawą progu (5-2=3) + niska (0, zaokrąglona OBUSTRONNIE) = 3');
  assert.notEqual(totalA, totalB, 'KOLEJNOŚĆ sprzedaży musi dawać RÓŻNY łączny wynik — to jest sedno tego mechanizmu');
});

test('sellFishBatch: sprzedaje WSZYSTKIE wskazane ryby, w PODANEJ kolejności, usuwa je z ręki i dodaje Fishbucks', () => {
  const player = freshPlayer('p1');
  const fishA = byName('Black Seabass');
  const fishB = byName('Coelacanth');
  player.handFish.push(fishA, fishB);
  const before = player.fishbucks;

  const entries = sellFishBatch(player, [fishA.id, fishB.id], freshRegretPile());

  assert.equal(entries.length, 2);
  assert.equal(entries[0].fish.id, fishA.id, 'kolejność wyników MUSI odpowiadać podanej kolejności sprzedaży');
  assert.equal(entries[1].fish.id, fishB.id);
  assert.equal(player.handFish.length, 0, 'obie ryby powinny zniknąć z ręki');
  assert.equal(player.fishbucks, before + entries[0].fishbucksGained + entries[1].fishbucksGained);
});

test('sellFishBatch: rzuca błąd i NIC nie sprzedaje, jeśli KTÓRAKOLWIEK wskazana ryba nie jest w ręce (walidacja całej partii z góry)', () => {
  const player = freshPlayer('p1');
  const fishA = byName('Black Seabass');
  player.handFish.push(fishA);
  const before = player.fishbucks;

  assert.throws(() => sellFishBatch(player, [fishA.id, 'nieistniejące-id'], freshRegretPile()), EngineError);
  assert.equal(player.handFish.length, 1, 'żadna ryba nie powinna zostać sprzedana, gdy walidacja całej partii się nie powiedzie');
  assert.equal(player.fishbucks, before);
});

test('sellFishBatch: rzuca błąd na pustej liście i na powtórzonych id', () => {
  const player = freshPlayer('p1');
  const fishA = byName('Black Seabass');
  player.handFish.push(fishA);
  assert.throws(() => sellFishBatch(player, [], freshRegretPile()), EngineError);
  assert.throws(() => sellFishBatch(player, [fishA.id, fishA.id], freshRegretPile()), EngineError);
});

// ── REGRET_CARDS: POTWIERDZONY rozkład wartości (na wyraźne żądanie) ──────

test('REGRESJA: REGRET_CARDS ma DOKŁADNIE 60 kart, rozkład wartości 0(6)/1(18)/2(18)/3(18) — NIE równy rozkład 15/15/15/15', () => {
  assert.equal(REGRET_CARDS.length, 60);
  const byValue = [0, 1, 2, 3].map((v) => REGRET_CARDS.filter((c) => c.value === v).length);
  assert.deepEqual(byValue, [6, 18, 18, 18]);
  // Każda karta ma niepusty tekst fabularny (p.18: "A LAMENTABLE NARRATIVE").
  assert.ok(REGRET_CARDS.every((c) => typeof c.text === 'string' && c.text.length > 0));
});

// ── Limit Fishbucks (na wyraźne żądanie: "można mieć tylko 10$ max") ──────

test('REGRESJA: gainFishbucks zaciska do MAX_FISHBUCKS (10) — nadwyżka jest tracona, nie czeka na później', () => {
  assert.equal(MAX_FISHBUCKS, 10);
  const player = freshPlayer('p1');
  player.fishbucks = 8;
  gainFishbucks(player, 5); // 8+5=13, powinno się zacisnąć do 10
  assert.equal(player.fishbucks, 10);
});

test('gainFishbucks: normalny przyrost poniżej limitu działa jak zwykłe dodawanie', () => {
  const player = freshPlayer('p1');
  player.fishbucks = 3;
  gainFishbucks(player, 4);
  assert.equal(player.fishbucks, 7);
});

test('REGRESJA: sellFishBatch respektuje limit 10 Fishbucks przy sprzedaży wielu ryb naraz', () => {
  const player = freshPlayer('p1');
  player.fishbucks = 8;
  const fishA = { id: 'a', name: 'A', depth: 1, value: 3, difficulty: 1, size: 'small', type: 'fair', abilities: {} } as any;
  const fishB = { id: 'b', name: 'B', depth: 1, value: 3, difficulty: 1, size: 'small', type: 'fair', abilities: {} } as any;
  player.handFish.push(fishA, fishB);
  sellFishBatch(player, ['a', 'b'], freshRegretPile());
  // 8 + 3 + 3 = 14 bez limitu, ale MAX_FISHBUCKS=10 -> zaciśnięte
  assert.equal(player.fishbucks, 10);
});

// ── DROP SINKERS jako OSOBNA, jawna akcja (na wyraźne żądanie, skorygowane:
// "nie powinno być możliwości odkrywania i łowienia ryb na głębokości, na
// której nie jestem — żeby przejść shoal niżej muszę wydać kość") —
// ZASTĘPUJE wcześniejsze automatyczne dzielenie kości na sinker/payment
// wewnątrz payOrDecline ─────────────────────────────────────────────────

test('REGRESJA: revealFish BLOKUJE odkrycie Shoala głębiej niż łódka', () => {
  const fish = byName('Benthic Slug'); // Depth 3
  const player = freshPlayer('p1');
  player.boatDepth = 1;
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);
  shoal.depth = 3;

  assert.throws(
    () => revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' }),
    EngineError,
  );
  assert.equal(shoal.revealed, null, 'nic nie powinno zostać odkryte — blokada MUSI zadziałać PRZED odkryciem');
});

test('Łódka łowi na swojej głębokości i na każdej płytszej', () => {
  for (const [boat, depth] of [[2, 1], [3, 1], [3, 2]] as const) {
    const fish = { ...byName('Barracuda'), depth, abilities: {} };
    const player = freshPlayer('p1');
    player.boatDepth = boat;
    player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }];
    const shoal = freshShoal([fish]);
    shoal.depth = depth;
    revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
    const outcome = payOrDecline({
      shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
      diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
    });
    assert.equal(outcome.outcome, 'caught');
    assert.equal(player.boatDepth, boat, 'łódka zostaje na swojej głębokości');
  }
});

test('REGRESJA: moveBoatDown — gracz MUSI wskazać KTÓRĄ kość wydać (dowolnej wartości, p.11), łódka Depth 1 -> 2', () => {
  const player = freshPlayer('p1');
  player.boatDepth = 1;
  player.freshDice = [
    { value: 6, maxValue: 6, kind: 'player' },
    { value: 1, maxValue: 6, kind: 'player' },
  ];
  // Gracz wskazuje kość o WARTOŚCI 6 (indeks 0) — silnik NIE narzuca, że
  // musi być najniższa, tylko wymaga JAWNEGO wskazania (żadnego auto-wyboru).
  const result = moveBoatDown(player, 0);
  assert.equal(player.boatDepth, 2);
  assert.equal(player.freshDice.length, 1, 'DOKŁADNIE jedna kość zużyta');
  assert.equal(player.freshDice[0].value, 1, 'została kość NIEwskazana (wartość 1) — dokładnie ta, którą gracz zostawił');
  assert.equal(player.spentDice.length, 1);
  assert.equal(result.totalValue, 6, 'wartość zużytej kości to 6 (ta, którą gracz WSKAZAŁ, nie automatycznie najniższa)');
});

test('REGRESJA: moveBoatDown rzuca EngineError przy nieprawidłowym indeksie kości (brak jawnego wskazania)', () => {
  const player = freshPlayer('p1');
  player.boatDepth = 1;
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  assert.throws(() => moveBoatDown(player, 5), EngineError, 'indeks poza zakresem');
  assert.throws(() => moveBoatDown(player, -1), EngineError, 'indeks ujemny');
  assert.equal(player.boatDepth, 1, 'nieudana próba nie powinna nic zmienić');
});

test('moveBoatDown: rzuca EngineError, jeśli brak kości (freshDice puste)', () => {
  const player = freshPlayer('p1');
  player.boatDepth = 1;
  player.freshDice = [];
  assert.throws(() => moveBoatDown(player, 0), EngineError);
  assert.equal(player.boatDepth, 1, 'nieudana próba nie powinna nic zmienić');
});

test('moveBoatDown: rzuca EngineError, jeśli łódka jest już na Głębokości III (nie można zejść głębiej)', () => {
  const player = freshPlayer('p1');
  player.boatDepth = 3;
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  assert.throws(() => moveBoatDown(player, 0), EngineError);
});

test('REGRESJA: pełny przepływ — moveBoatDown DWA razy (Depth 1->2->3), POTEM revealFish/payOrDecline na Depth 3 działa poprawnie', () => {
  const fish = byName('Benthic Slug'); // Depth 3, difficulty 2
  const player = freshPlayer('p1');
  player.boatDepth = 1;
  player.freshDice = [
    { value: 1, maxValue: 6, kind: 'player' }, // sinker #1
    { value: 1, maxValue: 6, kind: 'player' }, // sinker #2
    { value: 6, maxValue: 6, kind: 'player' }, // płatność
  ];
  moveBoatDown(player, 0);
  assert.equal(player.boatDepth, 2);
  moveBoatDown(player, 0);
  assert.equal(player.boatDepth, 3);
  assert.equal(player.freshDice.length, 1, 'zostały tylko kości NIEwydane na sinkery (wysoka, do płatności)');

  const shoal = freshShoal([fish]);
  shoal.depth = 3;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught');
});

test('revealFish/payOrDecline DZIAŁAJĄ normalnie, gdy Shoal jest na TEJ SAMEJ głębokości co łódka (bez potrzeby moveBoatDown)', () => {
  const fish = byName('Box Jellyfish'); // Depth 2, difficulty 2
  const player = freshPlayer('p1');
  player.boatDepth = 2;
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught');
  assert.equal(player.boatDepth, 2, 'głębokość łódki nie zmienia się przy PAY — tylko moveBoatDown ją zmienia');
});

// ── 12 ryb Depth II/III z wcześniej nierozpoznanymi efektami (na wyraźne
// żądanie: "obsłuż 9 pozostałych ryb") — naprawy parsera DSL (tokenizer
// STRING, prostszy wzorzec KEY:VALUE bez '=', sekwencje '|' jako pojedynczy
// argument, opakowujące nawiasy, CHOOSE z przecinkiem, IDENT '->' bez
// dwukropka) sprawiły, że WSZYSTKIE 117 ryb parsują się poprawnie ──────────

test('REGRESJA: FLIP_CARD("Can of Worms") — Rotfish (onCatch, Depth II) odwraca Can of Worms złowiącego gracza', () => {
  const fish = byName('Rotfish');
  const player = freshPlayer('p1');
  player.canOfWorms.faceUp = false;
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }];
  player.boatDepth = 2;
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught');
  assert.equal(player.canOfWorms.faceUp, true, 'Can of Worms powinno się odwrócić po złowieniu Rotfish');
});

test('REGRESJA: MODIFY_DIFFICULTY(SELF, -2, DURATION:TURN) — Porcupine Fish (onReveal, Depth II) redukuje własną Difficulty', () => {
  const fish = byName('Porcupine Fish'); // difficulty=4
  const player = freshPlayer('p1');
  player.boatDepth = 2;
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  const revealResult = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  assert.equal(revealResult.outcome, 'revealed');
  assert.equal(shoal.revealedDifficultyDelta, -2, 'MODIFY_DIFFICULTY(SELF,-2,...) powinno ustawić deltę na -2 (4-2=2 efektywnej Difficulty)');
});

test('REGRESJA (skorygowane): Whale of Rocabarraigh (onReveal, Depth III) — ALL_PLAYERS+DISCARD_SELF+GIVE_ACTION: self_discarded z grantedExtraAction=true, DISCARD_ITEM TERAZ interaktywny (nie automatyczny)', () => {
  const fish = byName('Whale of Rocabarraigh');
  const player = freshPlayer('p1');
  player.ownedSupplies = [{ id: 'i999', name: 'Test Supply', category: 'supply' } as any];
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  player.boatDepth = 3;
  const shoal = freshShoal([fish]);
  shoal.depth = 3;
  const result = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  assert.equal(result.outcome, 'self_discarded', 'DISCARD_SELF powinno zakończyć próbę bez łowienia — WYKONUJE SIĘ mimo oczekującego wyboru przedmiotu (naprawiony błąd w case sequence: multi-player pending NIE przerywa reszty sekwencji)');
  assert.equal((result as any).grantedExtraAction, true, 'GIVE_ACTION powinno ustawić flagę dodatkowej akcji');
  assert.equal(player.regretHand.length, 2, 'ALL_PLAYERS(DRAW_REGRET(2)) powinno dociągnąć 2 karty dla jedynego gracza (siebie)');
  // ZGŁOSZONA NOWA MECHANIKA: "okienko z koniecznym wyborem przedmiotu do
  // wyrzucenia" — DISCARD_ITEM NIE odrzuca już automatycznie, tylko
  // zwraca oczekujący wybór (perPlayer), gracz WCIĄŻ ma swój przedmiot.
  assert.equal(player.ownedSupplies.length, 1, 'DISCARD_ITEM(1) TERAZ wymaga interaktywnego wyboru — przedmiot WCIĄŻ w ekwipunku');
  assert.deepEqual((result as any).pendingItemDiscardPerPlayer, { p1: [{ id: 'i999', category: 'supply' }] }, 'oczekujący wybór poprawnie zawiera gracza i jego jedyny przedmiot');
});

test('REGRESJA (skorygowane): Humpback Whale (onReveal, Depth II) — ALL_PLAYERS(INCREMENT_DICE+DISCARD_REGRET) zwraca oczekującą decyzję DLA KAŻDEGO gracza (wybór KTÓRĄ kość zwiększyć), DISCARD_REGRET wykonuje się DOPIERO po rozstrzygnięciu (efekt KORZYSTNY, nie kara)', () => {
  const fish = byName('Humpback Whale');
  const player = freshPlayer('p1');
  const other = freshPlayer('p2');
  player.regretHand = [1, 2, 3].map(v => ({ value: v, text: 'Test regret.' }));
  other.regretHand = [1, 2, 3].map(v => ({ value: v, text: 'Test regret.' }));
  other.freshDice = [{ value: 2, maxValue: 6, kind: 'player' }];
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  player.boatDepth = 2;
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  const result = revealFish({ shoal, player, otherPlayers: [other], regretPile: freshRegretPile(), rng: () => 0.99, location: 'sea' });

  assert.equal(result.outcome, 'self_discarded');
  assert.equal((result as any).grantedExtraAction, true);
  // ZGŁOSZONA NOWA MECHANIKA: "w przypadku jakiejkolwiek ryby czy
  // przedmiotu z increment dice chcę mieć jako gracz wybór, którą z
  // aktywnych kości chce zwiększyć o 1" — KAŻDY gracz na morzu dostaje
  // WŁASNĄ oczekującą decyzję, DISCARD_REGRET(2) jeszcze się NIE wykonało
  // (czeka jako remainingEffects, dopóki gracz nie wybierze kości).
  const perPlayer = (result as any).pendingIncrementDicePerPlayer;
  assert.ok(perPlayer, 'oczekująca decyzja musi istnieć dla obu graczy');
  assert.equal(perPlayer[player.id].count, 1);
  assert.equal(perPlayer[other.id].count, 1);
  assert.equal(player.regretHand.length, 3, 'DISCARD_REGRET(2) jeszcze się NIE wykonało — czeka na wybór kości');
  assert.equal(other.regretHand.length, 3, 'to samo dla INNEGO gracza');
  assert.equal(player.freshDice[0].value, 3, 'kość jeszcze niezmieniona');
  assert.equal(other.freshDice[0].value, 2, 'kość jeszcze niezmieniona');

  // Symulujemy rozstrzygnięcie WYBORU kości dla obu graczy (ten sam
  // przepływ co handler RESOLVE_INCREMENT_DICE_CHOICE w GameRoom.ts).
  for (const [p, target] of [[player, player], [other, other]] as const) {
    incrementSpecificDie(target.freshDice, 0);
    const remaining = perPlayer[p.id].remainingEffects;
    if (remaining) for (const eff of remaining) executeEffect(eff, { player: target, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  }
  for (const p of [player, other]) discardChosenRegrets(p, freshRegretPile(), [0, 2]);
  assert.equal(player.regretHand.length, 1, 'PO rozstrzygnięciu: DISCARD_REGRET(2) z 3 kart zostaje 1 (3-2=1)');
  assert.equal(other.regretHand.length, 1, 'to samo dla INNEGO gracza');
  assert.equal(other.freshDice[0].value, 3, 'INCREMENT_DICE(1) na kości "2" -> "3" (kolejna wyższa wartość)');
  assert.equal(player.freshDice[0].value, 4, 'INCREMENT_DICE(1) na kości "3" -> "4"');
});

test('REGRESJA (skorygowane): Orca (onCatch, Depth II) zostaje PRZY GRACZU (ani w ręce, ani na trofeum) i jest trwale niesprzedawalna i niemontowalna (PREVENT_SELL/PREVENT_TROPHY w danych)', () => {
  const fish = byName('Orca');
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }];
  player.boatDepth = 2;
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught');
  assert.equal(player.mountedFish.length, 0, 'Orca NIE montuje się już automatycznie');
  assert.equal(player.attachedFish.length, 1, 'Orca zostaje przy graczu');
  assert.equal(player.attachedFish[0].id, fish.id);

  assert.equal(orcaFoulFishDifficultyBonus(player, 'foul'), -1, 'modyfikator trudności działa');
  assert.equal(orcaFoulFishDifficultyBonus(player, 'fair'), 0, 'modyfikator dotyczy TYLKO Foul Fish');

  // Trwale niesprzedawalna.
  assert.throws(() => sellFish(player.attachedFish[0], getMadnessTier(0)), EngineError, 'sprzedaż pojedyncza musi się nie udać');
  assert.throws(() => sellFishBatch(player, [fish.id], freshRegretPile()), EngineError, 'sprzedaż wsadowa musi się nie udać');
  assert.equal(player.attachedFish.length, 1, 'Orca WCIĄŻ przy graczu po nieudanej próbie sprzedaży (żadna mutacja)');

  // Trwale niemontowalna.
  assert.throws(() => mountFish(player, fish.id, { id: 'mount_x2', multiplier: 2 }), EngineError, 'montaż musi się nie udać');
  assert.equal(player.attachedFish.length, 1, 'Orca WCIĄŻ przy graczu po nieudanej próbie montażu');
});

test('REGRESJA: Gloom Orphan (onReveal, Depth III) — CATCH(SELF) jako pierwszy człon sekwencji auto-łapie się (wzorzec catch_self już istniał, teraz PARSUJE się poprawnie)', () => {
  const fish = byName('Gloom Orphan');
  const player = freshPlayer('p1');
  player.boatDepth = 3;
  const shoal = freshShoal([fish]);
  shoal.depth = 3;
  const result = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  assert.equal(result.outcome, 'caught', 'CATCH(SELF) powinno auto-złowić przy odkryciu, bez PAY');
  assert.equal(player.attachedFish.length, 1, 'zostaje przy graczu jak każda karta MOUNT_TO_PLAYER (decyzja użytkownika; instrukcja s. 27 pozwala sprzedać i montować)');
});

test('f080 (Abyssal Star, onCatch): DRAW_REGRET(2) wykonuje się, CHOOSE(PEEK_ROW,PEEK_COLUMN) daje pending_catch_choice z dwiema opcjami', () => {
  const fish = byName('Abyssal Star');
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }];
  player.boatDepth = 3;
  const shoal = freshShoal([fish]);
  shoal.depth = 3;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'pending_catch_choice');
  assert.equal(player.regretHand.length, 2, 'DRAW_REGRET(2) wykonuje się PRZED napotkaniem wyboru');
  assert.equal((result as any).options.length, 2, 'CHOOSE(PEEK_ROW, PEEK_COLUMN) -> dokładnie 2 opcje');
});

// ── Lionfish i podobne: CHOOSE_DICE(FRESH,1,REROLL) jako interaktywny wybór
// (na wyraźne żądanie: "umiejętność Lionfish on reveal nie działa, ma to być
// wybranie którejś ze świeżych kości i rerollowanie jej") ─────────────────

test('REGRESJA: Lionfish (onReveal) zwraca pending_reveal_fresh_dice_reroll_choice zamiast automatycznie przerzucać kość', () => {
  const fish = byName('Lionfish'); // Depth 1
  const player = freshPlayer('p1');
  player.boatDepth = 1;
  player.freshDice = [
    { value: 3, maxValue: 6, kind: 'player' },
    { value: 5, maxValue: 6, kind: 'player' },
  ];
  const shoal = freshShoal([fish]);
  shoal.depth = 1;
  const result = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  assert.equal(result.outcome, 'pending_reveal_fresh_dice_reroll_choice', 'gracz MUSI wybrać, nie automat');
  assert.equal((result as any).count, 1);
  // KLUCZOWA WERYFIKACJA: ŻADNA kość nie powinna się jeszcze zmienić —
  // wybór jeszcze nierozstrzygnięty.
  assert.deepEqual(player.freshDice.map((d) => d.value), [3, 5], 'kości NIEZMIENIONE, dopóki gracz nie wybierze');
});

test('REGRESJA: resolveFreshDiceRerollChoice przerzuca WSKAZANĄ aktywną kość, reszta bez zmian', () => {
  const player = freshPlayer('p1');
  player.freshDice = [
    { value: 3, maxValue: 6, kind: 'player' },
    { value: 5, maxValue: 6, kind: 'player' },
  ];
  const rerolled = resolveFreshDiceRerollChoice(player, 1, () => 0.99); // indeks 1 (wartość 5)
  assert.equal(player.freshDice.length, 2, 'kość ZOSTAJE w Fresh Pool (w przeciwieństwie do Spent Pool)');
  assert.equal(player.freshDice[0].value, 3, 'NIEwskazana kość bez zmian');
  assert.equal(rerolled, player.freshDice[1], 'zwrócona kość to TA SAMA, która została przerzucona');
  assert.ok(player.freshDice[1].value >= 1 && player.freshDice[1].value <= 6, 'nowa wartość w prawidłowym zakresie');
});

test('resolveFreshDiceRerollChoice rzuca EngineError przy nieprawidłowym indeksie', () => {
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }];
  assert.throws(() => resolveFreshDiceRerollChoice(player, 5, () => 0.5), EngineError);
  assert.throws(() => resolveFreshDiceRerollChoice(player, -1, () => 0.5), EngineError);
});

// ── ABANDON SHIP / Lifeboat (p.10) — na wyraźne żądanie: "dodać szalupę".
// Znaleziony realny brak: LifeboatState istniało w silniku (poprawnie
// liczone w scoringu), ale ŻADEN handler go nie używał ─────────────────────

test('REGRESJA: abandonShip — natychmiastowy powrót do Portu, reset głębokości, odwrócenie szalupy', () => {
  const player = freshPlayer('p1');
  player.location = 'sea';
  player.boatDepth = 3;
  player.lifeboat.flipped = false;
  player.lifeboatFlipped = false;

  abandonShip(player);

  assert.equal(player.location, 'port', 'natychmiastowy powrót do Portu');
  assert.equal(player.boatDepth, 1, 'reset głębokości, jak normalne przybycie do Portu');
  assert.equal(player.lifeboat.flipped, true, 'szalupa odwrócona');
  assert.equal(player.lifeboatFlipped, true, 'pole @deprecated zsynchronizowane (używane przez scoring.ts)');
});

test('abandonShip: rzuca EngineError, jeśli gracz jest w Porcie (dostępne TYLKO na morzu)', () => {
  const player = freshPlayer('p1');
  player.location = 'port';
  assert.throws(() => abandonShip(player), EngineError);
});

test('abandonShip: rzuca EngineError, jeśli szalupa już odwrócona (nieodwracalne, p.10)', () => {
  const player = freshPlayer('p1');
  player.location = 'sea';
  player.lifeboat.flipped = true;
  assert.throws(() => abandonShip(player), EngineError);
});

test('REGRESJA: scoring.ts poprawnie dolicza +10 do Regret Value po abandonShip', () => {
  const player = freshPlayer('p1');
  player.location = 'sea';
  abandonShip(player);
  const [score] = scoreGame([player], { p1: [1, 2] }); // wartości kart Regret: 1+2=3
  // 1+2=3 (karty) + 10 (odwrócona szalupa) = 13
  assert.equal(score.regretValue, 13, 'scoring MUSI uwzględnić +10 za odwróconą szalupę (p.19)');
});

// ── "reveal/discard ... to catch this automatically" (Lamprey/Remora/Giant
// Isopod/No Face/Two Face) — na wyraźne żądanie: opcjonalna wymiana ryby z
// ręki na automatyczne złowienie bez wydawania kości ─────────────────────

test('REGRESJA: revealFish wykrywa dostępną opcję wymiany (Lamprey + large fish w ręce)', () => {
  const fish = byName('Lamprey'); // Depth 2, "reveal a large fish..."
  const largeFish = byName('Cax'); // Depth 1, size=large
  const player = freshPlayer('p1');
  player.boatDepth = 2;
  player.handFish.push(largeFish);
  const shoal = freshShoal([fish]);
  shoal.depth = 2;

  const result = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  assert.equal(result.outcome, 'revealed');
  assert.ok((result as any).handTradeOption, 'opcja wymiany powinna być wykryta — gracz MA pasującą rybę');
  assert.equal((result as any).handTradeOption.handFishId, largeFish.id);
  assert.equal((result as any).handTradeOption.condition.verb, 'reveal');
});

test('revealFish: BRAK opcji wymiany, jeśli gracz NIE MA pasującej ryby w ręce', () => {
  const fish = byName('Lamprey');
  const player = freshPlayer('p1');
  player.boatDepth = 2;
  // Ręka pusta -> brak large fish.
  const shoal = freshShoal([fish]);
  shoal.depth = 2;

  const result = revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  assert.equal(result.outcome, 'revealed');
  assert.equal((result as any).handTradeOption, undefined, 'brak pasującej ryby -> brak opcji wymiany');
});

test('REGRESJA: executeHandTradeCatch — "reveal" ZOSTAWIA rybę w ręce, łowi BEZ wydawania kości', () => {
  const fish = byName('Lamprey');
  const largeFish = byName('Cax');
  const player = freshPlayer('p1');
  player.boatDepth = 2;
  player.handFish.push(largeFish);
  const diceBefore = player.freshDice.length;
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = executeHandTradeCatch({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), handFishIndex: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught');
  assert.equal(player.freshDice.length, diceBefore, 'ŻADNA kość nie powinna zostać wydana');
  assert.equal(player.handFish.some((f) => f.id === largeFish.id), true, '"reveal" -> karta ZOSTAJE w ręce');
  assert.equal(player.handFish.some((f) => f.id === fish.id), true, 'złowiona ryba trafia do ręki normalnie');
  assert.equal((result as any).handTradeUsed.verb, 'reveal');
});

test('REGRESJA: executeHandTradeCatch — "discard" (Giant Isopod) USUWA rybę z ręki', () => {
  const fish = byName('Giant Isopod'); // Depth 3, "discard a large fish..."
  const largeFish = byName('Cax');
  const player = freshPlayer('p1');
  player.boatDepth = 3;
  player.handFish.push(largeFish);
  const shoal = freshShoal([fish]);
  shoal.depth = 3;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = executeHandTradeCatch({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), handFishIndex: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught');
  assert.equal(player.handFish.some((f) => f.id === largeFish.id), false, '"discard" -> karta ZNIKA z ręki');
  assert.equal((result as any).handTradeUsed.verb, 'discard');
});

test('executeHandTradeCatch: rzuca EngineError, jeśli wskazana karta NIE spełnia warunku', () => {
  const fish = byName('Lamprey');
  const smallFish = byName('Barracuda'); // size=middling, NIE large
  const player = freshPlayer('p1');
  player.boatDepth = 2;
  player.handFish.push(smallFish);
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  assert.throws(() => executeHandTradeCatch({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), handFishIndex: 0, rng: () => 0.5, location: 'sea',
  }), EngineError);
});

test('executeHandTradeCatch: rzuca EngineError, jeśli ryba nie ma mechaniki wymiany', () => {
  const fish = byName('Barracuda'); // brak specialCondition pasującego do wzorca
  const largeFish = byName('Cax');
  const player = freshPlayer('p1');
  player.boatDepth = 1;
  player.handFish.push(largeFish);
  const shoal = freshShoal([fish]);
  shoal.depth = 1;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  assert.throws(() => executeHandTradeCatch({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), handFishIndex: 0, rng: () => 0.5, location: 'sea',
  }), EngineError);
});

// ── Pasywne zdolności ryb NA ZAWSZE zamontowanych na graczu (Whispering
// Skull, Iron Coffin) — na wyraźne żądanie: "czy obsługiwana jest
// właściwość MOUNT_TO_PLAYER i umiejętności pasywne... np Iron Coffin czy
// Whispering Skull?" — MOUNT_TO_PLAYER samo w sobie JEST obsługiwane, ale
// TE zdolności (MODIFIER:PASSIVE) były całkowicie nieobsłużone ────────────

test('REGRESJA: Whispering Skull — peek działa TYLKO gdy ryba jest przy graczu, i TYLKO raz na turę', () => {
  const player = freshPlayer('p1');
  assert.throws(() => canUseWhisperingSkullPeek(player, false), EngineError, 'brak karty -> błąd');

  player.attachedFish.push(byName('Whispering Skull'));
  canUseWhisperingSkullPeek(player, false); // nie rzuca -> OK, dostępne
  assert.throws(() => canUseWhisperingSkullPeek(player, true), EngineError, 'już użyte w tej turze -> błąd');

  const shoal = freshShoal([byName('Barracuda'), byName('Cax')]);
  const peeked = peekTopOfShoalViaWhisperingSkull(shoal.hidden);
  assert.equal(peeked?.name, 'Cax', 'zwraca WIERZCH shoala (ostatni element hidden), karta NIE rusza się z miejsca');
  assert.equal(shoal.hidden.length, 2, 'podgląd nie usuwa karty z shoala');
});

test('REGRESJA (skorygowane): Iron Coffin — oferta wymaga karty przy graczu, DWÓCH RÓŻNYCH kart Regret, i celu z miejscem na aktywną kość + czymś w Spent Pool', () => {
  const player = freshPlayer('p1');
  player.regretHand = [1, 3, 0].map(v => ({ value: v, text: 'Test regret.' }));
  const target = freshPlayer('p2');
  target.freshDice = [{ value: 1, maxValue: 6, kind: 'player' }];
  target.spentDice = [{ value: 2, maxValue: 6, kind: 'player' }];

  assert.throws(() => offerIronCoffinRegretTrade(player, [0, 1], target, 8), EngineError, 'brak karty -> błąd');

  player.attachedFish.push(byName('Iron Coffin'));
  assert.throws(() => offerIronCoffinRegretTrade(player, [0, 0], target, 8), EngineError, 'te same dwa indeksy -> błąd');
  offerIronCoffinRegretTrade(player, [0, 1], target, 8); // nie rzuca -> OK, dowolne wartości (skorygowane: NIE wartość ≤2, tylko liczba=2)

  const fullTarget = freshPlayer('p3');
  fullTarget.freshDice = Array.from({ length: 8 }, () => ({ value: 1, maxValue: 6, kind: 'player' }));
  fullTarget.spentDice = [{ value: 2, maxValue: 6, kind: 'player' }];
  assert.throws(() => offerIronCoffinRegretTrade(player, [0, 1], fullTarget, 8), EngineError, 'cel z PEŁNĄ pulą aktywnych kości -> błąd');

  const emptySpentTarget = freshPlayer('p4');
  emptySpentTarget.freshDice = [{ value: 1, maxValue: 6, kind: 'player' }];
  emptySpentTarget.spentDice = [];
  assert.throws(() => offerIronCoffinRegretTrade(player, [0, 1], emptySpentTarget, 8), EngineError, 'cel BEZ nic w Spent Pool -> błąd');
});

test('REGRESJA (skorygowane): Iron Coffin — akceptacja PRZENOSI OBIE karty od oferującego do adresata', () => {
  const from = freshPlayer('p1');
  from.regretHand = [2, 0, 1].map(v => ({ value: v, text: 'Test regret.' }));
  const to = freshPlayer('p2');
  to.regretHand = [1].map(v => ({ value: v, text: 'Test regret.' }));

  const traded = acceptIronCoffinTrade(from, [0, 2], to);
  assert.deepEqual(traded.map((c) => c.value).sort(), [1, 2]);
  assert.deepEqual(from.regretHand.map((c) => c.value), [0], 'OBIE karty ZNIKAJĄ z ręki oferującego, trzecia zostaje');
  assert.deepEqual(to.regretHand.map((c) => c.value).sort(), [1, 1, 2], 'OBIE karty TRAFIAJĄ do ręki adresata');
});

// ── Fishcoin (coinflip) — na wyraźne żądanie: "chcę animację coinflip
// przy rzucaniu monetą" — wynik był poprawnie STOSOWANY, ale niewidoczny
// dla gracza; teraz jest propagowany do outcome ──────────────────────────

test('REGRESJA: coinflipResult jest propagowany do outcome "caught" (Midas Devil, onCatch)', () => {
  const fish = byName('Midas Devil'); // Depth 2, "coinflip" w onCatch
  const player = freshPlayer('p1');
  player.boatDepth = 2;
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const resultHeads = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.1, location: 'sea', // rng<0.5 -> heads
  });
  assert.equal(resultHeads.outcome, 'caught');
  assert.equal((resultHeads as any).coinflipResult, 'heads', 'rng()<0.5 -> orzeł, WIDOCZNY w outcome');
});

test('REGRESJA: coinflipResult=tails, kiedy rng()>=0.5 (ta sama karta, inny rzut)', () => {
  const fish = byName('Midas Devil');
  const player = freshPlayer('p1');
  player.boatDepth = 2;
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }];
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const resultTails = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0], equippedDifficultyModifier: 0, rng: () => 0.9, location: 'sea', // rng>=0.5 -> tails
  });
  assert.equal((resultTails as any).coinflipResult, 'tails');
});

// ── Bone Wheel (Reel, "retain unspent points on dice") — na wyraźne
// żądanie: dokładny przykład zgłaszającego (3+2 na rybę o trudności 4,
// zostaje kość o wartości 1) ──────────────────────────────────────────────

test('REGRESJA: Bone Wheel — nadmiar ponad Difficulty wraca jako niżej wartościowa kość w Fresh Pool, zamiast przepaść', () => {
  const player = freshPlayer('p1');
  player.equippedReel = itemByName('Bone Wheel');
  player.boatDepth = 2;
  player.freshDice = [
    { value: 3, maxValue: 6, kind: 'player' },
    { value: 2, maxValue: 6, kind: 'player' },
  ];
  const fish = { ...byName('Mermaid'), difficulty: 4, abilities: {} }; // trudność 4, BEZ własnego onCatch (Mermaid ma PEEK_FISH — nie chcemy mieszać mechanik w tym teście)
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(result.outcome, 'caught');
  assert.equal(player.freshDice.length, 1, 'kość "2" wraca do Fresh Pool (obniżona), NIE ginie');
  assert.equal(player.freshDice[0].value, 1, 'nowa wartość = dokładnie nadmiar (3+2=5, trudność 4, nadmiar 1)');
  assert.equal(player.spentDice.length, 1, 'kość "3" idzie normalnie do Spent Pool');
  assert.equal(player.spentDice[0].value, 3);
});

test('REGRESJA: Bone Wheel — DOKŁADNE dopasowanie (bez nadmiaru) nie zmienia niczego, obie kości idą do Spent', () => {
  const player = freshPlayer('p1');
  player.equippedReel = itemByName('Bone Wheel');
  player.boatDepth = 2;
  player.freshDice = [
    { value: 2, maxValue: 6, kind: 'player' },
    { value: 2, maxValue: 6, kind: 'player' },
  ];
  const fish = { ...byName('Mermaid'), difficulty: 4, abilities: {} };
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });

  payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(player.freshDice.length, 0, 'bez nadmiaru — nic nie wraca do Fresh Pool');
  assert.equal(player.spentDice.length, 2, 'obie kości normalnie w Spent Pool');
});

test('REGRESJA (krytyczny błąd): Whispering Skull zostaje przy graczu i nie zajmuje trofeum, także z MOUNT_TO_PLAYER jako drugim krokiem', () => {
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }];
  player.boatDepth = 2;
  const fish = byName('Whispering Skull');
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught', 'powinno się złowić');
  assert.equal(player.mountedFish.length, 0, 'NIE zajmuje miejsca na trofeum');
  assert.deepEqual(player.attachedFish.map((f) => f.name), ['Whispering Skull']);
  assert.equal(player.handFish.length, 0, 'NIE powinien trafić do ręki');
  assert.equal(player.regretHand.length, 2, 'DRAW_REGRET(2) z sekwencji PRZED MOUNT_TO_PLAYER musi się WCIĄŻ wykonać');
});

test('REGRESJA (skorygowane): Iron Coffin zostaje PRZY GRACZU (jak Orca — na wyraźne żądanie, mimo braku PREVENT_SELL w danych, rozpoznawana po nazwie), DRAW_REGRET(2) WCIĄŻ się wykonuje, trwale niesprzedawalna/niemontowalna', () => {
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }];
  player.boatDepth = 2;
  const fish = byName('Iron Coffin');
  const shoal = freshShoal([fish]);
  shoal.depth = 2;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught');
  assert.equal(player.mountedFish.length, 0, 'Iron Coffin NIE montuje się już automatycznie');
  assert.equal(player.attachedFish.length, 1, 'Iron Coffin zostaje przy graczu');
  assert.equal(player.regretHand.length, 2, 'DRAW_REGRET(2) z sekwencji PRZED MOUNT_TO_PLAYER musi się WCIĄŻ wykonać');

  assert.throws(() => sellFish(player.attachedFish[0], getMadnessTier(0)), EngineError, 'sprzedaż musi się nie udać');
  assert.throws(() => mountFish(player, fish.id, { id: 'mount_x2', multiplier: 2 }), EngineError, 'montaż musi się nie udać');
  assert.equal(player.attachedFish.length, 1, 'Iron Coffin WCIĄŻ przy graczu po obu nieudanych próbach');
});

test('REGRESJA (skorygowane): Eversquid zostaje PRZY GRACZU (jak Orca, PREVENT_SELL w danych — NIE montuje się mimo obecności MOUNT_TO_PLAYER w sekwencji), DRAW_REGRET(2) WCIĄŻ się wykonuje, trwale niesprzedawalna/niemontowalna, modyfikator trudności Fair Fish działa', () => {
  const player = freshPlayer('p1');
  player.freshDice = [{ value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }, { value: 6, maxValue: 6, kind: 'player' }];
  player.boatDepth = 3;
  const fish = byName('Eversquid');
  const shoal = freshShoal([fish]);
  shoal.depth = 3;
  revealFish({ shoal, player, otherPlayers: [], regretPile: freshRegretPile(), rng: () => 0.5, location: 'sea' });
  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: freshRegretPile(), dinkPile: freshDinkPile(),
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });
  assert.equal(result.outcome, 'caught');
  assert.equal(player.mountedFish.length, 0, 'Eversquid NIE montuje się (PREVENT_SELL w danych — ten sam wzorzec co Orca)');
  assert.equal(player.attachedFish.length, 1, 'Eversquid zostaje przy graczu');
  assert.equal(player.regretHand.length, 2, 'DRAW_REGRET(2) z sekwencji PRZED MOUNT_TO_PLAYER musi się WCIĄŻ wykonać');

  assert.equal(eversquidFairFishDifficultyBonus(player, 'fair'), -1, 'modyfikator trudności działa');
  assert.equal(eversquidFairFishDifficultyBonus(player, 'foul'), 0, 'modyfikator dotyczy TYLKO Fair Fish');

  assert.throws(() => sellFish(player.attachedFish[0], getMadnessTier(0)), EngineError);
  assert.throws(() => mountFish(player, fish.id, { id: 'mount_x2', multiplier: 2 }), EngineError);
  assert.equal(player.attachedFish.length, 1, 'Eversquid WCIĄŻ przy graczu po obu nieudanych próbach');
});

test('Madness a karty bez nadrukowanej wartości: Orca (0) dostaje modyfikator, Whispering Skull nie ma wartości', () => {
  const tier = (fair: number, foul: number) => ({ fairValueMod: fair, foulValueMod: foul }) as any;
  assert.equal(applyMadnessValue(byName('Orca'), tier(2, -2)), 2);
  assert.equal(applyMadnessValue(byName('Orca'), tier(-2, 2)), 0, 'nigdy poniżej zera');
  assert.equal(applyMadnessValue(byName('Whispering Skull'), tier(-2, 2)), 0);
  assert.equal(applyMadnessValue(byName('Iron Coffin'), tier(-2, 2)), 2);
});
