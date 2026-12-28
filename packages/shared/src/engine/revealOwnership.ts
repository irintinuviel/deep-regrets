import { EffectNode } from '../types/effects';
import { PlayerEngineState } from './types';

/**
 * Cztery ryby w danych CSV mają zdolności onReveal, które decydują KTO
 * kończy z rybą w ręce, zamiast normalnie modyfikować Difficulty/kości —
 * to wykracza poza generyczny interpreter executeEffect.ts (który operuje
 * na JEDNYM graczu na raz, nie decyduje o WŁASNOŚCI karty):
 *
 *  - Parasitic Larvae: CATCH(SELF) — auto-łapie się dla odkrywającego,
 *    pomijając PAY całkowicie (Appendix p.27: sprzedaje/montuje się normalnie).
 *  - Misery Stalker: GIVE(SELF, PLAYER_WITH_MOST(REGRET)) + IF_TIED(DISCARD_SELF)
 *    — trafia do gracza z NAJWIĘKSZĄ liczbą kart Regret; przy remisie, znika.
 *  - Man O' War: CHOOSE_OPPONENT(GIVE(SELF)) — odkrywający WYBIERA, któremu
 *    przeciwnikowi dać rybę.
 *  - Scrat: IF_NOT_CAUGHT(GIVE(SELF, RANDOM_PLAYER)) — rozstrzygane DOPIERO
 *    jeśli próba złapania się NIE powiedzie (zamiast zwykłej koncesji/dinka,
 *    ryba trafia do losowego innego gracza). Nierozpoznawane TUTAJ jako
 *    natychmiastowe — fishing.ts musi to sprawdzić PO kroku PAY, nie przy
 *    REVEAL (stąd `kind: 'if_not_caught_give_random'` bez natychmiastowego
 *    rozstrzygnięcia).
 */
export type RevealOwnershipPattern =
  | { kind: 'catch_self' }
  | { kind: 'give_to_most_regret' }
  | { kind: 'choose_opponent_give' }
  | { kind: 'if_not_caught_give_random' }
  /** ZGŁOSZONY BŁĄD: Northern Stargazer — IF_NOT_CAUGHT(SHUFFLE_INTO_SHOAL
   *  (SELF)) był BŁĘDNIE klasyfikowany identycznie jak Scrat (dawany
   *  losowemu graczowi!), bo poprzednia wersja sprawdzała TYLKO nazwę
   *  zewnętrznego wywołania (IF_NOT_CAUGHT), całkowicie ignorując TREŚĆ w
   *  środku. "jeżeli nie złowiona to powróci w tym shoalu, nikt jej nie
   *  dostaje" — ryba wraca do `shoal.hidden` (przetasowana), nie do
   *  żadnego gracza. */
  | { kind: 'if_not_caught_shuffle_back' };

function isGiveToPlayerWithMost(effect: EffectNode): boolean {
  if (effect.type !== 'call' || effect.name !== 'GIVE') return false;
  const inner = effect.args.find((a) => a.kind === 'effect');
  return !!inner && inner.kind === 'effect' && inner.value.type === 'call' && inner.value.name === 'PLAYER_WITH_MOST';
}

/** ZGŁOSZONY BŁĄD: rozróżnia treść WEWNĄTRZ IF_NOT_CAUGHT — poprzednia
 *  wersja ignorowała ją całkowicie, traktując KAŻDE IF_NOT_CAUGHT
 *  (niezależnie od zawartości) jak Scrat (daj losowemu graczowi). */
function classifyIfNotCaughtContent(inner: EffectNode | undefined): RevealOwnershipPattern {
  if (inner?.type === 'call' && inner.name === 'SHUFFLE_INTO_SHOAL') {
    return { kind: 'if_not_caught_shuffle_back' };
  }
  // Domyślnie (GIVE(SELF, RANDOM_PLAYER) — Scrat, jedyny inny znany
  // przypadek w danych) — zachowanie sprzed naprawy, teraz świadomie
  // ograniczone TYLKO do tego przypadku zamiast wszystkiego.
  return { kind: 'if_not_caught_give_random' };
}

/** Rozpoznaje kształt (bez wykonywania żadnych efektów ubocznych) — null,
 *  jeśli to zwykła zdolność, którą ma rozstrzygnąć generyczny executeEffect. */
export function detectRevealOwnershipPattern(effect: EffectNode | undefined): RevealOwnershipPattern | null {
  if (!effect) return null;

  if (effect.type === 'call' && effect.name === 'CATCH') return { kind: 'catch_self' };
  if (effect.type === 'sequence') {
    const first = effect.effects[0];
    if (first?.type === 'call' && first.name === 'CATCH') return { kind: 'catch_self' };
    if (first && isGiveToPlayerWithMost(first)) return { kind: 'give_to_most_regret' };
  }
  if (effect.type === 'call' && effect.name === 'CHOOSE_OPPONENT') return { kind: 'choose_opponent_give' };
  if (effect.type === 'call' && effect.name === 'IF_NOT_CAUGHT') {
    const inner = effect.args.find((a) => a.kind === 'effect');
    return classifyIfNotCaughtContent(inner?.kind === 'effect' ? inner.value : undefined);
  }

  return null;
}

/** Misery Stalker: gracz z NAJWIĘKSZĄ liczbą kart Regret (p.18: liczba kart,
 *  nie ich Regret Value — patrz REGRET CARDS VS. REGRET VALUE) SPOŚRÓD
 *  INNYCH graczy — NIGDY sam odkrywający (zgłoszony błąd: wcześniej
 *  odkrywający BYŁ brany pod uwagę jako możliwy odbiorca, co przeczyło
 *  zarówno opisowi zdolności w UI ("Ryba trafia do innego gracza"), jak i
 *  spójności z Scrat/Man O' War — obie te zdolności JAWNIE wykluczają
 *  odkrywającego z grona odbiorców). Zwraca null przy remisie MIĘDZY
 *  innymi graczami, oraz w grze solo (nie ma komu dać). */
export function resolveGiveToMostRegret(
  player: PlayerEngineState,
  otherPlayers: PlayerEngineState[],
): PlayerEngineState | null {
  if (otherPlayers.length === 0) return null; // solo -> nikt inny nie istnieje
  const maxRegret = Math.max(...otherPlayers.map((p) => p.regretHand.length));
  const withMax = otherPlayers.filter((p) => p.regretHand.length === maxRegret);
  return withMax.length === 1 ? withMax[0] : null;
}

/** Scrat: losowy INNY gracz (nigdy sam odkrywający — "give" implikuje komuś
 *  innemu, zgodnie z ideą przekleństwa/kary). Null w grze solo (nie ma komu dać
 *  — ZAŁOŻENIE: wtedy traktujemy to jak zwykłą koncesję, patrz fishing.ts). */
export function pickRandomOtherPlayer(otherPlayers: PlayerEngineState[], rng: () => number): PlayerEngineState | null {
  if (otherPlayers.length === 0) return null;
  return otherPlayers[Math.floor(rng() * otherPlayers.length)];
}

/** ZGŁOSZONA NOWA MECHANIKA: Siren (onReveal) — "PLAYERS_AT_SEA(MAY(DRAW_
 *  REGRET(1) -> MOVE_BOAT(DEPTH:2)))". Rozpoznaje TĘ KONKRETNĄ strukturę
 *  (jedyna karta w danych z tym kształtem — PLAYERS_AT_SEA opakowujące
 *  MAY) — zwraca `true`, jeśli pasuje, żeby fishing.ts mógł obsłużyć to
 *  jako specjalny, interaktywny wybór DLA WIELU GRACZY naraz, zamiast
 *  próbować to wykonać generycznym executeEffect (który operuje na JEDNYM
 *  graczu, nie decyduje o "kto jest at sea i kwalifikuje się"). */
export function isSirenDrawRegretMoveDepthPattern(effect: EffectNode | undefined): boolean {
  if (!effect || effect.type !== 'call' || effect.name !== 'PLAYERS_AT_SEA') return false;
  const inner = effect.args.find((a) => a.kind === 'effect');
  if (!inner || inner.kind !== 'effect' || inner.value.type !== 'call' || inner.value.name !== 'MAY') return false;
  return true;
}
