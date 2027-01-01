/**
 * Całe partie rozgrywane przez losowe boty, od poniedziałku do wyników.
 * Pilnuje, żeby żadna decyzja nie zablokowała gry i żeby nie ginęły karty.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';
import { pendingAnswer } from '../src/autopilot';

let port = Number(process.env.TEST_PORT ?? 2900);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pick = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
const range = (n: number) => Array.from({ length: n }, (_, i) => i);
const GAMES = Number(process.env.GAMES ?? 1);

/** Losowy sensowny ruch w swojej turze. */
function turnMove(room: any, id: string): [string, any] {
  const d = room.internal.get(id);
  const p = d.engine;
  const moves: [string, any][] = room.shoalToResolve(id) === undefined ? [['PASS_TURN', {}]] : []; // odkrytą rybę trzeba rozstrzygnąć
  const add = (n: number, ...m: [string, any]) => { for (let i = 0; i < n; i++) moves.push(m); };
  if (d.equipOpen) {
    for (const [list, type, on] of [[p.ownedRods, 'EQUIP_ROD', p.equippedRod], [p.ownedReels, 'EQUIP_REEL', p.equippedReel]] as any) {
      if (list.length && !on) return [type, { itemId: (pick(list) as any).id }];
    }
  }
  const mine = d.revealedShoalIndexThisTurn;
  if (p.location === 'sea') {
    const column = (i: number) => p.fishingColumn === undefined || i % 3 === p.fishingColumn;
    for (const i of range(9).filter((x) => room.shoalStates[x].depth <= p.boatDepth && column(x))) {
      const s = room.shoalStates[i];
      if (s.revealed && (mine === undefined || mine === i) && p.freshDice.length) {
        const all = range(p.freshDice.length);
        add(6, 'FISH_ACTION', { shoalIndex: i, diceIndices: pick([all, all, [0], all.slice(0, 2)]) });
        if (!s.dinkTakenForRevealed) add(2, 'FISH_ACTION', { shoalIndex: i, diceIndices: [0], decline: true });
      } else if (!s.revealed && s.hidden.length && mine === undefined && p.freshDice.length) add(4, 'REVEAL_FISH', { shoalIndex: i });
      if (!s.revealed && s.hidden.length && p.canOfWorms.faceUp && mine === undefined) add(1, 'PEEK_CAN_OF_WORMS', { shoalIndex: i });
    }
    if (p.boatDepth < 3 && p.freshDice.length > 1 && mine === undefined) add(3, 'MOVE_BOAT_DOWN', { diceIndex: 0 });
  } else {
    const shops: any = { rod: 'rod', reel: 'reel', supply: 'supply', tackleDice: 'tackleDice' };
    for (const shop of Object.keys(shops)) for (const tier of [1, 3, 5]) if (!p.shopsVisitedToday[shop] && p.fishbucks >= tier) add(3, 'BUY_FROM_SHOP', { shop, tier });
    if (p.handFish.length) {
      add(4, 'SELL_FISH_BATCH', { fishIdsInOrder: p.handFish.slice(0, 2).map((f: any) => f.id) });
      const free = [0, 1, 2].filter((i) => !p.mountedFish.some((m: any) => m.slotId === ['mount_x2_a', 'mount_x3', 'mount_x2_b'][i]));
      if (free.length) add(3, 'MOUNT_FISH', { mounts: [{ fishId: pick<any>(p.handFish).id, slotIndex: free[0] }] });
    }
    if (p.regretHand.length) add(1, 'DISCARD_REGRET_AT_PORT', { index: 0 });
  }
  for (const f of p.handFish) if (f.abilities?.onEaten) add(1, 'EAT_FISH', { fishId: f.id });
  for (const k of p.handDinks) add(1, 'USE_DINK', { dinkId: k.id });
  for (const s of p.ownedSupplies) { add(1, 'USE_SUPPLY', { supplyId: s.id }); if (s.id === 'i008' && p.handFish.length) add(1, 'MOUNT_ON_CLOCHE', { fishId: p.handFish[0].id }); }
  for (const e of [p.equippedRod, p.equippedReel]) if (e) add(1, 'USE_ITEM_ABILITY', { itemId: e.id });
  return pick(moves);
}

async function playGame(playerCount: number, regretDeck?: number) {
  const colyseus = await boot(createGameServer(), port++);
  try {
    const room: any = await colyseus.createRoom('game_room', {});
    const clients: any[] = [];
    const errors: string[] = [];
    let scores = null as any[] | null;
    let lastSent = '';
    for (let i = 0; i < playerCount; i++) {
      const c: any = await colyseus.connectTo(room);
      c.onMessage('*', (type: string, msg: any) => {
        if (type === 'ERROR') errors.push(`${lastSent} -> ${msg.message}`);
        if (type === 'SCORE_RESULT') scores = msg;
      });
      clients.push(c);
    }
    clients[0].send('START_GAME', {});
    await sleep(40);
    if (regretDeck) {
      room.regretPile.drawPile.length = regretDeck;
      for (const d of room.internal.values()) d.engine.regretHand = [{ value: 1, text: '' }];
    }
    const regretTotal = regretDeck ? regretDeck + playerCount : playerCount === 1 ? 60 : playerCount * 10;
    let steals = 0;
    let step = 0;
    let stuck = 0;
    while (!scores) {
      const phase = room.state.phase;
      let sent = false;
      for (const c of clients) {
        const id = c.sessionId;
        let msg = pendingAnswer(room, id);
        if (!msg && phase === 'declaration' && room.state.declaringPlayerId === id) {
          const p = room.internal.get(id).engine;
          msg = ['DECLARE_INTENT', { location: p.location === 'port' ? 'sea' : pick(['sea', 'sea', 'port']) }];
        }
        if (!msg && phase.startsWith('action') && room.state.activePlayerId === id && ![...room.internal.keys()].some((o: any) => pendingAnswer(room, o))) msg = turnMove(room, id);
        if (!msg) continue;
        lastSent = `${msg[0]} ${JSON.stringify(msg[1])}`;
        const before = errors.length;
        c.send(msg[0], msg[1]);
        await sleep(3);
        sent = true;
        if (msg[0] === 'RESOLVE_REGRET_STEAL') steals++;
        stuck = errors.length > before ? stuck + 1 : 0;
      }
      if (!sent) { await sleep(5); stuck++; }
      if (stuck > 150 || ++step > 6000) {
        const dump = clients.map((c) => { const { engine, ...rest } = room.internal.get(c.sessionId); return { loc: engine.location, fresh: engine.freshDice.length, spent: engine.spentDice.length, ...rest }; });
        throw new Error(`Gra stoi: ${playerCount} graczy, dzień ${room.state.day}, ${phase}, ostatnio ${lastSent}, błąd ${errors.at(-1)}, ${JSON.stringify(dump).slice(0, 1500)}`);
      }
      const engines = [...room.internal.values()].map((v: any) => v.engine);
      const regrets = room.regretPile.drawPile.length + room.regretPile.discardPile.length + engines.reduce((n: number, e: any) => n + e.regretHand.length, 0);
      assert.equal(regrets, regretTotal, `zgubiona karta Regret po ${lastSent}`);
      const ids = [
        ...room.shoalStates.flatMap((s: any) => [...s.hidden, ...s.graveyard, ...(s.revealed ? [s.revealed] : [])]),
        ...engines.flatMap((e: any) => [...e.handFish, ...e.attachedFish, ...e.mountedFish.map((m: any) => m.fish), ...(e.clocheFish ? [e.clocheFish] : [])]),
      ].map((f: any) => f.id);
      assert.equal(new Set(ids).size, ids.length, `zdublowana ryba po ${lastSent}`);
    }
    const final = scores as any[];
    assert.equal(final.length, playerCount);
    assert.ok(final.some((s) => s.rank === 1));
    return { day: room.state.day, step, errors, steals };
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
}

for (const playerCount of (process.env.PLAYERS ?? '1,2,3,4,5').split(',').map(Number)) {
  test(`Cała partia botów: ${playerCount} graczy`, async () => {
    for (let i = 0; i < GAMES; i++) {
      const r = await playGame(playerCount);
      if (process.env.VERBOSE) console.log('GAME', playerCount, 'day', r.day, 'steps', r.step, 'errors', JSON.stringify([...new Set(r.errors.map((e) => e.replace(/"[a-z]\d+"|\d+/g, '#')))]));
    }
  });
}

test('Cała partia z prawie pustą talią Regret: gracz wybiera, od kogo bierze kartę', async () => {
  let steals = 0;
  for (let i = 0; i < 6 && steals === 0; i++) steals += (await playGame(4, 1)).steals;
  assert.ok(steals > 0, 'żadna partia nie doszła do wyboru gracza');
});
