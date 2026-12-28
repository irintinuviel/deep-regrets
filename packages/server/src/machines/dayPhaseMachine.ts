import { setup, assign } from 'xstate';
import { nextActivePlayer, isLastToPass, finalTurnsAllowed } from './turnOrder';

/**
 * Odzwierciedla p.8-9 rulebooka: START -> REFRESH -> DECLARATION -> ACTION,
 * z pętlą powrotną na kolejny dzień, oraz specjalny przypadek pierwszego dnia
 * (pomija START i DECLARATION — łódka startuje na morzu wg p.6 Player Setup).
 *
 * Ta maszyna definiuje WYŁĄCZNIE strukturę faz/tur — NIE wykonuje żadnej
 * logiki gry (łowienie, sprzedaż...). To robi @deep-regrets/shared (engine/).
 * GameRoom.ts używa tej maszyny jako "strażnika": zanim wykona akcję gracza,
 * pyta maszynę "czy w tej fazie i przy tej kolejce ten gracz może to zrobić".
 */

export interface DayPhaseContext {
  day: number; // 1 = poniedziałek ... 6 = sobota (p.7: normalna gra zaczyna się w poniedziałek)
  playerOrder: string[]; // sessionId w stałej kolejności siedzenia (zegarowo)
  firstPlayerIndex: number;
  passedPlayers: Set<string>; // kto spasował w tej fazie ACTION
  activePlayerId: string | null; // czyja jest teraz kolejka (tylko w ACTION)
  declaredLocation: Record<string, 'sea' | 'port'>; // deklaracja gracza na TEN dzień
  lastToPass: { playerId: string; remainingTurns: number } | null;
}

export type DayPhaseEvent =
  | { type: 'START_PHASE_DONE' } // Red Sky at Morning + Market Fluctuations wykonane przez GameRoom
  | { type: 'REFRESH_PHASE_DONE' } // Muster Your Courage + Life Preserver wykonane
  | { type: 'DECLARE_INTENT'; playerId: string; location: 'sea' | 'port' }
  | { type: 'ALL_DECLARED' } // wszyscy gracze zadeklarowali -> Equip Rod & Reel się zamyka, wchodzimy w ACTION
  | { type: 'PLAYER_ACTED'; playerId: string } // gracz wykonał 1 akcję -> kolejka do następnego
  | { type: 'PLAYER_PASSED'; playerId: string }
  | { type: 'SEA_EMPTY' }; // ostatnia ryba zniknęła z morza -> natychmiastowy koniec gry

function advanceDayNumber(day: number): number {
  return day + 1;
}

export const dayPhaseMachine = setup({
  types: {} as {
    context: DayPhaseContext;
    events: DayPhaseEvent;
    input: { playerOrder: string[] };
  },
  guards: {
    isFirstDay: ({ context }) => context.day === 1,
    isLastDay: ({ context }) => context.day >= 6,
    becameLastToPass: ({ context, event }) => {
      if (event.type !== 'PLAYER_PASSED') return false;
      // Guard ewaluuje się PRZED wykonaniem akcji 'markPassed', więc musimy
      // sami doliczyć gracza z BIEŻĄCEGO eventu do symulowanego zbioru —
      // inaczej zawsze widzimy stan sprzed tego pasowania.
      const wouldBePassed = new Set(context.passedPlayers);
      wouldBePassed.add(event.playerId);
      return isLastToPass(context.playerOrder, wouldBePassed);
    },
    /** Obsługuje m.in. grę z JEDNYM graczem: "n-1 spasowało, 1 zostaje" (wyżej)
     *  nigdy nie jest prawdą przy n=1 — bez tego guarda kolejka zostaje pusta
     *  (activePlayerId=null) i dzień nigdy się nie kończy. Ogólniej: gdy TEN
     *  pass jest ostatnim możliwym (wszyscy już spasowali), po prostu kończymy
     *  dzień od razu, bez fazy "Last To Pass" (ta faza wymaga >=1 gracza
     *  WCIĄŻ aktywnego, którego tu nie ma). */
    allPlayersPassed: ({ context, event }) => {
      if (event.type !== 'PLAYER_PASSED') return false;
      const wouldBePassed = new Set(context.passedPlayers);
      wouldBePassed.add(event.playerId);
      return wouldBePassed.size >= context.playerOrder.length;
    },
  },
  actions: {
    redSkyAtMorning: assign(({ context }) => ({
      day: advanceDayNumber(context.day),
      firstPlayerIndex: (context.firstPlayerIndex + 1) % context.playerOrder.length,
      passedPlayers: new Set<string>(),
      activePlayerId: null,
      declaredLocation: {},
      lastToPass: null,
    })),
    recordDeclaration: assign(({ context, event }) => {
      if (event.type !== 'DECLARE_INTENT') return {};
      return { declaredLocation: { ...context.declaredLocation, [event.playerId]: event.location } };
    }),
    startFirstTurn: assign(({ context }) => ({
      activePlayerId: nextActivePlayer(context.playerOrder, context.firstPlayerIndex, context.passedPlayers, null),
    })),
    advanceTurn: assign(({ context, event }) => {
      const actingPlayerId = event.type === 'PLAYER_ACTED' || event.type === 'PLAYER_PASSED' ? event.playerId : null;
      return {
        activePlayerId: nextActivePlayer(context.playerOrder, context.firstPlayerIndex, context.passedPlayers, actingPlayerId),
      };
    }),
    markPassed: assign(({ context, event }) => {
      if (event.type !== 'PLAYER_PASSED') return {};
      const passed = new Set(context.passedPlayers);
      passed.add(event.playerId);
      return { passedPlayers: passed };
    }),
    enterLastToPass: assign(({ context }) => {
      const remainingPlayerId = nextActivePlayer(
        context.playerOrder,
        context.firstPlayerIndex,
        context.passedPlayers,
        context.activePlayerId,
      );
      if (!remainingPlayerId) return { lastToPass: null };
      const location = context.declaredLocation[remainingPlayerId] ?? 'sea';
      return {
        lastToPass: { playerId: remainingPlayerId, remainingTurns: finalTurnsAllowed(location) },
        activePlayerId: remainingPlayerId,
      };
    }),
    decrementLastToPass: assign(({ context }) => {
      if (!context.lastToPass) return {};
      return { lastToPass: { ...context.lastToPass, remainingTurns: context.lastToPass.remainingTurns - 1 } };
    }),
  },
}).createMachine({
  id: 'dayPhase',
  context: ({ input }) => ({
    day: 1,
    playerOrder: input.playerOrder,
    firstPlayerIndex: 0,
    passedPlayers: new Set<string>(),
    activePlayerId: null,
    declaredLocation: Object.fromEntries(input.playerOrder.map((id) => [id, 'sea' as const])),
    lastToPass: null,
  }),
  initial: 'refresh', // Dzień 1 zaczyna się od razu w REFRESH (START pominięty, p.8)
  on: { SEA_EMPTY: '.weekComplete' },
  states: {
    start: {
      on: { START_PHASE_DONE: 'refresh' },
    },
    refresh: {
      on: {
        REFRESH_PHASE_DONE: [
          { guard: 'isFirstDay', target: 'action', actions: 'startFirstTurn' },
          { target: 'declaration' },
        ],
      },
    },
    declaration: {
      on: {
        DECLARE_INTENT: { actions: 'recordDeclaration' },
        ALL_DECLARED: { target: 'action', actions: 'startFirstTurn' },
      },
    },
    action: {
      initial: 'turns',
      // ZGŁOSZONY BŁĄD: "w porcie nie liczy się to ile mam kości, jeżeli
      // inni gracze już spasowali i zostaję ostatni to mam tylko dwie
      // tury" — Abandon Ship (p.10: gracz przechodzi z morza do portu W
      // TRAKCIE dnia, poza fazą Declaration) aktualizował `p.location`/
      // `pub.location` w GameRoom.ts, ale NIGDY nie wysyłał DECLARE_INTENT
      // do TEJ maszyny — `context.declaredLocation[playerId]` zostawało
      // NIEZMIENIONE ('sea', z porannej deklaracji), mimo że gracz był
      // FAKTYCZNIE w porcie. Skutek: gdy TAKI gracz zostawał ostatnim do
      // spasowania, enterLastToPass odczytywał jego STARĄ (błędną)
      // deklarację i przyznawał TYLKO 2 finalne tury (p.9: morze) zamiast
      // należnych 4 (p.9: port) — mimo że p.9 mówi wprost "If they are at
      // Port, they get FOUR final turns instead", niezależnie od tego,
      // JAK gracz się tam znalazł (deklaracja poranna czy Abandon Ship).
      // DECLARE_INTENT dostępne TU (na poziomie `action`, dziedziczone
      // przez oba podstany `turns`/`lastToPass`) pozwala GameRoom.ts
      // wysłać aktualizację w dowolnym momencie fazy ACTION, bez zmiany
      // stanu maszyny (tylko `recordDeclaration`, bez `target`).
      on: {
        DECLARE_INTENT: { actions: 'recordDeclaration' },
      },
      states: {
        turns: {
          on: {
            PLAYER_ACTED: [{ target: 'turns', actions: 'advanceTurn', reenter: true }],
            PLAYER_PASSED: [
              { guard: 'allPlayersPassed', target: '#dayPhase.dayComplete', actions: 'markPassed' },
              { guard: 'becameLastToPass', target: 'lastToPass', actions: ['markPassed', 'enterLastToPass'] },
              { target: 'turns', actions: ['markPassed', 'advanceTurn'], reenter: true },
            ],
          },
        },
        lastToPass: {
          on: {
            PLAYER_ACTED: [
              { guard: ({ context }) => (context.lastToPass?.remainingTurns ?? 0) <= 1, target: '#dayPhase.dayComplete' },
              { target: 'lastToPass', actions: 'decrementLastToPass', reenter: true },
            ],
            PLAYER_PASSED: { target: '#dayPhase.dayComplete' },
          },
        },
      },
    },
    dayComplete: {
      always: [
        { guard: 'isLastDay', target: 'weekComplete' },
        { target: 'start', actions: 'redSkyAtMorning' },
      ],
    },
    weekComplete: { type: 'final' },
  },
});
