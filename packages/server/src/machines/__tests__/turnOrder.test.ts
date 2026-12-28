import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextActivePlayer, isLastToPass, finalTurnsAllowed } from '../turnOrder';

test('nextActivePlayer: pierwszy gracz startuje od firstPlayerIndex', () => {
  const order = ['a', 'b', 'c'];
  assert.equal(nextActivePlayer(order, 0, new Set(), null), 'a');
  assert.equal(nextActivePlayer(order, 1, new Set(), null), 'b');
});

test('nextActivePlayer: przechodzi po kolei, zawija na początek', () => {
  const order = ['a', 'b', 'c'];
  assert.equal(nextActivePlayer(order, 0, new Set(), 'a'), 'b');
  assert.equal(nextActivePlayer(order, 0, new Set(), 'c'), 'a');
});

test('nextActivePlayer: pomija spasowanych graczy', () => {
  const order = ['a', 'b', 'c'];
  assert.equal(nextActivePlayer(order, 0, new Set(['b']), 'a'), 'c');
});

test('nextActivePlayer: zwraca null, gdy wszyscy spasowali', () => {
  const order = ['a', 'b', 'c'];
  assert.equal(nextActivePlayer(order, 0, new Set(['a', 'b', 'c']), 'a'), null);
});

test('nextActivePlayer: zwija się prawidłowo z jednym pozostałym graczem', () => {
  const order = ['a', 'b', 'c'];
  assert.equal(nextActivePlayer(order, 0, new Set(['a', 'c']), 'b'), 'b');
});

test('isLastToPass: true dokładnie gdy zostaje jeden aktywny gracz', () => {
  const order = ['a', 'b', 'c'];
  assert.equal(isLastToPass(order, new Set()), false);
  assert.equal(isLastToPass(order, new Set(['a'])), false);
  assert.equal(isLastToPass(order, new Set(['a', 'b'])), true);
  assert.equal(isLastToPass(order, new Set(['a', 'b', 'c'])), false); // 0 aktywnych, nie 1
});

test('finalTurnsAllowed: 2 na morzu, 4 w porcie (p.9)', () => {
  assert.equal(finalTurnsAllowed('sea'), 2);
  assert.equal(finalTurnsAllowed('port'), 4);
});
