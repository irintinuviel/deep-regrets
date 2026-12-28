/**
 * Mapowanie nazw wywołań w EffectNode -> ikona z karty referencyjnej gry
 * (patrz dokument "ICON REFERENCE", tył kart referencyjnych).
 * Używane przez UI (React) do wyrenderowania właściwego symbolu obok
 * opisu zdolności, zamiast trzymać tekst na sztywno w komponentach.
 */
export const EFFECT_ICON_MAP: Record<string, string> = {
  DRAW_REGRET: 'icon_draw_regret', // kotwica
  DISCARD_REGRET: 'icon_discard_regret',
  INCREMENT_DICE: 'icon_increment_dice',
  REFRESH_DICE: 'icon_refresh_dice',
  COINFLIP: 'icon_fishcoin_flip',
  CYCLE_MARKET: 'icon_cycle_market',
  FLIP_SELF: 'icon_flip_self',
  DISCARD_SELF: 'icon_discard_self',
};

/** Triggery zdolności (reveal/catch/eaten) -> ikona, wg p.14-15 rulebooka. */
export const TRIGGER_ICON_MAP: Record<'reveal' | 'catch' | 'eaten', string> = {
  reveal: 'icon_reveal',
  catch: 'icon_catch',
  eaten: 'icon_eat',
};
