import { PlayerEngineState } from './types';
import { getMadnessTier } from '../rules/madnessTable';
import { applyMadnessValue } from './selling';
import { resolveClocheAtGameEnd } from './mounting';
import { isProtectedFromTrophyDiscard } from './mountedPassiveAbilities';

export interface ScoreBreakdown {
  playerId: string;
  handFishPoints: number;
  mountedFishPoints: number;
  clochePoints: number;
  fishbuckPoints: number;
  total: number;
  regretValue: number;
  discardedMountedFishId?: string;
  clocheDiscarded: boolean;
  discardedMountedFishName?: string;
  regretCards: number;
  /** 1 = zwycięzca. Remis: niższa Regret Value, potem mniej kart Regret;
   *  dalszy remis daje to samo miejsce. */
  rank: number;
}

/**
 * THE END (p.22): liczy wynik wszystkich graczy.
 *
 * @param regretHiddenValues Wartości Z TYŁU kart Regret każdego gracza (0-3,
 *   ukryte przed innymi graczami przez całą grę) — potrzebne tylko na końcu,
 *   do policzenia "Regret Value" (odróżnić od "liczby kart Regret", która jest
 *   jawna i steruje Madness — p.18, "REGRET CARDS VS. REGRET VALUE").
 */
export function scoreGame(
  players: PlayerEngineState[],
  regretHiddenValues: Record<string, number[]>,
): ScoreBreakdown[] {
  // 1. Regret Value = suma wartości kart + 10 jeśli lifeboat odwrócony (p.19)
  const regretValueByPlayer: Record<string, number> = {};
  for (const p of players) {
    const sum = (regretHiddenValues[p.id] ?? []).reduce((s, v) => s + v, 0);
    regretValueByPlayer[p.id] = sum + (p.lifeboatFlipped ? 10 : 0);
  }

  // 2. Gracz(e) z najwyższym Regret Value (p.19: "player(s)" — może być remis)
  const maxRegret = Math.max(...Object.values(regretValueByPlayer));
  const highestRegretPlayerIds = new Set(
    Object.entries(regretValueByPlayer).filter(([, v]) => v === maxRegret).map(([id]) => id),
  );

  // 3. Przy 2 graczach odrzuca się NAJTAŃSZĄ zamontowaną rybę, przy 3+ NAJDROŻSZĄ (p.22 tabela)
  const discardLowestValue = players.length === 2;

  const scores = players.map((player): ScoreBreakdown => {
    const madnessTier = getMadnessTier(player.regretHand.length);

    // Fish in hand (p.22, krok 1)
    const handFishPoints = [...player.handFish, ...player.attachedFish].reduce((sum, f) => sum + applyMadnessValue(f, madnessTier), 0);

    // Mounted fish (p.22, krok 2) — z ewentualną karą za najwyższy Regret Value
    let mounted = player.mountedFish.map((m) => ({
      fishId: m.fish.id,
      scoredValue: applyMadnessValue(m.fish, madnessTier) * m.multiplier,
    }));
    let discardedMountedFishId: string | undefined;

    if (highestRegretPlayerIds.has(player.id) && mounted.length > 0) {
      // ZGŁOSZONY BRAK: Orca (MODIFIER:PASSIVE PREVENT_TROPHY(SELF)) —
      // patrz mountedPassiveAbilities.ts. Wykluczamy chronione ryby z puli
      // KANDYDATÓW do przymusowego odrzucenia (wciąż liczą się normalnie
      // do scoringu, po prostu nie mogą zostać WYBRANE jako ta odrzucana).
      // Jeśli WSZYSTKIE zamontowane ryby są chronione, nic się nie odrzuca
      // mimo najwyższego Regret Value — rzadki, ale poprawny przypadek.
      const eligibleForDiscard = mounted.filter((m) => {
        const fishName = player.mountedFish.find((mf) => mf.fish.id === m.fishId)?.fish.name;
        return !fishName || !isProtectedFromTrophyDiscard(fishName);
      });
      if (eligibleForDiscard.length > 0) {
        const target = eligibleForDiscard.reduce((best, current) =>
          discardLowestValue
            ? (current.scoredValue < best.scoredValue ? current : best)
            : (current.scoredValue > best.scoredValue ? current : best),
        );
        discardedMountedFishId = target.fishId;
        mounted = mounted.filter((m) => m.fishId !== target.fishId);
      }
    }
    const mountedFishPoints = mounted.reduce((sum, m) => sum + m.scoredValue, 0);

    // Cloche — reguła NIEZALEŻNA od kary za mounted fish powyżej, patrz uzasadnienie
    // w engine/mounting.ts przy resolveClocheAtGameEnd().
    const clocheValueAfterMadness = player.clocheFish
      ? applyMadnessValue(player.clocheFish, madnessTier)
      : 0;
    const clocheResolution = resolveClocheAtGameEnd(
      player.clocheFish,
      highestRegretPlayerIds.has(player.id),
      clocheValueAfterMadness,
    );

    // Fishbucks (p.22, krok 3): 1 punkt za każde 2 Fishcoiny
    const fishbuckPoints = Math.floor(player.fishbucks / 2);

    const total = handFishPoints + mountedFishPoints + clocheResolution.finalValue + fishbuckPoints;

    return {
      playerId: player.id,
      handFishPoints,
      mountedFishPoints,
      clochePoints: clocheResolution.finalValue,
      fishbuckPoints,
      total,
      regretValue: regretValueByPlayer[player.id],
      discardedMountedFishId,
      clocheDiscarded: clocheResolution.discarded,
      discardedMountedFishName: player.mountedFish.find((m) => m.fish.id === discardedMountedFishId)?.fish.name,
      regretCards: player.regretHand.length,
      rank: 0,
    };
  });
  const compare = (a: ScoreBreakdown, b: ScoreBreakdown) =>
    b.total - a.total || a.regretValue - b.regretValue || a.regretCards - b.regretCards;
  for (const score of scores) score.rank = 1 + scores.filter((other) => compare(other, score) < 0).length;
  return scores;
}
