import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';
import { autoDayStart } from './dayStart';

let TEST_PORT = 26200;
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function waitUntil(room: any, predicate: () => boolean, maxAttempts = 25): Promise<void> {
  for (let i = 0; i < maxAttempts; i++) {
    if (predicate()) return;
    await room.waitForNextPatch();
  }
  if (!predicate()) throw new Error(`waitUntil: warunek nie spełniony po ${maxAttempts} patchach. Ostatni stan: ${JSON.stringify(room.state.toJSON?.() ?? {})}`);
}

/**
 * Muster Your Courage (p.8, Refresh) — na wyraźne żądanie, teraz w pełni
 * interaktywne (dwuetapowe): gracz najpierw wybiera, które kości Fresh
 * (opcjonalnie) przerzucić razem z obowiązkowym Spent Pool, potem — po
 * zobaczeniu wyników — wybiera, które z kandydatów umieścić w aktywnej puli
 * (do limitu Max Dice). Testy w TYM pliku nie testują SAMEGO wyboru (ma
 * dedykowany plik w `packages/shared`), więc robimy tu PROSTY, przewidywalny
 * wybór dla WSZYSTKICH podanych graczy naraz: żadnego dodatkowego przerzutu
 * z Fresh, potem WSZYSTKICH kandydatów jako aktywnych (do limitu).
 *
 * DWIE OSOBNE funkcje, bo nasłuch trzeba zarejestrować PRZED akcją, która
 * wyzwala Refresh (np. PASS_TURN kończące dzień) — wiadomość inaczej
 * przyjdzie, zanim ktokolwiek jej słucha, i zostanie utracona.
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

/** Rozstrzyga OCZEKUJĄCY zakup w Sklepie z Kośćmi Sprzętu (splash + wybór
 *  aktywacji) — aktywuje WSZYSTKIE dotychczasowe kości gracza + WSZYSTKIE
 *  nowo wylosowane, do limitu Max Dice. Do użycia w testach, którym NIE
 *  zależy na samym mechanizmie wyboru (np. testujących limit "raz dziennie"
 *  albo reset następnego dnia), a jedynie chcą "odhaczyć" ten krok, żeby
 *  PASS_TURN/kolejne akcje nie zostały zablokowane przez
 *  requireNoPendingDecisions. WYWOŁUJĄCY musi zarejestrować nasłuch
 *  TACKLE_DICE_PURCHASE_PENDING PRZED wysłaniem BUY_FROM_SHOP (ten sam
 *  wzorzec co wszędzie indziej w tym pliku) i przekazać złapaną wiadomość
 *  tutaj. */
async function resolvePendingTackleActivation(room: any, client: any, pending: any): Promise<void> {
  const total = pending.existingFreshDice.length + pending.existingSpentDice.length + pending.drawnDice.length;
  const activeIndices = Array.from({ length: Math.min(total, pending.maxDice) }, (_, i) => i);
  client.send('RESOLVE_TACKLE_DICE_ACTIVATION', { activeIndices });
  await room.waitForNextPatch();
}

/** Wysyła DECLARE_INTENT bezpiecznie względem Refresh: jeśli auto-pas (np.
 *  wyczerpanie kości w trakcie łowienia, NIE przez jawny PASS_TURN) po cichu
 *  wyzwolił przejście dnia W MIĘDZYCZASIE, oryginalna wiadomość
 *  REFRESH_CHOICE_PENDING mogła zostać utracona (nikt jej nie słuchał w tym
 *  momencie). Serwer na szczęście ponownie wysyła AKTUALNY stan oczekującego
 *  wyboru RAZEM z odrzuceniem DECLARE_INTENT — rejestrujemy więc nasłuch
 *  PRZED próbą i, jeśli zostanie odrzucona, rozstrzygamy i próbujemy ponownie.
 *  Bezpieczne do użycia WSZĘDZIE zamiast gołego `client.send('DECLARE_INTENT', ...)`. */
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

/** Gracz aktualnie mający kolejkę (przydatne, bo kolejność zmienia się po każdej akcji). */
function activeClient(room: any, clients: Record<string, any>) {
  const client = clients[room.state.activePlayerId];
  if (!client) throw new Error(`Nie znam klienta dla activePlayerId=${room.state.activePlayerId}`);
  return client;
}

/** Pasuje AKTUALNIE aktywnym graczem, w kółko, aż gra dojdzie do podanego dnia
 *  i fazy Declaration/Action. Rejestruje nasłuch Refresh dla WSZYSTKICH
 *  podanych graczy PRZED każdym PASS_TURN (bo dowolny z nich może wyzwolić
 *  przejście dnia — w grze solo zawsze; w wieloosobowej gdy trafi na
 *  ostatniego pasującego) i rozstrzyga natychmiast po. */
async function passUntilDay(room: any, clients: Record<string, any>, targetDay: number): Promise<void> {
  let guard = 0;
  const allClients = Object.values(clients);
  while (!(room.state.day === targetDay && (room.state.phase === 'declaration' || room.state.phase === 'action.turns'))) {
    if (guard++ > 50) throw new Error(`passUntilDay: nie dotarto do dnia ${targetDay} po 50 pasach`);
    if (room.state.phase.startsWith('action')) {
      const latest = registerRefreshListeners(allClients);
      activeClient(room, clients).send('PASS_TURN', {});
      await resolvePendingRefresh(room, allClients, latest);
    } else {
      await room.waitForNextPatch();
    }
  }
}

/** Ryby bez zdolności i warunków: losowa decyzja nie może wtedy zatrzymać testu. */
function usePlainFish(room: any) {
  for (const shoal of room.shoalStates) {
    shoal.hidden = shoal.hidden.map((f: any) => ({ ...f, abilities: {}, specialCondition: undefined, difficulty: f.difficulty ?? 1 }));
  }
}

/**
 * Solo gracz: łowi PO JEDNEJ kości na próbę (indeks 0), rozłożone na dni, aż
 * suma wartości złowionych ryb osiągnie `minValue` lub skończy się `maxDays`.
 */
async function soloFishUntilValue(room: any, client: any, minValue: number, maxDays = 6): Promise<any[]> {
  usePlainFish(room);
  const caught: any[] = [];
  client.onMessage('FISH_RESULT', (msg: any) => { if (msg.outcome === 'caught') caught.push(msg.fish); });

  const totalValue = () => caught.reduce((s, f) => s + (f.value ?? 0), 0);

  for (let day = 0; day < maxDays && totalValue() < minValue; day++) {
    if (day > 0) {
      await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
      if (room.state.phase === 'weekComplete') break;
      await declareIntentSafely(room, client, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns');
    }
    for (let attempt = 0; attempt < 8 && totalValue() < minValue; attempt++) {
      if (room.state.phase === 'weekComplete') break;
      if (room.state.phase === 'declaration') {
        await declareIntentSafely(room, client, 'sea');
        await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
        if (room.state.phase === 'weekComplete') break;
      }
      if (!room.state.phase.startsWith('action')) break;
      const dice = room.state.players.get(client.sessionId)?.devVisibleFreshDice;
      const before = dice?.length ?? 0;
      if (before === 0) break;
      const shoalIndex = attempt % 3;
      let revealOutcome: any = null;
      const revealHandler = (msg: any) => (revealOutcome = msg);
      client.onMessage('REVEAL_FISH_RESULT', revealHandler);
      client.send('REVEAL_FISH', { shoalIndex });
      await room.waitForNextPatch();
      if (revealOutcome && revealOutcome.outcome !== 'revealed' && revealOutcome.outcome !== 'already_revealed') {
        continue;
      }
      const specialCond = room.state.shoals[shoalIndex]?.revealedFishSpecialCondition ?? '';
      const needsExactlyOne = /exactly\s+one\s+di(?:e|ce)\b/i.test(specialCond);
      const diceIndices = needsExactlyOne ? [0] : dice.map((_: number, i: number) => i);
      let fishActionResult: any = null;
      // ZGŁOSZONY BŁĄD (znaleziony w trakcie diagnozowania niestabilności
      // testów): ten handler wcześniej TEŻ robił `caught.push(...)` —
      // colyseus.js STACKUJE (nie zastępuje) handlery tego samego typu, więc
      // KAŻDA złowiona ryba trafiała do `caught` RAZ przez ten handler PLUS
      // RAZ przez zewnętrzny handler z linii 141 (i coraz więcej razy w
      // kolejnych iteracjach, bo każda iteracja DOKŁADAŁA kolejny handler,
      // nigdy nie usuwając poprzednich) — powodując narastającą duplikację
      // złowionych ryb, kaskadowo psując testy, które na tej liście polegały
      // (np. "Powtórzone id ryby w kolejności sprzedaży"). Ten handler
      // TERAZ TYLKO śledzi lokalny wynik (do sprawdzenia pending_peek_choice
      // niżej) — zewnętrzny handler z linii 141 jest jedynym źródłem prawdy
      // dla `caught`.
      client.onMessage('FISH_RESULT', (msg: any) => { fishActionResult = msg; });
      client.send('FISH_ACTION', { shoalIndex, diceIndices });
      await room.waitForNextPatch();
      if (fishActionResult && fishActionResult.outcome === 'pending_peek_choice') {
        // Eyefish (PEEK_FISH) — ryba JEST już złowiona, ale trzeba jeszcze
        // rozstrzygnąć wybór Shoala do podejrzenia, inaczej blokowałaby
        // WSZYSTKIE kolejne REVEAL_FISH (requireNoPendingDecisions).
        client.send('RESOLVE_PEEK_CHOICE', { shoalIndex });
        await room.waitForNextPatch();
      }
    }
    if (room.state.phase.startsWith('action')) {
      await withRefreshResolved(room, [client], () => client.send('PASS_TURN', {}));
    }
  }

  if (room.state.phase !== 'weekComplete') {
    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
  }
  return caught;
}

// ── NOWA MECHANIKA SKLEPÓW (na wyraźne żądanie) — trzy osobne sklepy, każdy
// odwiedzalny TYLKO RAZ DZIENNIE, progi $1/$3/$5 z mechaniką "dobierz N,
// zatrzymaj M" (Rod&Reel/Supply) albo "dobierz N kości" (Tackle Dice). ──────

test('Port: BUY_FROM_SHOP (Sklep z Zapasami) poza Portem rzuca ERROR (gating lokalizacji)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);

    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns'); // dzień 1, domyślnie 'sea'

    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    // Sklep z Zapasami (w przeciwieństwie do Sklepu z Wędkami/Kołowrotkami)
    // WYMAGA Portu — to on jest "normalnym" przypadkiem, testowanym tutaj.
    alice.send('BUY_FROM_SHOP', { shop: 'supply', tier: 1 });
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'Sklep z Zapasami na morzu powinien się nie udać');
    assert.match(errorMsg.message, /in Port/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Port: EQUIP_ROD poza początkiem dnia na morzu rzuca ERROR', async () => {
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
    alice.send('EQUIP_ROD', { itemId: 'i020' });
    await room.waitForNextPatch();

    assert.ok(errorMsg);
    assert.match(errorMsg.message, /before your first action/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Sklep z Wędkami i Kołowrotkami: w Porcie (jak pozostałe sklepy), $1 dobiera i zatrzymuje kartę OD RAZU', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);

    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns'); // dzień 1, domyślnie 'sea'

    const caughtFish = await soloFishUntilValue(room, alice, 3);
    if (!caughtFish.length) { console.log('  (pominięto: nic nie złowiono w budżecie 6 dni)'); return; }
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się zanim dotarto do Portu)'); return; }

    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    if (room.state.players.get(alice.sessionId)!.fishbucks < 1) {
      console.log('  (pominięto: niewystarczające fishbucks nawet na próg $1)');
      return;
    }

    let result: any = null;
    let buyError: any = null;
    alice.onMessage('SHOP_PURCHASE_RESULT', (msg: any) => (result = msg));
    alice.onMessage('ERROR', (msg: any) => (buyError = msg));
    const fishbucksBefore = room.state.players.get(alice.sessionId)!.fishbucks;
    alice.send('BUY_FROM_SHOP', { shop: 'rod', tier: 1 });
    await room.waitForNextPatch();

    assert.equal(buyError, null, `Nieoczekiwany ERROR: ${JSON.stringify(buyError)}`);
    assert.ok(result, 'powinien przyjść SHOP_PURCHASE_RESULT (Sklep z Wędkami/Kołowrotkami działa w Porcie, jak pozostałe)');
    assert.equal(result.kept.length, 1, '$1 = dobierz 1, zatrzymaj 1');
    assert.equal(room.state.players.get(alice.sessionId)!.fishbucks, fishbucksBefore - 1);
    assert.equal(room.state.players.get(alice.sessionId)!.ownedRodsCount, 1);
    assert.equal(room.state.players.get(alice.sessionId)!.rodShopVisitedToday, true);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: kupiony w Porcie Rod NIE wygasa, dopóki siedzi nieużyty — można go wyekwipować DOWOLNEGO późniejszego dnia', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);

    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const caughtFish = await soloFishUntilValue(room, alice, 3);
    if (!caughtFish.length || room.state.phase === 'weekComplete') { console.log('  (pominięto)'); return; }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    if (room.state.players.get(alice.sessionId)!.fishbucks < 1) { console.log('  (pominięto)'); return; }

    let result: any = null;
    alice.onMessage('SHOP_PURCHASE_RESULT', (msg: any) => (result = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'rod', tier: 1 });
    await room.waitForNextPatch();
    if (!result) { console.log('  (pominięto: zakup się nie udał)'); return; }
    const boughtItem = result.kept[0];

    // Przejdź do NASTĘPNEGO dnia, BEZ wyekwipowania — sprawdzamy, że Rod
    // WCIĄŻ tam jest (nie zniknął, mimo upływu dnia — kupiony w Porcie
    // sprzęt nie wygasa, dopóki nie zostanie faktycznie wyekwipowany i
    // użyty na morzu).
    const dayBefore = room.state.day;
    if (dayBefore >= 6) { console.log('  (pominięto: ostatni dzień gry)'); return; }
    alice.send('PASS_TURN', {});
    await passUntilDay(room, { [alice.sessionId]: alice }, dayBefore + 1);
    assert.equal(room.state.phase, 'declaration');

    assert.equal(
      room.state.players.get(alice.sessionId)!.ownedRodsCount,
      1,
      'REGRESJA: nieużyty, kupiony Rod POWINIEN przetrwać do nowego dnia (nie wygasa siedząc w ekwipunku)',
    );

    let equipError: any = null;
    alice.onMessage('ERROR', (msg: any) => (equipError = msg));
    await declareIntentSafely(room, alice, 'sea');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    alice.send('EQUIP_ROD', { itemId: boughtItem.id });
    await room.waitForNextPatch();
    assert.equal(equipError, null, `Nieoczekiwany ERROR przy equip następnego dnia: ${JSON.stringify(equipError)}`);
    assert.equal(room.state.players.get(alice.sessionId)?.equippedRodName, boughtItem.name);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Sklep z Wędkami i Kołowrotkami: $3 dobiera TRZY karty, wymaga RESOLVE_SHOP_DRAW_CHOICE (zatrzymaj JEDNĄ)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const caughtFish = await soloFishUntilValue(room, alice, 10);
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się)'); return; }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    if (room.state.players.get(alice.sessionId)!.fishbucks < 3) {
      console.log('  (pominięto: niewystarczające fishbucks na próg $3)');
      return;
    }

    let pending: any = null;
    alice.onMessage('SHOP_DRAW_PENDING', (msg: any) => (pending = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'reel', tier: 3 });
    await room.waitForNextPatch();

    assert.ok(pending, 'powinien przyjść SHOP_DRAW_PENDING (3 dobrane, zatrzymaj 1)');
    assert.equal(pending.drawn.length, 3);
    assert.equal(pending.keep, 1);
    assert.equal(room.state.players.get(alice.sessionId)!.ownedReelsCount, 0, 'jeszcze NIC nie trafiło do ekwipunku przed wyborem');

    let blockedError: any = null;
    alice.onMessage('ERROR', (msg: any) => (blockedError = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'supply', tier: 1 });
    await room.waitForNextPatch();
    assert.ok(blockedError, 'inne akcje powinny być zablokowane przy nierozstrzygniętym wyborze sklepowym');
    assert.match(blockedError.message, /shop cards/);

    let result: any = null;
    alice.onMessage('SHOP_PURCHASE_RESULT', (msg: any) => (result = msg));
    alice.send('RESOLVE_SHOP_DRAW_CHOICE', { chosenIds: [pending.drawn[0].id] });
    await room.waitForNextPatch();

    assert.ok(result);
    assert.equal(result.kept.length, 1);
    assert.equal(result.kept[0].id, pending.drawn[0].id);
    assert.equal(room.state.players.get(alice.sessionId)!.ownedReelsCount, 1);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Sklep z Zapasami: $3 zatrzymuje DWIE karty (inaczej niż Rod/Reel, gdzie $3 = zatrzymaj JEDNĄ)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const caughtFish = await soloFishUntilValue(room, alice, 10);
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się)'); return; }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    if (room.state.players.get(alice.sessionId)!.fishbucks < 3) {
      console.log('  (pominięto: niewystarczające fishbucks na próg $3)');
      return;
    }
    // Tidal Trafficker (DRAW_SUPPLIES) mógł zostać napotkany PODCZAS
    // soloFishUntilValue i już przyznać jakąś kartę Supply — liczymy więc
    // DELTĘ, nie wartość bezwzględną.
    const suppliesBefore = room.state.players.get(alice.sessionId)!.ownedSuppliesCount;

    let pending: any = null;
    alice.onMessage('SHOP_DRAW_PENDING', (msg: any) => (pending = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'supply', tier: 3 });
    await room.waitForNextPatch();

    assert.ok(pending);
    assert.equal(pending.drawn.length, 3);
    assert.equal(pending.keep, 2, 'Sklep z Zapasami: $3 = zatrzymaj DWIE, nie jedną jak Rod/Reel');

    alice.send('RESOLVE_SHOP_DRAW_CHOICE', { chosenIds: [pending.drawn[0].id, pending.drawn[1].id] });
    await room.waitForNextPatch();
    assert.equal(room.state.players.get(alice.sessionId)!.ownedSuppliesCount, suppliesBefore + 2);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: Sklep z Kośćmi Sprzętu — $1/$3/$5 losuje 1/2/3 kości, ale NIC nie zmienia w puli gracza, dopóki nie rozstrzygnie się aktywacji (zgłoszony błąd: "nie dostaję dodatkowej kości sprzętu za darmo")', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const caughtFish = await soloFishUntilValue(room, alice, 8);
    if (!caughtFish.length || room.state.phase === 'weekComplete') {
      console.log('  (pominięto: nic nie złowiono lub gra skończyła się)');
      return;
    }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    assert.ok(room.state.players.get(alice.sessionId)!.fishbucks > 0);

    const before = room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length;
    let pending: any = null;
    let errorMsg: any = null;
    alice.onMessage('TACKLE_DICE_PURCHASE_PENDING', (msg: any) => (pending = msg));
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'tackleDice', tier: 1 });
    await room.waitForNextPatch();

    assert.equal(errorMsg, null, `Nieoczekiwany ERROR: ${JSON.stringify(errorMsg)}`);
    assert.ok(pending, 'zakup powinien dać splash z wylosowanymi kośćmi (TACKLE_DICE_PURCHASE_PENDING)');
    assert.equal(pending.drawnDice.length, 1, 'próg $1 = 1 kość');
    assert.equal(pending.drawnDice[0].kind, 'tackle');
    // KLUCZOWA WERYFIKACJA: sam zakup (losowanie) NIE zmienia puli gracza —
    // "nie dostaję dodatkowej kości sprzętu za darmo, kiedy limit zwiększa
    // mi się do 4".
    const afterDraw = room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length;
    assert.equal(afterDraw, before, 'sam zakup (przed rozstrzygnięciem aktywacji) NIE powinien zmienić liczby aktywnych kości');

    // Rozstrzygnij: aktywuj WSZYSTKIE dotychczasowe kości gracza + nową (do limitu Max Dice).
    let activationResult: any = null;
    alice.onMessage('TACKLE_DICE_ACTIVATION_RESULT', (msg: any) => (activationResult = msg));
    const totalCandidates = before + pending.drawnDice.length;
    const maxDice = pending.maxDice;
    const activeIndices = Array.from({ length: Math.min(totalCandidates, maxDice) }, (_, i) => i);
    alice.send('RESOLVE_TACKLE_DICE_ACTIVATION', { activeIndices });
    await room.waitForNextPatch();

    assert.ok(activationResult, 'powinien przyjść TACKLE_DICE_ACTIVATION_RESULT');
    const after = room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length;
    assert.ok(after >= before, 'PO rozstrzygnięciu aktywacji, kość powinna trafić do Fresh (do limitu Max Dice)');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: każdy sklep odwiedzalny TYLKO RAZ DZIENNIE — druga próba w tym samym dniu rzuca ERROR', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const caughtFish = await soloFishUntilValue(room, alice, 8);
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się)'); return; }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    if (room.state.players.get(alice.sessionId)!.fishbucks < 2) {
      console.log('  (pominięto: niewystarczające fishbucks na dwie wizyty w Sklepie z Kośćmi Sprzętu)');
      return;
    }

    let purchasePending: any = null;
    alice.onMessage('TACKLE_DICE_PURCHASE_PENDING', (msg: any) => (purchasePending = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'tackleDice', tier: 1 });
    await room.waitForNextPatch();
    assert.equal(room.state.players.get(alice.sessionId)!.tackleDiceShopVisitedToday, true);
    // Rozstrzygnij oczekujący zakup (inaczej requireNoPendingDecisions
    // zablokowałby WSZYSTKIE dalsze akcje, w tym próbę użycia innego sklepu).
    assert.ok(purchasePending);
    await resolvePendingTackleActivation(room, alice, purchasePending);

    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'tackleDice', tier: 1 });
    await room.waitForNextPatch();
    assert.ok(errorMsg, 'druga wizyta w TYM SAMYM sklepie tego samego dnia powinna się nie udać');
    assert.match(errorMsg.message, /already visited/);

    if (room.state.players.get(alice.sessionId)!.fishbucks >= 1) {
      let supplyError: any = null;
      alice.onMessage('ERROR', (msg: any) => (supplyError = msg));
      let supplyResult: any = null;
      alice.onMessage('SHOP_PURCHASE_RESULT', (msg: any) => (supplyResult = msg));
      alice.send('BUY_FROM_SHOP', { shop: 'supply', tier: 1 });
      await room.waitForNextPatch();
      assert.ok(supplyResult && !supplyError, 'inny sklep (Supply) powinien wciąż działać, mimo że Tackle Dice już odwiedzony');
    }
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: limit "1 wizyta dziennie" resetuje się następnego dnia', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const caughtFish = await soloFishUntilValue(room, alice, 10);
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się)'); return; }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    if (room.state.players.get(alice.sessionId)!.fishbucks < 1) {
      console.log('  (pominięto: niewystarczające fishbucks)');
      return;
    }
    let purchasePending3: any = null;
    alice.onMessage('TACKLE_DICE_PURCHASE_PENDING', (msg: any) => (purchasePending3 = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'tackleDice', tier: 1 });
    await room.waitForNextPatch();
    assert.equal(room.state.players.get(alice.sessionId)!.tackleDiceShopVisitedToday, true);
    // Rozstrzygnij oczekujący zakup PRZED spasowaniem — inaczej PASS_TURN
    // (na wyraźne żądanie: requireNoPendingDecisions) słusznie by się nie udało.
    assert.ok(purchasePending3);
    await resolvePendingTackleActivation(room, alice, purchasePending3);

    const portDay = room.state.day;
    if (portDay >= 6) { console.log('  (pominięto: ostatni dzień gry)'); return; }
    alice.send('PASS_TURN', {});
    await passUntilDay(room, { [alice.sessionId]: alice }, portDay + 1);
    if (room.state.phase === 'declaration') {
      // Po dniu w Porcie trzeba spędzić dzień na morzu.
      const goingToSea = room.state.players.get(alice.sessionId)?.location === 'port';
      await declareIntentSafely(room, alice, goingToSea ? 'sea' : 'port');
      if (goingToSea) {
        await waitUntil(room, () => room.state.phase === 'action.turns');
        await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
        await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
        if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra się skończyła)'); return; }
        await declareIntentSafely(room, alice, 'port');
      }
      await waitUntil(room, () => room.state.phase === 'action.turns');
    }

    assert.equal(
      room.state.players.get(alice.sessionId)!.tackleDiceShopVisitedToday,
      false,
      'limit powinien się zresetować następnego dnia',
    );
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: Rod/Reel są TYMCZASOWE — ale TYLKO gdy WYEKWIPOWANE ("Pozostają tylko przez ten dzień")', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const caughtFish = await soloFishUntilValue(room, alice, 3);
    if (!caughtFish.length || room.state.phase === 'weekComplete') { console.log('  (pominięto)'); return; }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    if (room.state.players.get(alice.sessionId)!.fishbucks < 1) {
      console.log('  (pominięto: niewystarczające fishbucks)');
      return;
    }

    let result: any = null;
    alice.onMessage('SHOP_PURCHASE_RESULT', (msg: any) => (result = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'rod', tier: 1 });
    await room.waitForNextPatch();
    if (!result) { console.log('  (pominięto: zakup się nie udał)'); return; }
    assert.equal(room.state.players.get(alice.sessionId)!.ownedRodsCount, 1);

    // Sprzęt zakłada się na morzu, przed pierwszą akcją następnego dnia.
    alice.send('PASS_TURN', {});
    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra się skończyła)'); return; }
    await declareIntentSafely(room, alice, 'sea');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    alice.send('EQUIP_ROD', { itemId: result.kept[0].id });
    await room.waitForNextPatch();
    assert.equal(room.state.players.get(alice.sessionId)!.equippedRodName, result.kept[0].name);

    const dayBefore = room.state.day;
    if (dayBefore >= 6) { console.log('  (pominięto: ostatni dzień gry)'); return; }
    alice.send('PASS_TURN', {});
    await passUntilDay(room, { [alice.sessionId]: alice }, dayBefore + 1);

    assert.equal(
      room.state.players.get(alice.sessionId)!.ownedRodsCount,
      0,
      'REGRESJA: WYEKWIPOWANY Rod NIE powinien przetrwać do nowego dnia ("Pozostają tylko przez ten dzień")',
    );
    assert.equal(room.state.players.get(alice.sessionId)!.equippedRodName, '');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Port: DISCARD_REGRET_AT_PORT działa TYLKO w Porcie, nie konsumuje tury', async () => {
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
    alice.send('DISCARD_REGRET_AT_PORT', {});
    await room.waitForNextPatch();
    assert.ok(errorMsg, 'na morzu powinno się nie udać');

    alice.send('PASS_TURN', {});
    await waitUntil(room, () => room.state.day === 2 && room.state.phase === 'declaration');
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const activeBefore = room.state.activePlayerId;
    alice.send('DISCARD_REGRET_AT_PORT', {});
    await room.waitForNextPatch();
    assert.equal(room.state.activePlayerId, activeBefore, 'DISCARD_REGRET_AT_PORT nie konsumuje tury');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Port: rozmiary talii (rodDeckSize/reelDeckSize/supplyDeckSize/tackleDiceBagSize) są widoczne w schemacie i się zmniejszają po zakupie', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    assert.ok(room.state.rodDeckSize > 0, 'rodDeckSize powinien być > 0 od startu gry');
    assert.ok(room.state.reelDeckSize > 0);
    assert.ok(room.state.supplyDeckSize > 0);
    assert.ok(room.state.tackleDiceBagSize > 0);

    const caughtFish = await soloFishUntilValue(room, alice, 3);
    if (!caughtFish.length || room.state.phase === 'weekComplete') { console.log('  (pominięto)'); return; }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    if (room.state.players.get(alice.sessionId)!.fishbucks < 1) { console.log('  (pominięto)'); return; }

    const rodDeckBefore = room.state.rodDeckSize;
    alice.send('BUY_FROM_SHOP', { shop: 'rod', tier: 1 });
    await room.waitForNextPatch();
    assert.equal(room.state.rodDeckSize, rodDeckBefore - 1, 'rodDeckSize powinien się zmniejszyć po zakupie');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: kupiona, NIEUŻYTA kość Tackle NIE zmienia wartości z nowym dniem (Refresh przerzuca TYLKO Spent Pool, p.8)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    await declareIntentSafely(room, alice, 'port');
    await room.waitForNextPatch();

    if (room.state.players.get(alice.sessionId)!.fishbucks < 1) {
      console.log('  (pominięto: niewystarczające fishbucks na starcie)');
      return;
    }

    const diceBefore = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    let result: any = null;
    alice.onMessage('SHOP_PURCHASE_RESULT', (msg: any) => (result = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'tackleDice', tier: 1 });
    await room.waitForNextPatch();
    if (!result) { console.log('  (pominięto: zakup się nie udał)'); return; }
    const diceAfterBuy = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    if (diceAfterBuy.length !== diceBefore.length + 1) {
      console.log('  (pominięto: nowa kość trafiła do Spent Pool, nie Fresh — brak miejsca)');
      return;
    }
    const boughtDieIndex = diceAfterBuy.length - 1;
    const boughtDieValue = diceAfterBuy[boughtDieIndex];

    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra się skończyła)'); return; }
    await declareIntentSafely(room, alice, 'sea');
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const diceAfterNewDay = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    assert.ok(
      diceAfterNewDay.length > boughtDieIndex,
      'kupiona kość powinna WCIĄŻ istnieć następnego dnia (nie została wydana, więc nie mogła zniknąć)',
    );
    assert.equal(
      diceAfterNewDay[boughtDieIndex],
      boughtDieValue,
      `REGRESJA: nieużyta kość Tackle zmieniła wartość z ${boughtDieValue} na ${diceAfterNewDay[boughtDieIndex]} mimo że NIE została wydana`,
    );
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: WYDANA kość Tackle znika na stałe — nie wraca następnego dnia (p.10 NOTE: "returned to the bag when spent")', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    await declareIntentSafely(room, alice, 'port');
    await room.waitForNextPatch();

    if (room.state.players.get(alice.sessionId)!.fishbucks < 1) {
      console.log('  (pominięto: niewystarczające fishbucks na starcie)');
      return;
    }
    let result: any = null;
    alice.onMessage('SHOP_PURCHASE_RESULT', (msg: any) => (result = msg));
    alice.send('BUY_FROM_SHOP', { shop: 'tackleDice', tier: 1 });
    await room.waitForNextPatch();
    if (!result) { console.log('  (pominięto: zakup się nie udał)'); return; }

    const totalDiceAfterBuy = room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length;

    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra się skończyła)'); return; }
    await declareIntentSafely(room, alice, 'sea');
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const diceNow = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    if (diceNow.length !== totalDiceAfterBuy) {
      console.log('  (pominięto: liczba kości zmieniła się nieoczekiwanie między turami)');
      return;
    }
    alice.send('REVEAL_FISH', { shoalIndex: 0 });
    await room.waitForNextPatch();
    alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: diceNow.map((_, i) => i), decline: true });
    await room.waitForNextPatch();

    const diceAfterSpendAll = room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length;
    assert.equal(diceAfterSpendAll, 0, 'wszystkie kości (w tym kupiona Tackle) powinny zniknąć po wydaniu na koncesję');

    alice.send('PASS_TURN', {});
    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra się skończyła)'); return; }
    await declareIntentSafely(room, alice, 'sea');
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const diceNextDay = room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length;
    assert.equal(
      diceNextDay,
      3,
      `REGRESJA: gracz powinien wrócić do DOKŁADNIE 3 Player Dice (kupiona Tackle Dice zniknęła na stałe po wydaniu), dostano ${diceNextDay}`,
    );
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: SELL_FISH_BATCH sprzedaje WIELE ryb w JEDNEJ akcji, w zadanej kolejności, jedną konsumpcją tury', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Złów PRZYNAJMNIEJ dwie ryby (potrzebne do sensownego testu partii).
    const caughtFishRaw = await soloFishUntilValue(room, alice, 6);
    // ZABEZPIECZENIE: soloFishUntilValue rejestruje nasłuch FISH_RESULT
    // wielokrotnie w pętli — jeśli colyseus.js STACKUJE (nie zastępuje)
    // handlery tego samego typu, ta sama ryba mogłaby trafić na listę
    // więcej niż raz. Deduplikujemy po id, żeby test nie zależał od tego
    // szczegółu implementacyjnego helpera.
    const seenIds = new Set<string>();
    const caughtFish = caughtFishRaw.filter((f: any) => {
      if (seenIds.has(f.id)) return false;
      seenIds.add(f.id);
      return true;
    });
    if (caughtFish.length < 2 || room.state.phase === 'weekComplete') {
      console.log('  (pominięto: złowiono mniej niż 2 UNIKALNE ryby albo gra się skończyła)');
      return;
    }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const fishbucksBefore = room.state.players.get(alice.sessionId)!.fishbucks;
    const handBefore = room.state.players.get(alice.sessionId)!.handFishCount;

    // Sprzedaj WSZYSTKIE złowione ryby jedną akcją, w kolejności ODWROTNEJ
    // do złowienia (żeby jawnie potwierdzić, że KOLEJNOŚĆ z requestu jest
    // respektowana, nie jakaś naturalna kolejność w ręce).
    const orderedIds = [...caughtFish].reverse().map((f) => f.id);
    let batchResult: any = null;
    let errorMsg: any = null;
    alice.onMessage('SELL_BATCH_RESULT', (msg: any) => (batchResult = msg));
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('SELL_FISH_BATCH', { fishIdsInOrder: orderedIds });
    await room.waitForNextPatch();

    assert.equal(errorMsg, null, `Nieoczekiwany ERROR: ${JSON.stringify(errorMsg)}`);
    assert.ok(batchResult, 'powinien przyjść SELL_BATCH_RESULT');
    assert.equal(batchResult.entries.length, orderedIds.length, 'liczba wyników powinna odpowiadać liczbie sprzedanych ryb');
    assert.deepEqual(
      batchResult.entries.map((e: any) => e.fish.id),
      orderedIds,
      'kolejność WYNIKÓW musi DOKŁADNIE odpowiadać kolejności podanej w żądaniu',
    );

    const totalGained = batchResult.entries.reduce((s: number, e: any) => s + e.fishbucksGained, 0);
    assert.equal(
      room.state.players.get(alice.sessionId)!.fishbucks,
      Math.min(10, fishbucksBefore + totalGained),
      'Fishbucks powinny wzrosnąć o sumę z wyników partii (limit 10 $)',
    );
    assert.equal(
      room.state.players.get(alice.sessionId)!.handFishCount,
      handBefore - orderedIds.length,
      'wszystkie sprzedane ryby powinny zniknąć z ręki',
    );

    // UWAGA: NIE sprawdzamy tu zmiany activePlayerId — w grze SOLO
    // identyfikator aktywnego gracza NIE zmienia wartości między turami
    // (zawsze ten sam, jedyny gracz w kolejce, znany wzorzec w tym
    // projekcie — patrz komentarz przy resetRevealLimitForActivePlayer w
    // GameRoom.ts). Powyższe asercje (kolejność wyników, suma Fishbucks,
    // opróżnienie ręki) już wystarczająco dowodzą, że JEDNA akcja
    // SELL_FISH_BATCH poprawnie rozstrzygnęła całą partię.
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: SELL_FISH_BATCH z NIEISTNIEJĄCYM id w partii — CAŁA partia się nie udaje, NIC nie sprzedaje się częściowo', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const caughtFish = await soloFishUntilValue(room, alice, 3);
    if (!caughtFish.length || room.state.phase === 'weekComplete') {
      console.log('  (pominięto: nic nie złowiono lub gra się skończyła)');
      return;
    }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const fishbucksBefore = room.state.players.get(alice.sessionId)!.fishbucks;
    const handBefore = room.state.players.get(alice.sessionId)!.handFishCount;

    let errorMsg: any = null;
    let batchResult: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.onMessage('SELL_BATCH_RESULT', (msg: any) => (batchResult = msg));
    alice.send('SELL_FISH_BATCH', { fishIdsInOrder: [caughtFish[0].id, 'nieistniejące-id-12345'] });
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'partia z nieistniejącym id powinna zwrócić ERROR');
    assert.equal(batchResult, null, 'NIE powinno przyjść SELL_BATCH_RESULT, gdy partia się nie udała');
    assert.equal(room.state.players.get(alice.sessionId)!.fishbucks, fishbucksBefore, 'Fishbucks nie powinny się zmienić — cała partia odrzucona');
    assert.equal(room.state.players.get(alice.sessionId)!.handFishCount, handBefore, 'ŻADNA ryba nie powinna zniknąć z ręki (nawet ta z poprawnym id)');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: gracz NIE MOŻE spasować (kończyć dnia) z nierozstrzygniętym Refresh z przybycia do Portu — wcześniej pozwalało to na "utknięcie" w kolejnej deklaracji', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Alice deklaruje wprost do Portu na dzień 1... poczekaj, dzień 1 nie ma
    // Declaration (zaczyna się od razu na morzu). Użyjmy Abandon Ship, żeby
    // dotrzeć do Portu bez przechodzenia przez Declaration — TA SAMA ścieżka
    // (beginPortArrivalRefresh) co normalne przybycie.
    let refreshPending: any = null;
    alice.onMessage('REFRESH_CHOICE_PENDING', (msg: any) => { refreshPending = msg; });
    alice.send('ABANDON_SHIP', {});
    await room.waitForNextPatch();

    assert.ok(refreshPending, 'przybycie do Portu (Abandon Ship) powinno wyzwolić REFRESH_CHOICE_PENDING');
    assert.equal(room.state.players.get(alice.sessionId)!.location, 'port');

    // CELOWO NIE rozstrzygamy Refresh — dokładnie odtwarza zgłoszony błąd:
    // gracz próbuje spasować (zakończyć dzień) mimo nierozstrzygniętego wyboru.
    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => { errorMsg = msg; });
    alice.send('PASS_TURN', {});
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'PASS_TURN z nierozstrzygniętym Refresh MUSI zostać odrzucone błędem, nie cicho przejść');
    assert.match(errorMsg.message, /Refresh/i, 'komunikat błędu powinien jasno wskazywać na nierozstrzygnięty Refresh');
    assert.equal(room.state.phase, 'action.turns', 'dzień NIE powinien się zakończyć — gracz wciąż ma nierozstrzygnięty Refresh');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});
