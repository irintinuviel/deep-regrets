import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  TOTAL_TACKLE_DICE_BY_COLOR,
  TACKLE_DIE_FACES,
  TACKLE_DIE_COST,
  TACKLE_DICE_SHOP_DRAW_COUNT,
  rollTackleDie,
  buildTackleDiceMarket,
  initiateTackleDicePurchase,
} from '../tackleDice';
import { OMEN_DIE_FACES, createOmenDie, refreshDice } from '../dice';
import { createFreshPlayerEngineState } from '../playerFactory';

// ── Liczebność worka (24 kości łącznie, POTWIERDZONE 8 zielonych / 9 niebieskich / 7 pomarańczowych) ──

test('TOTAL_TACKLE_DICE_BY_COLOR: sumuje się do 24 (Contents p.2-3), z POTWIERDZONYM podziałem 8/9/7', () => {
  assert.equal(TOTAL_TACKLE_DICE_BY_COLOR.green, 8);
  assert.equal(TOTAL_TACKLE_DICE_BY_COLOR.blue, 9);
  assert.equal(TOTAL_TACKLE_DICE_BY_COLOR.orange, 7);
  const total = TOTAL_TACKLE_DICE_BY_COLOR.green + TOTAL_TACKLE_DICE_BY_COLOR.blue + TOTAL_TACKLE_DICE_BY_COLOR.orange;
  assert.equal(total, 24);
});

test('buildTackleDiceMarket: worek ma dokładnie 24 kości (cały zapas, bez widocznych slotów w nowej mechanice), z poprawnym podziałem kolorów', () => {
  const market = buildTackleDiceMarket(() => 0.5);
  assert.equal(market.bag.length, 24);
  const counts = { green: 0, blue: 0, orange: 0 };
  for (const c of market.bag) counts[c]++;
  assert.deepEqual(counts, { green: 8, blue: 9, orange: 7 });
});

// ── Rozkład oczek per kolor (POTWIERDZONE, NIE jednostajne 1..6) ──

test('TACKLE_DIE_FACES: dokładne, potwierdzone zestawy oczek per kolor', () => {
  assert.deepEqual(TACKLE_DIE_FACES.blue, [0, 0, 1, 2]);
  assert.deepEqual(TACKLE_DIE_FACES.green, [1, 1, 2, 3]);
  assert.deepEqual(TACKLE_DIE_FACES.orange, [2, 2, 3, 3]);
});

test('rollTackleDie: losuje TYLKO wartości z listy faces danego koloru, nigdy spoza niej', () => {
  for (const color of ['blue', 'green', 'orange'] as const) {
    const allowed = new Set(TACKLE_DIE_FACES[color]);
    for (let i = 0; i < 200; i++) {
      const rolled = rollTackleDie(color, Math.random);
      assert.ok(allowed.has(rolled), `${color}: wylosowano ${rolled}, spoza dozwolonych ${[...allowed]}`);
    }
  }
});

test('rollTackleDie: deterministyczny rng wybiera oczekiwany indeks z listy', () => {
  // blue = [0,0,1,2] (4 elementy) — rng()=0.0 -> indeks 0 -> wartość 0; rng()=0.99 -> indeks 3 -> wartość 2
  assert.equal(rollTackleDie('blue', () => 0.0), 0);
  assert.equal(rollTackleDie('blue', () => 0.99), 2);
  // green = [1,1,2,3] — rng()=0.5 -> indeks 2 -> wartość 2
  assert.equal(rollTackleDie('green', () => 0.5), 2);
});

test('rollTackleDie: statystycznie POWTÓRZONE wartości wypadają ok. 2x częściej niż pojedyncze (blue: 0 dwa razy częściej niż 1 lub 2)', () => {
  const counts: Record<number, number> = {};
  const N = 20000;
  for (let i = 0; i < N; i++) {
    const v = rollTackleDie('blue', Math.random);
    counts[v] = (counts[v] ?? 0) + 1;
  }
  const p0 = counts[0] / N;
  const p1 = counts[1] / N;
  const p2 = counts[2] / N;
  assert.ok(Math.abs(p0 - 0.5) < 0.03, `p(0)=${p0}, oczekiwano ~0.5`);
  assert.ok(Math.abs(p1 - 0.25) < 0.03, `p(1)=${p1}, oczekiwano ~0.25`);
  assert.ok(Math.abs(p2 - 0.25) < 0.03, `p(2)=${p2}, oczekiwano ~0.25`);
});

// ── initiateTackleDicePurchase: nowa mechanika progów $1/$3/$5 (1/2/3 kości) ──

test('initiateTackleDicePurchase: $1 dobiera 1 kość, $3 dobiera 2, $5 dobiera 3 — z poprawnym faces/maxValue', () => {
  for (const [tier, expectedCount] of Object.entries(TACKLE_DICE_SHOP_DRAW_COUNT) as unknown as [1 | 3 | 5, number][]) {
    const market = buildTackleDiceMarket(() => 0.5);
    const player = createFreshPlayerEngineState('p1', () => 0.5);
    player.fishbucks = 10;

    const dice = initiateTackleDicePurchase(market, player, tier, () => 0.5);
    assert.equal(dice.length, expectedCount, `próg $${tier} powinien dobrać ${expectedCount} kości`);
    for (const die of dice) {
      const color = die.color as 'green' | 'blue' | 'orange';
      assert.deepEqual(die.faces, TACKLE_DIE_FACES[color]);
      assert.equal(die.maxValue, Math.max(...TACKLE_DIE_FACES[color]));
      assert.ok(TACKLE_DIE_FACES[color].includes(die.value), `wartość ${die.value} powinna być z dozwolonej listy`);
    }
  }
});

test('initiateTackleDicePurchase: koszt to DOKŁADNIE próg cenowy ($1/$3/$5), niezależnie od koloru wylosowanych kości', () => {
  const market = buildTackleDiceMarket(() => 0.5);
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.fishbucks = 10;
  initiateTackleDicePurchase(market, player, 3, () => 0.5);
  assert.equal(player.fishbucks, 7, 'próg $3 powinien kosztować dokładnie 3$, niezależnie od losowych kolorów');
});

test('TACKLE_DIE_COST (wg koloru): zachowane jako opisowa stała historyczna, nie używana już do cen zakupu', () => {
  assert.equal(TACKLE_DIE_COST.green, 1);
  assert.equal(TACKLE_DIE_COST.blue, 2);
  assert.equal(TACKLE_DIE_COST.orange, 3);
});

// ── refreshDice: respektuje faces przy przerzucie (Refresh phase, REFRESH_DICE_DEBUG, dinki) ──

test('refreshDice: kość Z faces przerzuca się TYLKO na wartości z tej listy (nie 1..maxValue)', () => {
  const die = { value: 99, maxValue: 2, kind: 'tackle' as const, color: 'blue' as const, faces: TACKLE_DIE_FACES.blue };
  for (let i = 0; i < 100; i++) {
    refreshDice([die], 1, Math.random);
    assert.ok(TACKLE_DIE_FACES.blue.includes(die.value), `wartość ${die.value} spoza dozwolonych`);
  }
});

test('refreshDice: kość BEZ faces (Player Die) wciąż działa po staremu (1..maxValue jednostajnie)', () => {
  const die = { value: 1, maxValue: 6, kind: 'player' as const };
  refreshDice([die], 1, () => 0.99);
  assert.equal(die.value, 6, 'bez faces, stary model 1..maxValue powinien nadal działać');
});

// ── Player Dice: rozkład POTWIERDZONY (1,1,2,3 — ten sam co zielona Tackle) ──

test('createFreshPlayerEngineState: 3 Player Dice z potwierdzonym rozkładem 1,1,2,3 (nie jednostajnym 1..6)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  assert.equal(player.freshDice.length, 3, 'p.6 Player Setup: dokładnie 3 Player Dice');
  for (const die of player.freshDice) {
    assert.equal(die.kind, 'player');
    assert.deepEqual(die.faces, [1, 1, 2, 3]);
    assert.equal(die.maxValue, 3, 'najwyższa WYDRUKOWANA wartość to 3, nie 6');
    assert.ok([1, 2, 3].includes(die.value));
  }
});

test('Player Dice: statystycznie ten sam rozkład co zielona kość Tackle (1 dwa razy częściej niż 2 lub 3)', () => {
  const counts: Record<number, number> = {};
  const N = 20000;
  for (let i = 0; i < N; i++) {
    const player = createFreshPlayerEngineState('p1', Math.random);
    const v = player.freshDice[0].value;
    counts[v] = (counts[v] ?? 0) + 1;
  }
  const p1v = counts[1] / N;
  const p2v = counts[2] / N;
  const p3v = counts[3] / N;
  assert.ok(Math.abs(p1v - 0.5) < 0.03, `p(1)=${p1v}, oczekiwano ~0.5`);
  assert.ok(Math.abs(p2v - 0.25) < 0.03, `p(2)=${p2v}, oczekiwano ~0.25`);
  assert.ok(Math.abs(p3v - 0.25) < 0.03, `p(3)=${p3v}, oczekiwano ~0.25`);
});

// ── Omen Die: model gotowy, ale świadomie niepodłączony (Amulet of Agarta brak w danych) ──

test('OMEN_DIE_FACES: potwierdzone wartości 1,2,3,4', () => {
  assert.deepEqual(OMEN_DIE_FACES, [1, 2, 3, 4]);
});

test('createOmenDie: tworzy kość kind="player", color="omen", z faces=[1,2,3,4]', () => {
  const die = createOmenDie(() => 0.5);
  assert.equal(die.kind, 'player', 'Appendix p.27: "Treat it exactly like a Player Die"');
  assert.equal(die.color, 'omen');
  assert.deepEqual(die.faces, [1, 2, 3, 4]);
  assert.equal(die.maxValue, 4);
  assert.ok([1, 2, 3, 4].includes(die.value));
});

test('createOmenDie: rzuca TYLKO wartości 1-4, nigdy 0 ani 5+', () => {
  for (let i = 0; i < 100; i++) {
    const die = createOmenDie(Math.random);
    assert.ok(die.value >= 1 && die.value <= 4, `wartość ${die.value} spoza zakresu 1-4`);
  }
});

test('REGRESJA: Amulet of Agartha (f040) — TERAZ istnieje w danych (xlsx, Depth II), auto-montaż + przyznanie Omen Die przy złowieniu', () => {
  const fish = require('../../data/fish.json');
  const found = fish.find((f: any) => /agarth?a/i.test(f.name));
  assert.ok(found, 'Amulet of Agartha powinien istnieć w danych po przejściu na Deep_Regrets_Fish.xlsx (117 ryb, Depth I+II+III)');
  assert.equal(found.depth, 2);
  assert.equal(found.value, null, 'Appendix p.27: "This can\'t be sold and has no Value"');

  // Pełny przepływ złowienia — patrz specjalny przypadek w fishing.ts:finishCatch.
  const { payOrDecline } = require('../fishing');
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [{ value: 3, maxValue: 6, kind: 'player' }, { value: 3, maxValue: 6, kind: 'player' }, { value: 3, maxValue: 6, kind: 'player' }];
  player.boatDepth = 2; // już na właściwej głębokości, bez potrzeby DROP SINKERS
  const shoal = { depth: 2, hidden: [], revealed: found, graveyard: [], revealedDifficultyDelta: 0 };

  const freshBefore = player.freshDice.length;
  const result = payOrDecline({
    shoal, player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, dinkPile: { drawPile: [], discardPile: [] },
    diceIndices: [0, 1, 2], equippedDifficultyModifier: 0, rng: () => 0.5, location: 'sea',
  });

  assert.equal(result.outcome, 'caught');
  assert.equal(player.handFish.length, 0, 'Amulet NIGDY nie trafia do ręki normalnie — auto-montaż');
  assert.equal(player.mountedFish.length, 1, 'powinien być automatycznie zamontowany');
  assert.equal(player.mountedFish[0].fish.id, found.id);
  assert.equal(player.freshDice.length, freshBefore + 1 - 3, 'Omen Die dodana do Fresh (3 wydane na PAY, +1 Omen = freshBefore-3+1)');
  const omenDie = player.freshDice[player.freshDice.length - 1];
  assert.equal(omenDie.color, 'omen');
  assert.equal(omenDie.kind, 'player', 'Appendix: "Treat it exactly like a Player Die"');
});
