import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createActor } from 'xstate';
import { dayPhaseMachine } from '../dayPhaseMachine';

test('dzień 1: od razu w REFRESH, pomija START i DECLARATION (p.8)', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['a', 'b'] } }).start();
  assert.equal(actor.getSnapshot().value, 'refresh');

  actor.send({ type: 'REFRESH_PHASE_DONE' });
  assert.deepEqual(actor.getSnapshot().value, { action: 'turns' });
  assert.equal(actor.getSnapshot().context.activePlayerId, 'a', 'pierwszy gracz w playerOrder zaczyna dzień 1');
});

test('pełna kolejka tur: a działa, b działa, wraca do a', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['a', 'b'] } }).start();
  actor.send({ type: 'REFRESH_PHASE_DONE' });

  actor.send({ type: 'PLAYER_ACTED', playerId: 'a' });
  assert.equal(actor.getSnapshot().context.activePlayerId, 'b');

  actor.send({ type: 'PLAYER_ACTED', playerId: 'b' });
  assert.equal(actor.getSnapshot().context.activePlayerId, 'a');
});

test('LAST TO PASS: gdy jeden gracz pasuje, drugi dostaje limit tur wg lokalizacji (p.9)', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['a', 'b'] } }).start();
  actor.send({ type: 'REFRESH_PHASE_DONE' });

  actor.send({ type: 'PLAYER_PASSED', playerId: 'a' });

  const snap = actor.getSnapshot();
  assert.deepEqual(snap.value, { action: 'lastToPass' });
  assert.equal(snap.context.lastToPass?.playerId, 'b');
  // dzień 1: declaredLocation domyślnie 'sea' dla wszystkich (patrz initial context) -> 2 tury
  assert.equal(snap.context.lastToPass?.remainingTurns, 2);
});

test('LAST TO PASS w Porcie: 4 finałowe tury zamiast 2 (test przez dzień 2, gdzie DECLARATION realnie działa)', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['a', 'b'] } }).start();
  actor.send({ type: 'REFRESH_PHASE_DONE' }); // dzień 1 -> action.turns
  actor.send({ type: 'PLAYER_PASSED', playerId: 'a' }); // a pasuje od razu
  actor.send({ type: 'PLAYER_ACTED', playerId: 'b' }); // b bierze 1 z 2 finałowych tur
  actor.send({ type: 'PLAYER_ACTED', playerId: 'b' }); // b bierze 2 z 2 -> dzień się kończy

  let snap = actor.getSnapshot();
  assert.equal(snap.context.day, 2, 'dzień powinien się zwiększyć po zakończeniu dnia 1');
  assert.equal(snap.value, 'start');

  actor.send({ type: 'START_PHASE_DONE' });
  actor.send({ type: 'REFRESH_PHASE_DONE' });
  assert.equal(actor.getSnapshot().value, 'declaration', 'dzień 2 przechodzi przez DECLARATION (nie jest pierwszym dniem)');

  actor.send({ type: 'DECLARE_INTENT', playerId: 'a', location: 'port' });
  actor.send({ type: 'DECLARE_INTENT', playerId: 'b', location: 'sea' });
  actor.send({ type: 'ALL_DECLARED' });

  actor.send({ type: 'PLAYER_PASSED', playerId: 'b' }); // b pasuje, zostaje a (w porcie)
  snap = actor.getSnapshot();
  assert.equal(snap.context.lastToPass?.playerId, 'a');
  assert.equal(snap.context.lastToPass?.remainingTurns, 4, 'a zadeklarował Port -> 4 finałowe tury');
});

test('rotacja first player: po każdym dniu przechodzi do następnego gracza (p.8: Red Sky at Morning)', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['a', 'b', 'c'] } }).start();
  assert.equal(actor.getSnapshot().context.firstPlayerIndex, 0);

  actor.send({ type: 'REFRESH_PHASE_DONE' });
  actor.send({ type: 'PLAYER_PASSED', playerId: 'a' });
  actor.send({ type: 'PLAYER_PASSED', playerId: 'b' }); // teraz LAST TO PASS, c aktywny
  actor.send({ type: 'PLAYER_ACTED', playerId: 'c' });
  actor.send({ type: 'PLAYER_ACTED', playerId: 'c' }); // 2/2 tury na morzu -> koniec dnia

  assert.equal(actor.getSnapshot().context.firstPlayerIndex, 1, 'first player powinien przejść z a (0) na b (1)');
});

test('BUGFIX: gra z JEDNYM graczem — PASS_TURN kończy dzień, nie zawiesza kolejki (activePlayerId=null na zawsze)', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['solo'] } }).start();
  actor.send({ type: 'REFRESH_PHASE_DONE' });
  assert.equal(actor.getSnapshot().context.activePlayerId, 'solo');

  actor.send({ type: 'PLAYER_PASSED', playerId: 'solo' });

  const snap = actor.getSnapshot();
  assert.equal(snap.context.day, 2, 'dzień powinien się zakończyć od razu po jedynym pasie');
  assert.equal(snap.value, 'start');
});

test('koniec tygodnia: po dniu 6 maszyna kończy w stanie final "weekComplete"', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['a', 'b'] } }).start();
  actor.send({ type: 'REFRESH_PHASE_DONE' });

  // Symulujemy 6 dni: każdy dzień a i b po kolei pasują (najprostsza ścieżka do końca dnia)
  for (let day = 1; day <= 6; day++) {
    actor.send({ type: 'PLAYER_PASSED', playerId: 'a' });
    // po a: LAST TO PASS, b ma 2 tury (morze domyślnie/deklarowane)
    actor.send({ type: 'PLAYER_ACTED', playerId: 'b' });
    actor.send({ type: 'PLAYER_ACTED', playerId: 'b' });

    if (day < 6) {
      assert.equal(actor.getSnapshot().value, 'start', `po dniu ${day} powinniśmy być w 'start'`);
      actor.send({ type: 'START_PHASE_DONE' });
      actor.send({ type: 'REFRESH_PHASE_DONE' });
      if (actor.getSnapshot().value === 'declaration') {
        actor.send({ type: 'ALL_DECLARED' });
      }
    }
  }

  assert.equal(actor.getSnapshot().value, 'weekComplete');
  assert.equal(actor.getSnapshot().status, 'done');
});

test('REGRESJA: LAST TO PASS na morzu — dokładnie DWIE tury pozostałego gracza, potem dzień się kończy (nie mniej, nie więcej)', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['a', 'b'] } }).start();
  actor.send({ type: 'REFRESH_PHASE_DONE' });

  // 'a' pasuje jako pierwszy -> 'b' zostaje "last to pass", dostaje limit 2 tur (morze, p.9).
  actor.send({ type: 'PLAYER_PASSED', playerId: 'a' });
  assert.deepEqual(actor.getSnapshot().value, { action: 'lastToPass' });
  assert.equal(actor.getSnapshot().context.lastToPass?.remainingTurns, 2);

  // Pierwsza (z DWÓCH) tura 'b' -> licznik spada do 1, dzień WCIĄŻ trwa.
  actor.send({ type: 'PLAYER_ACTED', playerId: 'b' });
  assert.deepEqual(actor.getSnapshot().value, { action: 'lastToPass' }, 'po PIERWSZEJ turze dzień jeszcze NIE powinien się skończyć');
  assert.equal(actor.getSnapshot().context.lastToPass?.remainingTurns, 1);
  assert.equal(actor.getSnapshot().context.day, 1, 'dzień WCIĄŻ 1 — jeszcze się nie skończył');

  // Druga (OSTATNIA dozwolona) tura 'b' -> dzień się kończy (stan 'dayComplete'
  // jest PRZEJŚCIOWY — natychmiast, w tym samym evencie, ląduje w 'start'
  // NOWEGO dnia, patrz `always` w dayPhaseMachine.ts).
  actor.send({ type: 'PLAYER_ACTED', playerId: 'b' });
  assert.equal(actor.getSnapshot().value, 'start', 'po DRUGIEJ turze dzień POWINIEN się skończyć — dokładnie 2 tury na morzu, zgodnie z p.9');
  assert.equal(actor.getSnapshot().context.day, 2, 'dzień powinien się zwiększyć o 1 po zakończeniu');
});

test('REGRESJA: LAST TO PASS w Porcie — dokładnie CZTERY tury pozostałego gracza, potem dzień się kończy', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['a', 'b'] } }).start();
  actor.send({ type: 'REFRESH_PHASE_DONE' }); // dzień 1 -> action.turns (pomija DECLARATION)
  actor.send({ type: 'PLAYER_PASSED', playerId: 'a' });
  actor.send({ type: 'PLAYER_ACTED', playerId: 'b' });
  actor.send({ type: 'PLAYER_ACTED', playerId: 'b' }); // kończy dzień 1

  actor.send({ type: 'START_PHASE_DONE' });
  actor.send({ type: 'REFRESH_PHASE_DONE' });
  assert.equal(actor.getSnapshot().value, 'declaration', 'dzień 2 przechodzi przez DECLARATION');

  actor.send({ type: 'DECLARE_INTENT', playerId: 'a', location: 'port' });
  actor.send({ type: 'DECLARE_INTENT', playerId: 'b', location: 'port' });
  actor.send({ type: 'ALL_DECLARED' });

  actor.send({ type: 'PLAYER_PASSED', playerId: 'a' });
  assert.deepEqual(actor.getSnapshot().value, { action: 'lastToPass' });
  assert.equal(actor.getSnapshot().context.lastToPass?.remainingTurns, 4, 'w Porcie limit to 4 finałowe tury (p.9), nie 2');

  for (let i = 0; i < 3; i++) {
    actor.send({ type: 'PLAYER_ACTED', playerId: 'b' });
    assert.deepEqual(actor.getSnapshot().value, { action: 'lastToPass' }, `po turze ${i + 1}/4 dzień jeszcze NIE powinien się skończyć`);
  }
  actor.send({ type: 'PLAYER_ACTED', playerId: 'b' });
  assert.equal(actor.getSnapshot().value, 'start', 'po CZWARTEJ turze dzień POWINIEN się skończyć');
  assert.equal(actor.getSnapshot().context.day, 3, 'dzień powinien się zwiększyć o 1 po zakończeniu dnia 2');
});

test('REGRESJA: LAST TO PASS — jeśli pozostały gracz PASUJE (zamiast działać) przed wyczerpaniem limitu, dzień KOŃCZY SIĘ NATYCHMIAST', () => {
  const actor = createActor(dayPhaseMachine, { input: { playerOrder: ['a', 'b'] } }).start();
  actor.send({ type: 'REFRESH_PHASE_DONE' });
  actor.send({ type: 'PLAYER_PASSED', playerId: 'a' });
  assert.equal(actor.getSnapshot().context.lastToPass?.remainingTurns, 2);

  actor.send({ type: 'PLAYER_ACTED', playerId: 'b' }); // 1/2 tur zużyta
  assert.deepEqual(actor.getSnapshot().value, { action: 'lastToPass' });

  actor.send({ type: 'PLAYER_PASSED', playerId: 'b' }); // pasuje, mimo że miał jeszcze 1 turę
  assert.equal(actor.getSnapshot().value, 'start', 'jawny pas pozostałego gracza kończy dzień natychmiast, niezależnie od pozostałego limitu');
  assert.equal(actor.getSnapshot().context.day, 2, 'dzień powinien się zwiększyć mimo NIEwykorzystanej drugiej tury');
});
