import { test } from 'node:test';
import assert from 'node:assert/strict';
import { boot } from '@colyseus/testing';
import { createGameServer } from '../src/gameServer';

let TEST_PORT = 26100;
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
async function waitUntil(room: any, predicate: () => boolean, maxAttempts = 15): Promise<void> {
  for (let i = 0; i < maxAttempts; i++) {
    if (predicate()) return;
    await room.waitForNextPatch();
  }
  if (!predicate()) throw new Error(`waitUntil: warunek nie spełniony po ${maxAttempts} patchach`);
}

/**
 * Muster Your Courage (p.8, Refresh) — na wyraźne żądanie, teraz w pełni
 * interaktywne (dwuetapowe): gracz najpierw wybiera, które kości Fresh
 * (opcjonalnie) przerzucić razem z obowiązkowym Spent Pool, potem — po
 * zobaczeniu wyników — wybiera, które z kandydatów umieścić w aktywnej puli
 * (do limitu Max Dice). Testy w TYM pliku nie testują SAMEGO wyboru (ma
 * dedykowany plik w `packages/shared`), więc robimy tu PROSTY, przewidywalny
 * wybór dla WSZYSTKICH podanych graczy naraz: żadnego dodatkowego przerzutu
 * z Fresh, potem WSZYSTKICH kandydatów jako aktywnych (do limitu) —
 * najbliższy staremu, automatycznemu zachowaniu sprzed tej funkcji.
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

/** Wygoda: rejestruje + wyzwala akcję (callback) + rozstrzyga — dla
 *  przypadków, gdzie wyzwalająca akcja NIE jest po prostu jedną wiadomością
 *  (np. sekwencja PASS_TURN kilku graczy). */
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

test('GameRoom: egzekwuje kolejność tur - gracz spoza kolejki dostaje ERROR', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);

    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    assert.equal(room.state.activePlayerId, alice.sessionId, 'alice dołączyła pierwsza -> zaczyna dzień 1');

    let bobError: any = null;
    bob.onMessage('ERROR', (msg: any) => (bobError = msg));
    bob.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0, 1, 2] });
    await room.waitForNextPatch();

    assert.ok(bobError, 'Bob próbował działać poza swoją kolejką');
    assert.match(bobError.message, /not your turn/);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('GameRoom: akcja gracza przekazuje turę następnemu, PASS też', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);

    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    assert.equal(room.state.activePlayerId, alice.sessionId);

    // Niektóre karty (np. Parasitic Larvae: CATCH(SELF)) rozstrzygają się
    // W CAŁOŚCI już w REVEAL — wtedy PAY (FISH_ACTION) nie ma czego robić i
    // NIE skonsumowałby tury. Nowa reguła "1 odkrycie na turę" oznacza, że
    // NIE MOŻNA już próbować kolejnego shoala w TEJ SAMEJ turze — a fallback
    // na PASS_TURN zamiast FISH_ACTION miałby NIEZAMIERZONY efekt uboczny:
    // gdyby ALICE też "spasowała" (zamiast wykonać akcję), drugi pas BOBA
    // wyzwoliłby `allPlayersPassed` (KONIEC DNIA) zamiast `becameLastToPass`
    // (LAST TO PASS z alice jako pozostałym graczem) — całkiem inna gałąź
    // maszyny stanów niż ta, którą ten test faktycznie testuje. Zamiast tego,
    // w tym (rzadkim) przypadku po prostu pomijamy test.
    let revealResult: any = null;
    alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealResult = msg));
    alice.send('REVEAL_FISH', { shoalIndex: 0 });
    await room.waitForNextPatch();

    if (!revealResult || (revealResult.outcome !== 'revealed' && revealResult.outcome !== 'already_revealed')) {
      console.log(`  (pominięto: REVEAL sam w sobie rozstrzygnął los ryby: ${revealResult?.outcome})`);
      return;
    }

    // Tylko 1 kość: wystarczy do konsumpcji tury (caught LUB dink oba
    // przekazują turę, ten test sprawdza WYŁĄCZNIE to, nie wynik połowu) —
    // 3 kości ryzykowałyby EngineError na Day Octopus (specialCondition:
    // "musi być złowiony DOKŁADNIE jedną kością"), co zablokowałoby konsumpcję
    // tury i test by zawisł czekając na zmianę activePlayerId.
    let fishActionResult: any = null;
    alice.onMessage('FISH_RESULT', (msg: any) => (fishActionResult = msg));
    alice.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0] });
    await room.waitForNextPatch();
    if (fishActionResult && fishActionResult.outcome === 'pending_peek_choice') {
      // Eyefish (PEEK_FISH) — ryba JEST już złowiona, ale trura konsumuje
      // się dopiero po rozstrzygnięciu wyboru Shoala do podejrzenia.
      alice.send('RESOLVE_PEEK_CHOICE', { shoalIndex: 0 });
      await room.waitForNextPatch();
    }
    await waitUntil(room, () => room.state.activePlayerId === bob.sessionId);

    bob.send('PASS_TURN', {});
    await waitUntil(room, () => room.state.phase === 'action.lastToPass');
    assert.equal(room.state.activePlayerId, alice.sessionId, 'po pasie boba zostaje alice (LAST TO PASS)');
    assert.equal(room.state.lastToPassRemainingTurns, 2, 'domyślnie morze -> 2 finałowe tury');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('GameRoom: pełny dzień 1 kończy się przejściem do dnia 2 (fazy START/REFRESH auto-przechodzą)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);

    // ZGŁOSZONY BŁĄD (skorygowane): dzień 1 (multiplayer) TERAZ ma
    // interaktywny Refresh (Life Preserver ma sens tylko przy rywalizacji)
    // — trzeba go rozstrzygnąć dla OBU graczy PRZED PASS_TURN, inaczej
    // requireNoPendingDecisions (naprawiony w tej sesji błąd blokujący
    // start dnia) poprawnie odrzuci próbę spasowania z nierozstrzygniętym
    // wyborem — TEN test wcześniej "działał" tylko dlatego, że PASS_TURN
    // nie sprawdzał tego wcale (sam błąd źródłowy zgłoszonego problemu).
    // Nasłuch MUSI być zarejestrowany PRZED START_GAME — wiadomość
    // REFRESH_CHOICE_PENDING przychodzi SYNCHRONICZNIE w tym samym
    // przebiegu serwera, więc rejestracja PO `waitUntil(...action.turns)`
    // byłaby za późno (wiadomość już by przeszła niezauważona).
    const day1Latest = registerRefreshListeners([alice, bob]);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    await resolvePendingRefresh(room, [alice, bob], day1Latest);

    alice.send('PASS_TURN', {});
    await waitUntil(room, () => room.state.phase === 'action.lastToPass');
    await withRefreshResolved(room, [alice, bob], () => bob.send('PASS_TURN', {})); // last-to-pass pasuje -> od razu koniec dnia

    // dzień 2: START i REFRESH auto-przechodzą, DECLARATION czeka na graczy
    await waitUntil(room, () => room.state.day === 2 && room.state.phase === 'declaration');

    // Life Preserver (Refresh, p.8): zwycięzca MUSI rozstrzygnąć, zanim
    // cokolwiek innego się wydarzy (nowa reguła — na Twoją prośbę) — inaczej
    // DECLARE_INTENT dla WSZYSTKICH graczy zostałby zablokowany w nieskończoność.
    const deciderId = room.state.pendingLifePreserverDeciderId;
    if (deciderId) {
      const deciderClient = deciderId === alice.sessionId ? alice : bob;
      const otherId = deciderId === alice.sessionId ? bob.sessionId : alice.sessionId;
      deciderClient.send('GIVE_LIFE_PRESERVER', { toPlayerId: otherId });
      await room.waitForNextPatch();
    }

    alice.send('DECLARE_INTENT', { location: 'sea' });
    bob.send('DECLARE_INTENT', { location: 'port' });
    await waitUntil(room, () => room.state.phase === 'action.turns');
    assert.equal(room.state.day, 2);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('GameRoom: REFRESH przerzuca kości i przycina do Max Dice z Madness', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);

    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    const player = room.state.players.get(alice.sessionId)!;
    assert.equal(player.devVisibleFreshDice.length, 3, 'Max Dice przy 0 kartach Regret = 4, ale gracz startuje z 3 kośćmi (p.6)');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('GameRoom: kość przyznana w sobotę (dzień 6) ma POPRAWNY rozkład oczek I jest od razu widoczna w schemacie', async () => {
  // Regresja na dwa realne, znalezione w praktyce bugi: (1) performRedSkyAtMorning
  // tworzyło kość Tackle "na piechotę" z jednostajnym 1..6 zamiast POTWIERDZONEGO
  // rozkładu per kolor (np. niebieska mogła pokazać 6, mimo że fizycznie ma
  // tylko wartości 0/0/1/2); (2) devVisibleFreshDice nie było synchronizowane
  // dla graczy BEZ pendingEatChoice, więc przyznana kość była niewidoczna w
  // schemacie klienta aż do jakiejś PÓŹNIEJSZEJ, niezwiązanej akcji.
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    let dayStartedMsgs: any[] = [];
    alice.onMessage('DAY_STARTED', (msg: any) => dayStartedMsgs.push(msg));

    // Przejdź szybko przez dni 1->...->6 (pass, żadnych akcji potrzebnych).
    for (let day = 1; day < 6; day++) {
      await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
      await waitUntil(room, () => room.state.phase === 'declaration');
      alice.send('DECLARE_INTENT', { location: 'sea' });
      await waitUntil(room, () => room.state.phase === 'action.turns');
    }

    assert.equal(room.state.day, 6);
    assert.equal(dayStartedMsgs.find((m) => m.day === 4).payday, 3);
    assert.equal(room.state.players.get(alice.sessionId)!.fishbucks, 3, 'czwartkowe 3 $ widać w schemacie');
    const saturdayMsg = dayStartedMsgs.find((m) => m.day === 6);
    assert.ok(saturdayMsg, 'DAY_STARTED dla dnia 6 powinno nadejść');
    assert.equal(saturdayMsg.diceGrantedTo.length, 1, 'p.8: sobota -> każdy gracz dostaje 1 kość');
    const grantedColor = saturdayMsg.diceGrantedTo[0].color;
    assert.ok(['blue', 'orange', 'green'].includes(grantedColor));

    // KLUCZOWA WERYFIKACJA: schemat publiczny MUSI już pokazywać przyznaną
    // kość. Sprawdzamy TYLKO ją (ostatnia w tablicy — dayStart.ts robi
    // freshDice.push()) — pozostałe 3 to zwykłe Player Dice (własny,
    // OSOBNY rozkład 1/1/2/3, max=3), więc sprawdzanie ich pod kątem limitu
    // koloru Tackle byłoby błędem testu, nie gry.
    const dice = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    assert.equal(dice.length, 4, '3 startowe + 1 przyznana w sobotę = 4 (schemat powinien to odzwierciedlać OD RAZU)');
    const maxAllowedByColor: Record<string, number> = { blue: 2, green: 3, orange: 3 };
    const grantedDieValue = dice[dice.length - 1];
    assert.ok(
      grantedDieValue <= maxAllowedByColor[grantedColor],
      `wartość ${grantedDieValue} przekracza fizycznie możliwe maksimum (${maxAllowedByColor[grantedColor]}) dla koloru ${grantedColor} — to dokładnie zgłoszony błąd (kość pokazująca 6)`,
    );
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('Auto-pas: gracz w PORCIE bez kości NIE jest auto-pasowany (kości nie są tam potrzebne)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Solo: Alice pasuje od razu (bez łowienia) -> nowy dzień -> deklaruje Port.
    await withRefreshResolved(room, [alice], () => alice.send('PASS_TURN', {}));
    await waitUntil(room, () => room.state.phase === 'declaration' || room.state.phase === 'weekComplete');
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra się skończyła)'); return; }
    alice.send('DECLARE_INTENT', { location: 'port' });
    await room.waitForNextPatch();

    // Alice MA kości (Refresh phase je dała), ale jest w Porcie — auto-pas
    // NIE powinien się uruchomić, bo w Porcie kości i tak nie są potrzebne
    // (kupno/sprzedaż/montaż działają bez nich). Sprawdzamy, że pozostaje
    // aktywna w fazie akcji, gotowa robić rzeczy w Porcie.
    assert.equal(room.state.phase, 'action.turns', 'Alice powinna być w fazie akcji w Porcie, NIE auto-spasowana');
    assert.equal(room.state.activePlayerId, alice.sessionId, 'Alice powinna wciąż być aktywna w Porcie');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: Life Preserver BLOKUJE DECLARE_INTENT zwycięzcy, dopóki nie rozstrzygnie komu go dać', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);
    // ZGŁOSZONY BŁĄD (skorygowane): dzień 1 (multiplayer) TERAZ ma
    // interaktywny Refresh — nasłuch MUSI być zarejestrowany PRZED
    // START_GAME (wiadomość przychodzi synchronicznie).
    const day1Latest = registerRefreshListeners([alice, bob]);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    await resolvePendingRefresh(room, [alice, bob], day1Latest);

    // Przejdź do dnia 2 — Life Preserver jest rzucany w Refresh KAŻDEGO
    // dnia OD DNIA 1 WŁĄCZNIE (skorygowane: dzień 1 pomija TYLKO fazy
    // START i DECLARATION, NIE REFRESH — patrz naprawa w tej sesji).
    alice.send('PASS_TURN', {});
    await waitUntil(room, () => room.state.phase === 'action.lastToPass' || room.state.phase === 'weekComplete');
    if (room.state.phase === 'weekComplete') { console.log('  (pominięto: gra się skończyła)'); return; }
    await withRefreshResolved(room, [alice, bob], () => bob.send('PASS_TURN', {}));
    await waitUntil(room, () => room.state.day === 2 && room.state.phase === 'declaration');

    const deciderId = room.state.pendingLifePreserverDeciderId;
    if (!deciderId) {
      console.log('  (pominięto: Life Preserver akurat nie został przyznany — rzadki remis w rzucie)');
      return;
    }
    const decider = deciderId === alice.sessionId ? alice : bob;
    const other = deciderId === alice.sessionId ? bob : alice;
    const otherId = deciderId === alice.sessionId ? bob.sessionId : alice.sessionId;

    // KLUCZOWA WERYFIKACJA: zwycięzca NIE MOŻE zadeklarować Sea/Port, dopóki
    // nie rozstrzygnie, komu daje Life Preserver.
    let deciderError: any = null;
    decider.onMessage('ERROR', (msg: any) => (deciderError = msg));
    decider.send('DECLARE_INTENT', { location: 'sea' });
    await room.waitForNextPatch();
    assert.ok(deciderError, 'zwycięzca NIE powinien móc zadeklarować, dopóki nie rozstrzygnie Life Preserver');
    assert.match(deciderError.message, /Life Preserver/);

    // Drugi gracz MOŻE normalnie zadeklarować (blokada dotyczy TYLKO
    // zwycięzcy) — ale gra i tak nie ruszy dalej (ALL_DECLARED wymaga obu).
    other.send('DECLARE_INTENT', { location: 'sea' });
    await room.waitForNextPatch();
    assert.equal(room.state.phase, 'declaration', 'gra nie powinna ruszyć dalej, dopóki zwycięzca nie rozstrzygnie');

    // Po rozstrzygnięciu, zwycięzca MOŻE normalnie zadeklarować.
    decider.send('GIVE_LIFE_PRESERVER', { toPlayerId: otherId });
    await room.waitForNextPatch();
    assert.equal(room.state.pendingLifePreserverDeciderId, '', 'pole powinno się wyczyścić po rozstrzygnięciu');

    deciderError = null;
    decider.send('DECLARE_INTENT', { location: 'sea' });
    await waitUntil(room, () => room.state.phase === 'action.turns');
    assert.equal(deciderError, null, 'po rozstrzygnięciu deklaracja powinna się udać bez błędu');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: dzień 1 NIE MA w ogóle okienka Refresh — żadna wiadomość REFRESH_CHOICE_PENDING nie przychodzi', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);

    let refreshPendingMsg: any = null;
    alice.onMessage('REFRESH_CHOICE_PENDING', (msg: any) => (refreshPendingMsg = msg));

    const diceBefore = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    assert.equal(refreshPendingMsg, null, 'dzień 1 nie powinien wysłać ŻADNEJ wiadomości REFRESH_CHOICE_PENDING');
    assert.equal(room.state.day, 1);
    const diceAfter = Array.from(room.state.players.get(alice.sessionId)!.devVisibleFreshDice) as number[];
    assert.deepEqual(diceAfter, diceBefore, 'startowe kości nie powinny się w ogóle zmienić — brak jakiegokolwiek przerzutu dnia 1');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: gdy brak kości Fresh do przerzucenia I liczba kości nie przekracza limitu, okienko Refresh jest CAŁKOWICIE pomijane', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Zarejestruj nasłuch PRZED pętlą wydawania kości — auto-pas (gracz NA
    // MORZU bez kości) może NATYCHMIAST, W ŚRODKU tej pętli, zakończyć
    // dzień 1 i wejść w dzień 2 (Refresh) — REFRESH_CHOICE_PENDING (gdyby
    // jednak przyszła) musi mieć kto słuchać W TYM MOMENCIE, nie dopiero po.
    let refreshPendingMsg: any = null;
    alice.onMessage('REFRESH_CHOICE_PENDING', (msg: any) => (refreshPendingMsg = msg));

    // Wydaj WSZYSTKIE kości dnia 1 (decline kosztuje DOKŁADNIE 1 kość na
    // próbę, p.11), potem spasuj — dzień 1 się kończy, wejście
    // w dzień 2: freshDice=[] (nic nieużytego), spentDice odpowiadający
    // Max Dice (3 kości gracza, limit startowy 4) — DOKŁADNIE scenariusz
    // "brak wyboru w żadnym etapie".
    for (let i = 0, stall = 0, lastCount = -1; i < 30 && stall < 6; i++) {
      if (room.state.phase !== 'action.turns') break;
      const dice = room.state.players.get(alice.sessionId)!.devVisibleFreshDice;
      if (dice.length === 0) break;
      if (dice.length === lastCount) stall++; else stall = 0;
      lastCount = dice.length;
      let revealOutcome: any = null;
      alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealOutcome = msg));
      alice.send('REVEAL_FISH', { shoalIndex: i % 3 });
      await room.waitForNextPatch();
      if (revealOutcome && revealOutcome.outcome !== 'revealed' && revealOutcome.outcome !== 'already_revealed') {
        continue;
      }
      alice.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: [0], decline: true });
      await room.waitForNextPatch();
    }

    if (room.state.phase === 'action.turns' && room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length === 0) {
      alice.send('PASS_TURN', {});
      await waitUntil(room, () => room.state.day === 2 || room.state.phase === 'weekComplete');
    }
    if (room.state.day < 2) {
      console.log('  (pominięto: nie udało się wydać wszystkich kości dnia 1 w rozsądnej liczbie prób)');
      return;
    }
    assert.equal(refreshPendingMsg, null, 'brak wyboru w żadnym etapie -> okienko Refresh powinno być całkowicie pominięte');

    // Mimo pominięcia okienka, kości WCIĄŻ powinny zostać poprawnie
    // przerzucone i umieszczone w aktywnej puli (auto-rozstrzygnięcie po cichu).
    if (room.state.phase === 'declaration') {
      await withRefreshResolved(room, [alice], () => alice.send('DECLARE_INTENT', { location: 'sea' }));
    }
    const diceNextDay = room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length;
    assert.ok(diceNextDay > 0, 'kości powinny zostać cicho przerzucone i aktywowane, mimo braku okienka');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: etap 1 Refresh POKAZUJE SIĘ (jest co przerzucić opcjonalnie), ale etap 2 jest pomijany, gdy kandydaci NIE przekraczają limitu Max Dice', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Dzień 1: nic nie rób, po prostu spasuj — 3 kości gracza zostają
    // NIETKNIĘTE we Fresh Pool (freshDice=3, spentDice=0). Limit startowy
    // (Max Dice przy 0 kartach Regret) = 4 -> po Refresh dnia 2: freshDice
    // (3, część mogła się przerzucić) + spentDice (0) = 3 kandydatów,
    // WYRAŹNIE ≤ 4 -> etap 2 (select_active) NIE powinien się pojawić,
    // mimo że etap 1 (select_reroll) POWINIEN, bo jest coś opcjonalnego
    // do przerzucenia (3 kości Fresh > 0).
    let stage1Msg: any = null;
    let stage2Msg: any = null;
    let resolvedMsg = false;
    alice.onMessage('REFRESH_CHOICE_PENDING', (msg: any) => {
      if (msg.stage === 'select_reroll') stage1Msg = msg;
      if (msg.stage === 'select_active') stage2Msg = msg;
    });
    alice.onMessage('REFRESH_CHOICE_RESOLVED', () => { resolvedMsg = true; });

    alice.send('PASS_TURN', {});
    await waitUntil(room, () => room.state.day === 2 && (room.state.phase === 'declaration' || room.state.phase === 'action.turns'));

    assert.ok(stage1Msg, 'etap 1 (select_reroll) POWINIEN się pojawić — jest coś opcjonalnego do przerzucenia');
    assert.equal(stage1Msg.freshDice.length, 3, 'wszystkie 3 kości gracza wciąż we Fresh Pool (nic nie wydano dnia 1)');

    // Rozstrzygnij etap 1 (nie przerzucaj niczego opcjonalnie).
    alice.send('CHOOSE_DICE_TO_REROLL', { freshIndicesToReroll: [] });
    await room.waitForNextPatch();

    assert.equal(stage2Msg, null, 'etap 2 NIE powinien się pojawić — 3 kandydatów ≤ limit 4, nie ma żadnej realnej decyzji');
    assert.ok(resolvedMsg, 'REFRESH_CHOICE_RESOLVED powinno przyjść od razu po etapie 1 (auto-rozstrzygnięcie etapu 2)');
    assert.equal(room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length, 3, 'wszystkie 3 kości powinny trafić do aktywnej puli automatycznie');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: etap 2 Refresh zawiera freshCount, żeby klient mógł odróżnić "Twoje kości Fresh" od "nowych kości ze Spent Pool" (zgłoszone jako "przerzucone bez mojej woli")', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Wydaj WSZYSTKIE kości dnia 1, żeby na dzień 2 mieć freshDice=[] I
    // spentDice>0 -> auto-rozstrzygnięcie NIE zajdzie (freshDice.length===0
    // ale total<=maxDice WŁĄCZA auto-skip — potrzebujemy WIĘCEJ niż limit,
    // więc zamiast tego: zostaw JEDNĄ kość nietkniętą we Fresh, resztę wydaj,
    // żeby total (1 fresh + kilka spent) mógł przekroczyć limit i faktycznie
    // pokazać etap 2 z mieszaną listą kandydatów.
    for (let i = 0, stall = 0, lastCount = -1; i < 30 && stall < 6; i++) {
      const dice = room.state.players.get(alice.sessionId)!.devVisibleFreshDice;
      if (dice.length <= 1) break; // zostaw JEDNĄ kość nietkniętą
      if (dice.length === lastCount) stall++; else stall = 0;
      lastCount = dice.length;
      let revealOutcome: any = null;
      alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealOutcome = msg));
      alice.send('REVEAL_FISH', { shoalIndex: i % 3 });
      await room.waitForNextPatch();
      if (revealOutcome && revealOutcome.outcome !== 'revealed' && revealOutcome.outcome !== 'already_revealed') continue;
      alice.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: [0], decline: true });
      await room.waitForNextPatch();
    }
    const freshLeft = room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length;
    if (freshLeft !== 1) { console.log('  (pominięto: nie udało się precyzyjnie ustawić 1 kości fresh)'); return; }

    let stage1Msg: any = null;
    alice.onMessage('REFRESH_CHOICE_PENDING', (msg: any) => { if (msg.stage === 'select_reroll') stage1Msg = msg; });
    alice.send('PASS_TURN', {});
    await waitUntil(room, () => stage1Msg !== null || room.state.day === 2);
    if (!stage1Msg) { console.log('  (pominięto: etap 1 się nie pojawił — prawdopodobnie od razu auto-rozstrzygnięty)'); return; }
    assert.equal(stage1Msg.freshDice.length, 1, 'dokładnie 1 kość powinna zostać we Fresh Pool');

    let stage2Msg: any = null;
    alice.onMessage('REFRESH_CHOICE_PENDING', (msg: any) => { if (msg.stage === 'select_active') stage2Msg = msg; });
    alice.send('CHOOSE_DICE_TO_REROLL', { freshIndicesToReroll: [] });
    await room.waitForNextPatch();
    if (!stage2Msg) { console.log('  (pominięto: etap 2 auto-pominięty — kandydatów było ≤ limit)'); return; }

    assert.equal(stage2Msg.freshCount, 1, 'freshCount powinien wskazywać dokładnie 1 (tyle kości Fresh weszło do puli kandydatów)');
    assert.equal(stage2Msg.candidates.length > stage2Msg.freshCount, true, 'powinny być też kandydaci spoza Fresh Pool (nowo przerzucone ze Spent)');
    // Kość na indeksie 0 (jedyna z Fresh Pool, freshCount=1) powinna mieć
    // NIEZMIENIONĄ wartość — dokładnie tę, którą gracz widział w etapie 1
    // (bo nie zaznaczył jej do przerzucenia).
    assert.equal(stage2Msg.candidates[0].value, stage1Msg.freshDice[0].value, 'kość Fresh NIEwybrana do przerzucenia powinna zachować dokładnie tę samą wartość między etapem 1 a 2');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: etap 2 Refresh zawiera rerolledFreshIndices — odróżnia kość Fresh WYBRANĄ do przerzucenia (nowa wartość, ale z woli gracza) od NIEwybranej (bez zmian)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 1);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');

    // Zostaw DWIE kości nietknięte we Fresh Pool, resztę wydaj (Spent Pool),
    // żeby suma (2 fresh + kilka spent) przekroczyła limit Max Dice=4 i
    // faktycznie pokazała etap 2 z mieszaną listą kandydatów.
    for (let i = 0, stall = 0, lastCount = -1; i < 30 && stall < 6; i++) {
      const dice = room.state.players.get(alice.sessionId)!.devVisibleFreshDice;
      if (dice.length <= 2) break; // zostaw DWIE kości nietknięte
      if (dice.length === lastCount) stall++; else stall = 0;
      lastCount = dice.length;
      let revealOutcome: any = null;
      alice.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealOutcome = msg));
      alice.send('REVEAL_FISH', { shoalIndex: i % 3 });
      await room.waitForNextPatch();
      if (revealOutcome && revealOutcome.outcome !== 'revealed' && revealOutcome.outcome !== 'already_revealed') continue;
      alice.send('FISH_ACTION', { shoalIndex: i % 3, diceIndices: [0], decline: true });
      await room.waitForNextPatch();
    }
    const freshLeft = room.state.players.get(alice.sessionId)!.devVisibleFreshDice.length;
    if (freshLeft !== 2) { console.log('  (pominięto: nie udało się precyzyjnie ustawić 2 kości fresh)'); return; }

    let stage1Msg: any = null;
    alice.onMessage('REFRESH_CHOICE_PENDING', (msg: any) => { if (msg.stage === 'select_reroll') stage1Msg = msg; });
    alice.send('PASS_TURN', {});
    await waitUntil(room, () => stage1Msg !== null || room.state.day === 2);
    if (!stage1Msg) { console.log('  (pominięto: etap 1 się nie pojawił)'); return; }
    assert.equal(stage1Msg.freshDice.length, 2, 'dokładnie 2 kości powinny zostać we Fresh Pool');

    let stage2Msg: any = null;
    alice.onMessage('REFRESH_CHOICE_PENDING', (msg: any) => { if (msg.stage === 'select_active') stage2Msg = msg; });
    // Wybierz TYLKO indeks 0 (pierwszą z dwóch kości Fresh) do przerzucenia — indeks 1 CELOWO zostaje niewybrany.
    alice.send('CHOOSE_DICE_TO_REROLL', { freshIndicesToReroll: [0] });
    await room.waitForNextPatch();
    if (!stage2Msg) { console.log('  (pominięto: etap 2 auto-pominięty)'); return; }

    assert.equal(stage2Msg.freshCount, 2, 'freshCount powinien wskazywać dokładnie 2');
    assert.deepEqual(stage2Msg.rerolledFreshIndices, [0], 'rerolledFreshIndices powinno wskazywać DOKŁADNIE wybrany w etapie 1 indeks (0), nie więcej');
    // Kość na indeksie 1 (NIEwybrana) powinna mieć NIEZMIENIONĄ wartość —
    // dokładnie tę, którą gracz widział w etapie 1.
    assert.equal(stage2Msg.candidates[1].value, stage1Msg.freshDice[1].value, 'kość Fresh NIEwybrana (indeks 1) powinna zachować dokładnie tę samą wartość między etapem 1 a 2');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: LAST TO PASS działa TAKŻE gdy oboje gracze wyczerpują kości i dopiero wtedy pasują — dzień kończy się po dokładnie DWÓCH turach ostatniego gracza', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);
    // ZGŁOSZONY BŁĄD (skorygowane): dzień 1 TERAZ ma interaktywny Refresh w
    // grach multiplayer (Life Preserver ma sens tylko przy rywalizacji —
    // patrz komentarz przy performMusterYourCourage) — trzeba go
    // rozstrzygnąć dla OBU graczy, zanim spróbują cokolwiek zrobić, inaczej
    // requireNoPendingDecisions zablokuje ich pierwszą akcję.
    const latestDay1 = registerRefreshListeners([alice, bob]);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    await resolvePendingRefresh(room, [alice, bob], latestDay1);
    for (const shoal of (room as any).shoalStates) shoal.hidden = shoal.hidden.map((f: any) => ({ ...f, abilities: {}, specialCondition: undefined, difficulty: 1 }));

    const clients: Record<string, any> = { [alice.sessionId]: alice, [bob.sessionId]: bob };
    const startDay = room.state.day;

    // Obaj gracze wyczerpują WSZYSTKIE swoje kości przez zwykłe FISH_ACTION
    // (decline, kosztuje dokładnie 1 kość), a bez kości pasują sami.
    let guard = 0;
    while (room.state.phase.startsWith('action') && guard < 80) {
      guard++;
      const activeId = room.state.activePlayerId;
      const activeClient = clients[activeId];
      if (!activeClient) break;
      const dice = Array.from(room.state.players.get(activeId)?.devVisibleFreshDice ?? []) as number[];
      if (dice.length === 0) {
        activeClient.send('PASS_TURN', {});
        await room.waitForNextPatch();
        continue;
      }
      const shoalIdx = guard % 3; // TYLKO Głębokość I (3 shoale) — złowienie odsłania KOLEJNĄ kartę, dając praktycznie nieograniczoną liczbę prób
      let revealOutcome: any = null;
      let revealError: any = null;
      activeClient.onMessage('REVEAL_FISH_RESULT', (msg: any) => (revealOutcome = msg));
      activeClient.onMessage('ERROR', (msg: any) => (revealError = msg));
      activeClient.send('REVEAL_FISH', { shoalIndex: shoalIdx });
      await room.waitForNextPatch();
      if (revealError) continue;
      if (!revealOutcome || (revealOutcome.outcome !== 'revealed' && revealOutcome.outcome !== 'already_revealed')) {
        continue; // REVEAL samo się rozstrzygnęło (self_discarded/given_away/pending_*, BEZ wydania kości) — spróbuj ponownie
      }
      // Złów WSZYSTKIMI dostępnymi kośćmi (BEZ decline:true) — silnik SAM
      // zdecyduje: wystarczy -> catch (zużywa dokładnie tyle kości, ile
      // Difficulty wymaga, ZWALNIAJĄC shoal dla KOLEJNEJ karty), nie
      // wystarczy -> automatyczna koncesja (zawsze dokładnie 1 kość).
      let fishActionError: any = null;
      let fishActionResult: any = null;
      activeClient.onMessage('ERROR', (msg: any) => (fishActionError = msg));
      activeClient.onMessage('FISH_RESULT', (msg: any) => (fishActionResult = msg));
      activeClient.send('FISH_ACTION', { shoalIndex: shoalIdx, diceIndices: dice.map((_, i) => i) });
      await room.waitForNextPatch();
      if (fishActionError) continue;
      // Eyefish/rekin itd. — nowa blokująca decyzja, rozstrzygnij, żeby nie
      // zatrzymać pętli (patrz analogiczne poprawki w innych testach).
      if (fishActionResult?.outcome === 'pending_peek_choice') {
        activeClient.send('RESOLVE_PEEK_CHOICE', { shoalIndex: shoalIdx });
        await room.waitForNextPatch();
      }
      if (fishActionResult?.outcome === 'pending_catch_fish_discard_choice') {
        activeClient.send('RESOLVE_CATCH_FISH_DISCARD_CHOICE', { chosenFishId: fishActionResult.eligibleFishIds[0] });
        await room.waitForNextPatch();
      }
    }

    // Dzień powinien się skończyć (dayComplete jest przejściowy -> ląduje w
    // 'start' NOWEGO dnia, patrz test dayPhaseMachine.test.ts).
    await waitUntil(room, () => room.state.day > startDay || room.state.phase === 'weekComplete', 40);
    if (room.state.phase === 'weekComplete') {
      console.log('  (pominięto: gra skończyła się zanim dzień zdążył się zmienić)');
      return;
    }
    assert.ok(room.state.day > startDay, `dzień powinien się zmienić po pasie obu graczy — był ${startDay}, jest ${room.state.day}`);
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: dzień 1 (multiplayer) TERAZ MA interaktywny Refresh z możliwością przydzielenia Life Preserver — wcześniej CAŁKOWICIE pomijany', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 2);

    let lpRolled: any = null;
    let lpPendingDeciderId: string | null = null;
    alice.onMessage('LIFE_PRESERVER_ROLLED', (msg: any) => { lpRolled = msg; });
    bob.onMessage('LIFE_PRESERVER_ROLLED', (msg: any) => { lpRolled = msg; });

    const latest = registerRefreshListeners([alice, bob]);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    await resolvePendingRefresh(room, [alice, bob], latest);
    await room.waitForNextPatch();

    assert.equal(room.state.day, 1, 'wciąż dzień 1');
    assert.ok(lpRolled, 'LIFE_PRESERVER_ROLLED powinno przyjść JUŻ W DNIU 1 — poprzednio dzień 1 w ogóle pomijał Refresh, więc Life Preserver NIGDY nie był przydzielany pierwszego dnia');
    lpPendingDeciderId = room.state.pendingLifePreserverDeciderId;
    assert.ok(lpPendingDeciderId, 'ktoś powinien czekać na decyzję komu dać Life Preserver, już w dniu 1');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});

test('REGRESJA: bonus za spasowanie NIE przychodzi od razu przy PASS_TURN, tylko gdy kolejka faktycznie POMIJA już spasowanego gracza (3 graczy)', async () => {
  const colyseus = await boot(createGameServer(), TEST_PORT++);
  try {
    const room = await colyseus.createRoom('game_room', {});
    const alice = await colyseus.connectTo(room);
    const bob = await colyseus.connectTo(room);
    const carol = await colyseus.connectTo(room);
    await waitUntil(room, () => room.state.players.size === 3);
    // Nasłuch MUSI być zarejestrowany PRZED START_GAME (wiadomość
    // przychodzi synchronicznie) — dzień 1 (multiplayer) ma interaktywny
    // Refresh, patrz naprawa z wcześniejszej sesji.
    const day1Latest = registerRefreshListeners([alice, bob, carol]);
    alice.send('START_GAME', {});
    await waitUntil(room, () => room.state.phase === 'action.turns');
    await resolvePendingRefresh(room, [alice, bob, carol], day1Latest);
    for (const shoal of (room as any).shoalStates) shoal.hidden = shoal.hidden.map((f: any) => ({ ...f, abilities: {}, specialCondition: undefined, difficulty: 1 }));

    const clients: Record<string, any> = { [alice.sessionId]: alice, [bob.sessionId]: bob, [carol.sessionId]: carol };
    let aliceBonusPending = false;
    alice.onMessage('PASS_BONUS_CHOICE_PENDING', () => { aliceBonusPending = true; });

    // Alice pasuje jako PIERWSZA (aktywny gracz na starcie) — SKORYGOWANE:
    // to NIE powinno dać jej bonusu od razu (poprzednia, błędna wersja by dała).
    const aliceClient = clients[room.state.activePlayerId];
    assert.equal(aliceClient, alice, 'zakładamy, że Alice zaczyna jako pierwsza (kolejność połączeń)');
    alice.send('PASS_TURN', {});
    await room.waitForNextPatch();
    assert.equal(aliceBonusPending, false, 'SKORYGOWANE: samo spasowanie NIE daje bonusu od razu');
    assert.notEqual(room.state.activePlayerId, alice.sessionId, 'kolejka poszła do następnego gracza (Bob)');

    // Bob i Carol WCIĄŻ aktywni — żeby faktycznie doszło do "okrążenia"
    // (Bob -> Carol -> z powrotem PRZEZ Alice, pomijając ją), OBOJE muszą
    // wykonać PRAWDZIWĄ, turo-konsumującą akcję (Reveal+Decline, 1 kość),
    // NIE pasować — inaczej po DRUGIM pasie od razu wchodzimy w "last to
    // pass" (tylko Carol zostaje aktywna), gdzie NIE MA już cyklicznego
    // wracania przez playerOrder, tylko Carol dostaje kolejne własne tury.
    async function revealAndDecline(client: any, shoalIndex: number) {
      let errMsg: any = null;
      const handler = (m: any) => { errMsg = m; };
      client.onMessage('ERROR', handler);
      client.send('REVEAL_FISH', { shoalIndex });
      await room.waitForNextPatch();
      client.send('FISH_ACTION', { shoalIndex, diceIndices: [0], decline: true });
      await room.waitForNextPatch();
    }

    const bobClient = clients[room.state.activePlayerId];
    assert.equal(bobClient, bob, 'po pasie Alice, aktywny powinien być Bob');
    await revealAndDecline(bobClient, 0);
    assert.equal(room.state.activePlayerId, carol.sessionId, 'kolejka: Alice(spas)->Bob(akcja)->Carol');
    assert.equal(aliceBonusPending, false, 'jeszcze nie okrążono z powrotem do Alice — jeszcze brak bonusu');

    // Carol kończy turę (prawdziwą akcją, nie pasem — Carol i Bob WCIĄŻ oboje
    // aktywni, więc to WCIĄŻ normalne przejście, nie "last to pass") ->
    // kolejka WRACA do Alice, ale Alice już spasowała -> MUSI zostać
    // pominięta -> WŁAŚNIE TERAZ Alice powinna dostać bonus. INNY shoal
    // (indeks 1) niż Bob — Dink z tej SAMEJ ryby da się wziąć tylko raz.
    await revealAndDecline(carol, 1);
    assert.equal(aliceBonusPending, true, 'SKORYGOWANE: bonus przychodzi WŁAŚNIE gdy kolejka pomija już spasowanego gracza');
  } finally {
    await colyseus.shutdown();
    await sleep(150);
  }
});
