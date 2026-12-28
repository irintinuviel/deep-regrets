/**
 * Model AST dla mini-DSL-a, w którym zapisane są zdolności kart w CSV, np.:
 *
 *   "INCREMENT_DICE(1) | DISCARD_REGRET(2, RANDOM)"
 *   "COINFLIP(HEADS:DISCARD_REGRET(3) | TAILS:DRAW_REGRET(1))"
 *   "CHOOSE(INCREMENT_DICE(1) OR DISCARD_REGRET(1, RANDOM))"
 *   "ALL_PLAYERS(COND:LOCATION=at_sea)(DISCARD_REGRET(1))"
 *   "GIVE(SELF, PLAYER_WITH_MOST(REGRET)) | IF_TIED(DISCARD_SELF)"
 *
 * Parser (parser/effectParser.ts) zamienia te stringi na drzewo EffectNode,
 * które silnik reguł (server/engine) może wykonać deterministycznie,
 * bez parsowania stringów w runtime.
 */

/** Argument wywołania efektu: liczba, identyfikator, warunek, lub zagnieżdżony efekt. */
export type EffectArg =
  | { kind: 'number'; value: number }
  | { kind: 'ident'; value: string } // np. RANDOM, SELF, MOUNTED_FISH
  | { kind: 'string'; value: string } // np. "Can of Worms" — literał w cudzysłowie
  | { kind: 'condition'; key: string; value: string } // COND:SIZE=small / REQ:LOCATION=port
  | { kind: 'effect'; value: EffectNode };

/** Pojedyncze wywołanie efektu, np. DRAW_REGRET(1) albo DISCARD_FISH(1, COND:SIZE=small). */
export interface EffectCall {
  type: 'call';
  name: string; // np. 'DRAW_REGRET', 'INCREMENT_DICE', 'ALL_PLAYERS'
  args: EffectArg[];
}

/** Sekwencja efektów rozdzielonych "|" — wykonywane po kolei, wszystkie. */
export interface EffectSequence {
  type: 'sequence';
  effects: EffectNode[];
}

/** Wybór gracza: "CHOOSE(A OR B)" / "CHOOSE_ONE(A OR B)" — gracz wybiera jedną opcję. */
export interface EffectChoice {
  type: 'choice';
  options: EffectNode[];
}

/** Rzut Fishcoinem: "COINFLIP(HEADS:X | TAILS:Y)" (p.15 rulebooka). */
export interface EffectCoinflip {
  type: 'coinflip';
  heads: EffectNode;
  tails: EffectNode;
}

/** Wiązanie wyzwalacza z efektem, używane np. w modyfikatorach pasywnych:
 *  "MODIFIER:PASSIVE(TRIGGER:BEFORE_DRAW_REGRET -> DRAW_REGRET(+1))" */
export interface EffectTriggerBinding {
  type: 'trigger_binding';
  trigger: string;
  effect: EffectNode;
}

/**
 * Warunek wstępny na poziomie całej zdolności: "REQ:LOCATION=port | RETURN_TO_HAND(...)".
 * W odróżnieniu od `condition` (EffectArg) — który filtruje CEL wewnątrz wywołania
 * (np. DISCARD_FISH(1, COND:SIZE=small) filtruje którą rybę odrzucić) — `guard`
 * opakowuje całą resztę zdolności warunkiem jej użycia (np. "tego przedmiotu można
 * użyć tylko w Porcie"). REQ = wymóg lokalizacji/kontekstu, COND = warunek stanu gry.
 */
export interface EffectGuard {
  type: 'guard';
  prefix: 'REQ' | 'COND';
  key: string;
  value: string;
  effect: EffectNode;
}

export type EffectNode =
  | EffectCall
  | EffectSequence
  | EffectChoice
  | EffectCoinflip
  | EffectTriggerBinding
  | EffectGuard
  | UnparsedEffect;

/** Zestaw sparsowanych efektów per-trigger (reveal/catch/eaten to jedno pole każdy, persistent może mieć wiele). */
export interface ParsedAbilities {
  reveal?: EffectNode;
  catch?: EffectNode;
  eaten?: EffectNode;
  /** Efekty "persistent" nie mają osobnej kolumny w CSV Fish — pojawiają się
   *  jako część reveal (np. UNTIL_END_OF_TURN(...)) i są oznaczane heurystycznie
   *  przy parsowaniu (patrz parser/effectParser.ts -> extractPersistent). */
  persistent?: EffectNode[];
}

/** Efekt, którego parser nie rozpoznał w pełni — zachowujemy surowy tekst,
 *  żeby żadne dane się nie zgubiły, i oznaczamy do ręcznego review. */
export interface UnparsedEffect {
  type: 'unparsed';
  raw: string;
  reason: string;
}

export function isUnparsed(node: unknown): node is UnparsedEffect {
  return !!node && typeof node === 'object' && (node as any).type === 'unparsed';
}
