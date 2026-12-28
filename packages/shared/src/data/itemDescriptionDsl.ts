/**
 * Opisy zdolności Rodów/Reeli/wybranych Supply są w CSV zapisane wolnym językiem
 * naturalnym (kolumna "Column 4"), bo projektant kart pisał je jako tekst na kartę,
 * nie jako DSL. Tu ręcznie "tłumaczymy" ten tekst na ten sam DSL, który parser
 * już rozumie dla Fish/Dink — więc silnik gry wykonuje je dokładnie tym samym
 * mechanizmem, bez drugiej, równoległej ścieżki wykonania.
 *
 * Dlaczego ręcznie, a nie auto-parse z angielskiego tekstu?
 * Bo naturalny język na kartach jest wieloznaczny ("your first fish each day" —
 * to nie jest coś, co dałoby się jednoznacznie sparsować bez NLP). Ręczne
 * przepisanie 19 opisów jest tańsze i bezpieczniejsze niż budowanie NLP,
 * a przewaga nad pisaniem 19 bespoke funkcji w silniku pozostaje: nowe wywołania
 * (ONCE_PER_DAY, ALL_FISH, SET_DICE_MAX...) są generyczne i wielokrotnego użytku.
 *
 * Karty NIEOBECNE w tej mapie (np. Cloche, i008) są świadomie pominięte —
 * patrz rules/itemBespokeHandlers.ts i README, sekcja "Ograniczenia DSL".
 */
export const ITEM_DESCRIPTION_DSL: Record<string, string> = {
  // --- Reele: manipulacja kośćmi, raz dziennie ---
  i010: 'ONCE_PER_DAY(REQ:LOCATION=sea)(MOVE_DEPTH(-1))', // Reel of the Infinite
  i011: 'RETAIN_DICE_VALUE', // Bone Wheel — pasywne, zawsze aktywne
  i012: 'MODIFIER:PASSIVE(TRIGGER:ON_DRAW_DINK -> DRAW_DINK(3))', // Centerpin Wheel
  i013: 'ONCE_PER_DAY(SET_DICE_MAX(2))', // Manifold Reel
  i014: 'ONCE_PER_DAY(REROLL_DICE(ANY, COND:UNTIL_MIN_VALUE=2))', // Reel of Fortune
  i015: 'ONCE_PER_DAY(REQ:LOCATION=sea)(SET_DEPTH(2))', // Reel of the Deep
  i016: 'ONCE_PER_DAY(SET_DICE_MAX(3))', // Abyssal Reel
  i017: 'ONCE_PER_DAY(REROLL_DICE(ANY))', // Solid Brass Reel
  i018: 'ONCE_PER_DAY(SET_DICE_MAX(1))', // Stop-Latch
  i019: 'ONCE_PER_DAY(REROLL_DICE(2))', // Wood and Brass Reel

  // --- Rody: modyfikator trudności (persistent, filtrowany po rybie) ---
  i020: 'FIRST_CATCH_OF_DAY(ADD_DIFFICULTY(-2))', // Lucky Pole
  i021: 'FOUL_FISH(ADD_DIFFICULTY(-1))', // Rod of Manchineel
  i022: 'ALL_FISH(ADD_DIFFICULTY(-1))', // Narwhal Rod
  i023: 'FAIR_FISH(ADD_DIFFICULTY(-1))', // Rod of Fortune
  i024: 'IGNORE_ABILITIES(REVEAL, CATCH)', // Rod of the Dead
  i025: 'PEEK_SHOAL(2, COND:PLACEMENT=reorder)', // Rod of the Deep
  i026: 'PEEK_SHOAL(3, COND:PLACEMENT=reorder)', // Rod of the Infinite
  i027: 'SMALL_FISH(ADD_DIFFICULTY(-1))', // Split Bamboo Pole
  i028: 'LARGE_FISH(ADD_DIFFICULTY(-1))', // Trolling Rod
  i029: 'MIDDLING_FISH(ADD_DIFFICULTY(-1))', // Wood and Brass Rod

  // --- Supply z opisem zamiast DSL w CSV ---
  i030: 'PEEK_SHOAL(1, COND:PLACEMENT=top_or_bottom)', // Can of Worms (p.10)
  i040: 'PEEK_COLUMN(1)', // Curious Spyglass
  i041: 'MOVE_DEPTH(-1)', // Halley's Diving Bell
  i042: 'REVEAL_SHOAL(3, COND:PLACEMENT=reorder)', // Diving Lantern

  // i031 Lifeboat celowo pominięty — "Make Port from Sea" to nie efekt przedmiotu,
  // to osobna, w pełni opisana reguła rdzenia gry (Abandon Ship, p.10-11),
  // silnik implementuje ją bezpośrednio w dayPhaseMachine, nie przez DSL przedmiotu.
};
