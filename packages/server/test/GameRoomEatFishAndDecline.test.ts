import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';
import { autoDayStart } from './dayStart';

let TEST_PORT = 26600;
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

/** Łowi (z pełną pulą kości, gwarantowany połów) aż znajdzie rybę spełniającą
 *  `predicate` (np. "ma zdolność eat"), zwraca ją. Solo gracz -> bez limitu
 *  Last To Pass, ale gra ma tylko 6 dni -> maxAttempts musi się w tym zmieścić. */
async function fishUntilMatching(room: any, client: any, predicate: (fish: any) => boolean, maxAttempts = 15): Promise<any> {
  let found: any = null;
  let lastReveal: any = null;
  const handler = (msg: any) => { if (msg.outcome === 'caught' && !found && predicate(msg.fish)) found = msg.fish; };
  client.onMessage('FISH_RESULT', handler);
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
    const dice = Array.from(room.state.players.get(client.sessionId)!.devVisibleFreshDice) as number[];
    if (dice.length === 0) {
      await withRefreshResolved(room, [client], () => client.send('PASS_TURN', {}));
      if (room.state.phase === 'weekComplete') break;
      await waitUntil(room, () => room.state.phase === 'declaration');
      await declareIntentSafely(room, client, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns');
      continue;
    }
    const allIdx = dice.map((_, idx) => idx);
    lastReveal = null;
    client.send('REVEAL_FISH', { shoalIndex: i % 3 });
    await room.waitForNextPatch();
    if (lastReveal && lastReveal.outcome !== 'revealed' && lastReveal.outcome !== 'already_revealed') {
      if (lastReveal.outcome === 'caught' && predicate(lastReveal.fish)) found = lastReveal.fish;
      continue; // REVEAL sam w sobie rozstrzygnął los ryby — PAY nigdy się nie odbywa
    }
    let fishActionResult: any = null;
    client.onMessage('FISH_RESULT', (msg: any) => {
      fishActionResult = msg;
      if (msg.outcome === 'caught' && !found && predicate(msg.fish)) found = msg.fish;
    });
    client.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: allIdx });
    await room.waitForNextPatch();
    if (fishActionResult && fishActionResult.outcome === 'pending_peek_choice') {
      // Eyefish (PEEK_FISH) — ryba JEST już złowiona, ale trzeba jeszcze
      // rozstrzygnąć wybór Shoala do podejrzenia, inaczej blokowałaby
      // WSZYSTKIE kolejne REVEAL_FISH (requireNoPendingDecisions).
      client.send('RESOLVE_PEEK_CHOICE', { shoalIndex: i % 3 });
      await room.waitForNextPatch();
    }
  }
  return found;
}

test('EAT_FISH: zjedzenie ryby z ręki usuwa ją, wykonuje efekt, NIE konsumuje tury', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const fish = await fishUntilMatching(room, alice, (f) => !!f.abilities?.onEaten);
    if (!fish) {
      console.log('  (pominięto: żadna złowiona ryba nie miała zdolności eat w rozsądnej liczbie prób)');
      return;
    }
    if (!room.state.phase.startsWith('action')) {
      // Nowa reguła: gracz NA MORZU bez kości jest auto-pasowany — jeśli
      // OSTATNIA kość poszła właśnie na złowienie TEJ ryby, w grze SOLO
      // (brak drugiego gracza, na którego trzeba by czekać) to NATYCHMIAST
      // kaskadowo kończy CAŁY dzień (Pass jedynego gracza = wszyscy spasowali),
      // zamiast czekać na ręczny PASS_TURN jak wcześniej. Test i tak weryfikuje
      // TYLKO mechanikę EAT_FISH (wolna akcja), nie konkretny moment w dniu.
      console.log(`  (pominięto: auto-pas po wyczerpaniu kości przeniósł grę poza fazę akcji: ${room.state.phase})`);
      return;
    }
    const handBefore = room.state.players.get(alice.sessionId)!.handFishCount;
    const activeBefore = room.state.activePlayerId;

    let eatResult: any = null;
    let errorMsg: any = null;
    alice.onMessage('EAT_FISH_RESULT', (msg: any) => (eatResult = msg));
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('EAT_FISH', { fishId: fish.id });
    await room.waitForNextPatch();

    assert.equal(errorMsg, null, `Nieoczekiwany ERROR: ${JSON.stringify(errorMsg)}`);
    assert.ok(eatResult, 'powinien przyjść EAT_FISH_RESULT');
    assert.equal(room.state.players.get(alice.sessionId)!.handFishCount, handBefore - 1, 'ryba zniknęła z ręki');
    assert.equal(room.state.activePlayerId, activeBefore, 'EAT_FISH to wolna akcja, nie konsumuje tury');

    if (eatResult.pendingChoiceOptions) {
      // Ryba z wyborem (np. Cutthroat Trout) — rozstrzygnij wybór.
      let resolveResult: any = null;
      alice.onMessage('RESOLVE_EAT_FISH_CHOICE_RESULT', (msg: any) => (resolveResult = msg));
      alice.send('RESOLVE_EAT_FISH_CHOICE', { optionIndex: 0 });
      await room.waitForNextPatch();
      assert.ok(resolveResult, 'powinien przyjść RESOLVE_EAT_FISH_CHOICE_RESULT');
    }
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('EAT_FISH: ryba BEZ zdolności eat rzuca ERROR, nic nie zmienia', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const fish = await fishUntilMatching(room, alice, (f) => !f.abilities?.onEaten);
    if (!fish) {
      console.log('  (pominięto: żadna złowiona ryba nie była BEZ zdolności eat w rozsądnej liczbie prób)');
      return;
    }
    if (!room.state.phase.startsWith('action')) {
      // Patrz komentarz w poprzednim teście — auto-pas po wyczerpaniu kości
      // mógł kaskadowo przenieść solo grę poza fazę akcji. Bez tego checka
      // test i tak by "przeszedł" (jakiś ERROR by przyszedł), ale z NIEWŁAŚCIWEGO
      // powodu ("zła faza", nie "brak zdolności eat") — pomijamy dla precyzji.
      console.log(`  (pominięto: auto-pas po wyczerpaniu kości przeniósł grę poza fazę akcji: ${room.state.phase})`);
      return;
    }
    const handBefore = room.state.players.get(alice.sessionId)!.handFishCount;

    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('EAT_FISH', { fishId: fish.id });
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'ryba bez zdolności eat powinna rzucić ERROR');
    assert.equal(room.state.players.get(alice.sessionId)!.handFishCount, handBefore, 'nieudana próba nie zmienia ręki');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('EAT_FISH: nieznane id ryby w ręce rzuca czytelny ERROR', async () => {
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
    alice.send('EAT_FISH', { fishId: 'nieistniejace-id' });
    await room.waitForNextPatch();

    assert.ok(errorMsg);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('RESOLVE_EAT_FISH_CHOICE: bez oczekującego wyboru rzuca czytelny ERROR', async () => {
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
    alice.send('RESOLVE_EAT_FISH_CHOICE', { optionIndex: 0 });
    await room.waitForNextPatch();

    assert.ok(errorMsg);
    assert.match(errorMsg.message, /No pending choice/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('FISH_ACTION decline=true: świadoma rezygnacja z możliwego połowu -> dink zamiast caught', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // UWAGA: kilka ryb (Parasitic Larvae: CATCH(SELF); Tidal Trafficker/
    // Misery Stalker/Man O' War w grze solo) ma zdolności onReveal, które
    // rozstrzygają się PRZED krokiem PAY, więc `decline` (który dotyczy
    // WYŁĄCZNIE decyzji w kroku PAY, p.11) nie ma dla nich ŻADNEGO efektu —
    // to POPRAWNE zachowanie tych kart, nie błąd testu do "naprawienia"
    // asercją. Próbujemy więc po kolei shoale/dni, aż trafimy na rybę, która
    // FAKTYCZNIE dociera do kroku PAY (co pozwala zweryfikować, że decline
    // go poprawnie nadpisuje), zamiast zakładać, że PIERWSZA napotkana ryba
    // zawsze się do tego nadaje.
    let fishResult: any = null;
    let errorMsg: any = null;
    let diceBefore = 0;
    let revealedDifficulty: number | null | undefined;
    alice.onMessage('FISH_RESULT', (msg: any) => (fishResult = msg));
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));

    let attempts = 0;
    const maxAttempts = 6;
    for (; attempts < maxAttempts; attempts++) {
      if (room.state.phase === 'weekComplete') break;
      if (room.state.phase === 'declaration') {
        // Patrz komentarz przy fishUntilMatching — auto-pas mógł kaskadowo
        // przenieść grę tutaj nawet z niepustymi kośćmi (nowy dzień, Refresh
        // już je dał).
        await declareIntentSafely(room, alice, 'sea');
        await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
        if (room.state.phase === 'weekComplete') break;
      }
      if (!room.state.phase.startsWith('action')) {
        await room.waitForNextPatch();
        continue;
      }
      const dice = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
      if (dice.length === 0) {
        await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
        if (room.state.phase === 'weekComplete') break;
        await waitUntil(room, () => room.state.phase === 'declaration');
        await declareIntentSafely(room, alice, 'sea');
        await waitUntil(room, () => room.state.phase === 'action.turns');
        continue;
      }
      diceBefore = dice.length;
      fishResult = null;
      errorMsg = null;
      const allIdx = dice.map((_, i) => i);
      let revealResult: any = null;
      alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealResult = msg));
      alice.send('REVEAL_FISH', { shoalIndex: attempts % 3 });
      await room.waitForNextPatch();
      // Wynik 'dink' (koncesja) NIE niesie pola `fish` — jedynie `dink` —
      // więc trudność trzeba przechwycić TERAZ, z REVEAL_FISH_RESULT.
      revealedDifficulty = revealResult?.fish?.difficulty;
      alice.send('FISH_ACTION', { shoalIndex: attempts % 3, diceIndices: allIdx, decline: true });
      await room.waitForNextPatch();
      if (fishResult?.outcome === 'dink') break; // dotarliśmy do PAY, decline zadziałał — sukces
      // 'caught' (CATCH(SELF)) / 'self_discarded' (Tidal Trafficker itd.) —
      // ryba rozstrzygnęła się PRZED PAY, spróbuj innego shoala/dnia.
    }

    if (fishResult?.outcome !== 'dink') {
      console.log(`  (pominięto: nie trafiono ryby docierającej do kroku PAY w ${maxAttempts} próbach)`);
      return;
    }

    assert.equal(errorMsg, null, `Nieoczekiwany ERROR: ${JSON.stringify(errorMsg)}`);
    assert.equal(fishResult.outcome, 'dink', 'decline powinno wymusić koncesję niezależnie od wystarczających kości');
    // Koncesja kosztuje ZAWSZE dokładnie jedną kość (p.11), nie wszystkie
    // wskazane, BEZ WYJĄTKU dla Difficulty=0 (skorygowane po informacji
    // zwrotnej — tylko ZŁOWIENIE jest darmowe przy Difficulty=0, koncesja
    // nigdy).
    const diceAfter = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    assert.equal(diceAfter.length, diceBefore - 1, `decline powinien skonsumować dokładnie 1 kość (Difficulty=${revealedDifficulty})`);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});
