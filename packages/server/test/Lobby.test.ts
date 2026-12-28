/** Ekran startowy: imię, wybór postaci i adres dla znajomych. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { matchMaker } from 'colyseus';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';
import { cleanPlayerName } from '../src/rooms/GameRoom';
import { tailscaleAddresses } from '../src/app';

let port = Number(process.env.TEST_PORT ?? 2990);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test('Imię i postać: zajętej nie da się wziąć, a po wyjściu znów jest wolna', async () => {
  const colyseus = await boot(createGameServer(), port++);
  try {
    const join = async (options?: any) => {
      const c: any = await colyseus.sdk.joinOrCreate('game_room', options);
      c.onMessage('*', () => {});
      return c;
    };
    const lobby = async () => (await matchMaker.query({ name: 'game_room', locked: false })).map((r: any) => r.metadata?.players);
    const a = await join({ name: 'Ola', character: 'yellow' });
    await sleep(60);
    assert.deepEqual(await lobby(), [[{ name: 'Ola', character: 'yellow' }]]);
    await assert.rejects(join({ name: 'Jan', character: 'yellow' }), /Hugo is already taken/);
    await sleep(60);
    const room: any = colyseus.getRoomById(a.roomId);
    assert.equal(room.state.players.size, 1);
    const b = await join({ name: 'Jan', character: 'red' });
    assert.equal(b.roomId, a.roomId);
    assert.equal(room.state.players.get(b.sessionId).dieColor, 'red');
    const c = await join({ character: 'constructor' });
    const pub = room.state.players.get(c.sessionId);
    assert.ok(['blue', 'green', 'turquoise'].includes(pub.dieColor) && pub.name.length > 0);
    await b.leave();
    await sleep(60);
    const d = await join({ name: 'Ewa', character: 'red' });
    assert.equal(room.state.players.get(d.sessionId).name, 'Ewa');
    a.send('START_GAME', {});
    await sleep(80);
    assert.deepEqual(await lobby(), [], 'trwającej partii nie widać na ekranie startowym');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Imię nie wnosi HTML i ma najwyżej 16 znaków', () => {
  assert.equal(cleanPlayerName('  Żółw   <img onerror="x">& '), 'Żółw img onerror');
  assert.equal(cleanPlayerName('<>'), '');
  assert.equal(cleanPlayerName({}), '');
});

test('Adres dla znajomych to tylko adres Tailscale', () => {
  const ip = (address: string) => [{ address, family: 'IPv4', internal: false }] as any;
  assert.deepEqual(tailscaleAddresses({ a: ip('192.168.1.5'), b: ip('100.101.2.3'), c: ip('100.20.0.1') }), ['100.101.2.3']);
});
