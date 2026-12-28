import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseEffectString } from '../effectParser';

test('prosty pojedynczy call', () => {
  const node = parseEffectString('DRAW_REGRET(1)');
  assert.deepEqual(node, { type: 'call', name: 'DRAW_REGRET', args: [{ kind: 'number', value: 1 }] });
});

test('sekwencja rozdzielona pipe', () => {
  const node = parseEffectString('INCREMENT_DICE(1) | DISCARD_REGRET(2, RANDOM)');
  assert.equal(node.type, 'sequence');
  if (node.type !== 'sequence') return;
  assert.equal(node.effects.length, 2);
  assert.equal(node.effects[0].type, 'call');
  assert.equal((node.effects[1] as any).args[1].value, 'RANDOM');
});

test('call bez nawiasów (zero-arg)', () => {
  const node = parseEffectString('DISCARD_SELF');
  assert.deepEqual(node, { type: 'call', name: 'DISCARD_SELF', args: [] });
});

test('warunek COND wewnątrz argumentów', () => {
  const node = parseEffectString('DISCARD_FISH(1, COND:SIZE=small)');
  assert.equal(node.type, 'call');
  if (node.type !== 'call') return;
  assert.deepEqual(node.args[1], { kind: 'condition', key: 'SIZE', value: 'small' });
});

test('CHOOSE ... OR ...', () => {
  const node = parseEffectString('CHOOSE(INCREMENT_DICE(1) OR DISCARD_REGRET(1, RANDOM))');
  assert.equal(node.type, 'choice');
  if (node.type !== 'choice') return;
  assert.equal(node.options.length, 2);
});

test('COINFLIP z HEADS/TAILS', () => {
  const node = parseEffectString('COINFLIP(HEADS:DISCARD_REGRET(3) | TAILS:DRAW_REGRET(1))');
  assert.equal(node.type, 'coinflip');
  if (node.type !== 'coinflip') return;
  assert.equal(node.heads.type, 'call');
  assert.equal((node.heads as any).name, 'DISCARD_REGRET');
  assert.equal((node.tails as any).name, 'DRAW_REGRET');
});

test('podwójna grupa nawiasów (ALL_PLAYERS z warunkiem)', () => {
  const node = parseEffectString('ALL_PLAYERS(COND:LOCATION=at_sea)(DISCARD_REGRET(1))');
  assert.equal(node.type, 'call');
  if (node.type !== 'call') return;
  assert.equal(node.name, 'ALL_PLAYERS');
  assert.equal(node.args.length, 2);
  assert.equal(node.args[0].kind, 'condition');
  assert.equal(node.args[1].kind, 'effect');
});

test('nazwa złożona z dwukropkiem + trigger binding ze strzałką', () => {
  const node = parseEffectString('MODIFIER:PASSIVE(TRIGGER:BEFORE_DRAW_REGRET -> DRAW_REGRET(+1))');
  assert.equal(node.type, 'call');
  if (node.type !== 'call') return;
  assert.equal(node.name, 'MODIFIER:PASSIVE');
  const arg = node.args[0];
  assert.equal(arg.kind, 'effect');
  if (arg.kind !== 'effect') return;
  assert.equal(arg.value.type, 'trigger_binding');
  if (arg.value.type !== 'trigger_binding') return;
  assert.equal(arg.value.trigger, 'BEFORE_DRAW_REGRET');
  assert.equal((arg.value.effect as any).args[0].value, 1); // '+1' -> 1
});

test('niepoprawny string -> unparsed, nie rzuca wyjątku', () => {
  const node = parseEffectString('((( to nie jest poprawny efekt');
  assert.equal(node.type, 'unparsed');
});

test('pusty string zwraca undefined przez wariant *_OrNull', async () => {
  const { parseEffectStringOrNull } = await import('../effectParser');
  assert.equal(parseEffectStringOrNull(''), undefined);
  assert.equal(parseEffectStringOrNull(undefined), undefined);
});
