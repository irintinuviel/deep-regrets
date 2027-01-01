import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DINK_CARDS, FISH_CARDS, REGRET_CARDS } from '../../data/cardData';
import { FishCard } from '../../types/fish';
import { ShoalState } from '../types';
import { createFreshPlayerEngineState } from '../playerFactory';
import { payOrDecline, revealFish } from '../fishing';
import { discardTopLeftmostFish, revealShoalCard } from '../executeEffect';
import { drawRegretsForPlayer } from '../mountedPassiveAbilities';
import { resolveRowPeekChoice } from '../shoalColumnPeek';
import { setFreshDieToMax } from '../dice';

const byName = (name: string): FishCard => {
  const fish = FISH_CARDS.find((f) => f.name === name);
  assert.ok(fish, `brak karty ${name}`);
  return structuredClone(fish);
};
/** Zwykła ryba bez zdolności, rozróżnialna po id. */
const plain = (id: string): FishCard => ({ ...byName('Eversquid'), id, name: id, type: 'fair', difficulty: 2, abilities: {} });

/** Plansza 3×3, w każdym Shoalu dwie zakryte karty: `N-below` i `N-top`. */
function setup(depth: 1 | 2 | 3) {
  const shoals: ShoalState[] = Array.from({ length: 9 }, (_, i) => ({
    depth: (Math.floor(i / 3) + 1) as 1 | 2 | 3,
    hidden: [plain(`${i}-below`), plain(`${i}-top`)],
    revealed: null,
    graveyard: [],
  }) as unknown as ShoalState);
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.location = 'sea';
  player.boatDepth = depth;
  player.freshDice = [1, 2, 3].map(() => ({ value: 9, maxValue: 9, kind: 'player' as const }));
  const other = createFreshPlayerEngineState('p2', () => 0.5);
  const regretPile = { drawPile: structuredClone(REGRET_CARDS), discardPile: [] };
  const base = { player, otherPlayers: [other], regretPile, rng: () => 0.5, location: 'sea' as const, allShoals: shoals };
  const reveal = (shoalIndex: number, onTableMount?: (f: FishCard) => void) =>
    revealFish({ ...base, shoal: shoals[shoalIndex], shoalIndex, onTableMount });
  const pay = (shoalIndex: number, diceIndices = [0]) =>
    payOrDecline({ ...base, shoal: shoals[shoalIndex], shoalIndex, diceIndices, equippedDifficultyModifier: 0, dinkPile: { drawPile: structuredClone(DINK_CARDS), discardPile: [] } });
  const catchFish = (name: string, shoalIndex: number) => {
    shoals[shoalIndex].revealed = byName(name);
    return pay(shoalIndex);
  };
  return { shoals, player, other, regretPile, base, reveal, pay, catchFish };
}

test('Eversquid przy graczu: ryby Fair -1 trudności, Foul bez zmian', () => {
  for (const [type, expected] of [['fair', 'caught'], ['foul', 'dink']] as const) {
    const { shoals, player, pay } = setup(1);
    player.attachedFish.push(byName('Eversquid'));
    player.freshDice = [{ value: 1, maxValue: 3, kind: 'player' }];
    shoals[0].revealed = { ...plain('target'), type };
    assert.equal(pay(0).outcome, expected, type);
  }
});

test('Dunkleosteus: odrzuca wierzchnią kartę każdego Shoala, odkrytą przed zakrytą', () => {
  const { shoals, player, catchFish } = setup(2);
  shoals[0].revealed = plain('open');
  shoals[8].hidden = [];
  assert.equal(catchFish('Dunkleosteus', 4).outcome, 'caught');
  assert.equal(player.regretHand.length, 1);
  assert.deepEqual(shoals.map((s) => s.graveyard.map((f) => f.id)), [['open'], ...[1, 2, 3, 4, 5, 6, 7].map((i) => [`${i}-top`]), []]);
  assert.equal(shoals[0].hidden.length, 2);
  assert.ok(shoals.every((s) => s.revealed === null));
});

test('Lanternfish i Barreleye: podgląd dzieje się przy odkryciu i nie rusza kart', () => {
  for (const [name, expected] of [['Lanternfish', '7-top'], ['Barreleye', '4-top']]) {
    const { shoals, reveal } = setup(3);
    shoals[7].hidden.push(byName(name));
    const result = reveal(7);
    assert.equal(result.outcome, 'revealed', name);
    assert.deepEqual(result.peekedFish?.map((f) => f.id), [expected], name);
    assert.equal(shoals[4].hidden.length, 2);
    assert.equal(shoals[7].hidden.length, 2);
  }
});

test('Anglerfish: podgląd karty pod spodem i możliwość jej odkrycia', () => {
  const { catchFish, player } = setup(3);
  const result = catchFish('Anglerfish', 6);
  assert.equal(result.outcome, 'pending_catch_reveal_choice');
  assert.deepEqual((result as any).shoalIndices, [6]);
  assert.equal((result as any).repeat, false);
  assert.deepEqual(result.peekedFish?.map((f) => f.id), ['6-top']);
  assert.equal(player.handFish[0].name, 'Anglerfish');
});

test('Anglerfish: pusty Shoal nie zostawia wyboru bez odpowiedzi', () => {
  const { catchFish, shoals } = setup(3);
  shoals[6].hidden = [];
  assert.equal(catchFish('Anglerfish', 6).outcome, 'caught');
});

test('Bathyal Queen: do wyboru wszystkie zakryte Shoale', () => {
  const { catchFish, shoals, player } = setup(3);
  shoals[0].revealed = plain('open');
  shoals[1].hidden = [];
  const result = catchFish('Bathyal Queen', 6);
  assert.equal(result.outcome, 'pending_catch_reveal_choice');
  assert.deepEqual((result as any).shoalIndices, [2, 3, 4, 5, 6, 7, 8]);
  assert.equal((result as any).repeat, true);
  assert.equal(player.regretHand.length, 2);
});

test('Abyssal Star: wybór rząd/kolumna, a bez zakrytych kart brak wyboru', () => {
  const first = setup(3);
  assert.equal(first.catchFish('Abyssal Star', 6).outcome, 'pending_catch_choice');
  assert.deepEqual(resolveRowPeekChoice(first.shoals, 1).map((f) => f?.id), ['3-top', '4-top', '5-top']);
  const second = setup(3);
  second.shoals.forEach((s) => (s.hidden = []));
  assert.equal(second.catchFish('Abyssal Star', 6).outcome, 'caught');
});

test('Rocabarraigh Denizen: łowiący dobiera 2 Regret, pozostali po 1', () => {
  const { catchFish, player, other } = setup(3);
  assert.equal(catchFish('Rocabarraigh Denizen', 6).outcome, 'caught');
  assert.equal(player.regretHand.length, 2);
  assert.equal(other.regretHand.length, 1);
});

test('The Plug: schodzi na stół, a potem usuwa pierwszą kartę planszy', () => {
  const { shoals, reveal } = setup(3);
  shoals[8].hidden.push(byName('The Plug'));
  const onTable: string[] = [];
  const result = reveal(8, (f) => onTable.push(f.name));
  assert.equal(result.outcome, 'self_discarded');
  assert.equal((result as any).mountedToTable, true);
  assert.deepEqual(onTable, ['The Plug']);
  assert.equal(shoals[8].revealed, null);
  assert.equal(shoals[8].graveyard.length, 0);

  shoals[0].hidden = [];
  assert.deepEqual(discardTopLeftmostFish(shoals)?.fish.id, '1-top');
  shoals.forEach((s) => (s.hidden = []));
  assert.equal(discardTopLeftmostFish(shoals), null);
});

test('Gloom Orphan przy graczu: każde dobieranie Regret daje o 1 więcej', () => {
  const { player, regretPile } = setup(3);
  drawRegretsForPlayer(regretPile, player, 2);
  assert.equal(player.regretHand.length, 2);
  player.attachedFish.push(byName('Gloom Orphan'));
  drawRegretsForPlayer(regretPile, player, 2);
  assert.equal(player.regretHand.length, 5);
});

test('Karta odkryta cudzym efektem działa na SWÓJ Shoal', () => {
  const { shoals, base } = setup(3);
  shoals[4].revealed = plain('mollusk');
  shoals[1].hidden.push(byName('Humpback Whale'));
  revealShoalCard(shoals, 1, base);
  assert.equal(shoals[4].revealed?.id, 'mollusk', 'karta wywołująca zostaje');
  assert.deepEqual(shoals[1].graveyard.map((f) => f.name), ['Humpback Whale']);
});

test('Colossal Squid i Gloom Orphan: do końca tygodnia łowisz tylko w ich kolumnie', () => {
  for (const [name, depth, caughtAt, blocked, allowed] of [['Colossal Squid', 2, 4, 3, 4], ['Gloom Orphan', 3, 8, 6, 8]] as const) {
    const { shoals, player, reveal, pay } = setup(depth);
    shoals[caughtAt].hidden.push(byName(name));
    assert.equal(reveal(caughtAt).outcome, 'caught', name);
    assert.equal(player.fishingColumn, caughtAt % 3, name);
    player.handFish = []; // pozbycie się ryby nie znosi ograniczenia
    assert.throws(() => reveal(blocked), /only fish in column/, name);
    shoals[blocked].revealed = plain('open');
    assert.throws(() => pay(blocked), /only fish in column/, name);
    assert.equal(reveal(allowed).outcome, 'revealed', name);
    player.boatDepth = 1; // ta sama kolumna na innej głębokości
    assert.equal(reveal(caughtAt % 3).outcome, 'revealed', name);
  }
});

test('setFreshDieToMax: ustawia maksimum i odrzuca kość, która już je ma', () => {
  const dice = [{ value: 1, maxValue: 3, kind: 'player' as const }];
  setFreshDieToMax(dice, 0);
  assert.equal(dice[0].value, 3);
  assert.throws(() => setFreshDieToMax(dice, 0), /already at its highest/);
});
