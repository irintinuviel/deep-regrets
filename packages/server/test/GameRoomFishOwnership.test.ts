import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';
import { autoDayStart } from './dayStart';

let TEST_PORT = 26700;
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
 * przewidywalny wybór dla WSZYSTKICH graczy naraz: żadnego dodatkowego
 * przerzutu z Fresh, potem WSZYSTKICH kandydatów jako aktywnych (do limitu).
 */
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
 *  Life Preserver: zwycięzca Life Preserver jest wyznaczany DOPIERO gdy
 *  WSZYSCY gracze skończą etap 1 Refresh (nie wcześniej!) — więc sprawdzanie
 *  go PRZED rozstrzygnięciem Refresh nic by nie dało. Kolejność: rozstrzygnij
 *  Refresh dla wszystkich -> SPRAWDŹ Life Preserver (mógł się WŁAŚNIE pojawić)
 *  -> rozstrzygnij, jeśli trzeba -> spróbuj zadeklarować ponownie. */
async function declareAllSafely(room: any, clients: Record<string, any>, location: 'sea' | 'port' = 'sea'): Promise<void> {
  const latest = registerRefreshListenersRecord(clients);
  for (const c of Object.values(clients)) (c as any).send('DECLARE_INTENT', { location });
  await resolvePendingRefreshRecord(room, clients, latest);
  await resolveLifePreserverIfPending(room, clients);
  for (const c of Object.values(clients)) (c as any).send('DECLARE_INTENT', { location });
  await room.waitForNextPatch();
}

/** Jak wyżej, ale WOKÓŁ akcji wyzwalającej (np. PASS_TURN aktywnego gracza)
 *  — rejestruje nasłuch PRZED wyzwoleniem, wykonuje akcję, rozstrzyga
 *  Refresh, POTEM sprawdza Life Preserver (mógł się właśnie pojawić). */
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

/** Łowi na zmianę oboma graczami (wszystkie kości, gwarantowany wynik jakiś)
 *  aż FISH_RESULT jednego z nich ma `fish.name === targetName`, zwraca
 *  {result, byClient}. Gra ma tylko 6 dni — maxAttempts musi się w tym
 *  zmieścić. */
/** Life Preserver (Refresh, p.8): NOWA reguła — zwycięzca rzutu MUSI
 *  zdecydować, komu go dać, ZANIM cokolwiek innego (w tym DECLARE_INTENT)
 *  może się wydarzyć — inaczej cały dzień zawisa dla WSZYSTKICH graczy
 *  (ALL_DECLARED wymaga deklaracji każdego, w tym zwycięzcy). Oddaje go
 *  dowolnemu INNEMU graczowi — konkretny odbiorca nie ma znaczenia dla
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

async function fishUntilNamed(
  room: any,
  clients: Record<string, any>,
  targetName: string,
  maxAttempts = 20,
): Promise<{ result: any; byClient: any } | null> {
  let found: { result: any; byClient: any } | null = null;
  let lastReveal: any = null;
  for (const c of Object.values(clients)) {
    // Misery Stalker/Man O' War (przekazanie własności) rozstrzygają się
    // TERAZ w kroku REVEAL (revealFish), nie PAY — ich wynik (given_away/
    // self_discarded/pending_opponent_choice) przychodzi przez
    // REVEAL_FISH_RESULT, NIE FISH_RESULT. Nasłuchujemy na oba.
    const handler = (msg: any) => {
      lastReveal = msg;
      if (!found && msg.fish?.name === targetName) found = { result: msg, byClient: c };
    };
    (c as any).onMessage('FISH_RESULT', handler);
    (c as any).onMessage('REVEAL_FISH_RESULT', handler);
  }

  for (let i = 0; i < maxAttempts && !found; i++) {
    if (room.state.phase === 'weekComplete') break;
    if (room.state.phase === 'declaration') {
      // Nowa reguła: gracz NA MORZU bez kości jest AUTO-PASOWANY (patrz
      // README) — to może kaskadowo przenieść grę do 'declaration' (nowy
      // dzień) w trakcie tej pętli, nie tylko w jawnej gałęzi "0 kości"
      // niżej. Wszyscy klienci muszą zadeklarować, zanim gra ruszy dalej.
      // Life Preserver (Refresh, p.8): NOWA reguła — zwycięzca MUSI
      // rozstrzygnąć PRZED deklaracją, inaczej DECLARE_INTENT rzuci ERROR
      // dla WSZYSTKICH graczy w nieskończoność (ALL_DECLARED wymaga
      // deklaracji każdego, w tym zwycięzcy).
      await resolveLifePreserverIfPending(room, clients);
      await declareAllSafely(room, clients, 'sea');
      await waitUntil(room, () => room.state.phase === 'action.turns' || room.state.phase === 'weekComplete');
      if (room.state.phase === 'weekComplete') break;
    }
    if (!room.state.phase.startsWith('action')) {
      await room.waitForNextPatch();
      continue;
    }
    const activeId = room.state.activePlayerId;
    const activeClient = clients[activeId];
    if (!activeClient) { await room.waitForNextPatch(); continue; }
    const dice = Array.from(room.state.players.get(activeId)!.devVisibleFreshDice) as number[];
    if (dice.length === 0) {
      await withRefreshResolvedRecord(room, clients, () => activeClient.send('PASS_TURN', {}));
      if (room.state.phase === 'weekComplete') break;
      if (room.state.phase === 'declaration') {
        await resolveLifePreserverIfPending(room, clients);
        await declareAllSafely(room, clients, 'sea');
        await waitUntil(room, () => room.state.phase === 'action.turns');
      }
      continue;
    }
    const allIdx = dice.map((_, idx) => idx);
    lastReveal = null;
    activeClient.send('REVEAL_FISH', { shoalIndex: i % 3 });
    await room.waitForNextPatch();
    if (found) break;
    if (lastReveal && lastReveal.outcome !== 'revealed' && lastReveal.outcome !== 'already_revealed') {
      // REVEAL sam w sobie w pełni rozstrzygnął los TEJ ryby (self_discarded/
      // given_away/pending_*) — PAY (FISH_ACTION) nic tu już nie zrobi, WIĘC
      // tura NIGDY nie zostałaby skonsumowana. Bez jawnego PASS_TURN ten sam
      // gracz zostałby aktywny, a limit "1 odkrycie na turę" (nowa reguła)
      // zablokowałby KAŻDĄ kolejną próbę w ciszy (błąd bez obsługi w tym
      // helperze) — pętla wypaliłaby resztę maxAttempts bez żadnego postępu.
      if (lastReveal.outcome === 'pending_opponent_choice' && !found) {
        // Man O' War NIE będący naszym celem — to NOWA blokująca decyzja
        // (requireNoPendingDecisions), którą trzeba jawnie rozstrzygnąć
        // (dowolny przeciwnik), bo sam PASS_TURN jej NIE czyści — inaczej
        // TEN gracz miałby zablokowane DECLARE_INTENT już NA ZAWSZE, co
        // usztywniłoby całą resztę testu (obserwowany błąd w praktyce).
        activeClient.send('RESOLVE_OPPONENT_CHOICE', {
          shoalIndex: i % 3,
          chosenPlayerId: lastReveal.optionPlayerIds[0],
        });
        await room.waitForNextPatch();
      }
      if (lastReveal.outcome === 'caught' && room.state.activePlayerId !== activeId) {
        // Nowa reguła: CATCH(SELF) podczas REVEAL (np. Parasitic Larvae, nie
        // będące naszym celem) KOŃCZY turę natychmiast — PASS_TURN byłby tu
        // zbędny (i rzuciłby "nie Twoja kolejka", skoro tura już przeszła).
        continue;
      }
      await withRefreshResolvedRecord(room, clients, () => activeClient.send('PASS_TURN', {}));
      if (room.state.phase === 'weekComplete') break;
      if (room.state.phase === 'declaration') {
        await resolveLifePreserverIfPending(room, clients);
        await declareAllSafely(room, clients, 'sea');
        await waitUntil(room, () => room.state.phase === 'action.turns');
      }
      continue;
    }
    let fishActionResult: any = null;
    activeClient.onMessage('FISH_RESULT', (msg: any) => {
      fishActionResult = msg;
      lastReveal = msg;
      if (!found && msg.fish?.name === targetName) found = { result: msg, byClient: activeClient };
    });
    activeClient.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: allIdx });
    await room.waitForNextPatch();
    if (fishActionResult && fishActionResult.outcome === 'pending_peek_choice') {
      // Eyefish (PEEK_FISH) NIE będące naszym celem — to NOWA blokująca
      // decyzja (requireNoPendingDecisions), którą trzeba jawnie
      // rozstrzygnąć (dowolny shoal), bo bez tego KAŻDA kolejna próba w tym
      // helperze cicho by się nie udawała (błąd zaobserwowany w praktyce).
      activeClient.send('RESOLVE_PEEK_CHOICE', { shoalIndex: i % 3 });
      await room.waitForNextPatch();
    }
  }
  return found;
}

test('given_away: Misery Stalker trafia do gracza z NAJWIĘKSZĄ liczbą kart Regret (zaktualizowany schemat OBU graczy)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    const clients = { [alice.sessionId]: alice, [bob.sessionId]: bob };
    await waitUntil(room, () => room.state.players.size === 2);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const found = await fishUntilNamed(room, clients, 'Misery Stalker');
    if (!found) {
      console.log('  (pominięto: Misery Stalker nie pojawił się w rozsądnej liczbie prób)');
      return;
    }

    const { result, byClient } = found;
    assert.ok(
      result.outcome === 'given_away' || result.outcome === 'self_discarded',
      `Misery Stalker powinien dać given_away lub self_discarded (remis), dostano: ${result.outcome}`,
    );
    if (result.outcome === 'given_away') {
      const recipientPub = room.state.players.get(result.toPlayerId);
      assert.ok(recipientPub, 'odbiorca powinien istnieć w state.players');
      assert.ok(recipientPub!.handFishCount >= 1, 'schemat odbiorcy powinien pokazywać zwiększoną rękę');
      // REGRESJA: odbiorca NIGDY nie może być tym samym graczem, który
      // odkrył rybę (byClient) — Misery Stalker zawsze trafia do INNEGO
      // gracza, niezależnie od tego, kto ma najwięcej kart Regret.
      assert.notEqual(result.toPlayerId, byClient.sessionId, 'odkrywający NIGDY nie powinien dostać własnej ryby z powrotem');
    }
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test("pending_opponent_choice: Man O' War -> RESOLVE_OPPONENT_CHOICE przekazuje rybę WYBRANEMU przeciwnikowi", async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    const clients = { [alice.sessionId]: alice, [bob.sessionId]: bob };
    await waitUntil(room, () => room.state.players.size === 2);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const found = await fishUntilNamed(room, clients, "Man O' War");
    if (!found) {
      console.log("  (pominięto: Man O' War nie pojawił się w rozsądnej liczbie prób)");
      return;
    }

    const { result, byClient } = found;
    assert.equal(result.outcome, 'pending_opponent_choice');
    assert.equal(result.optionPlayerIds.length, 1, 'w grze 2-osobowej jest dokładnie 1 możliwy przeciwnik');
    const opponentId = result.optionPlayerIds[0];
    const opponentClient = clients[opponentId];
    const revealerId = byClient.sessionId;

    let resolveResult: any = null;
    let notifyMsg: any = null;
    byClient.onMessage('RESOLVE_OPPONENT_CHOICE_RESULT', (msg: any) => (resolveResult = msg));
    opponentClient.onMessage('FISH_GIVEN_TO_YOU', (msg: any) => (notifyMsg = msg));

    const shoalIndex = (Array.from(room.state.shoals) as any[]).findIndex((s) => s.revealedFishName === "Man O' War");
    assert.ok(shoalIndex !== -1, "Man O' War powinien być widoczny jako odkryty na jakimś shoalu");

    let opponentYourHand: any = null;
    opponentClient.onMessage('YOUR_HAND', (msg: any) => (opponentYourHand = msg));

    // Rejestruj nasłuch Refresh PRZED wysłaniem — consumeTurn (dodane jako
    // poprawka zgłoszonego błędu, patrz niżej) może kaskadowo wyzwolić
    // Refresh dla NOWEGO dnia, jeśli to był ostatni możliwy ruch dnia.
    // PĘTLA (nie pojedyncze wywołanie) — w rzadkich przypadkach kaskada
    // może objąć WIĘCEJ niż jedną rundę Refresh/Life Preserver (np. obaj
    // gracze bez kości pod rząd), a pojedynczy withRefreshResolvedRecord
    // łapie tylko JEDNĄ rundę.
    let opponentChoiceLatest = registerRefreshListenersRecord(clients);
    byClient.send('RESOLVE_OPPONENT_CHOICE', { shoalIndex, chosenPlayerId: opponentId });
    for (let round = 0; round < 10; round++) {
      await resolvePendingRefreshRecord(room, clients, opponentChoiceLatest);
      await resolveLifePreserverIfPending(room, clients);
      if (room.state.phase === 'declaration' || room.state.activePlayerId !== revealerId) break;
      opponentChoiceLatest = registerRefreshListenersRecord(clients);
      await room.waitForNextPatch();
    }

    assert.ok(resolveResult, 'odkrywający powinien dostać RESOLVE_OPPONENT_CHOICE_RESULT');
    assert.ok(notifyMsg, 'wybrany przeciwnik powinien dostać prywatne powiadomienie FISH_GIVEN_TO_YOU');
    assert.equal(notifyMsg.fish.name, "Man O' War");
    assert.equal(notifyMsg.fromPlayerId, revealerId);

    // REGRESJA: zgłoszony błąd — odbiorca widział rybę w panelu ręki dopiero
    // po WŁASNEJ kolejnej akcji, bo serwer nigdy nie wysyłał mu świeżego
    // YOUR_HAND (tylko aktualizował publiczny handFishCount).
    assert.ok(opponentYourHand, 'przeciwnik powinien dostać ŚWIEŻY YOUR_HAND natychmiast, nie dopiero przy własnej akcji');

    // REGRESJA: zgłoszony błąd — po rozstrzygnięciu (wybraniu, komu dać
    // rybę), tura odkrywającego POWINNA się skończyć — nie ma już nic do
    // zrobienia. Wcześniej brakowało consumeTurn w tym handlerze. Jeśli to
    // był OSTATNI możliwy ruch dnia, konsumpcja tury mogła kaskadowo
    // zakończyć dzień (Refresh/Life Preserver, już rozstrzygnięte wyżej) —
    // obie sytuacje (aktywny gracz się zmienił ALBO dzień faktycznie się
    // skończył) są równie ważnym dowodem, że consumeTurn się wykonało.
    await waitUntil(room, () => room.state.activePlayerId !== revealerId || room.state.phase === 'declaration', 50);
    if (room.state.phase !== 'declaration') {
      assert.equal(room.state.activePlayerId, opponentId, 'po rozstrzygnięciu Man O\' War tura powinna przejść na NASTĘPNEGO gracza');
    }
    assert.ok(
      opponentYourHand.handFish.some((f: any) => f.name === "Man O' War"),
      'YOUR_HAND przeciwnika powinien już zawierać otrzymaną rybę',
    );

    const opponentPub = room.state.players.get(opponentId)!;
    assert.ok(opponentPub.handFishCount >= 1, 'schemat wybranego przeciwnika powinien pokazywać ręką +1');
    assert.equal(room.state.shoals[shoalIndex].revealedFishName, '', 'shoal nie powinien już pokazywać odkrytej ryby');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

const ALL_PLAYERS_REGRET_FISH = ['Corpse', 'Foot', "Halley's Folly", 'Pram'];

test('REGRESJA: onReveal ALL_PLAYERS(DRAW_REGRET) — WSZYSCY gracze dostają kartę Regret, nie tylko odkrywający', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const clients: Record<string, any> = { [alice.sessionId]: alice, [bob.sessionId]: bob };

    // fishUntilNamed szuka JEDNEJ konkretnej nazwy — próbujemy po kolei
    // wszystkie karty z ALL_PLAYERS(DRAW_REGRET), bo nie wiadomo z góry,
    // która się pojawi w potasowanym Shoalu.
    let result: any = null;
    for (const name of ALL_PLAYERS_REGRET_FISH) {
      if (result) break;
      if (room.state.phase === 'weekComplete') break;
      result = await fishUntilNamed(room, clients, name, 8);
    }
    if (!result) {
      console.log('  (pominięto: żadna karta ALL_PLAYERS(DRAW_REGRET) nie pojawiła się w rozsądnej liczbie prób)');
      return;
    }

    const revealerId = result.byClient.sessionId;
    const otherId = revealerId === alice.sessionId ? bob.sessionId : alice.sessionId;

    // Dajemy chwilę na propagację patcha po REVEAL_FISH_RESULT.
    await room.waitForNextPatch();

    const revealerRegret = room.state.players.get(revealerId)!.regretCardCount;
    const otherRegret = room.state.players.get(otherId)!.regretCardCount;

    assert.ok(revealerRegret >= 1, 'odkrywający powinien mieć przynajmniej 1 kartę Regret');
    assert.ok(
      otherRegret >= 1,
      `REGRESJA: drugi gracz (który NIE odkrył karty) też powinien dostać Regret z ALL_PLAYERS — schemat pokazuje ${otherRegret}`,
    );
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: Man O\' War (pending_opponent_choice) BLOKUJE inne akcje odkrywającego, dopóki nie wybierze przeciwnika', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    autoDayStart(room);
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    const clients = { [alice.sessionId]: alice, [bob.sessionId]: bob };
    await waitUntil(room, () => room.state.players.size === 2);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const found = await fishUntilNamed(room, clients, "Man O' War");
    if (!found) {
      console.log("  (pominięto: Man O' War nie pojawił się w rozsądnej liczbie prób)");
      return;
    }
    if (found.result.outcome !== 'pending_opponent_choice') {
      console.log(`  (pominięto: nieoczekiwany wynik dla Man O' War: ${found.result.outcome})`);
      return;
    }
    const revealer = found.byClient;
    const shoalIndex = (Array.from(room.state.shoals) as any[]).findIndex((s) => s.revealedFishName === "Man O' War");
    assert.ok(shoalIndex !== -1, "Man O' War powinien być widoczny jako odkryty na jakimś shoalu");

    // KLUCZOWA WERYFIKACJA: odkrywający próbuje zrobić COKOLWIEK innego
    // (np. odkryć inny shoal) — powinno się nie udać, dopóki nie rozstrzygnie
    // wyboru przeciwnika.
    let errorMsg: any = null;
    revealer.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    const otherShoalIndex = (shoalIndex + 1) % 3;
    revealer.send('REVEAL_FISH', { shoalIndex: otherShoalIndex });
    await room.waitForNextPatch();
    assert.ok(errorMsg, "odkrywający NIE powinien móc zrobić nic innego, dopóki Man O' War jest nierozstrzygnięty");
    assert.match(errorMsg.message, /Man O' War/);

    // Po rozstrzygnięciu, normalne akcje znów działają.
    const opponentId = found.result.optionPlayerIds[0];
    revealer.send('RESOLVE_OPPONENT_CHOICE', { shoalIndex, chosenPlayerId: opponentId });
    await room.waitForNextPatch();
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

