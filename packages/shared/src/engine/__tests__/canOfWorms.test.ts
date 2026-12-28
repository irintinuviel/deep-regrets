import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadFishFromCsv } from '../../data/loaders';
import { readFishCsvFromXlsx } from './testFishSource';
import { createFreshPlayerEngineState } from '../playerFactory';
import { peekWithCanOfWorms, resolveCanOfWormsPlacement } from '../canOfWorms';
import { EngineError } from '../errors';
import { ShoalState } from '../types';

const fishCsv = readFishCsvFromXlsx();
const { cards: fishCards } = loadFishFromCsv(fishCsv);
function byName(name: string) {
  const f = fishCards.find((c) => c.name === name);
  if (!f) throw new Error(`Nie znaleziono ryby o nazwie ${name} w CSV`);
  return f;
}

function freshShoal(fish = [byName('Black Seabass'), byName('Striped Marlin'), byName('Cutthroat Trout')]): ShoalState {
  // Kolejność w `hidden` tak jak w engine.test.ts: OSTATNI element = wierzch (pop()).
  return { depth: 1, hidden: [...fish], revealed: null, graveyard: [] };
}

test('Can of Worms: peek zwraca WIERZCH shoala i odwraca kartę na dziś', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  assert.equal(player.canOfWorms.faceUp, true);
  const shoal = freshShoal();
  const top = shoal.hidden[shoal.hidden.length - 1];

  const peeked = peekWithCanOfWorms(player, shoal);

  assert.equal(peeked.id, top.id, 'peek musi zwrócić DOKŁADNIE wierzchnią kartę');
  assert.equal(player.canOfWorms.faceUp, false, 'Can of Worms zużyty na dziś po peeku (niezależnie od decyzji)');
  assert.equal(shoal.hidden.length, 3, 'peek NIE usuwa karty z shoala — to tylko podgląd');
});

test('Can of Worms: nie można użyć drugi raz tego samego dnia (odwrócony)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const shoal = freshShoal();
  peekWithCanOfWorms(player, shoal);
  assert.throws(() => peekWithCanOfWorms(player, shoal), EngineError);
});

test('Can of Worms: nie można podejrzeć shoala, który już ma odkrytą kartę (tylko PRZED reveal)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const shoal = freshShoal();
  shoal.revealed = shoal.hidden.pop()!;
  assert.throws(() => peekWithCanOfWorms(player, shoal), EngineError);
});

test('Can of Worms: decyzja "zostaw na wierzchu" nic nie zmienia w shoalu', () => {
  const shoal = freshShoal();
  const before = shoal.hidden.map((f) => f.id);
  resolveCanOfWormsPlacement(shoal, false);
  assert.deepEqual(shoal.hidden.map((f) => f.id), before);
});

test('Can of Worms: decyzja "na spód" przenosi wierzchnią kartę na hidden[0] (spód, bo top = ostatni element)', () => {
  const shoal = freshShoal();
  const topBefore = shoal.hidden[shoal.hidden.length - 1];
  resolveCanOfWormsPlacement(shoal, true);

  assert.equal(shoal.hidden.length, 3, 'żadna karta nie zniknęła, tylko zmieniła pozycję');
  assert.equal(shoal.hidden[0].id, topBefore.id, 'przeniesiona karta jest teraz na SPODZIE (indeks 0)');
  assert.notEqual(shoal.hidden[shoal.hidden.length - 1].id, topBefore.id, 'i NIE jest już na wierzchu');
});

test('Can of Worms: pełny przepływ — peek, potem decyzja "na spód", potem następny reveal daje INNĄ kartę', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const shoal = freshShoal();
  const peeked = peekWithCanOfWorms(player, shoal);
  resolveCanOfWormsPlacement(shoal, true);

  const newTop = shoal.hidden[shoal.hidden.length - 1];
  assert.notEqual(newTop.id, peeked.id, 'po odesłaniu na spód, kolejny reveal pokaże INNĄ kartę');
});
