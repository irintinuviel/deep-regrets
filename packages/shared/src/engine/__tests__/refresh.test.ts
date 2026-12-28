import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFreshPlayerEngineState } from '../playerFactory';
import { rollRefreshCandidates, applyActiveDiceSelection, candidateDiceTotal } from '../refresh';
import { EngineError } from '../errors';
import { EngineDie } from '../types';

function makeDie(value: number, kind: 'player' | 'tackle' = 'player'): EngineDie {
  return { value, maxValue: 3, kind, faces: [1, 1, 2, 3] };
}

// ── ETAP 1: rollRefreshCandidates ────────────────────────────────────────

test('rollRefreshCandidates: Spent Pool przerzuca się OBOWIĄZKOWO (zawsze inna wartość niż stub 99, statystycznie)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [];
  player.spentDice = [makeDie(99), makeDie(99)];
  const candidates = rollRefreshCandidates(player, [], () => 0.5);
  assert.equal(candidates.length, 2);
  assert.ok(candidates.every((d) => d.value !== 99), 'Spent Pool powinien być przerzucony, nie zachować starej wartości');
});

test('rollRefreshCandidates: Fresh Pool NIEWSKAZANY zachowuje starą wartość (opcjonalny, nie obowiązkowy reroll)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [makeDie(1), makeDie(2)];
  player.spentDice = [];
  const candidates = rollRefreshCandidates(player, [], () => 0.99); // pusty wybór -> nic z Fresh nie przerzucone
  assert.deepEqual(candidates.map((d) => d.value), [1, 2], 'bez wskazania, Fresh Pool zachowuje stare wartości');
});

test('rollRefreshCandidates: Fresh Pool WSKAZANY przerzuca się (gracz wybrał ten indeks)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [makeDie(1), makeDie(2)];
  player.spentDice = [];
  // rng()=0.99 na kości player (faces=[1,1,2,3], 4 elementy) -> indeks 3 -> wartość 3
  const candidates = rollRefreshCandidates(player, [0], () => 0.99);
  assert.equal(candidates[0].value, 3, 'indeks 0 (wskazany) powinien się przerzucić na nową wartość');
  assert.equal(candidates[1].value, 2, 'indeks 1 (NIE wskazany) powinien zachować starą wartość');
});

test('rollRefreshCandidates: NIE modyfikuje player.freshDice/spentDice (dopiero applyActiveDiceSelection to robi)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [makeDie(1)];
  player.spentDice = [makeDie(2)];
  rollRefreshCandidates(player, [0], () => 0.5);
  assert.equal(player.freshDice[0].value, 1, 'freshDice gracza NIEtknięte po samym etapie 1');
  assert.equal(player.spentDice[0].value, 2, 'spentDice gracza NIEtknięte po samym etapie 1');
});

test('rollRefreshCandidates: rzuca EngineError przy nieprawidłowym indeksie Fresh', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [makeDie(1)];
  assert.throws(() => rollRefreshCandidates(player, [5], () => 0.5), EngineError);
});

test('rollRefreshCandidates: rzuca EngineError przy powtórzonym indeksie', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [makeDie(1), makeDie(2)];
  assert.throws(() => rollRefreshCandidates(player, [0, 0], () => 0.5), EngineError);
});

// ── ETAP 2: applyActiveDiceSelection ─────────────────────────────────────

test('applyActiveDiceSelection: wybrane indeksy trafiają do freshDice, reszta do spentDice', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const candidates = [makeDie(1), makeDie(2), makeDie(3)];
  applyActiveDiceSelection(player, candidates, [0, 2], 3);
  assert.deepEqual(player.freshDice.map((d) => d.value), [1, 3]);
  assert.deepEqual(player.spentDice.map((d) => d.value), [2]);
});

test('applyActiveDiceSelection: przykład z opisu — 3 kości gracza + 2 kości Tackle, limit 4 -> zatrzymaj tylko 2 z 3 kości gracza', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  // 3 kości gracza (indeksy 0-2) + 2 kości Tackle (indeksy 3-4) = 5 kandydatów, limit 4.
  const candidates = [makeDie(1), makeDie(2), makeDie(3), makeDie(1, 'tackle'), makeDie(2, 'tackle')];
  // Gracz wybiera OBIE kości Tackle + TYLKO 2 z 3 kości gracza (np. indeksy 0 i 1) = 4 aktywne.
  applyActiveDiceSelection(player, candidates, [3, 4, 0, 1], 4);
  assert.equal(player.freshDice.length, 4, 'dokładnie limit Max Dice aktywnych kości');
  assert.equal(player.spentDice.length, 1, 'reszta (1 kość gracza) idzie na pole zużytych');
  assert.equal(player.spentDice[0].value, 3, 'to WŁAŚNIE ta NIEwybrana kość gracza (indeks 2, wartość 3) powinna trafić do Spent');
});

test('applyActiveDiceSelection: rzuca EngineError, jeśli wybrano WIĘCEJ niż Max Dice', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const candidates = [makeDie(1), makeDie(2), makeDie(3)];
  assert.throws(() => applyActiveDiceSelection(player, candidates, [0, 1, 2], 2), EngineError);
});

test('applyActiveDiceSelection: rzuca EngineError przy powtórzonym indeksie', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const candidates = [makeDie(1), makeDie(2)];
  assert.throws(() => applyActiveDiceSelection(player, candidates, [0, 0], 2), EngineError);
});

test('applyActiveDiceSelection: rzuca EngineError przy nieprawidłowym indeksie kandydata', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const candidates = [makeDie(1)];
  assert.throws(() => applyActiveDiceSelection(player, candidates, [5], 3), EngineError);
});

test('applyActiveDiceSelection: gracz może wybrać MNIEJ niż Max Dice (nie musi zapełniać limitu)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const candidates = [makeDie(1), makeDie(2), makeDie(3)];
  applyActiveDiceSelection(player, candidates, [1], 4);
  assert.equal(player.freshDice.length, 1);
  assert.equal(player.spentDice.length, 2);
});

// ── candidateDiceTotal ────────────────────────────────────────────────────

test('candidateDiceTotal: suma wszystkich kandydatów (do ustalenia zwycięzcy Life Preserver)', () => {
  const candidates = [makeDie(1), makeDie(2), makeDie(3)];
  assert.equal(candidateDiceTotal(candidates), 6);
});

test('candidateDiceTotal: pusta pula = 0', () => {
  assert.equal(candidateDiceTotal([]), 0);
});

// ── Pełny przepływ (etap 1 -> etap 2) ────────────────────────────────────

test('pełny przepływ: przykład z opisu — dobierz kandydatów, wybierz aktywne, sprawdź obie pule', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [makeDie(1), makeDie(2), makeDie(3)]; // 3 kości gracza z poprzedniego dnia
  player.spentDice = [makeDie(0, 'tackle'), makeDie(0, 'tackle')]; // 2 kości Tackle w Spent (obowiązkowo się przerzucą)

  // Etap 1: gracz NIE chce przerzucać żadnej kości Fresh (zachowuje 1,2,3).
  const candidates = rollRefreshCandidates(player, [], () => 0.5);
  assert.equal(candidates.length, 5);
  assert.deepEqual(candidates.slice(0, 3).map((d) => d.value), [1, 2, 3], 'Fresh niewskazane -> stare wartości');

  // Etap 2: limit Max Dice = 4 (przy 0 Regret). Gracz wybiera obie
  // przerzucone kości Tackle (indeksy 3,4) + tylko 2 z 3 kości gracza.
  applyActiveDiceSelection(player, candidates, [3, 4, 0, 1], 4);
  assert.equal(player.freshDice.length, 4);
  assert.equal(player.spentDice.length, 1);
  assert.equal(player.spentDice[0].value, 3, 'trzecia (niewybrana) kość gracza trafia do Spent');
});
