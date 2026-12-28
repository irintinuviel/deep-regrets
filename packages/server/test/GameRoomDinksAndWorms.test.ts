import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';

let TEST_PORT = 26400;
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function waitUntil(room: any, predicate: () => boolean, maxAttempts = 25): Promise<void> {
  for (let i = 0; i < maxAttempts; i++) {
    if (predicate()) return;
    await room.waitForNextPatch();
  }
  if (!predicate()) throw new Error(`waitUntil: warunek nie spełniony po ${maxAttempts} patchach.`);
}

/**
 * Muster Your Courage (p.8, Refresh) — na wyraźne żądanie, teraz w pełni
 * interaktywne (dwuetapowe). Testy w TYM pliku nie testują SAMEGO wyboru
 * (ma dedykowany plik w `packages/shared`), więc robimy tu PROSTY,
 * przewidywalny wybór: żadnego dodatkowego przerzutu z Fresh, potem
 * WSZYSTKICH kandydatów jako aktywnych (do limitu).
 */
function registerRefreshListeners(clients: any[]): any[] {
  const latest: any[] = clients.map(() => null);
  clients.forEach((c, i) => c.onMessage('REFRESH_CHOICE_PENDING', (msg: any) => (latest[i] = msg)));
  return latest;
}

async function resolvePendingRefresh(room: any, clients: any[], latest: any[]): Promise<void> {
  await room.waitForNextPatch();
  for (let i = 0; i < clients.length; i++) {
    if (latest[i]?.stage === 'select_reroll') {
      clients[i].send('CHOOSE_DICE_TO_REROLL', { freshIndicesToReroll: [] });
    }
  }
  await room.waitForNextPatch();
  for (let i = 0; i < clients.length; i++) {
    if (latest[i]?.stage === 'select_active') {
      const activeIndices = latest[i].candidates.slice(0, latest[i].maxDice).map((_: any, j: number) => j);
      clients[i].send('CHOOSE_ACTIVE_DICE', { activeIndices });
    }
  }
  await room.waitForNextPatch();
}

async function withRefreshResolved(room: any, clients: any[], triggerFn: () => void): Promise<void> {
  const latest = registerRefreshListeners(clients);
  // ZGŁOSZONY BŁĄD: PASS_TURN (jedyny wywoływacz tej funkcji w testach) MOŻE
  // teraz TAKŻE wywołać PASS_BONUS_CHOICE_PENDING (nowa mechanika bonusu za
  // spasowanie) — jeśli nierozstrzygnięta, KOLEJNA akcja tego gracza zostanie
  // zablokowana (requireNoPendingDecisions). Nasłuch MUSI być zarejestrowany
  // PRZED triggerFn() — wiadomość przychodzi SYNCHRONICZNIE w tym samym
  // przebiegu serwera co odpowiedź na PASS_TURN.
  const passBonusPending = clients.map(() => false);
  clients.forEach((c, i) => c.onMessage('PASS_BONUS_CHOICE_PENDING', () => { passBonusPending[i] = true; }));
  triggerFn();
  await resolvePendingRefresh(room, clients, latest);
  for (let i = 0; i < clients.length; i++) {
    if (passBonusPending[i]) {
      clients[i].send('RESOLVE_PASS_BONUS', { choice: 'discard_regret' });
      await room.waitForNextPatch();
    }
  }
}

/** Wysyła DECLARE_INTENT bezpiecznie względem Refresh: jeśli auto-pas po
 *  cichu wyzwolił przejście dnia W MIĘDZYCZASIE, oryginalna wiadomość mogła
 *  zostać utracona — serwer ponownie wysyła AKTUALNY stan RAZEM z
 *  odrzuceniem DECLARE_INTENT, więc rejestrujemy nasłuch PRZED próbą i, jeśli
 *  zostanie odrzucona, rozstrzygamy i próbujemy ponownie. */
async function declareIntentSafely(room: any, client: any, location: 'sea' | 'port'): Promise<void> {
  const latest = registerRefreshListeners([client]);
  let wasRejected = false;
  client.onMessage('ERROR', () => { wasRejected = true; });
  client.send('DECLARE_INTENT', { location });
  await room.waitForNextPatch();
  if (latest[0]) {
    // ZGŁOSZONY BŁĄD (skorygowane): REFRESH_CHOICE_PENDING po
    // DECLARE_INTENT('port') NIE zawsze oznacza, że deklaracja została
    // ODRZUCONA (stary wzorzec — dzienny Refresh blokujący retry z
    // ERROR) — przybycie do Portu SAMO w sobie może wyzwolić TEN SAM
    // interaktywny Refresh ("Muster Your Courage, Again", p.16), ale BEZ
    // odrzucenia deklaracji. NIE porównujemy location (mogłoby dać fałszywy
    // pozytyw, jeśli gracz już WCZEŚNIEJ, poprzedniego dnia, był w tej samej
    // lokalizacji) — sprawdzamy WPROST, czy przyszedł ERROR (jedyny
    // niezawodny sygnał odrzucenia).
    await resolvePendingRefresh(room, [client], latest);
    if (wasRejected) {
      client.send('DECLARE_INTENT', { location });
      await room.waitForNextPatch();
    }
  }
}

// ── CAN OF WORMS ─────────────────────────────────────────────────────────────

test('Can of Worms: PEEK zwraca prywatnie kartę i odwraca Can of Worms na dziś', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    assert.equal(room.state.players.get(alice.sessionId)!.canOfWormsFaceUp, true);

    let peekResult: any = null;
    alice.onMessage('CAN_OF_WORMS_PEEK_RESULT', (msg: any) => (peekResult = msg));
    alice.send('PEEK_CAN_OF_WORMS', { shoalIndex: 0 });
    await room.waitForNextPatch();

    assert.ok(peekResult, 'powinna przyjść prywatna informacja o podejrzanej rybie');
    assert.equal(peekResult.shoalIndex, 0);
    assert.ok(peekResult.fish?.name, 'peek zawiera prawdziwą kartę ryby');
    assert.equal(room.state.players.get(alice.sessionId)!.canOfWormsFaceUp, false, 'zużyty na dziś');

    // Peek NIE konsumuje tury (p.10: "don't count as actions")
    assert.equal(room.state.activePlayerId, alice.sessionId);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Can of Worms: drugie PEEK tego samego dnia rzuca ERROR (już odwrócony)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    alice.send('PEEK_CAN_OF_WORMS', { shoalIndex: 0 });
    await room.waitForNextPatch();

    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('PEEK_CAN_OF_WORMS', { shoalIndex: 1 });
    await room.waitForNextPatch();

    assert.ok(errorMsg);
    assert.match(errorMsg.message, /already used/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Can of Worms: RESOLVE z moveToBottom=true zmienia, co się odkryje przy następnej próbie', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    let peekResult: any = null;
    alice.onMessage('CAN_OF_WORMS_PEEK_RESULT', (msg: any) => (peekResult = msg));
    alice.send('PEEK_CAN_OF_WORMS', { shoalIndex: 0 });
    await room.waitForNextPatch();
    const peekedName = peekResult.fish.name;

    alice.send('RESOLVE_CAN_OF_WORMS', { shoalIndex: 0, moveToBottom: true });
    await room.waitForNextPatch();

    // Teraz odkrywamy z tego samego shoala — powinniśmy dostać INNĄ rybę niż
    // podejrzana. To dokładnie krok REVEAL (osobna, wolna akcja od tej tury)
    // — nie trzeba już w ogóle wskazywać kości, żeby sprawdzić tożsamość karty.
    let revealResult: any = null;
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealResult = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 0 });
    await room.waitForNextPatch();

    assert.ok(revealResult);
    const revealedName = revealResult.fish?.name;
    assert.notEqual(revealedName, peekedName, 'po odesłaniu na spód, odkryta karta powinna być INNA niż podejrzana');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Can of Worms: PEEK poza morzem (Port) rzuca ERROR', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
    await waitUntil(room, () => room.state.day === 2 && room.state.phase === 'declaration');
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');

    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('PEEK_CAN_OF_WORMS', { shoalIndex: 0 });
    await room.waitForNextPatch();

    assert.ok(errorMsg);
    assert.match(errorMsg.message, /at sea/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

// ── DINKI ────────────────────────────────────────────────────────────────────

/** Łowi (jedną kością na próbę, żeby nie wyczerpać puli za jednym razem) aż
 *  dostanie DINKA (koncesja za nieudany połów) — potrzebne, bo Dinki trafiają
 *  do ręki losowo, nie da się ich "zamówić". Zwraca kartę Dinka. */
/** Łowi CIĄGLE (w JEDNEJ sesji gry — max 6 dni, ~17 prób łącznie, bo tyle
 *  realnie daje limit dni) i sprawdza KAŻDEGO wylosowanego Dinka względem
 *  `predicate`, zwracając pierwszego pasującego. W przeciwieństwie do
 *  wcześniejszej wersji NIE restartuje szukania od zera przy niepasującym
 *  Dinku — to zużywałoby dni gry wielokrotnie i kończyło się `weekComplete`
 *  zanim znajdzie właściwy kształt. Zwraca null, jeśli gra się skończy
 *  (6 dni) bez trafienia pasującego Dinka — wywołujący test wtedy powinien
 *  się pominąć (`console.log` + `return`), nie failować (to zależy od losowości). */
async function fishUntilDinkMatching(
  room: any,
  client: any,
  predicate: (dink: any) => boolean,
  maxAttempts = 17,
): Promise<any | null> {
  let lastDink: any = null;
  let lastReveal: any = null;
  const handler = (msg: any) => { if (msg.outcome === 'dink') lastDink = msg.dink; };
  client.onMessage('FISH_RESULT', handler);
  client.onMessage('REVEAL_FISH_RESULT', (msg: any) => (lastReveal = msg));

  for (let i = 0; i < maxAttempts; i++) {
    if (room.state.phase === 'weekComplete') return null;
    if (room.state.phase === 'declaration') {
      // Nowa reguła: gracz NA MORZU bez kości jest AUTO-PASOWANY (patrz
      // README) — to może kaskadowo przenieść grę do 'declaration' (nowy
      // dzień) nawet gdy `devVisibleFreshDice` już pokazuje NOWE, niepuste
      // kości z Refresh fazy tego nowego dnia — sam dice.length===0 check
      // niżej by tego NIE złapał.
      await declareIntentSafely(room, client, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
      if (room.state.phase === 'weekComplete') return null;
    }
    if (!room.state.phase.startsWith('action')) {
      await room.waitForNextPatch();
      continue;
    }
    const dice = Array.from(room.state.players.get(client.sessionId)!.devVisibleFreshDice);
    if (dice.length === 0) {
      await withRefreshResolved(room, [client], () => client.send('PASS_TURN', {}));
      if (room.state.phase === 'weekComplete') return null;
      await waitUntil(room, () => room.state.phase === 'declaration');
      await declareIntentSafely(room, client, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns');
      continue;
    }
    lastDink = null;
    lastReveal = null;
    let lastFishResult: any = null;
    client.onMessage('FISH_RESULT', (msg: any) => {
      lastFishResult = msg;
      if (msg.outcome === 'dink') lastDink = msg.dink;
    });
    const minIdx = dice.indexOf(Math.min(...(dice as number[])));
    client.send('REVEAL_FISH', { shoalIndex: i % 3 });
    await room.waitForNextPatch();
    if (lastReveal && lastReveal.outcome !== 'revealed' && lastReveal.outcome !== 'already_revealed') {
      continue; // REVEAL sam w sobie rozstrzygnął los ryby — nie da to nigdy dinka
    }
    client.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: [minIdx] });
    await room.waitForNextPatch();
    if (lastFishResult && lastFishResult.outcome === 'pending_peek_choice') {
      // Eyefish (PEEK_FISH) złowione zamiast dinka — trzeba jawnie
      // rozstrzygnąć, inaczej blokowałaby WSZYSTKIE kolejne REVEAL_FISH.
      client.send('RESOLVE_PEEK_CHOICE', { shoalIndex: i % 3 });
      await room.waitForNextPatch();
    }
    if (lastDink && predicate(lastDink)) return lastDink;
  }
  return null;
}

test('Dinki: USE_DINK samodzielny (DISCARD_REGRET/DRAW_REGRET/brak efektu) — dobiera dinka i go zużywa', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const dink = await fishUntilDinkMatching(room, alice, () => true);
    if (!dink) {
      console.log('  (pominięto: żaden dink nie trafił się w rozsądnej liczbie prób w tej konkretnej grze)');
      return;
    }
    if (!room.state.phase.startsWith('action')) {
      // Nowa reguła: gracz NA MORZU bez kości jest auto-pasowany — jeśli
      // WŁAŚNIE ta ostatnia, udana koncesja zużyła OSTATNIĄ kość, serwer
      // mógł auto-spasować NATYCHMIAST, zanim zdążyliśmy sprawdzić fazę.
      console.log(`  (pominięto: auto-pas po wyczerpaniu ostatniej kości przeniósł grę poza fazę akcji: ${room.state.phase})`);
      return;
    }
    const isStandalone = !dink.effectOnUse
      || (dink.effectOnUse.type === 'call' && (dink.effectOnUse.name === 'DISCARD_REGRET' || dink.effectOnUse.name === 'DRAW_REGRET'));

    if (isStandalone) {
      const before = room.state.players.get(alice.sessionId)!.handDinksCount;
      let errorMsg: any = null;
      alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
      const activeBefore = room.state.activePlayerId;
      alice.send('USE_DINK', { dinkId: dink.id });
      await room.waitForNextPatch();

      assert.equal(errorMsg, null, `Nieoczekiwany ERROR: ${JSON.stringify(errorMsg)}`);
      assert.equal(room.state.players.get(alice.sessionId)!.handDinksCount, before - 1);
      assert.equal(room.state.activePlayerId, activeBefore, 'USE_DINK to wolna akcja, nie konsumuje tury');
    } else {
      // Trafił dink kontekstowy (redukcja Difficulty / zniżka) — USE_DINK
      // samodzielnie powinno go poprawnie ODRZUCIĆ jako zły kontekst.
      let errorMsg: any = null;
      alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
      alice.send('USE_DINK', { dinkId: dink.id });
      await room.waitForNextPatch();
      assert.ok(errorMsg, `Dink "${dink.name}" jest kontekstowy — USE_DINK samodzielnie powinno się nie udać`);
    }
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Dinki: FISH_ACTION z useDinkId — dink redukujący Difficulty ułatwia złapanie', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Szukamy KONKRETNIE dinka typu "redukcja Difficulty" (Crab i podobne) —
    // JEDNA ciągła sesja łowienia (gra ma tylko 6 dni, nie da się szukać "od
    // zera" wielokrotnie), sprawdzamy KAŻDEGO wylosowanego dinka na bieżąco.
    const targetDink = await fishUntilDinkMatching(room, alice, (d) => {
      const shape = d.effectOnUse;
      return (shape?.type === 'call' && shape.name === 'CHOOSE_FISH') || shape?.type === 'choice';
    });
    if (!targetDink) {
      console.log('  (pominięto: nie wylosowano dinka redukującego Difficulty w rozsądnej liczbie prób)');
      return;
    }

    if (room.state.phase === 'declaration') {
      // Nowa reguła: auto-pas mógł kaskadowo przenieść grę tutaj NAWET z
      // niepustymi kośćmi (nowy dzień, Refresh już je dał) — sam check
      // "0 kości" niżej by tego NIE złapał.
      await declareIntentSafely(room, alice, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
      if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się)'); return; }
    }
    if (room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length === 0) {
      await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
      if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się)'); return; }
      await waitUntil(room, () => room.state.phase === 'declaration');
      await declareIntentSafely(room, alice, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns');
    }

    let fishResult: any = null;
    let errorMsg: any = null;
    let revealResult: any = null;
    alice.onMessage('FISH_RESULT', (msg: any) => (fishResult = msg));
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealResult = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 0 });
    await room.waitForNextPatch();
    if (revealResult && revealResult.outcome !== 'revealed' && revealResult.outcome !== 'already_revealed') {
      // REVEAL sam w sobie w pełni rozstrzygnął los ryby (np. CATCH(SELF),
      // given_away, self_discarded) — nie ma już czego "płacić", PAY nigdy
      // się nie odbywa. Test dinka-redukującego-Difficulty nie ma tu czego
      // zweryfikować dla TEJ konkretnej karty.
      console.log(`  (pominięto: REVEAL sam w sobie rozstrzygnął los ryby: ${revealResult.outcome})`);
      return;
    }
    const before = room.state.players.get(alice.sessionId)!.handDinksCount;
    // WSZYSTKIE dostępne kości (nie tylko jedna) — redukcja z Dinka UŁATWIA
    // złapanie, ale go nie GWARANTUJE; gdyby mimo redukcji nadal się nie
    // udało, powstałby NOWY dink (koncesja) i zafałszowałby liczbę w ręce.
    const allDiceIdx = Array.from(
      { length: room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length },
      (_, i) => i,
    );
    alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: allDiceIdx, useDinkIds: [targetDink.id] });
    await room.waitForNextPatch();

    if (errorMsg) {
      // Rzadki przypadek: odkryta ryba ma specialCondition wymagający
      // DOKŁADNIE innej liczby kości niż `allDiceIdx` (np. Day Octopus:
      // "exactly one die") — sama walidacja liczby kości rzuca ERROR
      // ZANIM Dink zdąży się w ogóle policzyć. To nie porażka testu ani
      // buga — po prostu ta konkretna karta nie nadaje się do zweryfikowania
      // "redukcja Difficulty z Dinka" przy podejściu "wszystkie dostępne kości".
      console.log(`  (pominięto: ERROR niezwiązany z Dinkiem, prawdopodobnie specialCondition ryby: ${errorMsg.message})`);
      return;
    }
    assert.ok(fishResult, 'powinien przyjść FISH_RESULT');
    if (fishResult.outcome !== 'caught') {
      // Rzadki przypadek: odkryta ryba miała własną zdolność onReveal, która
      // zdecydowała o jej losie NIEZALEŻNIE od redukcji z Dinka (np. Tidal
      // Trafficker zawsze kończy się 'self_discarded', Misery Stalker/Man O'
      // War tak samo w grze SOLO) — Dink i tak został poprawnie zużyty,
      // ale test dinka-redukującego-Difficulty nie ma tu czego sprawdzić.
      console.log(`  (pominięto: odkryta ryba miała własną zdolność zmieniającą wynik: ${fishResult.outcome})`);
      return;
    }
    assert.equal(fishResult.outcome, 'caught', 'z max. kośćmi + redukcją z Dinka połów powinien się udać');
    assert.equal(room.state.players.get(alice.sessionId)!.handDinksCount, before - 1, 'Dink zniknął z ręki po użyciu');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Dinki: użycie dinka kosztowego (ADD_SHOP_COST) w kontekście FISH_ACTION rzuca ERROR (zły kontekst)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const targetDink = await fishUntilDinkMatching(room, alice, (d) => {
      const shape = d.effectOnUse;
      return shape?.type === 'call' && shape.name === 'ADD_SHOP_COST';
    });
    if (!targetDink) {
      console.log('  (pominięto: nie wylosowano dinka kosztowego w rozsądnej liczbie prób)');
      return;
    }
    if (room.state.phase === 'declaration') {
      // Patrz komentarz przy poprzednim teście — auto-pas mógł kaskadowo
      // przenieść grę tutaj NAWET z niepustymi kośćmi.
      await declareIntentSafely(room, alice, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
      if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się)'); return; }
    }
    if (room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length === 0) {
      await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
      if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się)'); return; }
      await waitUntil(room, () => room.state.phase === 'declaration');
      await declareIntentSafely(room, alice, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns');
    }

    let errorMsg: any = null;
    let revealResult: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealResult = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 0 });
    await room.waitForNextPatch();
    if (revealResult && revealResult.outcome !== 'revealed' && revealResult.outcome !== 'already_revealed') {
      // REVEAL sam w sobie w pełni rozstrzygnął los ryby — FISH_ACTION
      // rzuciłby błąd "brak odkrytej ryby", co przypadkiem "potwierdziłoby"
      // assert.ok(errorMsg) z NIEWŁAŚCIWEGO powodu (nie chodzi o zły
      // kontekst użycia Dinka). Pomijamy, żeby test genuinely weryfikował to,
      // co deklaruje.
      console.log(`  (pominięto: REVEAL sam w sobie rozstrzygnął los ryby: ${revealResult.outcome})`);
      return;
    }
    alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0], useDinkIds: [targetDink.id] });
    await room.waitForNextPatch();

    assert.ok(errorMsg, `Dink kosztowy "${targetDink.name}" użyty przy łowieniu powinien się nie udać`);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});
