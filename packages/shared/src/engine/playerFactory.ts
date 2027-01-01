import { PlayerEngineState, EngineDie } from './types';
import { PLAYER_DIE_FACES } from './dice';

function createPlayerDie(rng: () => number): EngineDie {
  return {
    value: PLAYER_DIE_FACES[Math.floor(rng() * PLAYER_DIE_FACES.length)],
    maxValue: Math.max(...PLAYER_DIE_FACES),
    kind: 'player',
    faces: PLAYER_DIE_FACES,
  };
}

/** PLAYER SETUP (p.6): "3 Player Dice, 1 Can of Worms card, 1 Lifeboat card." */
export function createFreshPlayerEngineState(id: string, rng: () => number = Math.random): PlayerEngineState {
  const freshDice: EngineDie[] = [createPlayerDie(rng), createPlayerDie(rng), createPlayerDie(rng)];

  return {
    id,
    location: 'sea',
    boatDepth: 1,
    freshDice,
    spentDice: [],
    regretHand: [],
    handFish: [],
    attachedFish: [],
    mountedFish: [],
    handDinks: [],
    ownedRods: [],
    ownedReels: [],
    ownedSupplies: [],
    shopsVisitedToday: { rod: false, reel: false, supply: false, tackleDice: false },
    canOfWorms: { faceUp: true },
    lifeboat: { flipped: false },
    hasLifePreserver: false,
    fishbucks: 0,
    caughtFishToday: 0,
    lifeboatFlipped: false,
    oncePerDayItemUsage: {},
  };
}
