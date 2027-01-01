/** Rozłączenie w trakcie partii: powrót, odtworzenie decyzji i autopilot. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { FISH_CARDS } from '@deep-regrets/shared';
import { createGameServer } from '../src/gameServer';
import { autoDayStart } from './dayStart';

let port = Number(process.env.TEST_PORT ?? 2980);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function withTwo(run: (g: any) => Promise<void>) {
  const colyseus = await boot(createGameServer(), port++);
  try {
    const room: any = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const listen = (c: any) => { c.got = []; c.onMessage('*', (type: string, msg: any) => c.got.push([type, msg])); return c; };
    const a = listen(await colyseus.connectTo(room));
    const b = listen(await colyseus.connectTo(room));
    const back = async (c: any) => {
      const again = listen(await colyseus.sdk.reconnect(c.reconnectionToken));
      await sleep(80);
      return again;
    };
    const drop = async (c: any) => { c.connection.close(); await sleep(80); };
    await run({ colyseus, room, a, b, back, drop, listen });
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
}

const start = async (g: any) => {
  g.a.send('START_GAME', {});
  await sleep(80);
  for (const s of g.room.shoalStates) s.hidden = s.hidden.map((f: any) => ({ ...f, abilities: {}, specialCondition: undefined, difficulty: 1 }));
};

test('Powrót: to samo miejsce, ręka i niedokończona decyzja', () => withTwo(async (g) => {
  await start(g);
  const id = g.a.sessionId;
  const engine = g.room.internal.get(id).engine;
  const shark: any = FISH_CARDS.find((f) => f.name === 'Tiger Shark');
  engine.handFish = ['s1', 's2'].map((id) => ({ id, name: id, size: 'small', type: 'fair', value: 1, difficulty: 1, depth: 1, abilities: {} }));
  g.room.shoalStates[0].revealed = { ...shark, difficulty: 0 };
  g.a.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [] });
  await sleep(60);
  await g.drop(g.a);
  assert.equal(g.room.state.players.get(id).connected, false);
  assert.equal(g.room.state.players.size, 2);
  const a2 = await g.back(g.a);
  assert.equal(a2.sessionId, id);
  assert.equal(g.room.state.players.get(id).connected, true);
  const types = a2.got.map(([t]: any) => t);
  assert.ok(types.includes('RESUMED') && types.includes('YOUR_HAND'));
  assert.equal(a2.got.find(([t]: any) => t === 'FISH_RESULT')[1].outcome, 'pending_catch_fish_discard_choice');
  a2.send('RESOLVE_CATCH_FISH_DISCARD_CHOICE', { fishId: 's1' });
  await sleep(60);
  assert.deepEqual(engine.handFish.map((f: any) => f.name), ['s2', 'Tiger Shark']);
  await g.drop(a2);
  const a3 = await g.back(a2);
  assert.ok(!a3.got.some(([t]: any) => t === 'FISH_RESULT'), 'rozstrzygnięta decyzja nie wraca');
}));

test('Decyzja, która pojawiła się podczas nieobecności, czeka po powrocie', () => withTwo(async (g) => {
  await start(g);
  g.a.send('PASS_TURN', {});
  await sleep(60);
  await g.drop(g.a);
  g.room.internal.get(g.a.sessionId).pendingSirenChoice = true;
  g.room.clientOf(g.a.sessionId).send('PENDING_SIREN_CHOICE', {});
  const a2 = await g.back(g.a);
  assert.ok(a2.got.some(([t]: any) => t === 'PENDING_SIREN_CHOICE'));
}));

test('Autopilot: gra toczy się dalej bez nieobecnego gracza aż do wyników', () => withTwo(async (g) => {
  await start(g);
  g.room.awayMs = 0;
  await g.drop(g.a);
  const { pendingAnswer } = await import('../src/autopilot');
  for (let i = 0; i < 3000 && !g.room.scoresSent; i++) {
    g.room.playForAbsent();
    const id = g.b.sessionId;
    const phase = g.room.state.phase;
    let m: any = pendingAnswer(g.room, id);
    if (!m && phase === 'declaration' && g.room.state.declaringPlayerId === id) m = ['DECLARE_INTENT', { location: 'sea' }];
    if (!m && phase.startsWith('action') && g.room.state.activePlayerId === id) m = ['PASS_TURN', {}];
    if (m) g.b.send(m[0], m[1]);
    await sleep(4);
  }
  assert.ok(g.room.scoresSent, `gra stoi: dzień ${g.room.state.day}, ${g.room.state.phase}`);
  assert.equal(g.room.finalScores.length, 2);
  const a2 = await g.back(g.a);
  assert.ok(a2.got.some(([t]: any) => t === 'SCORE_RESULT'));
}));

test('Do trwającej partii nie dołącza nikt nowy, a wyjście z lobby zwalnia miejsce', () => withTwo(async (g) => {
  await g.b.leave();
  await sleep(60);
  assert.equal(g.room.state.players.size, 1);
  await start(g);
  const c = await g.colyseus.sdk.joinOrCreate('game_room');
  c.onMessage('*', () => {});
  assert.notEqual(c.roomId, g.room.roomId);
}));

test('Pokój opuszczony przez wszystkich sam się zamyka', () => withTwo(async (g) => {
  await start(g);
  g.room.abandonedMs = 0;
  let disposed = false;
  const old = g.room.onDispose?.bind(g.room);
  g.room.onDispose = () => { disposed = true; return old?.(); };
  await g.drop(g.a);
  await g.drop(g.b);
  for (let i = 0; i < 40 && !disposed; i++) await sleep(100);
  assert.ok(disposed);
}));
