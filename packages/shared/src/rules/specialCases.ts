/**
 * Niektóre ryby mają w CSV (kolumna "conditions") wolnotekstowy warunek
 * specjalny, którego NIE da się sensownie ująć w gramatyce DSL efektów
 * (to nie efekt do "wykonania", tylko dodatkowa REGUŁA rządząca krokiem PAY
 * — patrz FishAnatomy p.11 NOTE: "unless it has an ability that states it
 * must be caught with exactly a certain number of dice").
 *
 * W CSV Depth I występuje dokładnie JEDEN taki przypadek: Day Octopus,
 * "must be caught with exactly one die" — ale parser poniżej jest CELOWO
 * generyczny (rozpoznaje słowne i cyfrowe formy liczby), nie zahardkodowany
 * pod tę jedną kartę, żeby obsłużyć podobne karty, gdyby pojawiły się w
 * przyszłych danych (Depth II/III, ekspansje) bez zmian w silniku.
 */

const WORD_TO_NUMBER: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
};

/** Wyciąga wymaganą DOKŁADNĄ liczbę kości z wolnotekstowego warunku, np.
 *  "must be caught with exactly one die" -> 1, "...exactly 2 dice" -> 2.
 *  Zwraca null, jeśli tekst nie pasuje do tego wzorca (albo warunku brak) —
 *  wtedy PAY działa normalnie, bez dodatkowego ograniczenia. */
export function parseExactDiceRequirement(specialCondition: string | undefined): number | null {
  if (!specialCondition) return null;
  const match = specialCondition.toLowerCase().match(/exactly\s+(\w+)\s+di(?:e|ce)\b/);
  if (!match) return null;
  const token = match[1];
  if (/^\d+$/.test(token)) return parseInt(token, 10);
  return WORD_TO_NUMBER[token] ?? null;
}

/**
 * Kolejny wolnotekstowy warunek z kolumny "conditions" (Depth II/III):
 * "reveal a large fish from your hand to catch this automatically",
 * "reveal a shark from your hand to catch this automatically",
 * "discard a large fish from your hand to catch this automatically",
 * 'reveal a fish "Two Face" from your hand to catch this automatically'.
 * Na wyraźne żądanie ("obsłuż podobnie wszystkie takie przypadki
 * 'reveal…'"): OPCJONALNA wymiana — jeśli gracz MA w ręce pasującą rybę,
 * może (wybór, nie automat) pokazać/odrzucić ją, żeby złowić odkrytą rybę
 * BEZ wydawania kości. "reveal" = ryba ZOSTAJE w ręce (tylko pokazana jako
 * dowód), "discard" = ryba faktycznie znika z ręki (Giant Isopod).
 */
export interface HandTradeCondition {
  verb: 'reveal' | 'discard';
  matchType: 'size' | 'name_contains' | 'name_exact';
  matchValue: string;
}

export function parseHandTradeCondition(specialCondition: string | undefined): HandTradeCondition | null {
  if (!specialCondition) return null;
  const text = specialCondition.toLowerCase();
  const match = text.match(/(reveal|discard) a (?:fish "([^"]+)"|(large) fish|(\w+)) from your hand to catch this automatically/);
  if (!match) return null;
  const verb = match[1] as 'reveal' | 'discard';
  if (match[2]) return { verb, matchType: 'name_exact', matchValue: match[2] };
  if (match[3]) return { verb, matchType: 'size', matchValue: match[3] };
  if (match[4]) return { verb, matchType: 'name_contains', matchValue: match[4] };
  return null;
}

import { fishHasPreventSell } from '../engine/mountedPassiveAbilities';
import { FishCard } from '../types/fish';

/** Znajduje PIERWSZĄ rybę w ręce gracza pasującą do warunku wymiany
 *  (patrz parseHandTradeCondition) — undefined, jeśli żadna nie pasuje.
 *  ZGŁOSZONE SKORYGOWANIE: "nie dało się jej pozbyć" (Orca/Eversquid) —
 *  dla verb='discard' (Giant Isopod: "discard a large fish from your
 *  hand" — Orca JEST large, mogłaby zostać wybrana i utracona TYM
 *  mechanizmem) WYKLUCZAMY ryby z PREVENT_SELL. Dla verb='reveal' nie ma
 *  to znaczenia — ryba NIE jest usuwana z ręki, tylko pokazywana jako dowód. */
export function findMatchingHandFish(hand: FishCard[], condition: HandTradeCondition): FishCard | undefined {
  const eligible = condition.verb === 'discard' ? hand.filter((f) => !fishHasPreventSell(f)) : hand;
  if (condition.matchType === 'size') {
    return eligible.find((f) => f.size?.toLowerCase() === condition.matchValue);
  }
  if (condition.matchType === 'name_contains') {
    return eligible.find((f) => f.name.toLowerCase().includes(condition.matchValue));
  }
  return eligible.find((f) => f.name.toLowerCase() === condition.matchValue);
}

/**
 * ZGŁOSZONY BRAK: Sub Matriarch (specialCondition, nie standardowe
 * abilities) — "MODIFY_DIFFICULTY(SELF, +1 * COUNT(HAND, TYPE:FISH))".
 * Jedyna karta w danych z TYM konkretnym wzorcem "+1 za każdą rybę w
 * ręce" — całkowicie nieobsłużona (surowy string DSL, żaden parser go
 * nie interpretował). Zwraca `true`, jeśli tekst warunku pasuje do tego
 * wzorca (rozpoznawanie PO TREŚCI, nie po nazwie karty — analogicznie do
 * pozostałych funkcji w tym pliku).
 */
export function isHandFishCountDifficultyPattern(specialCondition: string | null | undefined): boolean {
  if (!specialCondition) return false;
  return /MODIFY_DIFFICULTY\(SELF,\s*\+1\s*\*\s*COUNT\(HAND,\s*TYPE:FISH\)\)/i.test(specialCondition);
}
