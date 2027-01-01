import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { FISH_CARDS, ITEM_CARDS } from '@deep-regrets/shared';
import { createGameServer } from '../src/gameServer';
import { autoDayStart } from './dayStart';

let TEST_PORT = 27100;
const card = (name: string): any => structuredClone(FISH_CARDS.find((f) => f.name === name)!);
const plain = (id: string): any => ({ ...card('Eversquid'), id, name: id, type: 'fair', difficulty: 1, abilities: {} });

/** Dwóch graczy, faza akcji, plansza ze zwykłymi rybami. `me` jest aktywny. */
async function withGame(run: (g: any) => Promise<void>) {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room: any = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const clients = [await colyseus.connectTo(room), await colyseus.connectTo(room)];
    const inbox: Record<string, any[]> = {};
    clients.forEach((c) => c.onMessage('*', (type: any, msg: any) => ((inbox[`${c.sessionId}:${type}`] ??= []).push(msg))));
    clients[0].send('START_GAME', {});
    for (let i = 0; i < 40 && room.state.phase !== 'action.turns'; i++) await room.waitForNextPatch();
    assert.equal(room.state.phase, 'action.turns');
    const me = clients.find((c) => c.sessionId === room.state.activePlayerId)!;
    const other = clients.find((c) => c !== me)!;
    const engine = room.internal.get(me.sessionId).engine;
    room.shoalStates.forEach((s: any, i: number) => { s.hidden = [plain(`${i}-c`), plain(`${i}-b`), plain(`${i}-a`)]; s.revealed = null; });
    for (const c of clients) room.internal.get(c.sessionId).engine.freshDice = [9, 9, 9].map((value) => ({ value, maxValue: 9, kind: 'player' }));
    const last = (c: any, type: string) => inbox[`${c.sessionId}:${type}`]?.at(-1);
    const send = async (c: any, type: string, msg: any = {}) => { c.send(type, msg); await new Promise((r) => setTimeout(r, 120)); };
    const active = () => room.state.activePlayerId;
    await run({ room, me, other, engine, last, send, active });
  } finally {
    await colyseus.shutdown();
    await new Promise((r) => setTimeout(r, 150));
  }
}
const hook = async (g: any, name: string) => {
  g.engine.boatDepth = 3;
  g.room.shoalStates[6].revealed = card(name);
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 6, diceIndices: [0] });
};

const gear = (name: string): any => ITEM_CARDS.find((i) => i.name === name);
const REEL_DEEP = gear('Reel of the Deep');
const CENTERPIN = gear('Centerpin Wheel');
const ROD_DEAD = gear('Rod of the Dead');

test('Bathyal Queen: odkrywa kilka Shoali, tura kończy się dopiero po Done', () => withGame(async (g) => {
  await hook(g, 'Bathyal Queen');
  assert.equal(g.active(), g.me.sessionId);
  await g.send(g.me, 'PASS_TURN');
  assert.match(g.last(g.me, 'ERROR').message, /Finish revealing/);
  await g.send(g.me, 'RESOLVE_OPTIONAL_REVEAL', { shoalIndex: 0 });
  await g.send(g.me, 'RESOLVE_OPTIONAL_REVEAL', { shoalIndex: 4 });
  assert.equal(g.room.state.shoals[0].revealedFishName, '0-a');
  assert.equal(g.room.state.shoals[4].revealedFishName, '4-a');
  assert.ok(!g.last(g.me, 'OPTIONAL_REVEAL_RESULT').shoalIndices.includes(0));
  assert.equal(g.active(), g.me.sessionId);
  await g.send(g.me, 'RESOLVE_OPTIONAL_REVEAL', { shoalIndex: null });
  assert.equal(g.active(), g.other.sessionId);
}));

test('Anglerfish: podgląd tylko dla łowiącego, jedno odkrycie kończy turę', () => withGame(async (g) => {
  await hook(g, 'Anglerfish');
  assert.equal(g.last(g.me, 'FISH_RESULT').peekedFish[0].id, '6-a');
  assert.equal(g.last(g.other, 'FISH_RESULT'), undefined);
  await g.send(g.me, 'RESOLVE_OPTIONAL_REVEAL', { shoalIndex: 0 });
  assert.match(g.last(g.me, 'ERROR').message, /cannot reveal/);
  await g.send(g.me, 'RESOLVE_OPTIONAL_REVEAL', { shoalIndex: 6 });
  assert.equal(g.room.state.shoals[6].revealedFishName, '6-a');
  assert.equal(g.active(), g.other.sessionId);
}));

test('Abyssal Star: rząd, potem podgląd i koniec tury', () => withGame(async (g) => {
  await hook(g, 'Abyssal Star');
  assert.equal(g.active(), g.me.sessionId);
  await g.send(g.me, 'RESOLVE_CATCH_CHOICE', { optionIndex: 0 });
  await g.send(g.me, 'RESOLVE_COLUMN_PEEK_CHOICE', { column: 1 });
  const result = g.last(g.me, 'COLUMN_PEEK_RESULT');
  assert.equal(result.line, 'row');
  assert.deepEqual(result.fish.map((f: any) => f.id), ['3-a', '4-a', '5-a']);
  assert.equal(g.active(), g.other.sessionId);
}));

test('Dunkleosteus: cała plansza zsynchronizowana', () => withGame(async (g) => {
  g.engine.boatDepth = 2;
  g.room.shoalStates[4].revealed = card('Dunkleosteus');
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 4, diceIndices: [0] });
  assert.deepEqual([...g.room.state.shoals].map((s: any) => s.remainingCount), Array(9).fill(2));
}));

test('The Plug: jedna karta znika na początku każdej tury', () => withGame(async (g) => {
  g.engine.boatDepth = 3;
  g.room.shoalStates[8].hidden.push(card('The Plug'));
  assert.equal(g.room.state.plugFishJson, '');
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 8 });
  assert.equal(JSON.parse(g.room.state.plugFishJson).name, 'The Plug');
  assert.equal(g.active(), g.other.sessionId);
  assert.equal(g.last(g.me, 'PLUG_DISCARDED_FISH').fish.id, '0-a');
  assert.equal(g.room.state.shoals[0].remainingCount, 2);
  await g.send(g.other, 'PASS_TURN');
  assert.equal(g.active(), g.me.sessionId);
  assert.equal(g.room.state.shoals[0].remainingCount, 1);
}));

test('Reel of Fortune: po użyciu wszyscy widzą, że dzienna zdolność jest zużyta', () => withGame(async (g) => {
  const reel: any = ITEM_CARDS.find((i) => i.name === 'Reel of Fortune');
  g.engine.equippedReel = reel;
  const pub = g.room.state.players.get(g.me.sessionId);
  assert.equal(pub.gearAbilityUsed, false);
  await g.send(g.me, 'USE_ITEM_ABILITY', { itemId: reel.id });
  assert.equal(pub.gearAbilityUsed, true);
  await g.send(g.me, 'USE_ITEM_ABILITY', { itemId: reel.id });
  assert.match(g.last(g.me, 'ERROR').message, /already used today/);
}));

test('Last to Pass w porcie: po pasie rywala zostają dokładnie 2 tury', () => withGame(async (g) => {
  g.engine.location = 'port';
  g.room.state.players.get(g.me.sessionId).location = 'port';
  g.room.actor.send({ type: 'DECLARE_INTENT', playerId: g.me.sessionId, location: 'port' });
  g.engine.handFish = ['a', 'b', 'c'].map((id) => plain(id));
  const day = g.room.state.day;
  await g.send(g.me, 'SELL_FISH_BATCH', { fishIdsInOrder: ['a'] });
  await g.send(g.other, 'PASS_TURN');
  assert.equal(g.room.state.lastToPassRemainingTurns, 2);
  await g.send(g.me, 'SELL_FISH_BATCH', { fishIdsInOrder: ['b'] });
  assert.equal(g.room.state.lastToPassRemainingTurns, 1);
  await g.send(g.me, 'SELL_FISH_BATCH', { fishIdsInOrder: ['c'] });
  assert.equal(g.room.state.day, day + 1);
}));

test('Manifold Reel: gracz ustawia dwie wybrane kości; bez kości do podniesienia użycie nie przepada', () => withGame(async (g) => {
  const reel: any = ITEM_CARDS.find((i) => i.name === 'Manifold Reel');
  g.engine.equippedReel = reel;
  g.engine.freshDice = [3, 3].map((value) => ({ value, maxValue: 3, kind: 'player' }));
  await g.send(g.me, 'USE_ITEM_ABILITY', { itemId: reel.id });
  assert.match(g.last(g.me, 'ERROR').message, /no fresh dice to raise/);
  g.engine.freshDice = [1, 2, 1].map((value) => ({ value, maxValue: 3, kind: 'player' }));
  await g.send(g.me, 'USE_ITEM_ABILITY', { itemId: reel.id });
  assert.equal(g.last(g.me, 'USE_ITEM_ABILITY_RESULT').pendingMaxDiceCount, 2);
  await g.send(g.me, 'RESOLVE_INCREMENT_DICE_CHOICE', { freshIndex: 0 });
  await g.send(g.me, 'RESOLVE_INCREMENT_DICE_CHOICE', { freshIndex: 1 });
  assert.deepEqual([...g.room.state.players.get(g.me.sessionId).devVisibleFreshDice], [3, 3, 1]);
  assert.equal(g.active(), g.me.sessionId, 'użycie kołowrotka to wolna akcja');
}));

test('Colossal Squid: inne kolumny zablokowane także następnego dnia, a Dink nie przepada', () => withGame(async (g) => {
  g.engine.boatDepth = 2;
  g.room.shoalStates[4].hidden.push(card('Colossal Squid'));
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 4 });
  const pub = g.room.state.players.get(g.me.sessionId);
  assert.equal(pub.fishingColumn, 1);
  assert.equal(g.room.state.players.get(g.other.sessionId).fishingColumn, -1);
  if (g.active() !== g.me.sessionId) await g.send(g.other, 'PASS_TURN');
  g.engine.hasLifePreserver = true;
  g.room.shoalStates[3].revealed = plain('open');
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 3, diceIndices: [0], useLifePreserver: true });
  assert.match(g.last(g.me, 'ERROR').message, /column 2/);
  assert.equal(g.engine.hasLifePreserver, true);
  await g.send(g.me, 'PASS_TURN');
  for (let i = 0; i < 40 && g.room.state.day < 2; i++) await g.room.waitForNextPatch();
  assert.equal(g.room.state.day, 2);
  assert.equal(g.engine.fishingColumn, 1);
}));

test('Sloty karty gracza: samomontująca się ryba i wyrzucony sprzęt od razu widoczne', () => withGame(async (g) => {
  const pub = g.room.state.players.get(g.me.sessionId);
  const rod: any = ITEM_CARDS.find((i) => i.category === 'rod');
  g.engine.ownedRods = [rod];
  g.engine.equippedRod = rod;
  g.engine.ownedReels = [];
  g.engine.ownedSupplies = [];
  g.engine.boatDepth = 3;
  const skull = card('Whispering Skull');
  const depthRow = (skull.depth - 1) * 3;
  g.engine.boatDepth = skull.depth;
  g.room.shoalStates[depthRow].revealed = skull;
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: depthRow, diceIndices: [0, 1] });
  assert.equal(pub.mountedFish.length, 0);
  assert.deepEqual(JSON.parse(pub.attachedFishJson).map((f: any) => f.name), ['Whispering Skull']);
  assert.equal(pub.handFishCount, 0);
  assert.equal(pub.equippedRodId, rod.id);
  g.room.internal.get(g.me.sessionId).pendingItemDiscardChoice = { items: [{ id: rod.id, category: 'rod' }], consumesTurnOnResolve: false };
  await g.send(g.me, 'RESOLVE_ITEM_DISCARD_CHOICE', { itemId: rod.id, category: 'rod' });
  assert.equal(pub.equippedRodId, '');
  assert.equal(g.engine.equippedRod, undefined);
}));

test('Life Preserver na morzu: −2 trudności, nieudana próba i Dink nie zużywają karty', () => withGame(async (g) => {
  const pub = g.room.state.players.get(g.me.sessionId);
  g.engine.hasLifePreserver = true;
  g.engine.freshDice = [{ value: 1, maxValue: 3, kind: 'player' }, { value: 1, maxValue: 3, kind: 'player' }];
  g.room.shoalStates[0].revealed = { ...plain('target'), difficulty: 3 };
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [7], useLifePreserver: true });
  assert.ok(g.last(g.me, 'ERROR'));
  assert.equal(g.engine.hasLifePreserver, true);
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [0], useLifePreserver: true });
  assert.equal(g.last(g.me, 'FISH_RESULT').outcome, 'caught');
  assert.equal(pub.hasLifePreserver, false);
  assert.equal(g.last(g.other, 'LIFE_PRESERVER_USED').location, 'sea');
}));

test('Life Preserver w porcie: −2$ w jednym sklepie, bez pieniędzy karta zostaje', () => withGame(async (g) => {
  g.engine.location = 'port';
  g.engine.hasLifePreserver = true;
  g.engine.fishbucks = 1;
  await g.send(g.me, 'BUY_FROM_SHOP', { shop: 'supply', tier: 5, useLifePreserver: true });
  assert.ok(g.last(g.me, 'ERROR'));
  assert.equal(g.engine.hasLifePreserver, true);
  assert.equal(g.engine.fishbucks, 1);
  await g.send(g.me, 'BUY_FROM_SHOP', { shop: 'supply', tier: 3, useLifePreserver: true });
  assert.equal(g.engine.fishbucks, 0);
  assert.equal(g.engine.hasLifePreserver, false);
}));

test('Rzut o Life Preserver: tylko kości Fresh, czeka na wszystkich, remis od pierwszego gracza dnia', () => withGame(async (g) => {
  const [a, b] = [...g.room.state.playerOrder];
  const ea = g.room.internal.get(a);
  const die = (value: number) => ({ value, maxValue: 9, kind: 'player' });
  const clientOf = (id: string) => (id === g.me.sessionId ? g.me : g.other);
  g.room.state.phase = 'refresh'; // tylko poranny rzut liczy się do Koła Ratunkowego
  const roll = async (candidates: any[], active: number[], totalB: number) => {
    g.room.state.pendingLifePreserverDeciderId = '';
    g.room.refreshRollTotals.clear();
    g.room.refreshRollTotals.set(b, totalB);
    ea.pendingRefreshChoice = { stage: 'select_active', maxDice: 1, candidates, freshCount: 0, rerolledFreshIndices: [] };
    g.room.maybeResolveLifePreserverWinner();
    assert.equal(g.room.state.pendingLifePreserverDeciderId, '', 'za wcześnie');
    await g.send(clientOf(a), 'CHOOSE_ACTIVE_DICE', { activeIndices: active });
    return g.room.state.pendingLifePreserverDeciderId;
  };
  assert.equal(await roll([die(2), die(9)], [0], 3), b, 'kość odłożona do Spent się nie liczy');
  const { firstPlayerIndex } = g.room.actor.getSnapshot().context;
  assert.equal(await roll([die(3), die(1)], [0], 3), [a, b][firstPlayerIndex], 'remis');
  const real = g.room.actor;
  g.room.actor = { getSnapshot: () => ({ context: { playerOrder: [a, b], firstPlayerIndex: 1 } }) };
  g.room.state.pendingLifePreserverDeciderId = '';
  g.room.maybeResolveLifePreserverWinner();
  g.room.actor = real;
  assert.equal(g.room.state.pendingLifePreserverDeciderId, b, 'remis, gdy dzień zaczyna drugi gracz');
}));

const supply = (name: string): any => structuredClone(ITEM_CARDS.find((i) => i.name === name)!);

test('Diving Lantern: wybór Shoala, podgląd trzech kart i nowa kolejność', () => withGame(async (g) => {
  g.engine.ownedSupplies = [supply('Diving Lantern')];
  await g.send(g.me, 'USE_SUPPLY', { supplyId: 'i042' });
  assert.equal(g.last(g.me, 'USE_SUPPLY_RESULT').pendingShoalReorderCount, 3);
  await g.send(g.me, 'PASS_TURN');
  assert.match(g.last(g.me, 'ERROR').message, /Arrange/);
  await g.send(g.me, 'RESOLVE_SHOAL_SELECTION_FOR_REORDER', { shoalIndex: 4 });
  assert.deepEqual(g.last(g.me, 'SHOAL_REORDER_PEEK_RESULT').fish.map((f: any) => f.id), ['4-a', '4-b', '4-c']);
  assert.equal(g.last(g.other, 'SHOAL_REORDER_PEEK_RESULT'), undefined);
  await g.send(g.me, 'RESOLVE_SHOAL_REORDER_CHOICE', { newOrderIds: ['4-c', '4-a', '4-b'] });
  assert.deepEqual(g.room.shoalStates[4].hidden.map((f: any) => f.id), ['4-b', '4-a', '4-c']);
  assert.equal(g.engine.ownedSupplies.length, 0);
  assert.equal(g.active(), g.me.sessionId);
}));

test('Curious Spyglass i Halley\'s Diving Bell działają, a karta bez skutku nie przepada', () => withGame(async (g) => {
  g.engine.ownedSupplies = [supply('Curious Spyglass'), supply("Halley's Diving Bell"), supply('Cloche')];
  await g.send(g.me, 'USE_SUPPLY', { supplyId: 'i040' });
  assert.equal(g.last(g.me, 'USE_SUPPLY_RESULT').pendingColumnPeek, true);
  await g.send(g.me, 'RESOLVE_COLUMN_PEEK_CHOICE', { column: 0 });
  assert.deepEqual(g.last(g.me, 'COLUMN_PEEK_RESULT').fish.map((f: any) => f.id), ['0-a', '3-a', '6-a']);
  g.engine.boatDepth = 3;
  await g.send(g.me, 'USE_SUPPLY', { supplyId: 'i041' });
  assert.match(g.last(g.me, 'ERROR').message, /already at Depth 3/);
  g.engine.boatDepth = 1;
  await g.send(g.me, 'USE_SUPPLY', { supplyId: 'i041' });
  assert.equal(g.room.state.players.get(g.me.sessionId).boatDepth, 2);
  await g.send(g.me, 'USE_SUPPLY', { supplyId: 'i008' });
  assert.deepEqual(g.engine.ownedSupplies.map((s: any) => s.name), ['Cloche']);
}));

test('Book of the Deep: 1 Regret i podgląd całego rzędu wybranej głębokości, bez zużycia tury', () => withGame(async (g) => {
  g.engine.ownedSupplies = [supply('Book of the Deep')];
  const before = g.engine.regretHand.length;
  await g.send(g.me, 'USE_SUPPLY', { supplyId: 'i036' });
  assert.equal(g.last(g.me, 'USE_SUPPLY_RESULT').pendingRowPeek, true);
  assert.equal(g.engine.regretHand.length, before + 1);
  await g.send(g.me, 'RESOLVE_COLUMN_PEEK_CHOICE', { column: 2 });
  const result = g.last(g.me, 'COLUMN_PEEK_RESULT');
  assert.equal(result.line, 'row');
  assert.deepEqual(result.fish.map((f: any) => f.id), ['6-a', '7-a', '8-a']);
  assert.equal(g.last(g.other, 'COLUMN_PEEK_RESULT'), undefined);
  assert.equal(g.active(), g.me.sessionId);
}));

test('Ostatnia kość NIE pasuje gracza: w swojej turze może zjeść rybę, odzyskać kość i łowić dalej', () => withGame(async (g) => {
  const die = () => ({ value: 9, maxValue: 9, kind: 'player' });
  const passed = () => g.room.actor.getSnapshot().context.passedPlayers.has(g.me.sessionId);
  g.engine.freshDice = [die()];
  g.engine.handFish.push(card('Foot'));
  g.room.shoalStates[0].revealed = plain('x');
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [0] });
  g.room.shoalStates[1].revealed = plain('y');
  await g.send(g.other, 'FISH_ACTION', { shoalIndex: 1, diceIndices: [0] });
  assert.equal(g.active(), g.me.sessionId);
  assert.equal(passed(), false);
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 2 });
  assert.match(g.last(g.me, 'ERROR').message, /active dice/);
  await g.send(g.me, 'EAT_FISH', { fishId: card('Foot').id });
  await g.send(g.me, 'RESOLVE_REFRESH_DICE_CHOICE', { spentIndices: [0] });
  assert.equal(g.engine.freshDice.length, 1);
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 2 });
  assert.equal(g.room.state.shoals[2].revealedFishName, '2-a');
}));

test('Zejście głębiej na ostatniej kości nie pasuje gracza, a Pass nadal działa', () => withGame(async (g) => {
  g.engine.freshDice = [{ value: 9, maxValue: 9, kind: 'player' }];
  await g.send(g.me, 'MOVE_BOAT_DOWN', { diceIndex: 0 });
  assert.equal(g.active(), g.me.sessionId);
  await g.send(g.me, 'PASS_TURN');
  assert.equal(g.active(), g.other.sessionId);
}));

const regrets = (n: number, value = 1): any[] => Array.from({ length: n }, () => ({ value, text: '' }));
const inPort = (g: any) => { g.engine.location = 'port'; g.room.state.players.get(g.me.sessionId).location = 'port'; };

test('Montaż: kilka ryb to jedna akcja, a błędny zestaw nie zmienia niczego', () => withGame(async (g) => {
  inPort(g);
  g.engine.handFish = ['a', 'b', 'c'].map(plain);
  await g.send(g.me, 'MOUNT_FISH', { mounts: [{ fishId: 'a', slotIndex: 0 }, { fishId: 'b', slotIndex: 0 }] });
  assert.match(g.last(g.me, 'ERROR').message, /taken/);
  assert.equal(g.engine.handFish.length, 3);
  assert.equal(g.engine.mountedFish.length, 0);
  await g.send(g.me, 'MOUNT_FISH', { mounts: ['a', 'b', 'c'].map((fishId, slotIndex) => ({ fishId, slotIndex })) });
  assert.deepEqual(g.engine.mountedFish.map((m: any) => m.multiplier), [2, 3, 2]);
  assert.equal(g.active(), g.other.sessionId);
}));

test('Cloche: działa na morzu, nie zużywa tury i zajmuje kartę', () => withGame(async (g) => {
  g.engine.handFish = [{ ...plain('s1'), size: 'small' }, { ...plain('s2'), size: 'small' }];
  await g.send(g.me, 'MOUNT_ON_CLOCHE', { fishId: 's1' });
  assert.match(g.last(g.me, 'ERROR').message, /do not have a Cloche/);
  g.engine.ownedSupplies = [supply('Cloche')];
  await g.send(g.me, 'MOUNT_ON_CLOCHE', { fishId: 's1' });
  assert.equal(g.room.state.players.get(g.me.sessionId).clocheFishName, 's1');
  assert.equal(g.engine.ownedSupplies.length, 0);
  assert.equal(g.active(), g.me.sessionId);
  await g.send(g.me, 'MOUNT_ON_CLOCHE', { fishId: 's2' });
  assert.match(g.last(g.me, 'ERROR').message, /already in use/);
}));

test('Sklep z kośćmi: zniżka 1 $ przy 13 Regretach', () => withGame(async (g) => {
  inPort(g);
  g.engine.regretHand = regrets(13);
  g.engine.fishbucks = 2;
  await g.send(g.me, 'BUY_FROM_SHOP', { shop: 'tackleDice', tier: 3 });
  assert.equal(g.last(g.me, 'TACKLE_DICE_ADDED').drawnDice.length, 2);
  assert.equal(g.engine.fishbucks, 0);
}));

test('Pusta talia Regret: karta przechodzi losowo od innego gracza', () => withGame(async (g) => {
  g.room.regretPile.drawPile = []; g.room.regretPile.discardPile = [];
  const other = g.room.internal.get(g.other.sessionId).engine;
  other.regretHand = regrets(2);
  g.engine.regretHand = [];
  inPort(g);
  g.engine.handFish = [{ ...plain('f'), type: 'foul', value: 3 }];
  await g.send(g.me, 'SELL_FISH_BATCH', { fishIdsInOrder: ['f'] });
  assert.equal(g.engine.regretHand.length, 1);
  assert.equal(other.regretHand.length, 1);
  assert.equal(g.room.state.players.get(g.other.sessionId).regretCardCount, 1);
  assert.equal(g.engine.owedRegrets, 0);
}));

test('Discard Regret bez "random": gracz wybiera kartę, każdy gracz swoją', () => withGame(async (g) => {
  const other = g.room.internal.get(g.other.sessionId).engine;
  const hand = () => [{ value: 1, text: 'a' }, { value: 5, text: 'b' }, { value: 2, text: 'c' }];
  g.engine.regretHand = hand(); other.regretHand = hand();
  g.engine.ownedSupplies = [supply('Cask Ale')];
  await g.send(g.me, 'USE_SUPPLY', { supplyId: g.engine.ownedSupplies[0].id });
  assert.equal(g.last(g.me, 'REGRET_DISCARD_PENDING').count, 2);
  assert.equal(g.engine.regretHand.length, 3, 'nic nie znika przed wyborem');
  await g.send(g.me, 'RESOLVE_REGRET_DISCARD', { indices: [1, 1] });
  assert.match(g.last(g.me, 'ERROR').message, /exactly 2/);
  await g.send(g.me, 'PASS_TURN', {});
  assert.match(g.last(g.me, 'ERROR').message, /which Regret/);
  await g.send(g.me, 'RESOLVE_REGRET_DISCARD', { indices: [1, 2] });
  assert.deepEqual(g.engine.regretHand.map((c: any) => c.value), [1]);
  assert.equal(g.last(g.me, 'REGRET_DISCARD_PENDING').count, 0);
  assert.equal(g.room.state.players.get(g.me.sessionId).regretCardCount, 1);

  // Oarfish: wszyscy. Gracz z jedną kartą oddaje ją od razu, drugi wybiera.
  g.room.shoalStates[0].hidden.push(structuredClone(FISH_CARDS.find((f: any) => f.name === 'Oarfish')));
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  assert.equal(g.engine.regretHand.length, 0);
  assert.equal(g.last(g.other, 'REGRET_DISCARD_PENDING').count, 1);
  await g.send(g.other, 'RESOLVE_REGRET_DISCARD', { indices: [1] });
  assert.deepEqual(other.regretHand.map((c: any) => c.value), [1, 2]);
}));

test('Odświeżanie: aktywna kość też może być rzucona, a bez kości nic nie blokuje gracza', () => withGame(async (g) => {
  g.engine.ownedSupplies = [supply('Scotch Egg')];
  g.engine.spentDice = [];
  await g.send(g.me, 'USE_SUPPLY', { supplyId: 'i006' });
  await g.send(g.me, 'RESOLVE_REFRESH_DICE_CHOICE', { freshIndices: [1] });
  assert.equal(g.last(g.me, 'REFRESH_DICE_CHOICE_RESULT').values.length, 1);
  assert.equal(g.engine.freshDice.length, 3);
  g.engine.ownedSupplies = [supply("Sea Monkey's Paw")];
  g.engine.freshDice = [];
  const before = g.engine.regretHand.length;
  await g.send(g.me, 'USE_SUPPLY', { supplyId: 'i007' });
  assert.equal(g.engine.regretHand.length, before + 1);
  await g.send(g.me, 'PASS_TURN');
  assert.equal(g.active(), g.other.sessionId);
}));

test('Puste morze kończy grę od razu i daje wynik z rozstrzygniętym remisem', () => withGame(async (g) => {
  g.room.shoalStates.forEach((s: any) => { s.hidden = []; s.revealed = null; });
  g.room.shoalStates[0].revealed = { ...plain('last'), value: 0, type: 'fair' };
  g.engine.regretHand = regrets(10, 0);
  g.room.internal.get(g.other.sessionId).engine.regretHand = regrets(10, 1);
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [0] });
  assert.equal(g.room.state.phase, 'weekComplete');
  const scores = g.last(g.me, 'SCORE_RESULT');
  assert.deepEqual(scores.map((s: any) => s.total), [0, 0]);
  assert.equal(scores.find((s: any) => s.rank === 1).playerId, g.me.sessionId);
  assert.equal(scores.find((s: any) => s.rank === 2).playerId, g.other.sessionId);
}));

test('Port: po dniu w Porcie nie można zostać w nim na kolejny dzień', () => withGame(async (g) => {
  inPort(g);
  await g.send(g.me, 'PASS_TURN');
  await g.send(g.other, 'PASS_TURN');
  assert.equal(g.room.state.phase, 'declaration');
  await g.send(g.other, 'DECLARE_INTENT', { location: 'sea' });
  await g.send(g.me, 'DECLARE_INTENT', { location: 'port' });
  assert.match(g.last(g.me, 'ERROR').message, /Port yesterday/);
}));

test('Hollow Earth Infant: po złowieniu znikają 3 wierzchnie karty każdego Shoala, a ręka zostaje', () => withGame(async (g) => {
  g.room.shoalStates.forEach((s: any, i: number) => { s.hidden = Array.from({ length: 5 }, (_, n) => plain(`h${i}-${n}`)); s.revealed = null; });
  g.room.shoalStates[0].revealed = { ...card('Hollow Earth Infant'), difficulty: 0 };
  g.engine.handFish = [plain('mine')];
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [] });
  assert.deepEqual(g.room.shoalStates.map((s: any) => s.hidden.length), Array(9).fill(2));
  assert.equal(g.engine.handFish.length, 2);
  assert.equal(g.active(), g.other.sessionId);
}));

test('Reel of the Deep: stawia łódkę na głębokości II, raz dziennie', () => withGame(async (g) => {
  g.engine.equippedReel = REEL_DEEP; g.engine.ownedReels = [REEL_DEEP];
  await g.send(g.me, 'USE_ITEM_ABILITY', { itemId: REEL_DEEP.id });
  assert.equal(g.room.state.players.get(g.me.sessionId).boatDepth, 2);
  g.engine.boatDepth = 1;
  await g.send(g.me, 'USE_ITEM_ABILITY', { itemId: REEL_DEEP.id });
  assert.equal(g.engine.boatDepth, 1);
}));

test('Centerpin Wheel: 3 Dinki, a pusta talia Dinków nie blokuje tury', () => withGame(async (g) => {
  g.engine.equippedReel = CENTERPIN; g.engine.ownedReels = [CENTERPIN];
  g.room.shoalStates[0].revealed = { ...plain('x'), difficulty: 9 };
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [0], decline: true });
  assert.equal(g.engine.handDinks.length, 3);
  const other = g.room.internal.get(g.other.sessionId).engine;
  g.room.dinkPile.drawPile = []; g.room.dinkPile.discardPile = [];
  g.room.shoalStates[1].revealed = { ...plain('y'), difficulty: 9 };
  await g.send(g.other, 'FISH_ACTION', { shoalIndex: 1, diceIndices: [0], decline: true });
  assert.equal(other.handDinks.length, 0);
  assert.equal(other.freshDice.length, 2);
  assert.equal(g.active(), g.me.sessionId);
}));

test('Dokładna liczba kości obowiązuje też przy trudności 0', () => withGame(async (g) => {
  g.room.shoalStates[0].revealed = { ...card('Day Octopus'), difficulty: 0 };
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [] });
  assert.match(g.last(g.me, 'ERROR').message, /exactly 1 die/);
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [0] });
  assert.equal(g.engine.handFish.length, 1);
  assert.equal(g.engine.freshDice.length, 2);
}));

test('Talia Regret ma 10 kart na gracza; Parasitic Larvae dodaje kartę', () => withGame(async (g) => {
  assert.equal(g.room.regretPile.drawPile.length, 20);
  const other = g.room.internal.get(g.other.sessionId).engine;
  other.attachedFish = [card('Parasitic Larvae')];
  g.room.shoalStates[0].hidden.push(card('Cax'));
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  assert.equal(other.regretHand.length, 2);
}));

test('Ostatnia ryba Shoala daje Regret także, gdy połów czeka na decyzję', () => withGame(async (g) => {
  g.room.shoalStates[0].hidden = [];
  g.room.shoalStates[0].revealed = { ...card('Tiger Shark'), difficulty: 0 };
  g.engine.handFish = ['s', 't'].map((id) => ({ ...plain(id), size: 'small' }));
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [] });
  assert.equal(g.last(g.me, 'FISH_RESULT').outcome, 'pending_catch_fish_discard_choice');
  assert.equal(g.engine.regretHand.length, 1);
}));

test('Iron Coffin: odkryta czeka na decyzję, za darmo zostaje przy graczu albo daje Dinka za 1 kość', () => withGame(async (g) => {
  const coffin = { ...card('Iron Coffin'), depth: 1 };
  g.room.shoalStates[0].hidden.push(coffin);
  const dice = g.engine.freshDice.length;
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  assert.equal(g.last(g.me, 'REVEAL_FISH_RESULT').outcome, 'revealed');
  assert.equal(g.engine.attachedFish.length, 0);
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [] });
  assert.deepEqual([g.engine.attachedFish.length, g.engine.freshDice.length, g.engine.regretHand.length], [1, dice, 2]);
}));

test('Iron Coffin: Dink kosztuje 1 kość i nie zabiera karty', () => withGame(async (g) => {
  g.room.shoalStates[0].hidden.push({ ...card('Iron Coffin'), depth: 1 });
  const [dice, dinks] = [g.engine.freshDice.length, g.engine.handDinks.length];
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [0], decline: true });
  assert.deepEqual([g.engine.attachedFish.length, g.engine.freshDice.length, g.engine.handDinks.length, g.engine.regretHand.length], [0, dice - 1, dinks + 1, 0]);
}));

test('Great White Shark: jedyna mała ryba znika bez pytania', () => withGame(async (g) => {
  g.room.shoalStates[0].hidden.push({ ...card('Great White Shark'), depth: 1 });
  g.engine.handFish = [{ ...plain('s'), size: 'small' }];
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  assert.equal(g.engine.handFish.length, 0);
  assert.equal(g.last(g.me, 'FISH_EATEN').eatenFish.id, 's');
  assert.equal(g.room.internal.get(g.me.sessionId).pendingCatchFishDiscardChoice, undefined);
}));

test('Rod of the Dead: gracz sam decyduje o reveal i catch', () => withGame(async (g) => {
  g.engine.equippedRod = ROD_DEAD; g.engine.ownedRods = [ROD_DEAD];
  const other = g.room.internal.get(g.other.sessionId).engine;
  g.room.shoalStates[0].hidden.push(card('Cax'));
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  assert.equal(g.last(g.me, 'REVEAL_FISH_RESULT').outcome, 'pending_ignore_reveal_choice');
  assert.equal(other.regretHand.length, 0);
  await g.send(g.me, 'PASS_TURN');
  assert.match(g.last(g.me, 'ERROR').message, /reveal ability/);
  await g.send(g.me, 'RESOLVE_IGNORE_REVEAL', { ignore: false });
  assert.equal(other.regretHand.length, 1);
  g.room.shoalStates[0].revealed = { ...card('Geist'), difficulty: 0 };
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [], ignoreCatch: true });
  assert.equal(g.engine.regretHand.length, 0);
  assert.equal(g.engine.handFish.length, 1);
}));

test('Rod of the Dead: ryba bez trudności po zignorowaniu reveal przepada i kończy turę', () => withGame(async (g) => {
  g.engine.equippedRod = ROD_DEAD; g.engine.ownedRods = [ROD_DEAD];
  g.room.shoalStates[0].hidden.push(card('Humpback Whale'));
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  await g.send(g.me, 'RESOLVE_IGNORE_REVEAL', { ignore: true });
  assert.equal(g.room.shoalStates[0].revealed, null);
  assert.equal(g.active(), g.other.sessionId);
}));

test('Podnoszenie kości nie blokuje gracza bez kości ani z samymi maksymalnymi', () => withGame(async (g) => {
  for (const values of [[], [3, 3]]) {
    g.engine.freshDice = values.map((value) => ({ value, maxValue: 3, kind: 'player' }));
    g.engine.regretHand = [{ value: 1, text: '' }];
    g.engine.handFish = [card('Black Seabass')];
    await g.send(g.me, 'EAT_FISH', { fishId: card('Black Seabass').id });
    assert.equal(g.room.internal.get(g.me.sessionId).pendingIncrementDiceChoice, undefined);
    assert.equal(g.engine.regretHand.length, 0);
  }
}));

test('Refresh 2 dice: dwie różne kości i jeden wspólny rzut', () => withGame(async (g) => {
  const internal = () => g.room.internal.get(g.me.sessionId);
  const die = () => ({ value: 9, maxValue: 3, kind: 'player' });
  const eatFoot = async (fresh: number, spent: number) => {
    g.engine.freshDice = Array.from({ length: fresh }, die);
    g.engine.spentDice = Array.from({ length: spent }, die);
    g.engine.regretHand = [];
    internal().pendingRefreshDiceChoice = { remaining: 2 };
  };
  const roll = (msg: any) => g.send(g.me, 'RESOLVE_REFRESH_DICE_CHOICE', msg);
  await eatFoot(1, 3);
  await roll({ spentIndices: [1, 1] });
  assert.match(g.last(g.me, 'ERROR').message, /different dice/);
  await roll({ spentIndices: [1] });
  assert.match(g.last(g.me, 'ERROR').message, /exactly 2 dice/);
  assert.equal(g.engine.freshDice.length, 1);
  await roll({ spentIndices: [0, 2] });
  assert.equal(g.engine.freshDice.length, 3);
  assert.equal(g.engine.spentDice.length, 1);
  assert.equal(g.engine.freshDice.filter((d: any) => d.value <= 3).length, 2, 'rzucone dokładnie dwie kości');
  assert.equal(internal().pendingRefreshDiceChoice, undefined);
  // Jedno wolne miejsce: najwyżej jedna kość ze Spent, druga musi być aktywna.
  await eatFoot(3, 2);
  await roll({ spentIndices: [0, 1] });
  assert.match(g.last(g.me, 'ERROR').message, /at most 4 active/);
  await roll({ spentIndices: [0], freshIndices: [2] });
  assert.equal(g.engine.freshDice.length, 4);
  // Tylko jedna kość w ogóle: wystarczy jedna.
  await eatFoot(0, 1);
  await roll({ spentIndices: [0] });
  assert.equal(internal().pendingRefreshDiceChoice, undefined);
  // Przerzut aktywnych kości działa tak samo.
  await eatFoot(3, 0);
  internal().pendingRefreshDiceChoice = undefined;
  internal().pendingFreshDiceRerollChoice = { remaining: 2 };
  await g.send(g.me, 'RESOLVE_FRESH_DICE_REROLL_CHOICE', { freshIndices: [0, 0] });
  assert.match(g.last(g.me, 'ERROR').message, /different dice/);
  await g.send(g.me, 'RESOLVE_FRESH_DICE_REROLL_CHOICE', { freshIndices: [0, 1] });
  assert.equal(g.engine.freshDice.filter((d: any) => d.value <= 3).length, 2);
}));

test('Sprzęt: ostatni deklarujący morze może go założyć do swojej pierwszej akcji', () => withGame(async (g) => {
  g.engine.ownedReels = [REEL_DEEP];
  g.room.internal.get(g.me.sessionId).equipOpen = true;
  await g.send(g.me, 'EQUIP_REEL', { itemId: REEL_DEEP.id });
  assert.equal(g.room.state.players.get(g.me.sessionId).equippedReelName, 'Reel of the Deep');
  await g.send(g.me, 'USE_ITEM_ABILITY', { itemId: REEL_DEEP.id });
  assert.equal(g.engine.boatDepth, 2);
  await g.send(g.me, 'EQUIP_REEL', { itemId: REEL_DEEP.id });
  assert.match(g.last(g.me, 'ERROR').message, /before your first action/);
  assert.equal(g.engine.equippedReel.id, REEL_DEEP.id);
}));

for (const rod of [undefined, 'Rod of the Deep']) {
  test(`Siren (${rod ?? 'bez wędki'}): pyta tylko graczy na morzu poza Głębokością II`, () => withGame(async (g) => {
    if (rod) g.engine.equippedRod = gear(rod);
    g.engine.boatDepth = 2;
    g.room.shoalStates[3].hidden.push(card('Siren'));
    await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 3 });
    if (rod) await g.send(g.me, 'RESOLVE_SHOAL_REORDER_CHOICE', { newOrderIds: g.last(g.me, 'REVEAL_FISH_RESULT').peekedFish.map((f: any) => f.id) });
    assert.equal(g.last(g.me, 'PENDING_SIREN_CHOICE'), undefined);
    assert.ok(g.last(g.other, 'PENDING_SIREN_CHOICE'));
    const other = g.room.internal.get(g.other.sessionId).engine;
    const before = other.regretHand.length;
    await g.send(g.other, 'RESOLVE_SIREN_CHOICE', { accept: true });
    assert.equal(other.boatDepth, 2);
    assert.equal(other.regretHand.length, before + 1);
  }));
}

test('Trofeum: stan gry niesie wartość i typ, a okno na sprzęt zamyka pierwsza akcja', () => withGame(async (g) => {
  const pub = g.room.state.players.get(g.me.sessionId);
  g.engine.mountedFish = [{ fish: { ...plain('t1'), value: 4, type: 'foul' }, slotId: 'mount_x3', multiplier: 3 }];
  g.engine.ownedReels = [REEL_DEEP];
  g.room.internal.get(g.me.sessionId).equipOpen = true;
  await g.send(g.me, 'EQUIP_REEL', { itemId: REEL_DEEP.id });
  assert.deepEqual([pub.mountedFish[0].value, pub.mountedFish[0].type, pub.equipOpen], [4, 'foul', true]);
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  assert.equal(pub.equipOpen, false);
}));

test('Siren odkryta z Głębokości III pyta też odkrywającego', () => withGame(async (g) => {
  g.engine.boatDepth = 3;
  g.room.shoalStates[3].hidden.push(card('Siren'));
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 3 });
  assert.ok(g.last(g.me, 'PENDING_SIREN_CHOICE'));
  await g.send(g.me, 'RESOLVE_SIREN_CHOICE', { accept: true });
  assert.equal(g.engine.boatDepth, 2);
}));

test('Podgląd bez zakrytych kart nie blokuje gry; przy dwóch podglądach i jednym Shoalu drugi przepada', () => withGame(async (g) => {
  const peek = supply('Mermaid Eyes');
  g.room.shoalStates.forEach((s: any, i: number) => { s.hidden = i === 4 ? [plain('x')] : []; if (i === 0) s.revealed = plain('r'); });
  g.engine.ownedSupplies = [structuredClone(peek)];
  await g.send(g.me, 'USE_SUPPLY', { supplyId: peek.id });
  await g.send(g.me, 'RESOLVE_PEEK_CHOICE', { shoalIndex: 4 });
  assert.equal(g.last(g.me, 'RESOLVE_PEEK_CHOICE_RESULT').fish, null);
  assert.equal(g.room.internal.get(g.me.sessionId).pendingPeekChoice, undefined);

  g.room.shoalStates[4].hidden = [];
  g.engine.ownedSupplies = [structuredClone(peek)];
  await g.send(g.me, 'USE_SUPPLY', { supplyId: peek.id });
  assert.equal(g.room.internal.get(g.me.sessionId).pendingPeekChoice, undefined);
  await g.send(g.me, 'PASS_TURN', {});
  assert.equal(g.active(), g.other.sessionId);
}));

test('Znane karty: gracz widzi listę od wierzchu tylko tego, co podejrzał; cudze układanie ją kasuje', () => withGame(async (g) => {
  const known = (c: any, i: number) => g.last(c, 'KNOWN_TOPS')?.shoals[i] ?? [];
  g.engine.ownedSupplies = [supply('Diving Lantern'), supply('Curious Spyglass')];
  await g.send(g.me, 'USE_SUPPLY', { supplyId: supply('Curious Spyglass').id });
  await g.send(g.me, 'RESOLVE_COLUMN_PEEK_CHOICE', { column: 1 });
  assert.deepEqual([known(g.me, 1), known(g.me, 4), known(g.me, 0)], [['1-a'], ['4-a'], []]);
  const other = g.room.internal.get(g.other.sessionId);
  other.seenFish = new Set(['0-a', '1-a']);
  g.room.shoalStates[0].hidden.unshift(plain('0-d')); g.room.hiddenBefore = [];
  await g.send(g.me, 'USE_SUPPLY', { supplyId: supply('Diving Lantern').id });
  await g.send(g.me, 'RESOLVE_SHOAL_SELECTION_FOR_REORDER', { shoalIndex: 0 });
  assert.deepEqual(known(g.other, 0), ['0-a']);
  await g.send(g.me, 'RESOLVE_SHOAL_REORDER_CHOICE', { newOrderIds: ['0-c', '0-a', '0-b'] });
  assert.deepEqual(known(g.me, 0), ['0-c', '0-a', '0-b'], 'bez czwartej, niewidzianej karty');
  assert.deepEqual(known(g.other, 0), []);
  assert.deepEqual(known(g.other, 1), ['1-a']);
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  assert.deepEqual(known(g.me, 0), ['0-a', '0-b']);
}));

test('Po odkryciu ryby nie można spasować ani opuścić łodzi: trzeba ją złowić albo wziąć Dinka', () => withGame(async (g) => {
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  for (const type of ['PASS_TURN', 'ABANDON_SHIP']) {
    await g.send(g.me, type);
    assert.match(g.last(g.me, 'ERROR').message, /Catch the fish you revealed or take a Dink/);
    assert.equal(g.active(), g.me.sessionId);
    assert.equal(g.engine.location, 'sea');
  }
  const dinks = g.engine.handDinks.length;
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [0], decline: true });
  assert.equal(g.engine.handDinks.length, dinks + 1);
  assert.equal(g.active(), g.other.sessionId);

  // Cudza odkryta ryba nie zobowiązuje: drugi gracz może spasować.
  await g.send(g.other, 'PASS_TURN');
  assert.equal(g.active(), g.me.sessionId);

  // Bez kości nie ma czym zapłacić, więc pas jest dozwolony.
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 1 });
  g.engine.freshDice = [];
  const errors = g.last(g.me, 'ERROR');
  await g.send(g.me, 'PASS_TURN');
  assert.equal(g.last(g.me, 'ERROR'), errors);
}));

test('Nieobecny gracz z odkrytą rybą bierze Dinka, zamiast zatrzymać grę', () => withGame(async (g) => {
  await g.send(g.me, 'REVEAL_FISH', { shoalIndex: 0 });
  g.room.internal.get(g.me.sessionId).awaySince = Date.now() - 999_999;
  g.room.playForAbsent();
  assert.equal(g.engine.handDinks.length, 1);
  assert.equal(g.active(), g.other.sessionId);
}));

test('Kupione kości: w limicie są od razu aktywne, wybór dopiero po przekroczeniu limitu', () => withGame(async (g) => {
  inPort(g);
  g.engine.regretHand = []; // limit 4, gracz ma 3 aktywne
  g.engine.fishbucks = 10;
  g.engine.spentDice = [{ value: 1, maxValue: 3, kind: 'player' }];
  await g.send(g.me, 'BUY_FROM_SHOP', { shop: 'tackleDice', tier: 1 });
  assert.equal(g.last(g.me, 'TACKLE_DICE_PURCHASE_PENDING'), undefined);
  assert.equal(g.last(g.me, 'TACKLE_DICE_ADDED').drawnDice.length, 1);
  assert.deepEqual([g.engine.freshDice.length, g.engine.spentDice.length], [4, 1], 'zużyta kość zostaje zużyta');
  assert.equal(g.room.state.players.get(g.me.sessionId).devVisibleFreshDice.length, 4);
  assert.equal(g.active(), g.other.sessionId);

  await g.send(g.other, 'PASS_TURN');
  g.engine.shopsVisitedToday.tackleDice = false;
  await g.send(g.me, 'BUY_FROM_SHOP', { shop: 'tackleDice', tier: 1 });
  assert.equal(g.last(g.me, 'TACKLE_DICE_PURCHASE_PENDING').maxDice, 4);
  assert.equal(g.engine.freshDice.length, 4);
  assert.equal(g.active(), g.me.sessionId);
  await g.send(g.me, 'RESOLVE_TACKLE_DICE_ACTIVATION', { activeIndices: [0, 1, 2, 5] });
  assert.equal(g.engine.freshDice.length, 4);
}));

test('Fishcoin: każdy gracz widzi rzut, także gdy efekt czeka na decyzję', () => withGame(async (g) => {
  for (const name of ['Midas Devil', 'Sea Monkey']) {
    for (const c of [g.me, g.other]) g.room.internal.get(c.sessionId).engine.regretHand = regrets(2);
    await hook(g, name);
    for (const c of [g.me, g.other]) {
      const flip = g.last(c, 'COINFLIP');
      assert.equal(flip.fishName, name);
      assert.equal(flip.playerId, g.me.sessionId);
      assert.match(flip.result, /heads|tails/);
      assert.ok(flip.effect);
    }
    assert.equal(g.engine.coinflip, undefined);
    if (g.active() !== g.me.sessionId) await g.send(g.other, 'PASS_TURN');
  }
}));

test('Bucket of Chum: trudność 0, 3 Regrety, a przy nieudanej akcji wszystko wraca', () => withGame(async (g) => {
  const chum = structuredClone(gear('Bucket of Chum'));
  g.engine.ownedSupplies = [chum];
  g.engine.regretHand = [];
  await g.send(g.me, 'USE_SUPPLY', { supplyId: chum.id });
  assert.match(g.last(g.me, 'ERROR').message, /while fishing/);

  g.room.shoalStates[0].revealed = { ...plain('hard'), difficulty: 8, specialCondition: 'must be caught with exactly one die' };
  const pile = g.room.regretPile.drawPile.length;
  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [99], useSupplyIds: [chum.id] });
  assert.deepEqual([g.engine.ownedSupplies.length, g.engine.regretHand.length, g.room.regretPile.drawPile.length], [1, 0, pile]);
  g.room.shoalStates[0].revealed.specialCondition = null;

  await g.send(g.me, 'FISH_ACTION', { shoalIndex: 0, diceIndices: [], useSupplyIds: [chum.id] });
  assert.ok(g.engine.handFish.some((f: any) => f.id === 'hard'));
  assert.deepEqual([g.engine.ownedSupplies.length, g.engine.regretHand.length, g.engine.freshDice.length], [0, 3, 3]);
  assert.equal(g.room.state.players.get(g.me.sessionId).regretCardCount, 3);
  assert.equal(g.active(), g.other.sessionId);
}));
