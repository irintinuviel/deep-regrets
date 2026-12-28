import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseExactDiceRequirement } from '../specialCases';

test('parseExactDiceRequirement: "must be caught with exactly one die" -> 1', () => {
  assert.equal(parseExactDiceRequirement('must be caught with exactly one die'), 1);
});

test('parseExactDiceRequirement: forma cyfrowa "...exactly 2 dice" -> 2', () => {
  assert.equal(parseExactDiceRequirement('must be caught with exactly 2 dice'), 2);
});

test('parseExactDiceRequirement: forma słowna "...exactly three dice" -> 3', () => {
  assert.equal(parseExactDiceRequirement('must be caught with exactly three dice'), 3);
});

test('parseExactDiceRequirement: brak warunku (undefined) -> null', () => {
  assert.equal(parseExactDiceRequirement(undefined), null);
});

test('parseExactDiceRequirement: pusty string -> null', () => {
  assert.equal(parseExactDiceRequirement(''), null);
});

test('parseExactDiceRequirement: niepasujący tekst -> null (nie rzuca, nie zgaduje)', () => {
  assert.equal(parseExactDiceRequirement('some other unrelated condition text'), null);
});

test('parseExactDiceRequirement: wielkość liter nie ma znaczenia', () => {
  assert.equal(parseExactDiceRequirement('Must Be Caught With EXACTLY One Die'), 1);
});
