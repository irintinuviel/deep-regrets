import { Room, Client } from 'colyseus';
import {
  ShoalState,
  DinkDrawPile,
  PlayerEngineState,
  RegretDrawPile,
  EngineError,
  revealFish,
  payOrDecline,
  sellFish,
  gainFishbucks,
  mountFish,
  mountFishOnCloche,
  scoreGame,
  getMadnessTier,
  DEFAULT_MOUNT_SLOTS,
  drawRegret,
  createFreshPlayerEngineState,
  refreshDice,
  resolvePeekChoice,
} from '@deep-regrets/shared';
import { GameStatePublic, PlayerPublicState, MountedFishRef, ShoalPublicState } from '../state/GameState';
import { buildShoals, buildRegretPile, buildDinkPile } from '../setup/newGame';

interface InternalPlayer {
  engine: PlayerEngineState;
}

/**
 * DEV ROOM — cel: dać deweloperowi (Tobie) możliwość klikania przez silnik gry
 * PRZED zbudowaniem pełnej maszyny faz (dayPhaseMachine/XState, p.8-9 rulebooka).
 * Świadomie brakuje tutaj: kolejności tur, faz dnia (Start/Refresh/Declaration/
 * Action), Rodów/Reeli wpływających na fishing (equippedDifficultyModifier
 * zawsze = 0), oraz obsługi 'pending_choice' z executeEffect (CHOOSE/COINFLIP-
 * -w-sekwencji z wyborem gracza). To jest następny, osobny krok — patrz
 * README "Co dalej po Dev Roomie".
 */
export class DevRoom extends Room<GameStatePublic> {
  maxClients = 5;

  private shoalCards: ShoalState[] = [];
  private regretPile: RegretDrawPile = { drawPile: [], discardPile: [] };
  private dinkPile: DinkDrawPile = { drawPile: [], discardPile: [] };
  private internal = new Map<string, InternalPlayer>();

  onCreate() {
    this.setState(new GameStatePublic());

    this.shoalCards = buildShoals();
    this.regretPile = buildRegretPile(this.maxClients);
    this.dinkPile = buildDinkPile();

    for (const shoal of this.shoalCards) {
      const s = new ShoalPublicState();
      s.depth = 1;
      s.remainingCount = shoal.hidden.length + (shoal.revealed ? 1 : 0);
      s.topCardSize = shoal.hidden[shoal.hidden.length - 1]?.size ?? '';
      this.state.shoals.push(s);
    }

    this.onMessage('DECLARE_LOCATION', (client, msg: { location: 'sea' | 'port' }) => {
      this.withPlayer(client, (p, pub) => {
        p.location = msg.location;
        pub.location = msg.location;
      });
    });

    this.onMessage('FISH_ACTION', (client, msg: { shoalIndex: number; diceIndices: number[] }) => {
      this.withPlayer(client, (p, pub) => {
        const shoal = this.shoalCards[msg.shoalIndex];
        if (!shoal) return this.sendError(client, `Unknown shoal: ${msg.shoalIndex}`);

        // DevRoom to sandbox debugowania — celowo zachowuje PROSTY,
        // jednoakcyjny interfejs FISH_ACTION (reveal+pay razem), w
        // przeciwieństwie do GameRoom, gdzie od tej tury to DWIE osobne
        // akcje gracza (REVEAL_FISH, potem FISH_ACTION). Wewnętrznie i tak
        // przechodzi przez TĘ SAMĄ, prawdziwą dwuetapową ścieżkę silnika.
        const revealOutcome = revealFish({
          shoal,
          player: p,
          otherPlayers: this.otherEngineStates(client.sessionId),
          regretPile: this.regretPile,
          rng: Math.random,
          location: p.location,
        });
        const outcome = (revealOutcome.outcome === 'revealed' || revealOutcome.outcome === 'already_revealed')
          ? payOrDecline({
              shoal,
              player: p,
              otherPlayers: this.otherEngineStates(client.sessionId),
              regretPile: this.regretPile,
              dinkPile: this.dinkPile,
              diceIndices: msg.diceIndices,
              equippedDifficultyModifier: 0, // DevRoom: Rody nie są tu wyposażane, patrz GameRoom
              rng: Math.random,
              location: p.location,
            })
          : revealOutcome;

        pub.handFishCount = p.handFish.length;
        pub.regretCardCount = p.regretHand.length;
        // POPRAWKA: brakowało synchronizacji puli kości po FISH_ACTION —
        // klient widział NIEZMIENIONĄ (stale) liczbę/wartości kości mimo że
        // serwer realnie je zużył. Wcześniej maskowane przez hojniejszy
        // model kości (1..6, częściej wystarczał 1. rzut); z POTWIERDZONYM
        // rozkładem Player Dice (max=3) potrzeba więcej prób, co szybciej
        // ujawniało desynchronizację.
        pub.devVisibleFreshDice.clear();
        pub.devVisibleFreshDice.push(...p.freshDice.map((d) => d.value));
        const shoalState = this.state.shoals[msg.shoalIndex];
        if (shoalState) {
          shoalState.remainingCount = shoal.hidden.length + (shoal.revealed ? 1 : 0);
          shoalState.topCardSize = shoal.hidden[shoal.hidden.length - 1]?.size ?? '';
        }

        if (outcome.outcome === 'caught' || outcome.outcome === 'pending_catch_choice') {
          this.state.lastRevealedFishName = outcome.fish.name;
        }

        client.send('FISH_RESULT', outcome);

        // OVERFISHING (p.10): "If you ever catch the last Fish in a Shoal,
        // immediately draw one Regret card."
        if (outcome.outcome === 'caught' && outcome.overfishing) {
          drawRegret(this.regretPile, p.regretHand);
          pub.regretCardCount = p.regretHand.length;
          client.send('OVERFISHING_REGRET_DRAWN', {});
        }
      });
    });

    // DEV-ONLY: PEEK_FISH (np. Eyefish onCatch) — DevRoom to sandbox
    // jednoosobowy/debugowy, więc uproszczone: brak śledzenia "czyja kolej"
    // (DevRoom nie ma pojęcia kolejki tur w tym samym sensie co GameRoom).
    this.onMessage('RESOLVE_PEEK_CHOICE', (client, msg: { shoalIndex: number }) => {
      this.withPlayer(client, () => {
        const shoal = this.shoalCards[msg.shoalIndex];
        if (!shoal) return this.sendError(client, `Unknown shoal: ${msg.shoalIndex}`);
        try {
          const peeked = resolvePeekChoice(shoal);
          client.send('RESOLVE_PEEK_CHOICE_RESULT', { shoalIndex: msg.shoalIndex, fish: peeked });
        } catch (err) {
          if (err instanceof EngineError) return this.sendError(client, err.message);
          throw err;
        }
      });
    });

    this.onMessage('SELL_FISH', (client, msg: { fishId: string }) => {
      this.withPlayer(client, (p, pub) => {
        const idx = p.handFish.findIndex((f) => f.id === msg.fishId);
        if (idx === -1) return this.sendError(client, 'That fish is not in your hand');
        const fish = p.handFish[idx];
        const tier = getMadnessTier(p.regretHand.length);
        const result = sellFish(fish, tier);

        p.handFish.splice(idx, 1);
        gainFishbucks(p, result.fishbucksGained);
        if (result.mustDrawRegret) {
          drawRegret(this.regretPile, p.regretHand);
        }
        pub.fishbucks = p.fishbucks;
        pub.handFishCount = p.handFish.length;
        pub.regretCardCount = p.regretHand.length;

        client.send('SELL_RESULT', { fish, ...result });
      });
    });

    this.onMessage('MOUNT_FISH', (client, msg: { fishId: string; slotIndex: 0 | 1 | 2 }) => {
      this.withPlayer(client, (p, pub) => {
        mountFish(p, msg.fishId, DEFAULT_MOUNT_SLOTS[msg.slotIndex]);
        pub.handFishCount = p.handFish.length;
        const mounted = p.mountedFish[p.mountedFish.length - 1];
        const ref = new MountedFishRef();
        ref.fishId = mounted.fish.id;
        ref.fishName = mounted.fish.name;
        ref.multiplier = mounted.multiplier;
        ref.slotId = mounted.slotId;
        pub.mountedFish.push(ref);
      });
    });

    this.onMessage('MOUNT_ON_CLOCHE', (client, msg: { fishId: string }) => {
      this.withPlayer(client, (p, pub) => {
        mountFishOnCloche(p, msg.fishId);
        pub.handFishCount = p.handFish.length;
        pub.clocheOccupied = true;
      });
    });

    // DEV-ONLY: pozwala w dowolnym momencie policzyć wynik, żeby przetestować
    // scoring bez rozgrywania pełnej gry do końca. W finalnej wersji to
    // wywołuje dayPhaseMachine po ostatnim dniu, nie wiadomość na żądanie.
    // DEV-ONLY: DevRoom nie ma fazy Refresh (p.8) — bez tego przycisku gracz
    // utknąłby bez kości po ich zużyciu (walidacja kości je realnie zużywa).
    // Nieograniczone użycie, wyłącznie do celów testowych silnika.
    this.onMessage('REFRESH_DICE_DEBUG', (client) => {
      this.withPlayer(client, (p, pub) => {
        const allDice = [...p.freshDice, ...p.spentDice];
        refreshDice(allDice, allDice.length, Math.random);
        const maxDice = getMadnessTier(p.regretHand.length).maxDice;
        p.freshDice = allDice.slice(0, maxDice);
        p.spentDice = allDice.slice(maxDice);
        pub.devVisibleFreshDice.clear();
        pub.devVisibleFreshDice.push(...p.freshDice.map((d) => d.value));
      });
    });

    this.onMessage('REQUEST_SCORE_DEBUG', (client) => {
      const players = [...this.internal.values()].map((v) => v.engine);
      const regretHiddenValues: Record<string, number[]> = {};
      for (const data of this.internal.values()) {
        regretHiddenValues[data.engine.id] = data.engine.regretHand.map((c) => c.value);
      }
      const scores = scoreGame(players, regretHiddenValues);
      this.broadcast('SCORE_RESULT', scores);
    });
  }

  onJoin(client: Client) {
    const engine: PlayerEngineState = createFreshPlayerEngineState(client.sessionId);
    this.internal.set(client.sessionId, { engine });

    const pub = new PlayerPublicState();
    pub.id = client.sessionId;
    pub.devVisibleFreshDice.push(...engine.freshDice.map((d) => d.value));
    this.state.players.set(client.sessionId, pub);

    // Prywatna ręka gracza — wysyłana TYLKO właścicielowi, nigdy przez Schema.
    client.send('YOUR_HAND', { handFish: engine.handFish });
  }

  onLeave(client: Client) {
    this.internal.delete(client.sessionId);
    this.state.players.delete(client.sessionId);
  }

  private withPlayer(client: Client, fn: (p: PlayerEngineState, pub: PlayerPublicState) => void) {
    const internal = this.internal.get(client.sessionId);
    const pub = this.state.players.get(client.sessionId);
    if (!internal || !pub) return this.sendError(client, 'Player not found in this room');
    try {
      fn(internal.engine, pub);
      client.send('YOUR_HAND', { handFish: internal.engine.handFish });
    } catch (err) {
      if (err instanceof EngineError) return this.sendError(client, err.message);
      // Każdy INNY (nieoczekiwany) błąd też ma zamienić się w komunikat do klienta,
      // a NIE crashować cały pokój (i tym samym wszystkich pozostałych graczy).
      // eslint-disable-next-line no-console
      console.error('[DevRoom] Nieoczekiwany błąd w handlerze:', err);
      return this.sendError(client, `Server error: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private otherEngineStates(excludeSessionId: string): PlayerEngineState[] {
    return [...this.internal.entries()]
      .filter(([id]) => id !== excludeSessionId)
      .map(([, v]) => v.engine);
  }

  private sendError(client: Client, message: string) {
    client.send('ERROR', { message });
  }
}
