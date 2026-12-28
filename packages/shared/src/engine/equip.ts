import { PlayerEngineState } from './types';
import { EngineError } from './errors';

/**
 * EQUIP ROD & REEL (p.9, faza Declaration): "If players own Rods or Reels,
 * they decide which they will equip... These remain equipped until the next
 * Declaration phase and cannot be changed." Ta funkcja nie egzekwuje "cannot
 * be changed" — to odpowiedzialność warstwy wywołującej (GameRoom), która
 * powinna wołać equipRod/equipReel TYLKO w fazie Declaration.
 */
export function equipRod(player: PlayerEngineState, itemId: string): void {
  const item = player.ownedRods.find((r) => r.id === itemId);
  if (!item) throw new EngineError('You do not own that rod');
  player.equippedRod = item;
}

export function equipReel(player: PlayerEngineState, itemId: string): void {
  const item = player.ownedReels.find((r) => r.id === itemId);
  if (!item) throw new EngineError('You do not own that reel');
  player.equippedReel = item;
}

export function unequipRod(player: PlayerEngineState): void {
  player.equippedRod = undefined;
}

export function unequipReel(player: PlayerEngineState): void {
  player.equippedReel = undefined;
}
