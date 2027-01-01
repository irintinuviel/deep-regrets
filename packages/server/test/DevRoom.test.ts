import { attachesToPlayer } from '@deep-regrets/shared';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';

let TEST_PORT = 25900;

/** @colyseus/testing czasem zostawia niesprzątnięte zasoby (timery/gniazda)
 *  między kolejnymi boot()/shutdown() w TYM SAMYM procesie testowym — nawet
 *  na różnych portach. Krótkie odczekanie po shutdown() eliminuje sporadyczne
 *  "socket hang up" w KOLEJNYM teście (potwierdzone: identyczny test przechodzi
 *  bezproblemowo uruchomiony w izolacji, więc to artefakt harness'u, nie bug
 *  w DevRoom). Nie jest to eleganckie, ale jest uczciwie udokumentowane.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Pojedynczy waitForNextPatch() czasem nie wystarcza, żeby pełny initial state
 *  (w tym ArraySchema pushnięte w onCreate PRZED dołączeniem klienta) dotarł
 *  do klienta w @colyseus/testing — więc odpytujemy z małym limitem prób
 *  zamiast zakładać, że jeden patch = pełna synchronizacja. */
async function waitUntil(room: any, predicate: () => boolean, maxAttempts = 10): Promise<void> {
  for (let i = 0; i < maxAttempts; i++) {
    if (predicate()) return;
    await room.waitForNextPatch();
  }
  if (!predicate()) throw new Error(`waitUntil: warunek nie spełniony po ${maxAttempts} patchach`);
}

/** Łowi, próbując po kolei shoale 0/1/2, aż dostanie WYNIK 'caught'.
 *  Potrzebne od tej tury: kilka ryb (Tidal Trafficker zawsze, Misery Stalker
 *  i Man O' War w grze SOLO — a DevRoom to sandbox 1-osobowy) ma zdolności
 *  onReveal kończące się 'self_discarded' zamiast złapania — to POPRAWNE,
 *  zamierzone zachowanie tych konkretnych kart (patrz README), nie błąd. Ten
 *  sandbox test dotyczy MOUNT/SELL na złapanej rybie, nie samej mechaniki
 *  onReveal, więc po prostu próbujemy dalej zamiast twardo zakładać, że
 *  PIERWSZA napotkana ryba zawsze się złapie.
 *
 *  UŻYWA ZAWSZE DOKŁADNIE 1 KOŚCI — nie wszystkich dostępnych. Dwa powody:
 *  (1) Day Octopus ma specialCondition "exactly one die" — wysłanie więcej
 *  niż 1 rzuciłoby EngineError, a ponieważ ryba zostaje wtedy WCIĄŻ
 *  odkryta (błąd walidacji nie usuwa jej z shoala), KOLEJNA próba na tym
 *  samym shoalu trafiłaby na TĘ SAMĄ zablokowaną kartę — permanentny impas.
 *  1 kość jest bezpieczna dla KAŻDEGO obecnego specialCondition. (2) DevRoom
 *  nie ma fazy Refresh (patrz REFRESH_DICE_DEBUG), więc dosypujemy kości na
 *  żądanie zamiast zakładać, że 3 startowe wystarczą na maxAttempts prób.
 *
 *  maxAttempts=40 (nie mniej): Player Dice mają POTWIERDZONY rozkład 1,1,2,3
 *  (max=3, nie 6, patrz README) — pojedyncza kość nie zawsze wystarcza na
 *  ryby o wyższej Difficulty, więc szansa powodzenia na próbę jest niższa
 *  niż przy starym, uproszczonym modelu. DevRoom nie ma limitu dni (w
 *  przeciwieństwie do prawdziwej gry), więc próbowanie więcej razy jest
 *  bezpieczne i tanie. */
async function fishUntilCaught(room: any, client: any, maxAttempts = 40): Promise<{ result: any; shoalIndex: number }> {
  let result: any = null;
  let lastError: any = null;
  const handler = (msg: any) => (result = msg);
  client.onMessage('FISH_RESULT', handler);
  client.onMessage('ERROR', (msg: any) => (lastError = msg));

  // Nowa reguła: dink dostępny TYLKO RAZ na odkrytą kartę — jeśli gracz
  // zdeklinuje rybę raz, a potem nie zdąży jej złapać (za słabe kości),
  // KAŻDA kolejna próba na TYM SAMYM, wciąż-odkrytym-ale-już-dinkniętym
  // shoalu rzuci błąd (ani złowić za mało, ani zrezygnować drugi raz się
  // nie da). Śledzimy takie "zablokowane" shoale i już ich nie próbujemy w
  // TEJ sesji — cyklujemy tylko po pozostałych.
  const poisonedShoals = new Set<number>();
  let attemptsMade = 0;

  for (let i = 0; i < maxAttempts; i++) {
    attemptsMade = i + 1;
    const dice = room.state.players.get(client.sessionId)?.devVisibleFreshDice?.length ?? 0;
    if (dice === 0) {
      client.send('REFRESH_DICE_DEBUG', {});
      await room.waitForNextPatch();
    }
    result = null;
    lastError = null;
    const candidates = [0, 1, 2].filter((s) => !poisonedShoals.has(s));
    if (candidates.length === 0) break; // wszystkie 3 shoale zablokowane -> nie ma sensu próbować dalej
    const shoalIndex = candidates[i % candidates.length];

    // Player Dice max=3 (POTWIERDZONY rozkład 1,1,2,3, patrz README) — z
    // JEDNĄ kością nie da się nigdy złapać ryby o Difficulty > 3 (a w
    // danych Depth I zdarza się Difficulty=4), więc po jednym dinku taka
    // ryba byłaby WIECZNIE zablokowana na tym shoalu (nie złowisz, nie
    // zdeklinujesz drugi raz). Używamy WSZYSTKICH dostępnych kości —
    // WYJĄTEK: specialCondition wymagający DOKŁADNIE 1 (Day Octopus).
    const shoalSpecialCond = room.state.shoals[shoalIndex]?.revealedFishSpecialCondition ?? '';
    const needsExactlyOne = /exactly\s+one\s+di(?:e|ce)\b/i.test(shoalSpecialCond);
    const diceCount = room.state.players.get(client.sessionId)?.devVisibleFreshDice?.length ?? 0;
    const diceIndices = needsExactlyOne || diceCount === 0 ? [0] : Array.from({ length: diceCount }, (_, idx) => idx);

    client.send('FISH_ACTION', { shoalIndex, diceIndices });
    await room.waitForNextPatch();
    if (!result && !lastError) {
      // Wyścig: FISH_RESULT bywa dostarczany na osobnym kanale niż patch
      // stanu — jeden dodatkowy patch daje wiadomości szansę dotrzeć, zanim
      // pętla (błędnie) uzna, że nic się jeszcze nie stało i spróbuje
      // ponownie (co mogłoby złowić DRUGĄ rybę, zanim wynik PIERWSZEJ zdąży
      // się zarejestrować).
      await room.waitForNextPatch();
    }
    if (result?.outcome === 'caught' && attachesToPlayer(result.fish)) continue; // nie trafia do ręki, łowimy dalej
    if (result?.outcome === 'caught') return { result, shoalIndex };
    if (result?.outcome === 'pending_peek_choice') {
      // Ryba (np. Eyefish) JEST już złowiona — tylko trzeba jeszcze
      // rozstrzygnąć PEEK_FISH (wybór Shoala do podejrzenia), inaczej
      // pozostałaby nierozstrzygnięta i blokowałaby WSZYSTKIE kolejne
      // REVEAL_FISH przez requireNoPendingDecisions.
      client.send('RESOLVE_PEEK_CHOICE', { shoalIndex });
      await room.waitForNextPatch();
      return { result, shoalIndex };
    }
    if (lastError) poisonedShoals.add(shoalIndex);
  }
  throw new Error(`fishUntilCaught: brak 'caught' po ${attemptsMade} próbach (ostatni wynik: ${JSON.stringify(result)}, ostatni błąd: ${JSON.stringify(lastError)})`);
}

test('DevRoom: pełny przepływ - join, fish, sell, mount, score', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('dev_room', {});
    const client = await colyseus.connectTo(room);

    // Poczekaj aż PEŁNY stan (w tym shoale pushnięte przed dołączeniem) dotrze do klienta
    await waitUntil(room, () => room.state.shoals.length === 9 && !!room.state.shoals[0]);

    assert.ok(room.state.players.has(client.sessionId), 'gracz powinien być w state.players po dołączeniu');
    assert.equal(room.state.shoals.length, 9, 'powinno być 9 shoali (3 głębokości x 3 shoale, p.7 Sea Setup, ZGŁOSZONE: "zaimplementuj ryby z depth 2 i 3")');

    const player = room.state.players.get(client.sessionId)!;
    const initialShoalCount = room.state.shoals[0].remainingCount;
    assert.ok(initialShoalCount > 0, 'shoal 0 powinien mieć karty');

    // FISH_ACTION: łowimy WSZYSTKIMI 3 kośćmi gracza (indeksy realnie
    // zwalidowane przez silnik), co gwarantuje wystarczającą wartość na
    // każdą rybę Depth I (max difficulty w danych to 4) — ALE kilka kart
    // (Tidal Trafficker, i inne w grze solo — patrz komentarz przy
    // fishUntilCaught) mimo to kończy się 'self_discarded', nie 'caught',
    // więc próbujemy po kolei shoale, aż trafimy normalną rybę.
    const { result: fishResultReceived, shoalIndex: caughtShoalIndex } = await fishUntilCaught(room, client);

    assert.ok(fishResultReceived, 'klient powinien dostać FISH_RESULT');
    assert.ok(
      fishResultReceived.outcome === 'caught' || fishResultReceived.outcome === 'pending_peek_choice',
      `oczekiwano 'caught' lub 'pending_peek_choice' (ryba i tak już złowiona), dostano: ${JSON.stringify(fishResultReceived)}`,
    );
    // NIE zakładamy dokładnie "-1": jeśli fishUntilCaught trafiło na tym
    // samym shoalu WCZEŚNIEJ na kartę z self_discarded (Tidal Trafficker —
    // usuwa się permanentnie, patrz revealOwnership.ts) zanim finalnie coś
    // złapano, shoal mógł stracić WIĘCEJ niż jedną kartę łącznie. Sprawdzamy
    // tylko, że się faktycznie zmniejszył.
    assert.ok(
      room.state.shoals[caughtShoalIndex].remainingCount < initialShoalCount,
      `remainingCount (${room.state.shoals[caughtShoalIndex].remainingCount}) powinien być mniejszy niż initialShoalCount (${initialShoalCount})`,
    );
    assert.equal(player.handFishCount, 1);

    // SELL_FISH: sprzedajemy złowioną rybę
    const caughtFishId = fishResultReceived.fish.id;
    let sellResult: any = null;
    client.onMessage('SELL_RESULT', (msg: any) => (sellResult = msg));

    client.send('SELL_FISH', { fishId: caughtFishId });
    await room.waitForNextPatch();

    assert.ok(sellResult, 'klient powinien dostać SELL_RESULT');
    assert.equal(player.handFishCount, 0);
    assert.equal(player.fishbucks, sellResult.fishbucksGained);

    // REQUEST_SCORE_DEBUG: sprawdzamy, że scoring w ogóle się liczy bez wyjątku
    let scoreResult: any = null;
    client.onMessage('SCORE_RESULT', (msg: any) => (scoreResult = msg));
    client.send('REQUEST_SCORE_DEBUG', {});
    await room.waitForNextPatch();

    assert.ok(scoreResult, 'klient powinien dostać SCORE_RESULT');
    assert.equal(scoreResult.length, 1);
    assert.equal(scoreResult[0].fishbuckPoints, Math.floor(player.fishbucks / 2));
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('DevRoom: MOUNT_FISH przenosi rybę z ręki na standardowy slot (x2/x3)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('dev_room', {});
    const client = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.shoals.length === 9 && !!room.state.shoals[0]);

    const { result: fishResult } = await fishUntilCaught(room, client);
    assert.ok(
      fishResult.outcome === 'caught' || fishResult.outcome === 'pending_peek_choice',
      `oczekiwano 'caught' lub 'pending_peek_choice' (ryba i tak już złowiona), dostano: ${JSON.stringify(fishResult)}`,
    );

    client.send('MOUNT_FISH', { fishId: fishResult.fish.id, slotIndex: 1 }); // slot x3
    await room.waitForNextPatch();

    const player = room.state.players.get(client.sessionId)!;
    assert.equal(player.handFishCount, 0);
    assert.equal(player.mountedFish.length, 1);
    assert.equal(player.mountedFish[0].multiplier, 3);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('DevRoom: nieprawidłowa akcja (sprzedaż nieistniejącej ryby) zwraca ERROR, nie crashuje pokoju', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('dev_room', {});
    const client = await colyseus.connectTo(room);
    await room.waitForNextPatch();

    let errorMsg: any = null;
    client.onMessage('ERROR', (msg: any) => (errorMsg = msg));
    client.send('SELL_FISH', { fishId: 'nie-taka-ryba' });
    await room.waitForNextPatch();

    assert.ok(errorMsg, 'powinien przyjść komunikat ERROR');
    assert.match(errorMsg.message, /not in your hand/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});
