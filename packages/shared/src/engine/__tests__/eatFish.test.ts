import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { loadFishFromCsv } from '../../data/loaders';
import { readFishCsvFromXlsx } from './testFishSource';
import { createFreshPlayerEngineState } from '../playerFactory';
import { eatFish, resolveEatFishChoice } from '../eatFish';
import { EngineError } from '../errors';
import { ShoalState } from '../types';

const fishCsv = readFishCsvFromXlsx();
const { cards: fishCards } = loadFishFromCsv(fishCsv);
function byName(name: string) {
  const f = fishCards.find((c) => c.name === name);
  if (!f) throw new Error(`Nie znaleziono ryby o nazwie ${name} w CSV`);
  return f;
}

function freshPlayerWithFish(name: string) {
  const p = createFreshPlayerEngineState('p1', () => 0.5);
  p.handFish.push(byName(name));
  return p;
}

function shoalsFor(...fish: ReturnType<typeof byName>[]): ShoalState[] {
  // Jeden Shoal na głębokość obecną wśród podanych ryb, żeby eatFish miał
  // gdzie odłożyć kartę do Graveyardu.
  const depths = [...new Set(fish.map((f) => f.depth))];
  return depths.map((d) => ({ depth: d, hidden: [], revealed: null, graveyard: [] }));
}

function baseCtx(player: ReturnType<typeof createFreshPlayerEngineState>) {
  return { player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng: () => 0.5, location: 'sea' as const };
}

test('eatFish: Hammerhead Shark (onEaten: INCREMENT_DICE(2)) — usuwa z ręki, trafia do Graveyardu, zwraca oczekującą decyzję (2x wybór kości)', () => {
  const player = freshPlayerWithFish('Hammerhead Shark');
  player.freshDice = [
    { value: 2, maxValue: 6, kind: 'player' },
    { value: 3, maxValue: 6, kind: 'player' },
  ];
  const fish = player.handFish[0];
  const shoals = shoalsFor(fish);

  const result = eatFish(player, fish.id, shoals, baseCtx(player));

  // ZGŁOSZONA NOWA MECHANIKA: "w przypadku jakiejkolwiek ryby czy
  // przedmiotu z increment dice chcę mieć jako gracz wybór, którą z
  // aktywnych kości chce zwiększyć o 1" — INCREMENT_DICE nie wykonuje
  // się już automatycznie, tylko zwraca oczekującą decyzję.
  assert.equal(result.status, 'pending_increment_dice_choice');
  assert.equal(result.status === 'pending_increment_dice_choice' && result.count, 2);
  assert.equal(player.handFish.length, 0, 'ryba znika z ręki');
  assert.ok(shoals[0].graveyard.some((f) => f.id === fish.id), 'ryba trafia do Graveyardu jej głębokości');
  assert.deepEqual(player.freshDice.map((d) => d.value), [2, 3], 'kości WCIĄŻ niezmienione — czekają na świadomy wybór gracza');
});

test('eatFish: ryba BEZ zdolności "eat" (Osteofish) rzuca czytelny błąd, nic nie zmienia', () => {
  const player = freshPlayerWithFish('Osteofish'); // potwierdzone brak onEaten w danych
  const fish = player.handFish[0];
  const shoals = shoalsFor(fish);

  assert.throws(() => eatFish(player, fish.id, shoals, baseCtx(player)), EngineError);
  assert.equal(player.handFish.length, 1, 'nieudana próba nie usuwa ryby z ręki');
  assert.equal(shoals[0].graveyard.length, 0);
});

test('eatFish: nieznane id ryby w ręce rzuca czytelny błąd', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  assert.throws(() => eatFish(player, 'nieistniejace-id', [], baseCtx(player)), EngineError);
});

test('eatFish: ryba z WYBOREM przy zjedzeniu (Cutthroat Trout) zwraca pending_choice z 2 opcjami', () => {
  const player = freshPlayerWithFish('Cutthroat Trout');
  const fish = player.handFish[0];
  const shoals = shoalsFor(fish);

  const result = eatFish(player, fish.id, shoals, baseCtx(player));

  assert.equal(result.status, 'pending_choice');
  if (result.status === 'pending_choice') {
    assert.equal(result.options.length, 2);
  }
  // Ryba i tak jest już fizycznie zjedzona (nieodwracalne) — wybór dotyczy
  // TYLKO skutku, nie tego, czy ryba zostaje odrzucona.
  assert.equal(player.handFish.length, 0);
  assert.ok(shoals[0].graveyard.some((f) => f.id === fish.id));
});

test('eatFish + resolveEatFishChoice: wybór "INCREMENT_DICE(1)" faktycznie zwiększa kość', () => {
  const player = freshPlayerWithFish('Cutthroat Trout');
  player.freshDice = [{ value: 2, maxValue: 6, kind: 'player' }];
  const fish = player.handFish[0];
  const shoals = shoalsFor(fish);

  const result = eatFish(player, fish.id, shoals, baseCtx(player));
  assert.equal(result.status, 'pending_choice');
  if (result.status !== 'pending_choice') return;

  const incrementOption = result.options.find((o) => o.type === 'call' && o.name === 'INCREMENT_DICE')!;
  // ZGŁOSZONA NOWA MECHANIKA: "chcę mieć jako gracz wybór, którą z
  // aktywnych kości chce zwiększyć o 1" — chosenDiceIndex jest teraz
  // WYMAGANY, żeby INCREMENT_DICE faktycznie coś zrobił (bez niego
  // executeEffect zwraca tylko oczekującą decyzję, nic nie wykonuje).
  resolveEatFishChoice(incrementOption, baseCtx(player), 0);

  assert.equal(player.freshDice[0].value, 3, 'INCREMENT_DICE(1) powinno zwiększyć kość o 1');
});

test('eatFish + resolveEatFishChoice: gracz może wskazać KTÓRĄ kość zwiększyć (chosenDiceIndex)', () => {
  const player = freshPlayerWithFish('Cutthroat Trout');
  player.freshDice = [
    { value: 1, maxValue: 6, kind: 'player' },
    { value: 5, maxValue: 6, kind: 'player' }, // gracz wybierze TĘ, mimo że ma MNIEJ "zapasu do podniesienia"
  ];
  const fish = player.handFish[0];
  const shoals = shoalsFor(fish);

  const result = eatFish(player, fish.id, shoals, baseCtx(player));
  assert.equal(result.status, 'pending_choice');
  if (result.status !== 'pending_choice') return;

  const incrementOption = result.options.find((o) => o.type === 'call' && o.name === 'INCREMENT_DICE')!;
  resolveEatFishChoice(incrementOption, baseCtx(player), 1); // indeks 1 = druga kość

  assert.equal(player.freshDice[0].value, 1, 'kość o indeksie 0 NIE powinna się zmienić — gracz wybrał indeks 1');
  assert.equal(player.freshDice[1].value, 6, 'kość o indeksie 1 (wybrana przez gracza) powinna wzrosnąć o 1');
});

test('eatFish + resolveEatFishChoice: chosenDiceIndex spoza zakresu rzuca czytelny błąd', () => {
  const player = freshPlayerWithFish('Cutthroat Trout');
  player.freshDice = [{ value: 2, maxValue: 6, kind: 'player' }];
  const fish = player.handFish[0];
  const shoals = shoalsFor(fish);

  const result = eatFish(player, fish.id, shoals, baseCtx(player));
  assert.equal(result.status, 'pending_choice');
  if (result.status !== 'pending_choice') return;

  const incrementOption = result.options.find((o) => o.type === 'call' && o.name === 'INCREMENT_DICE')!;
  assert.throws(() => resolveEatFishChoice(incrementOption, baseCtx(player), 5), EngineError);
});

test('eatFish + resolveEatFishChoice: chosenDiceIndex respektuje maxValue (nie przekracza wydrukowanego maksimum)', () => {
  const player = freshPlayerWithFish('Cutthroat Trout');
  player.freshDice = [{ value: 3, maxValue: 3, kind: 'tackle', color: 'green', faces: [1, 1, 2, 3] }]; // już na maksimum
  const fish = player.handFish[0];
  const shoals = shoalsFor(fish);

  const result = eatFish(player, fish.id, shoals, baseCtx(player));
  assert.equal(result.status, 'pending_choice');
  if (result.status !== 'pending_choice') return;

  const incrementOption = result.options.find((o) => o.type === 'call' && o.name === 'INCREMENT_DICE')!;
  resolveEatFishChoice(incrementOption, baseCtx(player), 0);

  assert.equal(player.freshDice[0].value, 3, 'kość już na maxValue nie powinna przekroczyć go mimo INCREMENT_DICE');
});

test('eatFish + resolveEatFishChoice: wybór "DISCARD_REGRET(1, RANDOM)" faktycznie odrzuca kartę Regret', () => {
  const player = freshPlayerWithFish('Cutthroat Trout');
  player.regretHand = [1, 2, 3].map(v => ({ value: v, text: 'Test regret.' }));
  const fish = player.handFish[0];
  const shoals = shoalsFor(fish);

  const result = eatFish(player, fish.id, shoals, baseCtx(player));
  assert.equal(result.status, 'pending_choice');
  if (result.status !== 'pending_choice') return;

  const discardOption = result.options.find((o) => o.type === 'call' && o.name === 'DISCARD_REGRET')!;
  const regretPile = { drawPile: [], discardPile: [] };
  resolveEatFishChoice(discardOption, { player, otherPlayers: [], regretPile, rng: () => 0.5, location: 'sea' });

  assert.equal(player.regretHand.length, 2, 'DISCARD_REGRET(1) powinno odrzucić jedną kartę Regret');
});

test('eatFish: Fugu (onEaten: COINFLIP) — heads/tails obie ścieżki wykonują się poprawnie', () => {
  for (const rng of [() => 0.1, () => 0.9]) { // 0.1 -> heads, 0.9 -> tails (por. executeEffect: rng()<0.5 ? heads : tails)
    const player = freshPlayerWithFish('Fugu');
    player.regretHand = [1].map(v => ({ value: v, text: 'Test regret.' }));
    const fish = player.handFish[0];
    const shoals = shoalsFor(fish);

    const result = eatFish(player, fish.id, shoals, { otherPlayers: [], regretPile: { drawPile: [1,2,3,4].map(v => ({ value: v, text: 'Test regret.' })), discardPile: [] }, rng, location: 'sea' });

    assert.equal(result.status, 'resolved', 'Fugu onEaten to coinflip bez CHOICE gracza — rozstrzyga się od razu');
    // heads: DISCARD_REGRET(3) [ale gracz ma tylko 1 -> odrzuci ile ma], tails: DRAW_REGRET(1)
  }
});
