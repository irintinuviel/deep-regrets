/** Początek dnia krok po kroku: rzut, Koło Ratunkowe, deklaracje po kolei, sprzęt w swojej turze. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { ITEM_CARDS } from '@deep-regrets/shared';
import { createGameServer } from '../src/gameServer';

let port = Number(process.env.TEST_PORT ?? 3060);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const reel: any = ITEM_CARDS.find((i) => i.name === 'Reel of the Deep');

async function withPlayers(count: number, run: (g: any) => Promise<void>) {
  const colyseus = await boot(createGameServer(), port++);
  try {
    const room: any = await colyseus.createRoom('game_room', {});
    const clients: any[] = [];
    for (let i = 0; i < count; i++) {
      const c: any = await colyseus.connectTo(room);
      c.got = [];
      c.onMessage('*', (type: string, msg: any) => c.got.push([type, msg]));
      clients.push(c);
    }
    const last = (c: any, type: string) => c.got.filter(([t]: any) => t === type).at(-1)?.[1];
    const send = async (c: any, type: string, msg: any = {}) => { c.send(type, msg); await sleep(50); };
    const fails = async (c: any, type: string, msg: any, error: RegExp) => {
      c.got = c.got.filter(([t]: any) => t !== 'ERROR');
      await send(c, type, msg);
      assert.match(last(c, 'ERROR')?.message ?? '', error);
    };
    const engine = (c: any) => room.internal.get(c.sessionId).engine;
    const roll = (c: any) => send(c, 'CHOOSE_DICE_TO_REROLL', { freshIndicesToReroll: [] });
    const giveLifePreserver = async () => {
      const winner = clients.find((c) => c.sessionId === room.state.pendingLifePreserverDeciderId);
      await send(winner, 'GIVE_LIFE_PRESERVER', { toPlayerId: clients.find((c) => c !== winner).sessionId });
    };
    await send(clients[0], 'START_GAME');
    await run({ room, clients, last, send, fails, engine, roll, giveLifePreserver });
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
}

test('Dzień 1: każdy sam rzuca, gra stoi do oddania Koła Ratunkowego, potem od razu akcje', () => withPlayers(3, async (g) => {
  const [a, b, c] = g.clients;
  const pub = (x: any) => g.room.state.players.get(x.sessionId);
  assert.equal(g.room.state.phase, 'refresh');
  assert.equal(pub(a).devVisibleFreshDice.length, 0, 'żadnych gotowych kości przed rzutem');
  assert.equal(g.last(a, 'REFRESH_CHOICE_PENDING').spentDiceCount, 3);
  await g.fails(a, 'REVEAL_FISH', { shoalIndex: 0 }, /action phase/);
  await g.roll(a);
  assert.equal(pub(a).devVisibleFreshDice.length, 3);
  assert.deepEqual([pub(a).hasRolled, pub(b).hasRolled], [true, false]);
  await g.roll(b);
  assert.equal(g.room.state.pendingLifePreserverDeciderId, '', 'czeka na rzut trzeciego gracza');
  await g.roll(c);
  assert.ok(g.room.state.pendingLifePreserverDeciderId);
  assert.equal(g.room.state.phase, 'refresh');
  await g.fails(a, 'REVEAL_FISH', { shoalIndex: 0 }, /action phase/);
  await g.giveLifePreserver();
  assert.equal(g.room.state.phase, 'action.turns');
  assert.equal(g.room.state.activePlayerId, a.sessionId);
}));

test('Dzień 2: rzut, Koło, deklaracje od pierwszego gracza, sprzęt dopiero w swojej turze', () => withPlayers(3, async (g) => {
  const [a, b, c] = g.clients;
  for (const x of g.clients) await g.roll(x);
  await g.giveLifePreserver();
  for (let i = 0; i < 8 && g.room.state.day === 1; i++) await g.send(g.clients.find((x: any) => x.sessionId === g.room.state.activePlayerId), 'PASS_TURN');
  for (const d of g.room.internal.values()) d.pendingPassBonusChoice = undefined;
  assert.equal(g.room.state.day, 2);
  assert.equal(g.room.state.phase, 'refresh');
  await g.fails(b, 'DECLARE_INTENT', { location: 'sea' }, /declaration phase/);
  for (const x of g.clients) await g.roll(x);
  await g.fails(b, 'DECLARE_INTENT', { location: 'sea' }, /declaration phase/);
  await g.giveLifePreserver();

  assert.equal(g.room.state.phase, 'declaration');
  assert.equal(g.room.state.declaringPlayerId, b.sessionId, 'drugiego dnia zaczyna drugi gracz');
  await g.fails(a, 'DECLARE_INTENT', { location: 'sea' }, /chooses first/);
  for (const x of [b, a]) g.engine(x).ownedReels = [structuredClone(reel)];
  await g.send(b, 'DECLARE_INTENT', { location: 'sea' });
  await g.fails(b, 'EQUIP_REEL', { itemId: reel.id }, /before your first action/);
  assert.equal(g.room.state.declaringPlayerId, c.sessionId);
  await g.send(c, 'DECLARE_INTENT', { location: 'port' });
  await g.roll(c); // przerzut po przybyciu do Portu
  assert.equal(g.room.state.pendingLifePreserverDeciderId, '', 'rzut w Porcie nie rozdaje Koła drugi raz');
  assert.equal(g.room.state.declaringPlayerId, a.sessionId);
  await g.send(a, 'DECLARE_INTENT', { location: 'sea' });

  assert.equal(g.room.state.phase, 'action.turns');
  assert.equal(g.room.state.declaringPlayerId, '');
  assert.equal(g.room.state.activePlayerId, b.sessionId);
  await g.fails(a, 'EQUIP_REEL', { itemId: reel.id }, /before your first action/);
  await g.send(b, 'EQUIP_REEL', { itemId: reel.id });
  assert.equal(g.engine(b).equippedReel.id, reel.id);
  await g.send(b, 'PASS_TURN');
  await g.send(c, 'PASS_TURN');
  assert.equal(g.room.state.activePlayerId, a.sessionId);
  await g.send(a, 'EQUIP_REEL', { itemId: reel.id });
  assert.equal(g.engine(a).equippedReel.id, reel.id);
}));

test('Gra solo: rzut bez Koła Ratunkowego od razu otwiera dzień', () => withPlayers(1, async (g) => {
  assert.equal(g.room.state.phase, 'refresh');
  await g.roll(g.clients[0]);
  assert.equal(g.room.state.phase, 'action.turns');
}));
