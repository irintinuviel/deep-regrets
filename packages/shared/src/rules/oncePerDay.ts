import { EffectNode } from '../types/effects';

export interface OncePerDayUsage {
  [itemId: string]: boolean;
}

export type UseAbilityResult =
  | { ok: true; effect: EffectNode }
  | { ok: false; reason: string };

/**
 * Próbuje zużyć zdolność "ONCE_PER_DAY(...)" danego przedmiotu. Generyczne —
 * działa dla każdego Reela o tym kształcie (Manifold Reel, Stop-Latch,
 * Reel of the Infinite...), bez znajomości konkretnej karty.
 */
export function tryUseOncePerDayAbility(
  itemId: string,
  node: EffectNode | undefined,
  usage: OncePerDayUsage,
  location: 'sea' | 'port',
): UseAbilityResult {
  if (!node || node.type !== 'call' || node.name !== 'ONCE_PER_DAY') {
    return { ok: false, reason: 'This item has no once per day ability' };
  }
  if (usage[itemId]) {
    return { ok: false, reason: 'This ability was already used today' };
  }

  const conditionArg = node.args.find((a) => a.kind === 'condition');
  if (conditionArg?.kind === 'condition' && conditionArg.key === 'LOCATION' && conditionArg.value !== location) {
    return { ok: false, reason: `This ability works only here: ${conditionArg.value}` };
  }

  const effectArg = node.args.find((a) => a.kind === 'effect');
  if (!effectArg || effectArg.kind !== 'effect') {
    return { ok: false, reason: 'This card has no effect' };
  }

  usage[itemId] = true;
  return { ok: true, effect: effectArg.value };
}
