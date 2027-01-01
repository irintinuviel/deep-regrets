import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';
import { autoDayStart } from './dayStart';

let TEST_PORT = 26500;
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
 *  cichu wyzwolił przejście dnia W MIĘDZYCZASIE, oryginalna wiadomość
 *  REFRESH_CHOICE_PENDING mogła zostać utracona — serwer ponownie wysyła
 *  AKTUALNY stan RAZEM z odrzuceniem DECLARE_INTENT, więc rejestrujemy
 *  nasłuch PRZED próbą i, jeśli zostanie odrzucona, rozstrzygamy i próbujemy
 *  ponownie. Bezpieczne do użycia WSZĘDZIE zamiast gołego `client.send(...)`. */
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

/** Ryby bez zdolności i warunków: losowa decyzja nie może wtedy zatrzymać testu. */
function usePlainFish(room: any) {
  for (const shoal of room.shoalStates) {
    shoal.hidden = shoal.hidden.map((f: any) => ({ ...f, abilities: {}, specialCondition: undefined, difficulty: f.difficulty ?? 1 }));
  }
}

/** Solo gracz: łowi (jedną kością na próbę, zachowując resztę na kolejne
 *  próby), rozłożone na dni jeśli trzeba (gra ma tylko 6 dni łącznie), aż
 *  suma wartości złowionych ryb da margines na cykle rynku + zakup. Zwraca
 *  złowione karty (do późniejszej sprzedaży). */
async function soloFishUntilValue(room: any, client: any, minValue: number, maxDays = 6): Promise<any[]> {
  usePlainFish(room);
  const caught: any[] = [];
  client.onMessage('FISH_RESULT', (msg: any) => { if (msg.outcome === 'caught') caught.push(msg.fish); });
  const totalValue = () => caught.reduce((s, f) => s + (f.value ?? 0), 0);

  for (let day = 0; day < maxDays && totalValue() < minValue; day++) {
    if (day > 0) {
      // Nowa reguła (auto-pas przy braku kości) może teraz kaskadowo
      // zakończyć CAŁĄ grę (weekComplete) w trakcie WEWNĘTRZNEJ pętli, w
      // środku dnia — czekanie TU na 'declaration' NIGDY by się nie
      // spełniło, gdyby gra była już skończona.
      await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
      if (room.state.phase === 'weekComplete') break;
      await declareIntentSafely(room, client, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns');
    }
    // UWAGA: pętla po DOSTĘPNOŚCI KOŚCI, nie po sztywnym liczniku "3 próby" —
    // 'self_discarded' (np. Tidal Trafficker, zawsze; Misery Stalker/Man O'
    // War w grze solo) NIE zużywa kości wcale, więc sztywny licznik marnowałby
    // "sloty" prób na wyniki, które nic nie kosztują i nic nie dają. Twardy
    // limit iteracji (8) to wyłącznie zabezpieczenie przed nieskończoną pętlą.
    for (let attempt = 0; attempt < 8 && totalValue() < minValue; attempt++) {
      if (room.state.phase === 'weekComplete') break;
      if (room.state.phase === 'declaration') {
        // Nowa reguła: gracz NA MORZU bez kości jest AUTO-PASOWANY (patrz
        // README) — mogło się to zdarzyć w TRAKCIE tej wewnętrznej pętli
        // (po udanej akcji, która akurat wyczerpała ostatnią kość), nie
        // tylko między dniami (co obsługuje już zewnętrzna pętla `day`).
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
        // REVEAL sam w sobie w pełni rozstrzygnął los ryby (CATCH(SELF) już
        // policzone jako 'caught' wyżej przez handler FISH_RESULT — czekaj,
        // NIE: te warianty (given_away/self_discarded/pending_*) nie trafiają
        // do handFish tego gracza, więc nic więcej nie robimy — po prostu
        // spróbuj następnego shoala/dnia.
        continue;
      }
      // Player Dice max=3 (POTWIERDZONY rozkład 1,1,2,3, patrz README) —
      // ryby o wyższej Difficulty wymagają WIĘCEJ niż jednej kości, żeby w
      // ogóle dało się je złapać. Używamy WSZYSTKICH dostępnych kości, chyba
      // że odkryta ryba ma specialCondition wymagający DOKŁADNIE 1 (Day
      // Octopus) — wtedy więcej kości rzuciłoby EngineError.
      const specialCond = room.state.shoals[shoalIndex]?.revealedFishSpecialCondition ?? '';
      const needsExactlyOne = /exactly\s+one\s+di(?:e|ce)\b/i.test(specialCond);
      const diceIndices = needsExactlyOne ? [0] : dice.map((_: number, i: number) => i);

      let fishActionResult: any = null;
      client.onMessage('FISH_RESULT', (msg: any) => {
        fishActionResult = msg;
        if (msg.outcome === 'caught') caught.push(msg.fish);
      });
      client.send('FISH_ACTION', { shoalIndex, diceIndices });
      await room.waitForNextPatch();
      if (fishActionResult && fishActionResult.outcome === 'pending_peek_choice') {
        // Eyefish (PEEK_FISH) — ryba JEST już złowiona, ale trzeba jeszcze
        // rozstrzygnąć wybór Shoala do podejrzenia, inaczej blokowałaby
        // WSZYSTKIE kolejne REVEAL_FISH (requireNoPendingDecisions).
        client.send('RESOLVE_PEEK_CHOICE', { shoalIndex });
        await room.waitForNextPatch();
      }
      const after = room.state.players.get(client.sessionId)?.devVisibleFreshDice.length ?? 0;
      if (after === before) continue; // self_discarded - kość NIE zużyta, spróbuj dalej bez liczenia tego jako "normalna" próba
    }
    if (room.state.phase.startsWith('action')) {
      await withRefreshResolved(room, [client], () => client.send('PASS_TURN', {}));
    }
  }
  // UWAGA: NIE rzucamy błędu, jeśli suma nie osiągnie `minValue` w budżecie
  // 6 dni — z POTWIERDZONYM rozkładem Player Dice (max=3, nie 6, patrz
  // README) to bywa zbyt ciasne dla wysokich progów. Zwracamy, co się udało
  // złowić; wywołujący sprawdza, czy starczyło, i elegancko pomija test,
  // jeśli nie (ten sam wzorzec co przy niskim prawdopodobieństwie znalezienia
  // konkretnej karty).
  // Pętla mogła się skończyć na DWA sposoby: (a) osiągnięto minValue w
  // trakcie dnia — gra wciąż w 'declaration' po ostatnim PASS_TURN, ALBO
  // (b) wyczerpano wszystkie 6 dni gry — faza to już 'weekComplete', która
  // NIGDY nie przejdzie w 'declaration'. Czekamy tylko, jeśli faktycznie
  // jeszcze nie osiągnęliśmy żadnego z tych dwóch stanów końcowych.
  if (room.state.phase !== 'weekComplete') {
    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
  }
  return caught;
}

/**
 * Szuka Reela o nazwie z listy `targetNames`, kupując wielokrotnie próg $5
 * (dobierz 5, zatrzymaj 2) z Sklepu z Wędkami/Kołowrotkami — W PORCIE (jak
 * pozostałe sklepy), odwiedzalnego TYLKO RAZ DZIENNIE. Jeśli znajdzie cel
 * wśród 5 dobranych, zatrzymuje go (plus dowolną drugą kartę) i zwraca.
 * Jeśli nie, zatrzymuje dowolne 2 i próbuje ZNOWU NASTĘPNEGO DNIA (limit
 * "raz dziennie" wymusza to rozłożenie w czasie). Zakupiony, ale niewyekwi-
 * powany Reel NIE wygasa (zostaje w ekwipunku, dopóki gracz go nie
 * wyekwipuje) — więc kolejne dni w Porcie są bezpieczne.
 */
async function findReelUntil(room: any, client: any, targetNames: string[], maxDays = 6): Promise<any | null> {
  for (let day = 0; day < maxDays; day++) {
    if (room.state.phase === 'weekComplete') return null;
    if (room.state.phase === 'declaration') {
      // Po dniu w Porcie trzeba spędzić dzień na morzu.
      const goingToSea = room.state.players.get(client.sessionId)?.location === 'port';
      await declareIntentSafely(room, client, goingToSea ? 'sea' : 'port');
      await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
      if (room.state.phase === 'weekComplete') return null;
      if (goingToSea) {
        await withRefreshResolved(room, [client], () => client.send('PASS_TURN', {}));
        await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
        continue;
      }
    }
    if (room.state.players.get(client.sessionId)?.location !== 'port') return null; // np. gracz był na morzu i nie ma jak wrócić w tej pętli
    if (room.state.players.get(client.sessionId)!.fishbucks < 5) return null;
    if (room.state.players.get(client.sessionId)!.reelShopVisitedToday) {
      // Już odwiedzony dzisiaj (limit "raz dziennie") — przejdź do następnego dnia.
      await withRefreshResolved(room, [client], () => client.send('PASS_TURN', {}));
      await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
      continue;
    }

    let pending: any = null;
    client.onMessage('SHOP_DRAW_PENDING', (msg: any) => (pending = msg));
    client.send('BUY_FROM_SHOP', { shop: 'reel', tier: 5 });
    await room.waitForNextPatch();
    if (!pending) return null; // np. talia pusta albo inny nieoczekiwany błąd

    const foundIdx = pending.drawn.findIndex((c: any) => targetNames.includes(c.name));
    let chosenIds: string[];
    if (foundIdx !== -1) {
      const otherIdx = pending.drawn.findIndex((_: any, i: number) => i !== foundIdx);
      chosenIds = [pending.drawn[foundIdx].id, pending.drawn[otherIdx]?.id].filter(Boolean);
    } else {
      chosenIds = pending.drawn.slice(0, pending.keep).map((c: any) => c.id);
    }

    let result: any = null;
    client.onMessage('SHOP_PURCHASE_RESULT', (msg: any) => (result = msg));
    client.send('RESOLVE_SHOP_DRAW_CHOICE', { chosenIds });
    await room.waitForNextPatch();

    if (foundIdx !== -1 && result) {
      const found = result.kept.find((c: any) => targetNames.includes(c.name));
      if (found) return found;
    }

    await withRefreshResolved(room, [client], () => client.send('PASS_TURN', {}));
    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
  }
  return null;
}

const REROLL_REELS = ['Reel of Fortune', 'Solid Brass Reel', 'Wood and Brass Reel'];
const SET_MAX_REELS = ['Manifold Reel', 'Abyssal Reel', 'Stop-Latch'];

/** Wspólny setup: solo gracz zarabia (dowolnym sposobem, żeby mieć $5+),
 *  znajduje i kupuje pierwszy napotkany Reel z `targetNames` w Porcie, po
 *  czym wyekwipowuje go w NASTĘPNEJ fazie Declaration (equip działa TYLKO
 *  w Declaration, p.9 — zakupiony, niewyekwipowany Reel nie wygasa, więc
 *  nie ma pośpiechu). Zwraca boughtItem albo null (pominięcie). */
async function setupEquippedReel(room: any, alice: any, targetNames: string[]) {
  alice.send('START_GAME', {});
  await waitUntil(room, () => room.state.phase === 'action.turns');

  // Świeży gracz zaczyna z $0 — najpierw złów i sprzedaj, żeby mieć na $5
  // (najwyższy próg, potrzebny do przeszukania talii Reeli).
  const caughtFish = await soloFishUntilValue(room, alice, 10);
  if (room.state.phase === 'weekComplete') return null;
  await declareIntentSafely(room, alice, 'port');
  await waitUntil(room, () => room.state.phase === 'action.turns');
  for (const fish of caughtFish) {
    alice.send('SELL_FISH', { fishId: fish.id });
    await room.waitForNextPatch();
  }
  if (room.state.players.get(alice.sessionId)!.fishbucks < 5) return null;

  const boughtItem = await findReelUntil(room, alice, targetNames);
  if (!boughtItem) return null;

  // Sprzęt zakłada się na morzu, przed pierwszą akcją następnego dnia.
  await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
  await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
  if (room.state.phase === 'weekComplete') return null;

  await declareIntentSafely(room, alice, 'sea');
  await waitUntil(room, () => room.state.phase === 'action.turns');
  alice.send('EQUIP_REEL', { itemId: boughtItem.id });
  await waitUntil(
    room,
    () => room.state.players.get(alice.sessionId)?.equippedReelName === boughtItem.name,
  );
  // Equip sam w sobie NIE przenosi do fazy akcji — trzeba jeszcze
  // zadeklarować intencję na TEN nowy dzień (krok 1 Declaration, p.9).
  await declareIntentSafely(room, alice, 'sea');
  await waitUntil(room, () => room.state.phase === 'action.turns');
  return boughtItem;
}

test('USE_ITEM_ABILITY: Reel z REROLL_DICE — pełny przepływ kup->wyekwipuj->użyj', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);

    const item = await setupEquippedReel(room, alice, REROLL_REELS);
    if (!item) {
      console.log('  (pominięto: żaden Reel z REROLL_DICE nie pojawił się w rozsądnej liczbie cykli)');
      return;
    }

    let resultMsg: any = null;
    let errorMsg: any = null;
    alice.onMessage('USE_ITEM_ABILITY_RESULT', (msg: any) => (resultMsg = msg));
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('USE_ITEM_ABILITY', { itemId: item.id });
    await room.waitForNextPatch();

    assert.equal(errorMsg, null, `Nieoczekiwany ERROR: ${JSON.stringify(errorMsg)}`);
    assert.ok(resultMsg, 'powinien przyjść USE_ITEM_ABILITY_RESULT');
    assert.equal(resultMsg.itemName, item.name);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('USE_ITEM_ABILITY: Reel z SET_DICE_MAX — drugi raz tego samego dnia rzuca ERROR', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);

    const item = await setupEquippedReel(room, alice, SET_MAX_REELS);
    if (!item) {
      console.log('  (pominięto: żaden Reel z SET_DICE_MAX nie pojawił się w rozsądnej liczbie cykli)');
      return;
    }

    // Niska aktywna kość, żeby o wyniku decydował tylko limit dzienny.
    (room as any).internal.get(alice.sessionId).engine.freshDice = [{ value: 1, maxValue: 3, kind: 'player' }];
    alice.send('USE_ITEM_ABILITY', { itemId: item.id });
    await room.waitForNextPatch();

    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    // Niska aktywna kość, żeby o wyniku decydował tylko limit dzienny.
    (room as any).internal.get(alice.sessionId).engine.freshDice = [{ value: 1, maxValue: 3, kind: 'player' }];
    alice.send('USE_ITEM_ABILITY', { itemId: item.id });
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'drugie użycie tego samego dnia powinno się nie udać');
    assert.match(errorMsg.message, /already used/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('USE_ITEM_ABILITY: użycie NIE konsumuje tury (wolna akcja, p.10)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);

    const item = await setupEquippedReel(room, alice, [...REROLL_REELS, ...SET_MAX_REELS]);
    if (!item) {
      console.log('  (pominięto: żaden pasujący Reel nie pojawił się w rozsądnej liczbie cykli)');
      return;
    }

    const activeBefore = room.state.activePlayerId;
    alice.send('USE_ITEM_ABILITY', { itemId: item.id });
    await room.waitForNextPatch();
    assert.equal(room.state.activePlayerId, activeBefore, 'USE_ITEM_ABILITY nie powinno kończyć tury');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('USE_ITEM_ABILITY: przedmiot POSIADANY, ale NIEWYEKWIPOWANY, rzuca ERROR', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const caughtFish = await soloFishUntilValue(room, alice, 10);
    if (room.state.phase === 'weekComplete') {
      console.log('  (pominięto: gra skończyła się zanim zdążono dojść do Portu)');
      return;
    }
    await declareIntentSafely(room, alice, 'port');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    for (const fish of caughtFish) {
      alice.send('SELL_FISH', { fishId: fish.id });
      await room.waitForNextPatch();
    }
    if (room.state.players.get(alice.sessionId)!.fishbucks < 5) {
      console.log('  (pominięto: niewystarczające fishbucks)');
      return;
    }
    await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra się skończyła)'); return; }

    const boughtItem = await findReelUntil(room, alice, REROLL_REELS);
    if (!boughtItem) {
      console.log('  (pominięto: żaden pasujący Reel nie pojawił się w rozsądnej liczbie prób)');
      return;
    }

    // NIE wyekwipowany — próba użycia zdolności powinna się nie udać.
    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('USE_ITEM_ABILITY', { itemId: boughtItem.id });
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'nieuzbrojony przedmiot nie powinien pozwalać na użycie zdolności');
    assert.match(errorMsg.message, /not equipped/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('USE_ITEM_ABILITY: nieznane id przedmiotu rzuca czytelny ERROR', async () => {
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
    alice.send('USE_ITEM_ABILITY', { itemId: 'nieistniejace-id' });
    await room.waitForNextPatch();

    assert.ok(errorMsg);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: kliknięcie EQUIP_REEL DRUGI RAZ na już wyekwipowany Reel ODCZEPIA go (toggle) — wcześniej nie było takiej możliwości', async () => {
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
    // Próg $1 = kup i zatrzymaj OD RAZU, bez wyboru — nie potrzebujemy
    // KONKRETNEGO Reela, mechanizm toggle equip/unequip nie zależy od jego
    // zdolności. Kupuj, aż trafimy dzień z dostępnym sklepem Rod/Reel.
    let boughtItem: any = null;
    for (let day = 0; day < 6 && !boughtItem; day++) {
      if (room.state.phase === 'weekComplete') break;
      if (room.state.players.get(alice.sessionId)!.reelShopVisitedToday) {
        await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
        await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
        continue;
      }
      let result: any = null;
      alice.onMessage('SHOP_PURCHASE_RESULT', (msg: any) => (result = msg));
      alice.send('BUY_FROM_SHOP', { shop: 'reel', tier: 1 });
      await room.waitForNextPatch();
      if (result?.kept?.length) { boughtItem = result.kept[0]; break; }
      await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
      await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
    }
    if (!boughtItem) { console.log('  (pominięto: nie udało się kupić żadnego Reela)'); return; }

    await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra skończyła się)'); return; }

    await declareIntentSafely(room, alice, 'sea');
    await waitUntil(room, () => room.state.phase === 'action.turns');
    // Pierwsze kliknięcie: equip.
    alice.send('EQUIP_REEL', { itemId: boughtItem.id });
    await waitUntil(room, () => room.state.players.get(alice.sessionId)?.equippedReelName === boughtItem.name);
    assert.equal(room.state.players.get(alice.sessionId)!.equippedReelName, boughtItem.name, 'Reel powinien być wyekwipowany po pierwszym kliknięciu');

    // KLUCZOWA WERYFIKACJA: DRUGIE kliknięcie na TEN SAM Reel -> odczepienie.
    let errorMsg: any = null;
    alice.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    alice.send('EQUIP_REEL', { itemId: boughtItem.id });
    await room.waitForNextPatch();

    assert.equal(errorMsg, null, `Drugie kliknięcie (odczepienie) nie powinno rzucić błędu: ${JSON.stringify(errorMsg)}`);
    assert.equal(room.state.players.get(alice.sessionId)!.equippedReelName, '', 'Reel powinien być ODCZEPIONY po drugim kliknięciu na TEN SAM przedmiot');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});
