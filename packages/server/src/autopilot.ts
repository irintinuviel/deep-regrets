import { getMadnessTier, refreshableDiceCount } from '@deep-regrets/shared';

const pick = <T,>(xs: T[]): T => xs[Math.floor(Math.random() * xs.length)];
const range = (n: number) => Array.from({ length: n }, (_, i) => i);

/**
 * Losowa poprawna odpowiedź na decyzję czekającą na gracza albo null.
 * Używa jej autopilot nieobecnego gracza i boty w testach.
 */
export function pendingAnswer(room: any, id: string): [string, any] | null {
  const d = room.internal.get(id);
  const p = d.engine;
  const others = [...room.internal.keys()].filter((x: string) => x !== id);
  const hiddenShoals = range(9).filter((i) => room.shoalStates[i].hidden.length > 0 && !room.shoalStates[i].revealed);
  if (d.regretStealOffered) return ['RESOLVE_REGRET_STEAL', { playerId: pick(others.filter((o) => room.internal.get(o).engine.regretHand.length > 0)) }];
  if (d.regretDiscardOffered) return ['RESOLVE_REGRET_DISCARD', { indices: range(d.regretDiscardOffered) }];
  if (d.pendingRefreshChoice) {
    const r = d.pendingRefreshChoice;
    return r.stage === 'select_active'
      ? ['CHOOSE_ACTIVE_DICE', { activeIndices: range(Math.min(r.maxDice, r.candidates.length)) }]
      : ['CHOOSE_DICE_TO_REROLL', { freshIndicesToReroll: [] }];
  }
  if (room.state.pendingLifePreserverDeciderId === id) return ['GIVE_LIFE_PRESERVER', { toPlayerId: pick(others) }];
  if (d.pendingPassBonusChoice) return ['RESOLVE_PASS_BONUS', { choice: pick(['dink', 'discard_regret']) }];
  if (d.pendingIgnoreRevealShoalIndex !== undefined) return ['RESOLVE_IGNORE_REVEAL', { ignore: Math.random() < 0.5 }];
  if (d.pendingEatChoice?.length) return ['RESOLVE_EAT_FISH_CHOICE', { optionIndex: Math.floor(Math.random() * d.pendingEatChoice.length), diceIndex: 0 }];
  if (d.pendingCatchFishDiscardChoice?.eligibleFishIds.length) return ['RESOLVE_CATCH_FISH_DISCARD_CHOICE', { fishId: pick(d.pendingCatchFishDiscardChoice.eligibleFishIds) }];
  if (d.pendingItemDiscardChoice) { const it: any = pick(d.pendingItemDiscardChoice.items); return ['RESOLVE_ITEM_DISCARD_CHOICE', { itemId: it.id, category: it.category }]; }
  if (d.pendingCatchChoice) return ['RESOLVE_CATCH_CHOICE', { optionIndex: 0 }];
  if (d.pendingColumnPeekChoice) return ['RESOLVE_COLUMN_PEEK_CHOICE', { column: 0 }];
  if (d.pendingOptionalReveal) return ['RESOLVE_OPTIONAL_REVEAL', { shoalIndex: pick([null, ...d.pendingOptionalReveal.shoalIndices]) }];
  if (d.pendingShoalReorderChoice) {
    const r = d.pendingShoalReorderChoice;
    return r.peekedFish
      ? ['RESOLVE_SHOAL_REORDER_CHOICE', { newOrderIds: r.peekedFish.map((f: any) => f.id).reverse() }]
      : ['RESOLVE_SHOAL_SELECTION_FOR_REORDER', { shoalIndex: pick(hiddenShoals) }];
  }
  if (d.pendingOpponentChoiceShoalIndex !== undefined) return ['RESOLVE_OPPONENT_CHOICE', { shoalIndex: d.pendingOpponentChoiceShoalIndex, chosenPlayerId: pick(others) }];
  if (d.pendingShopDraw) return ['RESOLVE_SHOP_DRAW_CHOICE', { chosenIds: d.pendingShopDraw.drawn.slice(0, d.pendingShopDraw.keep).map((x: any) => x.id) }];
  if (d.pendingTackleDicePurchase) return ['RESOLVE_TACKLE_DICE_ACTIVATION', { activeIndices: range(Math.min(4, p.freshDice.length + p.spentDice.length + d.pendingTackleDicePurchase.drawnDice.length)) }];
  if (d.pendingRefreshDiceChoice) {
    const maxDice = getMadnessTier(p.regretHand.length).maxDice;
    const needed = refreshableDiceCount(p, d.pendingRefreshDiceChoice.remaining, maxDice);
    const spentIndices = range(Math.min(needed, p.spentDice.length, Math.max(0, maxDice - p.freshDice.length)));
    return ['RESOLVE_REFRESH_DICE_CHOICE', { spentIndices, freshIndices: range(needed - spentIndices.length) }];
  }
  if (d.pendingFreshDiceRerollChoice) {
    return ['RESOLVE_FRESH_DICE_REROLL_CHOICE', { freshIndices: range(Math.min(d.pendingFreshDiceRerollChoice.remaining, p.freshDice.length)) }];
  }
  if (d.pendingIncrementDiceChoice) return ['RESOLVE_INCREMENT_DICE_CHOICE', { freshIndex: pick(range(p.freshDice.length).filter((i) => p.freshDice[i].value < (p.freshDice[i].faces ? Math.max(...p.freshDice[i].faces) : p.freshDice[i].maxValue))) }];
  if (d.pendingIronCoffinOffer) return ['RESOLVE_IRON_COFFIN_OFFER', { accept: Math.random() < 0.5 }];
  if (d.pendingSirenChoice) return ['RESOLVE_SIREN_CHOICE', { accept: Math.random() < 0.5 }];
  if (d.pendingRegretGiveQueue?.length) return ['RESOLVE_REGRET_GIVE_CHOICE', { regretIndex: 0 }];
  if (d.pendingRegretTakeFor) return ['RESOLVE_REGRET_TAKE_CHOICE', { regretIndex: 0 }];
  if (d.pendingPeekChoice) return ['RESOLVE_PEEK_CHOICE', { shoalIndex: pick(hiddenShoals) }];
  if (d.pendingCanOfWormsPeek) return ['RESOLVE_CAN_OF_WORMS', { shoalIndex: d.pendingCanOfWormsPeek.shoalIndex, moveToBottom: Math.random() < 0.5 }];
  return null;
}
