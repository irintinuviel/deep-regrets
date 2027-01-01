/**
 * Początek dnia rozegrany za graczy: rzut kośćmi, Koło Ratunkowe i kolejność deklaracji.
 * Dla testów, które sprawdzają coś innego. `manualFrom` zostawia rzuty od danego dnia testowi.
 */
export function autoDayStart(room: any, manualFrom = Infinity) {
  const inRefresh = () => room.actor?.getSnapshot().value === 'refresh' && room.state.day < manualFrom;
  const run = (id: string, type: string, msg: any) => room.onMessageHandlers[type](room.clientOf(id), msg);
  const process = room.processAutoPhases.bind(room);
  room.processAutoPhases = () => {
    process();
    for (const [id, d] of room.internal) {
      while (inRefresh() && d.pendingRefreshChoice) {
        const r = d.pendingRefreshChoice;
        if (r.stage === 'select_reroll') run(id, 'CHOOSE_DICE_TO_REROLL', { freshIndicesToReroll: [] });
        else run(id, 'CHOOSE_ACTIVE_DICE', { activeIndices: r.candidates.slice(0, r.maxDice).map((_: any, i: number) => i) });
      }
    }
    const winner = room.state.pendingLifePreserverDeciderId;
    if (inRefresh() && winner) run(winner, 'GIVE_LIFE_PRESERVER', { toPlayerId: [...room.internal.keys()].find((id) => id !== winner) });
  };
  // Deklaracje wysłane poza kolejnością czekają na swoją kolej.
  const declare = room.onMessageHandlers.DECLARE_INTENT;
  const waiting = new Map<string, any>();
  room.onMessageHandlers.DECLARE_INTENT = (client: any, msg: any) => {
    if (room.state.phase !== 'declaration') return declare(client, msg);
    waiting.set(client.sessionId, [client, msg]);
    for (let next; (next = waiting.get(room.state.declaringPlayerId)); ) {
      waiting.delete(room.state.declaringPlayerId);
      declare(...(next as [any, any]));
    }
  };
}
