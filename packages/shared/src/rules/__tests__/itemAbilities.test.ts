import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ITEM_CARDS } from '../../data/cardData';
import { computeDifficultyModifier } from '../difficultyModifiers';
import { tryUseOncePerDayAbility, OncePerDayUsage } from '../oncePerDay';
import { executeEffect } from '../../engine/executeEffect';
import { createFreshPlayerEngineState } from '../../engine/playerFactory';

const cards = structuredClone(ITEM_CARDS);
const byName = (n: string) => cards.find((c) => c.name === n)!;

const smallFoul = { fish: { size: 'small' as const, type: 'foul' as const }, isFirstCatchToday: false, location: 'sea' as const };
const largeFair = { fish: { size: 'large' as const, type: 'fair' as const }, isFirstCatchToday: false, location: 'sea' as const };

test('Narwhal Rod: -1 do każdej ryby, niezależnie od typu/rozmiaru', () => {
  assert.equal(computeDifficultyModifier(byName('Narwhal Rod').parsedDescription, smallFoul), -1);
  assert.equal(computeDifficultyModifier(byName('Narwhal Rod').parsedDescription, largeFair), -1);
});

test('Rod of Manchineel: -1 tylko do Foul Fish', () => {
  assert.equal(computeDifficultyModifier(byName('Rod of Manchineel').parsedDescription, smallFoul), -1);
  assert.equal(computeDifficultyModifier(byName('Rod of Manchineel').parsedDescription, largeFair), 0);
});

test('Split Bamboo Pole: -1 tylko do Small Fish', () => {
  assert.equal(computeDifficultyModifier(byName('Split Bamboo Pole').parsedDescription, smallFoul), -1);
  assert.equal(computeDifficultyModifier(byName('Split Bamboo Pole').parsedDescription, largeFair), 0);
});

test('Trolling Rod: -1 tylko do Large Fish', () => {
  assert.equal(computeDifficultyModifier(byName('Trolling Rod').parsedDescription, largeFair), -1);
  assert.equal(computeDifficultyModifier(byName('Trolling Rod').parsedDescription, smallFoul), 0);
});

test('Lucky Pole: -2 tylko dla pierwszej ryby danego dnia', () => {
  assert.equal(computeDifficultyModifier(byName('Lucky Pole').parsedDescription, { ...smallFoul, isFirstCatchToday: true }), -2);
  assert.equal(computeDifficultyModifier(byName('Lucky Pole').parsedDescription, { ...smallFoul, isFirstCatchToday: false }), 0);
});

test('Reel of the Infinite: ONCE_PER_DAY + guard lokalizacji (REQ:LOCATION=sea)', () => {
  const item = byName('Reel of the Infinite');
  const usage: OncePerDayUsage = {};

  const blockedAtPort = tryUseOncePerDayAbility(item.id, item.parsedDescription, usage, 'port');
  assert.equal(blockedAtPort.ok, false);
  assert.equal(usage[item.id], undefined, 'nieudana próba nie powinna zużywać dziennego limitu');

  const okAtSea = tryUseOncePerDayAbility(item.id, item.parsedDescription, usage, 'sea');
  assert.equal(okAtSea.ok, true);
  if (okAtSea.ok) {
    assert.equal(okAtSea.effect.type, 'call');
    assert.equal((okAtSea.effect as any).name, 'MOVE_DEPTH');
  }

  const secondUseSameDay = tryUseOncePerDayAbility(item.id, item.parsedDescription, usage, 'sea');
  assert.equal(secondUseSameDay.ok, false);
});

test('Manifold Reel: ONCE_PER_DAY bez wymogu lokalizacji działa wszędzie', () => {
  const item = byName('Manifold Reel');
  const usage: OncePerDayUsage = {};
  assert.equal(tryUseOncePerDayAbility(item.id, item.parsedDescription, usage, 'port').ok, true);
});

test('POKRYCIE: wszystkie 19 Rodów/Reeli + 4 Supply mają w pełni sparsowany parsedDescription', () => {
  const expectedIds = [
    'i010', 'i011', 'i012', 'i013', 'i014', 'i015', 'i016', 'i017', 'i018', 'i019', // reele
    'i020', 'i021', 'i022', 'i023', 'i024', 'i025', 'i026', 'i027', 'i028', 'i029', // rody
    'i030', 'i040', 'i041', 'i042', // supply z opisem
  ];
  for (const id of expectedIds) {
    const card = cards.find((c) => c.id === id);
    assert.ok(card, `brak karty ${id}`);
    assert.ok(card!.parsedDescription, `${card!.name} (${id}) nie ma sparsowanego opisu`);
    assert.notEqual(card!.parsedDescription!.type, 'unparsed', `${card!.name} (${id}) jest unparsed`);
  }
});

// ── executeEffect: REROLL_DICE / SET_DICE_MAX (pełny przepływ ONCE_PER_DAY) ──

function baseCtx(player: ReturnType<typeof createFreshPlayerEngineState>, rng: () => number) {
  return { player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng, location: 'sea' as const };
}

/** Aktywuje zdolność ONCE_PER_DAY danego przedmiotu i wykonuje jej efekt —
 *  DOKŁADNIE ta sama sekwencja, jaką GameRoom robi dla USE_ITEM_ABILITY. */
function activateOncePerDay(itemName: string, player: ReturnType<typeof createFreshPlayerEngineState>, rng: () => number) {
  const item = byName(itemName);
  const usage: OncePerDayUsage = {};
  const attempt = tryUseOncePerDayAbility(item.id, item.parsedDescription, usage, player.location);
  assert.equal(attempt.ok, true, `${itemName}: aktywacja ONCE_PER_DAY powinna się udać`);
  if (attempt.ok) {
    const result = executeEffect(attempt.effect, baseCtx(player, rng));
    assert.equal(result.status, 'resolved', `${itemName}: executeEffect powinien się rozwiązać (status=resolved)`);
  }
  return usage;
}

test('REROLL_DICE: Reel of Fortune (ANY, UNTIL_MIN_VALUE:2) — wszystkie kości >= 2 po użyciu', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [
    { value: 1, maxValue: 6, kind: 'player' },
    { value: 1, maxValue: 6, kind: 'player' },
    { value: 1, maxValue: 6, kind: 'player' },
  ];
  // rng zwraca na przemian niskie/wysokie wartości — symuluje kilka nieudanych
  // przerzutów (wciąż < 2) zanim w końcu trafi próg, testując pętlę "aż do".
  const sequence = [0.0, 0.0, 0.3, 0.0, 0.5];
  let i = 0;
  const rng = () => sequence[Math.min(i++, sequence.length - 1)];

  activateOncePerDay('Reel of Fortune', player, rng);

  for (const die of player.freshDice) {
    assert.ok(die.value >= 2, `każda kość powinna mieć wartość >= 2 po Reel of Fortune, dostano ${die.value}`);
  }
});

test('REROLL_DICE: respektuje faces kości (Tackle Dice wg koloru) — NIE jednostajnie 1..maxValue', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  // Niebieska kość Tackle: faces=[0,0,1,2], maxValue=2. Bez naprawy REROLL_DICE
  // przerzucałoby jednostajnie 1..2 (ignorując 0 i samą listę faces) — po
  // naprawie musi losować WYŁĄCZNIE z [0,0,1,2].
  player.freshDice = [{ value: 1, maxValue: 2, kind: 'tackle', color: 'blue', faces: [0, 0, 1, 2] }];

  for (let i = 0; i < 50; i++) {
    activateOncePerDay('Solid Brass Reel', player, Math.random);
    assert.ok([0, 1, 2].includes(player.freshDice[0].value), `wartość ${player.freshDice[0].value} spoza faces niebieskiej kości`);
    player.oncePerDayItemUsage = {}; // reset limitu dziennego na potrzeby pętli testowej
  }
});

test('REROLL_DICE: Solid Brass Reel (ANY, bez progu) — przerzuca WSZYSTKIE świeże kości', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [
    { value: 6, maxValue: 6, kind: 'player' },
    { value: 6, maxValue: 6, kind: 'player' },
  ];
  // Deterministyczny rng -> wiadomo dokładnie, jaką wartość da przerzut (0.1 -> 1).
  activateOncePerDay('Solid Brass Reel', player, () => 0.1);
  assert.deepEqual(player.freshDice.map((d) => d.value), [1, 1], 'obie kości przerzucone na tę samą, znaną wartość z rng');
});

test('REROLL_DICE: Wood and Brass Reel (liczba=2) — przerzuca TYLKO 2 kości o najniższej wartości', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.freshDice = [
    { value: 6, maxValue: 6, kind: 'player' }, // NIE powinna zostać przerzucona (najwyższa)
    { value: 1, maxValue: 6, kind: 'player' },
    { value: 2, maxValue: 6, kind: 'player' },
  ];
  activateOncePerDay('Wood and Brass Reel', player, () => 0.1); // 0.1 -> wartość 1 po przerzucie
  assert.equal(player.freshDice[0].value, 6, 'kość o wartości 6 (najwyższa) nie powinna zostać ruszona');
  assert.equal(player.freshDice[1].value, 1, 'przerzucona (była najniższa)');
  assert.equal(player.freshDice[2].value, 1, 'przerzucona (była druga najniższa)');
});

test('SET_DICE_MAX: gracz wskazuje tyle kości, ile mówi karta, ale nie więcej, niż da się podnieść', () => {
  const cases: [string, number][] = [['Manifold Reel', 2], ['Abyssal Reel', 3], ['Stop-Latch', 1]];
  for (const [name, count] of cases) {
    const player = createFreshPlayerEngineState('p1', () => 0.5);
    const effect = (byName(name).parsedDescription as any).args[0].value;
    player.freshDice = [1, 1, 2, 3].map((value) => ({ value, maxValue: 3, kind: 'player' as const }));
    assert.deepEqual(executeEffect(effect, baseCtx(player, () => 0.5)), { status: 'pending_max_dice_choice', count }, name);
    player.freshDice = [2, 3].map((value) => ({ value, maxValue: 3, kind: 'player' as const }));
    assert.deepEqual(executeEffect(effect, baseCtx(player, () => 0.5)), { status: 'pending_max_dice_choice', count: 1 }, name);
    player.freshDice = [{ value: 3, maxValue: 3, kind: 'player' }];
    assert.throws(() => executeEffect(effect, baseCtx(player, () => 0.5)), /no fresh dice to raise/);
  }
});

test('SET_DICE_MAX: nie da się użyć drugi raz tego samego dnia (współdzieli ONCE_PER_DAY z pozostałymi)', () => {
  const item = byName('Manifold Reel');
  const usage: OncePerDayUsage = {};
  assert.equal(tryUseOncePerDayAbility(item.id, item.parsedDescription, usage, 'sea').ok, true);
  assert.equal(tryUseOncePerDayAbility(item.id, item.parsedDescription, usage, 'sea').ok, false);
});
