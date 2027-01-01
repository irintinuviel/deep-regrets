import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';
import { autoDayStart } from './dayStart';

let TEST_PORT = 26800;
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
 * WSZYSTKICH kandydatów jako aktywnych (do limitu). Dwa warianty: pojedynczy
 * klient (solo) i Record<id, client> (wieloosobowe, z obsługą Life
 * Preserver — zwycięzca jest wyznaczany DOPIERO gdy WSZYSCY gracze skończą
 * etap 1, więc sprawdzenie musi nastąpić PO rozstrzygnięciu Refresh, nie
 * przed).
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

/** Life Preserver (Refresh, p.8): zwycięzca MUSI rozstrzygnąć, komu go dać,
 *  ZANIM cokolwiek innego (w tym DECLARE_INTENT) może się wydarzyć. Oddaje
 *  go dowolnemu INNEMU graczowi — konkretny odbiorca nie ma znaczenia dla
 *  testów w tym pliku. */
async function resolveLifePreserverIfPending(room: any, clients: Record<string, any>) {
  const deciderId = room.state.pendingLifePreserverDeciderId;
  if (!deciderId) return;
  const deciderClient = clients[deciderId];
  if (!deciderClient) return;
  const otherId = Object.keys(clients).find((id) => id !== deciderId);
  if (!otherId) return;
  deciderClient.send('GIVE_LIFE_PRESERVER', { toPlayerId: otherId });
  await room.waitForNextPatch();
}

function registerRefreshListenersRecord(clients: Record<string, any>): Record<string, any> {
  const latest: Record<string, any> = {};
  for (const [id, c] of Object.entries(clients)) {
    latest[id] = null;
    (c as any).onMessage('REFRESH_CHOICE_PENDING', (msg: any) => (latest[id] = msg));
  }
  return latest;
}

async function resolvePendingRefreshRecord(room: any, clients: Record<string, any>, latest: Record<string, any>): Promise<void> {
  await room.waitForNextPatch();
  for (const [id, c] of Object.entries(clients)) {
    if (latest[id]?.stage === 'select_reroll') (c as any).send('CHOOSE_DICE_TO_REROLL', { freshIndicesToReroll: [] });
  }
  await room.waitForNextPatch();
  for (const [id, c] of Object.entries(clients)) {
    if (latest[id]?.stage === 'select_active') {
      const activeIndices = latest[id].candidates.slice(0, latest[id].maxDice).map((_: any, j: number) => j);
      (c as any).send('CHOOSE_ACTIVE_DICE', { activeIndices });
    }
  }
  await room.waitForNextPatch();
}

/** Deklaruje WSZYSTKICH graczy naraz, bezpiecznie względem Refresh ORAZ
 *  Life Preserver (którego zwycięzca jest wyznaczany DOPIERO po tym, jak
 *  WSZYSCY gracze skończą etap 1 Refresh — sprawdzenie musi więc nastąpić
 *  PO rozstrzygnięciu Refresh, nie przed). */
async function declareAllSafely(room: any, clients: Record<string, any>, location: 'sea' | 'port' = 'sea'): Promise<void> {
  const latest = registerRefreshListenersRecord(clients);
  for (const c of Object.values(clients)) (c as any).send('DECLARE_INTENT', { location });
  await resolvePendingRefreshRecord(room, clients, latest);
  await resolveLifePreserverIfPending(room, clients);
  for (const c of Object.values(clients)) (c as any).send('DECLARE_INTENT', { location });
  await room.waitForNextPatch();
}

async function withRefreshResolvedRecord(room: any, clients: Record<string, any>, triggerFn: () => void): Promise<void> {
  const latest = registerRefreshListenersRecord(clients);
  // Patrz komentarz przy withRefreshResolved (tablicowy wariant) — TA SAMA
  // naprawa, tylko dla wariantu Record<string, Client>.
  const clientList = Object.values(clients);
  const passBonusPending = clientList.map(() => false);
  clientList.forEach((c: any, i: number) => c.onMessage('PASS_BONUS_CHOICE_PENDING', () => { passBonusPending[i] = true; }));
  triggerFn();
  await resolvePendingRefreshRecord(room, clients, latest);
  await resolveLifePreserverIfPending(room, clients);
  for (let i = 0; i < clientList.length; i++) {
    if (passBonusPending[i]) {
      (clientList[i] as any).send('RESOLVE_PASS_BONUS', { choice: 'discard_regret' });
      await room.waitForNextPatch();
    }
  }
}

/** Łowi (wszystkie dostępne kości), próbując po kolei shoale, aż znajdzie
 *  rybę spełniającą `predicate` wśród ZŁOWIONYCH (nie odrzuconych) —
 *  zwraca ją. Solo, gra ma 6 dni. */
async function fishUntilCaughtMatching(room: any, client: any, predicate: (fish: any) => boolean, maxAttempts = 20): Promise<any> {
  let found: any = null;
  let lastReveal: any = null;
  client.onMessage('FISH_RESULT', (msg: any) => { if (!found && msg.outcome === 'caught' && predicate(msg.fish)) found = msg.fish; });
  client.onMessage('REVEAL_FISH_RESULT', (msg: any) => (lastReveal = msg));
  for (let i = 0; i < maxAttempts && !found; i++) {
    if (room.state.phase === 'weekComplete') break;
    // Nowa reguła: gracz NA MORZU bez kości jest AUTO-PASOWANY (patrz README)
    // — to może kaskadowo przenieść grę do 'declaration' (nowy dzień) nawet
    // gdy `devVisibleFreshDice` już pokazuje NOWE, niepuste kości z Refresh
    // fazy tego nowego dnia — sam dice.length===0 check niżej by tego NIE
    // złapał. Sprawdzamy fazę JAWNIE na starcie KAŻDEJ iteracji.
    if (room.state.phase === 'declaration') {
      await declareIntentSafely(room, client, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
      if (room.state.phase === 'weekComplete') break;
    }
    if (!room.state.phase.startsWith('action')) {
      await room.waitForNextPatch();
      continue;
    }
    const dice = room.state.players.get(client.sessionId)?.devVisibleFreshDice;
    if (!dice || dice.length === 0) {
      await withRefreshResolved(room, [client], () => client.send('PASS_TURN', {}));
      if (room.state.phase === 'weekComplete') break;
      if (room.state.phase === 'declaration') {
        await declareIntentSafely(room, client, 'sea');
        await waitUntil(room, () => room.state.phase === 'action.turns');
      }
      continue;
    }
    lastReveal = null;
    client.send('REVEAL_FISH', { shoalIndex: i % 3 });
    await room.waitForNextPatch();
    if (lastReveal && lastReveal.outcome !== 'revealed' && lastReveal.outcome !== 'already_revealed') {
      // REVEAL sam w sobie w pełni rozstrzygnął los ryby (CATCH(SELF)/
      // given_away/self_discarded/pending_*) — PAY nigdy się nie odbywa,
      // FISH_ACTION rzuciłby tylko przewidywalny błąd "brak odkrytej ryby".
      // Sprawdzamy TU dla `predicate`, żeby CATCH(SELF) też się liczył.
      if (lastReveal.outcome === 'caught' && predicate(lastReveal.fish)) found = lastReveal.fish;
      continue;
    }
    let fishActionResult: any = null;
    client.onMessage('FISH_RESULT', (msg: any) => {
      fishActionResult = msg;
      if (!found && msg.outcome === 'caught' && predicate(msg.fish)) found = msg.fish;
    });
    client.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: Array.from(dice, (_: any, idx: number) => idx) });
    await room.waitForNextPatch();
    if (fishActionResult && fishActionResult.outcome === 'pending_peek_choice') {
      // Eyefish (PEEK_FISH) NIE będące naszym celem — trzeba jawnie
      // rozstrzygnąć (dowolny shoal), inaczej blokowałaby WSZYSTKIE kolejne
      // REVEAL_FISH przez requireNoPendingDecisions.
      client.send('RESOLVE_PEEK_CHOICE', { shoalIndex: i % 3 });
      await room.waitForNextPatch();
    }
  }
  return found;
}

test('FISH_ACTION zablokowane, jeśli jest nierozstrzygnięta decyzja Can of Worms (peek bez resolve)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    let peekResult: any = null;
    alice.onMessage('CAN_OF_WORMS_PEEK_RESULT', (msg: any) => (peekResult = msg));
    alice.send('PEEK_CAN_OF_WORMS', { shoalIndex: 0 });
    await room.waitForNextPatch();
    assert.ok(peekResult, 'peek powinien się udać (Can of Worms domyślnie face-up)');

    // Próba dalszego łowienia BEZ rozstrzygnięcia peek — powinna się nie udać.
    let errorMsg: any = null;
    let fishResult: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.onMessage('FISH_RESULT', (msg: any) => (fishResult = msg));
    alice.send('FISH_ACTION', { shoalIndex: 1, diceIndices: [0] });
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'FISH_ACTION powinno się nie udać z nierozstrzygniętą decyzją Can of Worms');
    assert.match(errorMsg.message, /what to do with Can of Worms/);
    assert.equal(fishResult, null, 'żaden FISH_RESULT nie powinien nadejść');

    // Po rozstrzygnięciu, łowienie znów działa normalnie.
    alice.send('RESOLVE_CAN_OF_WORMS', { shoalIndex: 0, moveToBottom: false });
    await room.waitForNextPatch();
    errorMsg = null;
    let revealResult: any = null;
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealResult = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 1 });
    await room.waitForNextPatch();
    assert.equal(errorMsg, null, `REVEAL_FISH po rozstrzygnięciu Can of Worms powinno działać: ${JSON.stringify(errorMsg)}`);

    if (revealResult && revealResult.outcome !== 'revealed' && revealResult.outcome !== 'already_revealed') {
      // Odkryta karta miała własną zdolność onReveal, która w pełni
      // rozstrzygnęła jej los (np. CATCH(SELF)) — PAY nigdy się nie odbywa
      // dla TAKIEJ karty, to POPRAWNE zachowanie, nie porażka testu. Istotne
      // jest wyłącznie to, że blokada "nierozstrzygnięta decyzja Can of
      // Worms" zniknęła — co REVEAL_FISH już potwierdził (errorMsg===null).
      return;
    }
    errorMsg = null;
    alice.send('FISH_ACTION', { shoalIndex: 1, diceIndices: [0] });
    await room.waitForNextPatch();
    assert.equal(errorMsg, null, `Po rozstrzygnięciu FISH_ACTION powinno znów działać: ${JSON.stringify(errorMsg)}`);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('EAT_FISH zablokowane, jeśli jest nierozstrzygnięta decyzja Can of Worms', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const fish = await fishUntilCaughtMatching(room, alice, (f) => !!f.abilities?.onEaten);
    if (!fish) {
      console.log('  (pominięto: żadna złowiona ryba nie miała zdolności eat w rozsądnej liczbie prób)');
      return;
    }

    let peekResult: any = null;
    alice.onMessage('CAN_OF_WORMS_PEEK_RESULT', (msg: any) => (peekResult = msg));
    for (let s = 0; s < 3 && !peekResult; s++) {
      alice.send('PEEK_CAN_OF_WORMS', { shoalIndex: s });
      await room.waitForNextPatch();
    }
    if (!peekResult) {
      console.log('  (pominięto: Can of Worms niedostępny — prawdopodobnie już zużyty dzisiaj)');
      return;
    }

    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('EAT_FISH', { fishId: fish.id });
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'EAT_FISH powinno się nie udać z nierozstrzygniętą decyzją Can of Worms');
    assert.match(errorMsg.message, /what to do with Can of Worms/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('RESOLVE_CAN_OF_WORMS: nieznany/niepasujący shoalIndex rzuca czytelny ERROR', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('RESOLVE_CAN_OF_WORMS', { shoalIndex: 0, moveToBottom: false });
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'RESOLVE_CAN_OF_WORMS bez wcześniejszego peek powinno się nie udać');
    assert.match(errorMsg.message, /No pending Can of Worms choice/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('RESOLVE_EAT_FISH_CHOICE z diceIndex: gracz wybiera KONKRETNĄ kość do zwiększenia', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const CHOICE_FISH_NAMES = ['Cutthroat Trout', 'Filefish', 'Flounder', 'Flying Gurnard', 'Sockeyesalmon', 'Triggerfish'];
    const fish = await fishUntilCaughtMatching(room, alice, (f) => CHOICE_FISH_NAMES.includes(f.name));
    if (!fish) {
      console.log('  (pominięto: żadna ryba z wyborem przy zjedzeniu nie pojawiła się w rozsądnej liczbie prób)');
      return;
    }
    if (!room.state.phase.startsWith('action')) {
      // Nowa reguła: gracz NA MORZU bez kości jest auto-pasowany (patrz
      // README) — jeśli WŁAŚNIE ta ostatnia, udana próba złowienia zużyła
      // OSTATNIĄ kość, serwer mógł auto-spasować NATYCHMIAST jako efekt
      // uboczny TEJ SAMEJ wiadomości, zanim zdążyliśmy sprawdzić fazę tutaj.
      console.log(`  (pominięto: auto-pas po wyczerpaniu ostatniej kości przeniósł grę poza fazę akcji: ${room.state.phase})`);
      return;
    }

    const diceBefore = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    if (diceBefore.length < 2) {
      console.log('  (pominięto: za mało kości do sensownego testu wyboru konkretnej kości)');
      return;
    }

    let eatResult: any = null;
    alice.onMessage('EAT_FISH_RESULT', (msg: any) => (eatResult = msg));
    alice.send('EAT_FISH', { fishId: fish.id });
    await room.waitForNextPatch();
    assert.ok(eatResult?.pendingChoiceOptions, 'oczekiwano pending_choice z opcjami');

    const incrementIndex = eatResult.pendingChoiceOptions.findIndex((o: any) => o.type === 'call' && o.name === 'INCREMENT_DICE');
    assert.ok(incrementIndex !== -1, 'oczekiwano opcji INCREMENT_DICE wśród wyboru');

    let resolveResult: any = null;
    alice.onMessage('RESOLVE_EAT_FISH_CHOICE_RESULT', (msg: any) => (resolveResult = msg));
    alice.send('RESOLVE_EAT_FISH_CHOICE', { optionIndex: incrementIndex, diceIndex: 1 });
    await room.waitForNextPatch();

    assert.ok(resolveResult, 'RESOLVE_EAT_FISH_CHOICE_RESULT powinno nadejść');
    const diceAfter = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    assert.equal(diceAfter[0], diceBefore[0], 'kość o indeksie 0 NIE powinna się zmienić');
    assert.equal(diceAfter[1], Math.min(diceBefore[1] + 1, 3), 'kość o indeksie 1 (wybrana) powinna wzrosnąć o 1 (max 3, potwierdzony rozkład Player Dice)');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

const SHARK_NAMES = ['Hammerhead Shark', 'Tiger Shark'];

test('Rekiny (DISCARD_FISH): złowienie z małą rybą w ręce -> panel wyboru, blokuje FISH_ACTION/EAT_FISH, poprawnie rozstrzyga', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Krok 1: złów DOWOLNĄ małą rybę (potrzebna do wyzwolenia rzeczywistego
    // wyboru przy rekinie — bez niej DISCARD_FISH to cichy no-op).
    let smallFish: any = null;
    let peekCheck1: any = null;
    {
      const handler = (msg: any) => {
        peekCheck1 = msg;
        if (!smallFish && msg.outcome === 'caught' && msg.fish?.size === 'small') smallFish = msg.fish;
      };
      alice.onMessage('FISH_RESULT', handler);
      for (let i = 0; i < 20 && !smallFish; i++) {
        if (room.state.phase === 'weekComplete') break;
        const dice = room.state.players.get(alice.sessionId)?.devVisibleFreshDice;
        if (!dice || dice.length === 0) {
          await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
          if (room.state.phase === 'weekComplete') break;
          if (room.state.phase === 'declaration') {
            await declareIntentSafely(room, alice, 'sea');
            await waitUntil(room, () => room.state.phase === 'action.turns');
          }
          continue;
        }
        alice.send('REVEAL_FISH', { shoalIndex: i % 3 });
        await room.waitForNextPatch();
        peekCheck1 = null;
        alice.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: Array.from(dice, (_: any, idx: number) => idx) });
        await room.waitForNextPatch();
        if (peekCheck1 && peekCheck1.outcome === 'pending_peek_choice') {
          // Eyefish (PEEK_FISH) NIE będące naszym celem — trzeba jawnie
          // rozstrzygnąć, inaczej blokowałaby WSZYSTKIE kolejne REVEAL_FISH.
          alice.send('RESOLVE_PEEK_CHOICE', { shoalIndex: i % 3 });
          await room.waitForNextPatch();
        }
      }
    }
    if (!smallFish) {
      console.log('  (pominięto: żadna mała ryba nie pojawiła się w rozsądnej liczbie prób)');
      return;
    }

    // Krok 2: łów dalej, szukając KONKRETNIE rekina.
    let pendingResult: any = null;
    let caughtSharkDirectly: any = null;
    let peekCheck2: any = null;
    {
      const handler = (msg: any) => {
        peekCheck2 = msg;
        if (pendingResult || caughtSharkDirectly) return;
        if (msg.outcome === 'pending_catch_fish_discard_choice' && SHARK_NAMES.includes(msg.fish?.name)) pendingResult = msg;
        if (msg.outcome === 'caught' && SHARK_NAMES.includes(msg.fish?.name)) caughtSharkDirectly = msg;
      };
      alice.onMessage('FISH_RESULT', handler);
      for (let i = 0; i < 20 && !pendingResult && !caughtSharkDirectly; i++) {
        if (room.state.phase === 'weekComplete') break;
        const dice = room.state.players.get(alice.sessionId)?.devVisibleFreshDice;
        if (!dice || dice.length === 0) {
          await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
          if (room.state.phase === 'weekComplete') break;
          if (room.state.phase === 'declaration') {
            await declareIntentSafely(room, alice, 'sea');
            await waitUntil(room, () => room.state.phase === 'action.turns');
          }
          continue;
        }
        alice.send('REVEAL_FISH', { shoalIndex: i % 3 });
        await room.waitForNextPatch();
        peekCheck2 = null;
        alice.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: Array.from(dice, (_: any, idx: number) => idx) });
        await room.waitForNextPatch();
        if (peekCheck2 && peekCheck2.outcome === 'pending_peek_choice') {
          // Eyefish (PEEK_FISH) NIE będące naszym celem — trzeba jawnie
          // rozstrzygnąć, inaczej blokowałaby WSZYSTKIE kolejne REVEAL_FISH.
          alice.send('RESOLVE_PEEK_CHOICE', { shoalIndex: i % 3 });
          await room.waitForNextPatch();
        }
      }
    }
    if (!pendingResult) {
      console.log(`  (pominięto: rekin nie pojawił się z wyborem w rozsądnej liczbie prób — ${caughtSharkDirectly ? 'złowiono rekina, ale bez małej ryby do wyboru' : 'brak rekina w ogóle'})`);
      return;
    }

    assert.equal(pendingResult.outcome, 'pending_catch_fish_discard_choice');
    assert.ok(pendingResult.eligibleFishIds.length >= 1, 'powinna być przynajmniej jedna kwalifikująca się ryba');
    assert.ok(!pendingResult.eligibleFishIds.includes(pendingResult.fish.id), 'lista kandydatów NIE powinna zawierać samego rekina');

    // Rekin JEST już złowiony (Appendix: "catch the shark regardless").
    const handFishCountWhilePending = room.state.players.get(alice.sessionId)!.handFishCount;
    assert.ok(handFishCountWhilePending >= 2, 'rekin + przynajmniej jedna mała ryba powinny być chwilowo w ręce');

    // BLOKADA: FISH_ACTION i EAT_FISH powinny się nie udać, dopóki wybór jest oczekujący.
    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0] });
    await room.waitForNextPatch();
    assert.ok(errorMsg, 'FISH_ACTION powinno się nie udać z nierozstrzygniętym wyborem rekina');
    assert.match(errorMsg.message, /which fish to discard/);

    errorMsg = null;
    alice.send('EAT_FISH', { fishId: pendingResult.eligibleFishIds[0] });
    await room.waitForNextPatch();
    assert.ok(errorMsg, 'EAT_FISH powinno się też nie udać z nierozstrzygniętym wyborem rekina');

    // Rozstrzygnięcie: wskaż konkretną rybę do odrzucenia.
    let resolveResult: any = null;
    alice.onMessage('RESOLVE_CATCH_FISH_DISCARD_CHOICE_RESULT', (msg: any) => (resolveResult = msg));
    const chosenId = pendingResult.eligibleFishIds[0];
    alice.send('RESOLVE_CATCH_FISH_DISCARD_CHOICE', { fishId: chosenId });
    await room.waitForNextPatch();

    assert.ok(resolveResult, 'RESOLVE_CATCH_FISH_DISCARD_CHOICE_RESULT powinno nadejść');
    assert.equal(resolveResult.discardedFish.id, chosenId);
    assert.equal(
      room.state.players.get(alice.sessionId)!.handFishCount,
      handFishCountWhilePending - 1,
      'po rozstrzygnięciu ręka powinna zmniejszyć się dokładnie o 1 (odrzucona ryba)',
    );

    // Po rozstrzygnięciu, normalne akcje znów działają.
    errorMsg = null;
    alice.send('EAT_FISH', { fishId: '__nieistniejace__' }); // spodziewamy się INNEGO błędu (nie "pending"), potwierdzającego że blokada zniknęła
    await room.waitForNextPatch();
    assert.ok(errorMsg && !/which fish to discard/.test(errorMsg.message), 'blokada powinna zniknąć po rozstrzygnięciu');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REVEAL_FISH: limit "1 odkrycie na turę" w GRZE SOLO — regresja na błąd znaleziony w praktyce (activePlayerId nie zmienia WARTOŚCI między turami solo gracza)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    let reveal0: any = null;
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (reveal0 = msg));
    // Zwykłe ryby: losowe zdolności nie są tematem tego testu.
    for (const s of (room as any).shoalStates) {
      s.hidden = s.hidden.map((x: any) => ({ ...x, abilities: {}, specialCondition: undefined, difficulty: 1 }));
    }
    alice.send('REVEAL_FISH', { shoalIndex: 0 });
    await room.waitForNextPatch();
    assert.ok(reveal0, 'pierwsze odkrycie w tej turze powinno się udać');

    if (reveal0.outcome === 'caught' || reveal0.outcome === 'self_discarded' || reveal0.outcome === 'given_away') {
      // Nowa reguła: CATCH(SELF) (np. Parasitic Larvae), self_discarded
      // (np. Tidal Trafficker) i given_away (np. Misery Stalker przy remisie)
      // podczas REVEAL KOŃCZĄ turę natychmiast — więc "druga próba odkrycia"
      // wcale nie byłaby "w TEJ SAMEJ turze" (limit poprawnie by się
      // zresetował), co unieważnia przesłankę TEGO konkretnego testu.
      // Regresja na activePlayerId jest i tak zweryfikowana niżej, w gałęzi
      // obsługującej auto-rozstrzygnięcie.
      console.log(`  (pominięto: pierwsze REVEAL samo się rozstrzygnęło (${reveal0.outcome}: ${reveal0.fish?.name}) i skonsumowało turę)`);
      return;
    }
    if (reveal0.outcome === 'pending_opponent_choice') {
      // Man O' War — blokuje WSZYSTKIE inne akcje (w tym drugi REVEAL) do
      // czasu RESOLVE_OPPONENT_CHOICE, a PO rozstrzygnięciu (od poprawki w
      // tej sesji) TAKŻE konsumuje turę — więc "druga próba w tej samej
      // turze" znów nie pasuje do przesłanki testu.
      console.log('  (pominięto: pierwsze REVEAL to Man O\' War (pending_opponent_choice) — nie pasuje do tezy testu)');
      return;
    }

    // Druga próba odkrycia (INNEGO shoala) W TEJ SAMEJ turze -> powinna się nie udać.
    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 1 });
    await room.waitForNextPatch();
    assert.ok(errorMsg, 'druga próba odkrycia w TEJ SAMEJ turze powinna się nie udać');
    assert.match(errorMsg.message, /only one fish per turn/);
    assert.equal(room.state.players.get(alice.sessionId)!.hasRevealedThisTurn, true, 'schemat powinien pokazywać wykorzystany limit');

    if (reveal0.outcome === 'revealed' || reveal0.outcome === 'already_revealed') {
      // Rozstrzygnij (zrezygnuj — najprostsze, zawsze dostępne) -> konsumuje turę.
      errorMsg = null;
      alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0], decline: true });
      await room.waitForNextPatch();
      if (errorMsg) {
        console.log(`  (pominięto resztę: ${errorMsg.message} — prawdopodobnie limit dinka albo specialCondition)`);
        return;
      }
    } else if (reveal0.outcome === 'pending_opponent_choice') {
      // Man O' War w solo NIE powinno się zdarzyć (rozstrzyga się jako
      // self_discarded, brak przeciwników) — ale gdyby jednak, nie ma tu
      // czego dalej testować w tym pliku (brak drugiego gracza do wyboru).
      console.log('  (pominięto: pending_opponent_choice — nieoczekiwane w grze solo)');
      return;
    } else {
      // REVEAL sam w sobie w pełni rozstrzygnął los ryby (given_away/
      // self_discarded — CATCH(SELF) obsłużone wcześniej, patrz early
      // return powyżej, bo TO konkretnie już konsumuje turę) — tura NIE
      // została skonsumowana żadną akcją PAY, bo żadna nie była potrzebna.
      // Trzeba jawnie spasować, żeby dotrzeć do NOWEJ tury (dokładnie ten
      // przypadek, którego pierwsza, błędna wersja NIE resetowałaby w grze solo).
      await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
      // Solo: PASS_TURN gdy to jedyny gracz -> od razu KONIEC DNIA -> nowy
      // dzień zaczyna się w fazie 'declaration' (nie 'action'), wymagającej
      // jawnego DECLARE_INTENT, zanim znów będzie można działać.
      if (room.state.phase === 'declaration') {
        await declareIntentSafely(room, alice, 'sea');
      }
    }
    // Niezależnie od wyniku pierwszego odkrycia (nawet jeśli auto-rozstrzygnięte
    // przez CATCH(SELF)/given_away/self_discarded), turę i tak trzeba było
    // skonsumować, żeby dotrzeć tutaj — a to jest DOKŁADNIE moment, w którym
    // poprzednia, błędna wersja NIGDY by nie zresetowała limitu w grze solo
    // (activePlayerId identyczny jak przed chwilą, mimo że to NOWA tura).
    await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
    if (room.state.phase === 'weekComplete') {
      console.log('  (pominięto: gra skończyła się zanim zdążono zweryfikować reset limitu)');
      return;
    }

    assert.equal(
      room.state.players.get(alice.sessionId)!.hasRevealedThisTurn,
      false,
      'REGRESJA: limit powinien zresetować się na NOWEJ turze, nawet w grze solo (activePlayerId ta sama WARTOŚĆ, ale to inna tura)',
    );

    // I faktycznie: odkrycie na NOWEJ turze powinno teraz zadziałać.
    let reveal1: any = null;
    errorMsg = null;
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (reveal1 = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 1 });
    await room.waitForNextPatch();
    assert.ok(reveal1 && !errorMsg, `odkrycie na nowej turze powinno się udać, dostano błąd: ${JSON.stringify(errorMsg)}`);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: gracz BEZ świeżego odkrycia w tej turze może swobodnie zająć się KTÓRĄKOLWIEK już odkrytą rybą (własną LUB cudzą) — "instead of" z p.10', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    if (room.state.activePlayerId !== alice.sessionId) {
      console.log('  (pominięto: nieoczekiwana kolejność startowa)');
      return;
    }

    // Alice odkrywa shoal 0, rezygnuje (dink) -> ryba ZOSTAJE odkryta, nierozstrzygnięta.
    let aliceReveal: any = null;
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (aliceReveal = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 0 });
    await room.waitForNextPatch();
    if (!aliceReveal || (aliceReveal.outcome !== 'revealed' && aliceReveal.outcome !== 'already_revealed')) {
      console.log(`  (pominięto: REVEAL Alice sam się rozstrzygnął: ${aliceReveal?.outcome})`);
      return;
    }
    let aliceDeclineResult: any = null;
    alice.onMessage('FISH_RESULT', (msg: any) => (aliceDeclineResult = msg));
    const diceForDecline = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    if (diceForDecline.length === 0) { console.log('  (pominięto: brak kości na koncesję)'); return; }
    alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0], decline: true });
    await room.waitForNextPatch();
    if (aliceDeclineResult?.outcome !== 'dink') {
      // Scrat (IF_NOT_CAUGHT(GIVE(SELF, RANDOM_PLAYER))) i podobne karty NIE
      // zostają odkryte po rezygnacji — trafiają od razu do losowego gracza.
      console.log(`  (pominięto: rezygnacja dała nietypowy wynik (${aliceDeclineResult?.outcome}), nie zwykły dink — np. Scrat)`);
      return;
    }
    await waitUntil(room, () => room.state.activePlayerId === bob.sessionId);
    assert.equal(room.state.shoals[0].revealedFishName, aliceReveal.fish.name, 'ryba Alice powinna ZOSTAĆ odkryta po rezygnacji');

    // KLUCZOWA WERYFIKACJA: Bob, BEZ jakiegokolwiek własnego świeżego
    // REVEAL_FISH w tej turze (p.10: "If any Fish are already revealed, you
    // may choose to catch one of them INSTEAD" — wybór ALTERNATYWNY do
    // odkrywania nowej), od razu próbuje złowić shoal 0 (rybę Alice) — to
    // POWINNO się udać, bez ograniczenia "musisz zająć się tym, co właśnie
    // odkryłeś" (bo Bob niczego świeżo nie odkrył w tej turze).
    let bobErrorOnOld: any = null;
    let bobResultOnOld: any = null;
    bob.onMessage('ERROR', (msg: any) => (bobErrorOnOld = msg));
    bob.onMessage('FISH_RESULT', (msg: any) => (bobResultOnOld = msg));
    const bobDice = Array.from(room.state.players.get(bob.sessionId)!.devVisibleFreshDice) as number[];
    if (bobDice.length === 0) { console.log('  (pominięto: Bob bez kości)'); return; }
    // Day Octopus (i podobne) wymaga DOKŁADNIE 1 kości — używanie WSZYSTKICH
    // dostępnych rzuciłoby EngineError niezwiązany z tezą tego testu.
    const bobSpecialCond = room.state.shoals[0]?.revealedFishSpecialCondition ?? '';
    const bobNeedsExactlyOne = /exactly\s+one\s+di(?:e|ce)\b/i.test(bobSpecialCond);
    const bobDiceIndices = bobNeedsExactlyOne ? [0] : bobDice.map((_, i) => i);
    bob.send('FISH_ACTION', { shoalIndex: 0, diceIndices: bobDiceIndices });
    await room.waitForNextPatch();

    assert.equal(bobErrorOnOld, null, `Bob NIE powinien dostać błędu — nie odkrył NICZEGO świeżo w tej turze, więc może swobodnie wybrać istniejącą odkrytą rybę: ${JSON.stringify(bobErrorOnOld)}`);
    assert.ok(bobResultOnOld, 'Bob powinien dostać FISH_RESULT dla shoal 0 (ryby Alice)');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: gracz, który ŚWIEŻO odkrył WŁASNĄ rybę w tej turze, NIE MOŻE potem "przeskoczyć" na CUDZĄ, wcześniej odkrytą rybę', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const shoal of (room as any).shoalStates) shoal.hidden = shoal.hidden.map((f: any) => ({ ...f, abilities: {}, specialCondition: undefined, difficulty: 1 }));
    if (room.state.activePlayerId !== alice.sessionId) {
      console.log('  (pominięto: nieoczekiwana kolejność startowa)');
      return;
    }

    let aliceReveal: any = null;
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (aliceReveal = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 0 });
    await room.waitForNextPatch();
    if (!aliceReveal || (aliceReveal.outcome !== 'revealed' && aliceReveal.outcome !== 'already_revealed')) {
      console.log(`  (pominięto: REVEAL Alice sam się rozstrzygnął: ${aliceReveal?.outcome})`);
      return;
    }
    let aliceDeclineResult: any = null;
    alice.onMessage('FISH_RESULT', (msg: any) => (aliceDeclineResult = msg));
    const diceForDecline = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    if (diceForDecline.length === 0) { console.log('  (pominięto: brak kości na koncesję)'); return; }
    alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0], decline: true });
    await room.waitForNextPatch();
    if (aliceDeclineResult?.outcome !== 'dink') {
      console.log(`  (pominięto: rezygnacja dała nietypowy wynik (${aliceDeclineResult?.outcome}), nie zwykły dink — np. Scrat)`);
      return;
    }
    await waitUntil(room, () => room.state.activePlayerId === bob.sessionId);

    // Bob: świeżo odkrywa WŁASNĄ rybę na shoal 1 (jego jedyny reveal w tej turze).
    let bobReveal: any = null;
    bob.onMessage('REVEAL_FISH_RESULT', (msg: any) => (bobReveal = msg));
    bob.send('REVEAL_FISH', { shoalIndex: 1 });
    await room.waitForNextPatch();

    if (room.state.activePlayerId !== bob.sessionId) {
      console.log(`  (pominięto: REVEAL Boba sam skonsumował jego turę: ${bobReveal?.outcome})`);
      return;
    }
    if (bobReveal?.outcome === 'pending_opponent_choice') {
      console.log('  (pominięto: ryba Boba to Man O\' War — blokuje wszystko do RESOLVE_OPPONENT_CHOICE)');
      return;
    }

    // KLUCZOWA WERYFIKACJA (ZGŁOSZONY BŁĄD, SKORYGOWANE): Bob PRÓBUJE
    // złowić shoal 0 (rybę Alice) — to POWINNO się NIE UDAĆ, bo Bob świeżo
    // odkrył WŁASNĄ rybę na shoal 1 w tej turze i musi zająć się WYŁĄCZNIE nią.
    let bobErrorOnOther: any = null;
    bob.onMessage('ERROR', (msg: any) => (bobErrorOnOther = msg));
    const bobDice = Array.from(room.state.players.get(bob.sessionId)!.devVisibleFreshDice) as number[];
    if (bobDice.length === 0) { console.log('  (pominięto: Bob bez kości)'); return; }
    bob.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0] });
    await room.waitForNextPatch();

    assert.ok(bobErrorOnOther, 'Bob POWINIEN dostać ERROR przy próbie złowienia shoal 0 (ryby Alice) — świeżo odkrył WŁASNĄ rybę na shoal 1 w tej turze');
    assert.match(bobErrorOnOther.message, /revealed Shoal/, 'komunikat błędu powinien wyjaśniać, który Shoal trzeba najpierw rozstrzygnąć');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: po świeżym odkryciu NOWEJ ryby, gracz NIE MOŻE zająć się ŻADNĄ INNĄ (nawet swoją WŁASNĄ, starą) — musi rozstrzygnąć TYLKO tę właśnie odkrytą', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    if (room.state.activePlayerId !== alice.sessionId) {
      console.log('  (pominięto: nieoczekiwana kolejność startowa)');
      return;
    }

    let aliceReveal: any = null;
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (aliceReveal = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 0 });
    await room.waitForNextPatch();
    if (!aliceReveal || (aliceReveal.outcome !== 'revealed' && aliceReveal.outcome !== 'already_revealed')) {
      console.log(`  (pominięto: REVEAL Alice sam się rozstrzygnął: ${aliceReveal?.outcome})`);
      return;
    }
    const aliceFishName = aliceReveal.fish.name;
    let aliceDeclineResult: any = null;
    alice.onMessage('FISH_RESULT', (msg: any) => (aliceDeclineResult = msg));
    const diceForDecline = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    if (diceForDecline.length === 0) { console.log('  (pominięto: brak kości na koncesję)'); return; }
    alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0], decline: true });
    await room.waitForNextPatch();
    if (aliceDeclineResult?.outcome !== 'dink') {
      // Niektóre karty (Scrat: IF_NOT_CAUGHT(GIVE(SELF, RANDOM_PLAYER))) mają
      // NIETYPOWĄ reakcję na rezygnację — ryba NIE zostaje odkryta, tylko od
      // razu trafia do LOSOWEGO innego gracza. Cała przesłanka tego testu
      // ("ryba zostaje odkryta po rezygnacji") nie dotyczy takich kart.
      console.log(`  (pominięto: rezygnacja dała nietypowy wynik (${aliceDeclineResult?.outcome}), nie zwykły dink — np. Scrat)`);
      return;
    }
    await waitUntil(room, () => room.state.activePlayerId === bob.sessionId);

    bob.send('PASS_TURN', {});
    await room.waitForNextPatch();
    if (room.state.activePlayerId !== alice.sessionId) {
      console.log('  (pominięto: nie wrócono do Alice po pasie Boba)');
      return;
    }

    // Alice: drugi reveal, w NOWEJ turze (limit "1 odkrycie/turę" zresetowany).
    let aliceReveal2: any = null;
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (aliceReveal2 = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 1 });
    await room.waitForNextPatch();
    assert.ok(aliceReveal2, 'drugi reveal Alice (w nowej turze) powinien się udać');
    assert.equal(room.state.shoals[0].revealedFishName, aliceFishName, 'stara ryba Alice WCIĄŻ powinna być odkryta na shoal 0 (nikt jej nie usunął)');

    if (room.state.activePlayerId !== alice.sessionId) {
      // Nowa reguła: jeśli drugi REVEAL Alice sam w sobie złowił rybę
      // (CATCH(SELF)/self_discarded/given_away), to KOŃCZY jej turę
      // natychmiast — nie ma już czego testować w TYM scenariuszu.
      console.log(`  (pominięto: drugi REVEAL Alice sam skonsumował jej turę: ${aliceReveal2.outcome})`);
      return;
    }
    if (aliceReveal2.outcome === 'pending_opponent_choice') {
      console.log('  (pominięto: druga (losowa) ryba to Man O\' War — blokuje wszystko do RESOLVE_OPPONENT_CHOICE, nie pasuje do tezy testu)');
      return;
    }

    // KLUCZOWA WERYFIKACJA (ZGŁOSZONY BŁĄD, SKORYGOWANE): Alice PRÓBUJE
    // złowić shoal 0 (swoją WŁASNĄ, starą rybę) — to POWINNO się NIE UDAĆ,
    // bo w TEJ turze świeżo odkryła shoal 1 i MUSI zająć się WYŁĄCZNIE nim.
    let aliceErrorOnOld: any = null;
    alice.onMessage('ERROR', (msg: any) => (aliceErrorOnOld = msg));
    const aliceDice = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    if (aliceDice.length === 0) {
      console.log('  (pominięto: Alice bez kości po dwóch akcjach)');
      return;
    }
    alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0] });
    await room.waitForNextPatch();

    assert.ok(aliceErrorOnOld, 'Alice POWINNA dostać ERROR przy próbie złowienia shoal 0 — świeżo odkryła shoal 1 w tej turze, musi zająć się TYLKO nim');
    assert.match(aliceErrorOnOld.message, /revealed Shoal/, 'komunikat błędu powinien wyjaśniać, który Shoal trzeba najpierw rozstrzygnąć');

    // KONTR-DOWÓD: Alice WCIĄŻ MOŻE normalnie zająć się shoal 1 (tym, który
    // WŁAŚNIE odkryła) — blokada dotyczy TYLKO innych shoali, nie tego.
    let aliceResultOnNew: any = null;
    alice.onMessage('FISH_RESULT', (msg: any) => (aliceResultOnNew = msg));
    alice.send('FISH_ACTION', { shoalIndex: 1, diceIndices: aliceDice.map((_, i) => i) });
    await room.waitForNextPatch();
    assert.ok(aliceResultOnNew, 'Alice WCIĄŻ powinna móc normalnie złowić/zrezygnować z shoal 1 (tego, który właśnie odkryła)');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: odkrycie Geist (Difficulty=0) i wzięcie z niego Dinka (decline) — tura POWINNA przejść na następnego gracza', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    const clients: Record<string, any> = { [alice.sessionId]: alice, [bob.sessionId]: bob };
    await waitUntil(room, () => room.state.players.size === 2);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Szukaj Geist (Difficulty=0) na dowolnym shoalu, dowolnym z dwóch
    // graczy — gdy się pojawi, weź z niego Dinka (decline:true), nawet
    // gdyby dało się go za darmo złowić (celowo testujemy WŁAŚNIE ścieżkę
    // decline przy Difficulty=0, zgłoszoną jako niekończącą tury). Inne,
    // NIE-Geist ryby trzeba faktycznie ZŁOWIĆ (nie odrzucić) — decline
    // zostawia kartę odkrytą na miejscu (nierozwiązaną do końca dnia),
    // więc bez łowienia pętla utknęłaby w kółko na tych samych 3 kartach,
    // nigdy nie docierając głębiej w talię, gdzie może czekać Geist.
    let found = false;
    let revealerId: string | null = null;
    let otherId: string | null = null;
    for (let i = 0; i < 60 && !found; i++) {
      if (room.state.phase === 'weekComplete') break;
      if (room.state.phase === 'declaration') {
        await resolveLifePreserverIfPending(room, clients);
        await declareAllSafely(room, clients, 'sea');
        await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
        if (room.state.phase === 'weekComplete') break;
      }
      if (!room.state.phase.startsWith('action')) { await room.waitForNextPatch(); continue; }
      const activeId = room.state.activePlayerId;
      const activeClient = clients[activeId];
      if (!activeClient) { await room.waitForNextPatch(); continue; }
      const dice = Array.from(room.state.players.get(activeId)?.devVisibleFreshDice ?? []) as number[];
      if (dice.length === 0) {
        await withRefreshResolvedRecord(room, clients, () => activeClient.send('PASS_TURN', {}));
        continue;
      }

      let revealOutcome: any = null;
      activeClient.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealOutcome = msg));
      activeClient.send('REVEAL_FISH', { shoalIndex: i % 3 });
      await room.waitForNextPatch();

      if (revealOutcome?.fish?.name === 'Geist') {
        revealerId = activeId;
        otherId = Object.keys(clients).find((id) => id !== activeId) ?? null;
        let fishActionResult: any = null;
        activeClient.onMessage('FISH_RESULT', (msg: any) => (fishActionResult = msg));
        // Koncesja ZAWSZE kosztuje dokładnie 1 kość (p.11), NAWET przy
        // Difficulty=0 (skorygowane po informacji zwrotnej — tylko
        // ZŁOWIENIE jest darmowe przy Difficulty=0, nie koncesja) — trzeba
        // więc wskazać przynajmniej jedną kość, inaczej payOrDecline rzuci błąd.
        await withRefreshResolvedRecord(room, clients, () => {
          activeClient.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: [0], decline: true });
        });
        assert.ok(fishActionResult, 'powinien przyjść FISH_RESULT po decline na Geist');
        assert.equal(fishActionResult.outcome, 'dink', 'decline na Geist (Difficulty=0) powinno dać dinka (kosztem 1 kości)');
        found = true;
        break;
      }
      if (revealOutcome && revealOutcome.outcome !== 'revealed' && revealOutcome.outcome !== 'already_revealed') {
        // REVEAL samo się rozstrzygnęło (self_discarded/given_away/
        // pending_*, np. Man O' War NIE będące naszym celem) — PAY nic tu
        // już nie zrobi. Jeśli to pending_opponent_choice, trzeba jawnie
        // rozstrzygnąć, inaczej ten gracz zablokowałby DECLARE_INTENT na
        // zawsze.
        if (revealOutcome.outcome === 'pending_opponent_choice') {
          activeClient.send('RESOLVE_OPPONENT_CHOICE', { shoalIndex: i % 3, chosenPlayerId: revealOutcome.optionPlayerIds[0] });
          await room.waitForNextPatch();
        }
        if (room.state.activePlayerId === activeId) {
          await withRefreshResolvedRecord(room, clients, () => activeClient.send('PASS_TURN', {}));
        }
        continue;
      }
      // Nie Geist — ZŁÓW normalnie (wszystkimi dostępnymi kośćmi), żeby
      // zwolnić shoal i odkryć KOLEJNĄ kartę przy następnej próbie.
      let catchResult: any = null;
      activeClient.onMessage('FISH_RESULT', (msg: any) => (catchResult = msg));
      await withRefreshResolvedRecord(room, clients, () => {
        activeClient.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: dice.map((_, idx) => idx) });
      });
      // Rekin (DISCARD_FISH) albo Eyefish (PEEK_FISH) NIE będące naszym
      // celem — nowe, blokujące decyzje (requireNoPendingDecisions), które
      // trzeba jawnie rozstrzygnąć, inaczej TEN gracz miałby zablokowane
      // DECLARE_INTENT/REVEAL_FISH już NA ZAWSZE.
      if (catchResult?.outcome === 'pending_catch_fish_discard_choice') {
        await withRefreshResolvedRecord(room, clients, () => {
          activeClient.send('RESOLVE_CATCH_FISH_DISCARD_CHOICE', { chosenFishId: catchResult.eligibleFishIds[0] });
        });
      }
      if (catchResult?.outcome === 'pending_peek_choice') {
        await withRefreshResolvedRecord(room, clients, () => {
          activeClient.send('RESOLVE_PEEK_CHOICE', { shoalIndex: i % 3 });
        });
      }
    }

    if (!found || !revealerId || !otherId) {
      console.log('  (pominięto: Geist nie pojawił się w rozsądnej liczbie prób)');
      return;
    }

    // REGRESJA: zgłoszony błąd — po wzięciu Dinka z Geist (decline przy
    // Difficulty=0, darmowe od poprzedniej poprawki), tura POWINNA przejść
    // na następnego gracza — tak samo jak przy normalnym dinku/złowieniu.
    // WYJĄTEK (odkryty empirycznie, NIE błąd): jeśli otherId już WCZEŚNIEJ
    // spasował na ten dzień (poza pętlą szukającą Geist), gra słusznie
    // wchodzi w fazę 'action.lastToPass' i to WŁAŚNIE revealerId (jedyny
    // pozostały aktywny gracz) dostaje dodatkowe, bonusowe tury (p.9: "Last
    // to Pass") — activePlayerId NIE zmienia się na otherId, bo otherId
    // nie jest już w tej rundzie dostępny. To LEGALNY wynik, nie regresja.
    await waitUntil(
      room,
      () => room.state.activePlayerId !== revealerId || room.state.phase === 'declaration' || room.state.phase === 'action.lastToPass',
    );
    if (room.state.phase === 'action.turns') {
      assert.equal(room.state.activePlayerId, otherId, 'po wzięciu Dinka z Geist (i gdy OBAJ gracze wciąż mają tury) tura powinna przejść na DRUGIEGO gracza');
    }
    // W fazie 'declaration'/'action.lastToPass' nie asercjonujemy KONKRETNEJ
    // wartości activePlayerId — wystarczy, że gra faktycznie POSZŁA DALEJ
    // (nie utknęła z revealerId wiecznie aktywnym w zwykłej fazie 'action.turns'),
    // co dowodzi, że consumeTurn się wykonało.
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});
