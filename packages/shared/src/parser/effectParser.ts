import { tokenize, Token, TokenType } from './tokenizer';
import {
  EffectNode,
  EffectArg,
  EffectCall,
  EffectChoice,
  EffectCoinflip,
  EffectTriggerBinding,
  UnparsedEffect,
} from '../types/effects';

/** Nazwy efektów, które w CHOOSE/CHOOSE_ONE traktujemy jako spójniki-słowa, nie wartości. */
const CHOICE_NAMES = new Set(['CHOOSE', 'CHOOSE_ONE']);

class ParseError extends Error {}

/** Rozdziela tokeny na segmenty wg danego typu tokenu, ignorując wystąpienia wewnątrz nawiasów. */
function splitTopLevel(tokens: Token[], type: TokenType): Token[][] {
  const segments: Token[][] = [];
  let depth = 0;
  let current: Token[] = [];
  for (const tok of tokens) {
    if (tok.type === 'LPAREN') depth++;
    if (tok.type === 'RPAREN') depth--;
    if (tok.type === type && depth === 0) {
      segments.push(current);
      current = [];
      continue;
    }
    current.push(tok);
  }
  segments.push(current);
  return segments;
}

/** Wyciąga zawartość pierwszej zbalansowanej grupy nawiasów zaczynającej się na danym indeksie LPAREN. */
function extractGroup(tokens: Token[], startIdx: number): { inner: Token[]; nextIdx: number } {
  if (tokens[startIdx]?.type !== 'LPAREN') {
    throw new ParseError(`Oczekiwano '(' na pozycji tokenu ${startIdx}`);
  }
  let depth = 0;
  let i = startIdx;
  for (; i < tokens.length; i++) {
    if (tokens[i].type === 'LPAREN') depth++;
    if (tokens[i].type === 'RPAREN') {
      depth--;
      if (depth === 0) break;
    }
  }
  if (depth !== 0) throw new ParseError('Niezbalansowane nawiasy');
  return { inner: tokens.slice(startIdx + 1, i), nextIdx: i + 1 };
}

function trimEof(tokens: Token[]): Token[] {
  return tokens.filter((t) => t.type !== 'EOF');
}

/** Rozpoznaje wzorzec "PREFIX:KEY=VALUE" (np. COND:SIZE=small, REQ:LOCATION=port,
 *  COND:MIN_VALUE=2) jako CAŁOŚĆ podanego segmentu tokenów. VALUE może być
 *  identyfikatorem lub liczbą. Zwraca null, jeśli segment nie pasuje. */
function matchConditionSegment(
  segment: Token[],
): { prefix: string; key: string; value: string } | null {
  const toks = trimEof(segment);
  if (
    toks.length === 5 &&
    toks[0].type === 'IDENT' &&
    toks[1].type === 'COLON' &&
    toks[2].type === 'IDENT' &&
    toks[3].type === 'EQUALS' &&
    (toks[4].type === 'IDENT' || toks[4].type === 'NUMBER')
  ) {
    return { prefix: toks[0].value, key: toks[2].value, value: toks[4].value };
  }
  // ZGŁOSZONY BRAK: prostszy wzorzec KEY:VALUE (BEZ znaku '=') — np.
  // "DURATION:TURN" (Porcupine Fish), "TARGET:FOUL_FISH" (Orca/Eversquid) —
  // 3 tokeny zamiast 5. Reużywamy TEN SAM kind:'condition' (prefix pusty,
  // bo nie ma go w tym wzorcu), żeby nie mnożyć typów argumentów bez
  // potrzeby — wywołujący (executeEffect.ts) i tak identyfikuje po `key`.
  if (
    toks.length === 3 &&
    toks[0].type === 'IDENT' &&
    toks[1].type === 'COLON' &&
    (toks[2].type === 'IDENT' || toks[2].type === 'NUMBER')
  ) {
    return { prefix: '', key: toks[0].value, value: toks[2].value };
  }
  return null;
}

/** Parsuje pojedynczy argument wywołania (pozycja w liście rozdzielonej przecinkami). */
function parseArg(segment: Token[]): EffectArg {
  const toks = trimEof(segment);
  if (toks.length === 0) throw new ParseError('Pusty argument');

  // Liczba: NUMBER
  if (toks.length === 1 && toks[0].type === 'NUMBER') {
    return { kind: 'number', value: Number(toks[0].value) };
  }

  // ZGŁOSZONY BRAK: literał tekstowy w cudzysłowie (np.
  // FLIP_CARD("Can of Worms")) — tokenizer TERAZ poprawnie zwraca to jako
  // JEDEN token STRING (patrz tokenizer.ts), tutaj tylko go opakowujemy.
  if (toks.length === 1 && toks[0].type === 'STRING') {
    return { kind: 'string', value: toks[0].value };
  }

  // Warunek: IDENT ':' IDENT '=' IDENT   (np. COND:SIZE=small, REQ:LOCATION=port)
  const condMatch = matchConditionSegment(toks);
  if (condMatch) {
    return { kind: 'condition', key: condMatch.key, value: condMatch.value };
  }

  // Prosty identyfikator bez nawiasów: RANDOM, SELF, PEEK, MOUNTED_FISH, REGRET...
  if (toks.length === 1 && toks[0].type === 'IDENT') {
    return { kind: 'ident', value: toks[0].value };
  }

  // W przeciwnym razie to zagnieżdżony efekt (wywołanie, choice, coinflip,
  // trigger binding) — ALBO SEKWENCJA kilku takich, rozdzielona '|' (np.
  // wewnątrz MODIFIER:PASSIVE(...) na Orca/Eversquid/Gloom Orphan: "A(...) |
  // (B -> C)"). ZGŁOSZONY BRAK: wcześniej `parseTerm` dostawał WSZYSTKIE
  // tokeny naraz (z nierozkonsumowanym '|' w środku), parsował TYLKO
  // pierwszy człon, po czym krztusił się na "nieoczekiwanych tokenach" —
  // reszta segmentu nigdy nie była brana pod uwagę. Sprawdzamy TOP-LEVEL
  // PIPE (nie wewnątrz zagnieżdżonych nawiasów — splitTopLevel to
  // gwarantuje) PRZED wywołaniem parseTerm.
  const pipeSegments = splitTopLevel(toks, 'PIPE');
  if (pipeSegments.length > 1) {
    const sequence: EffectNode = { type: 'sequence', effects: pipeSegments.map((seg) => parseTerm(seg)) };
    return { kind: 'effect', value: sequence };
  }
  return { kind: 'effect', value: parseTerm(toks) };
}

/** Parsuje listę argumentów rozdzieloną przecinkami (na poziomie top-level danej grupy nawiasów). */
function parseArgList(inner: Token[]): EffectArg[] {
  const trimmed = trimEof(inner);
  if (trimmed.length === 0) return [];
  return splitTopLevel(trimmed, 'COMMA').map(parseArg);
}

/** Parsuje "term": pojedyncze wywołanie efektu, choice, coinflip lub trigger binding. */
function parseTerm(tokens: Token[]): EffectNode {
  const toks = trimEof(tokens);
  if (toks.length === 0) throw new ParseError('Pusty term');

  // ZGŁOSZONY BRAK: OPAKOWUJĄCE (redundantne, grupujące) nawiasy wokół
  // CAŁEGO termu, np. "(TRIGGER:BEFORE_DRAW_REGRET -> DRAW_REGRET(+1))"
  // (Gloom Orphan, wewnątrz sekwencji rozdzielonej '|') — jeśli PIERWSZY
  // token to '(' i JEGO domykający ')' jest OSTATNIM tokenem (nie jakimś
  // wcześniejszym, co oznaczałoby, że to nawiasy WYWOŁANIA, nie grupowania),
  // zdejmujemy je i parsujemy zawartość jako zwykły term.
  if (toks[0]?.type === 'LPAREN') {
    const { inner, nextIdx } = extractGroup(toks, 0);
    if (nextIdx === toks.length) {
      return parseTerm(inner);
    }
  }

  if (toks[0].type !== 'IDENT') {
    throw new ParseError(`Oczekiwano identyfikatora na początku, dostałem: ${toks[0].type}`);
  }

  // IDENT ':' IDENT '->' <effect...>   -- trigger binding, np. TRIGGER:BEFORE_DRAW_REGRET -> DRAW_REGRET(+1)
  if (toks[1]?.type === 'COLON' && toks[2]?.type === 'IDENT' && toks[3]?.type === 'ARROW') {
    const effect = parseTerm(toks.slice(4));
    const binding: EffectTriggerBinding = { type: 'trigger_binding', trigger: toks[2].value, effect };
    return binding;
  }

  // ZGŁOSZONY BRAK: prostszy wzorzec IDENT '->' <effect...> (BEZ dwukropka)
  // — np. Iron Coffin (Depth II, wewnątrz MODIFIER:PASSIVE): "ANYTIME ->
  // OFFER_TO_PLAYER(...)". Reużywamy TEN SAM typ węzła trigger_binding,
  // sam identyfikator ("ANYTIME") staje się nazwą wyzwalacza.
  if (toks[1]?.type === 'ARROW') {
    const effect = parseTerm(toks.slice(2));
    const binding: EffectTriggerBinding = { type: 'trigger_binding', trigger: toks[0].value, effect };
    return binding;
  }

  // Nazwa złożona: IDENT ':' IDENT '(' ...   -- np. MODIFIER:PASSIVE(...)
  let name = toks[0].value;
  let cursor = 1;
  if (toks[1]?.type === 'COLON' && toks[2]?.type === 'IDENT' && toks[3]?.type === 'LPAREN') {
    name = `${toks[0].value}:${toks[2].value}`;
    cursor = 3;
  }

  // Specjalna forma: CHOOSE(...) / CHOOSE_ONE(...) rozdzielone słowem OR —
  // ZGŁOSZONY BRAK: Abyssal Star (Depth III) zapisuje opcje przez PRZECINEK
  // ("CHOOSE(PEEK_ROW, PEEK_COLUMN)"), nie słowo OR — próbujemy OR
  // najpierw (zachowanie wsteczne), a jeśli nie znaleziono ŻADNEGO (1
  // segment), spadamy do przecinka.
  if (CHOICE_NAMES.has(name)) {
    if (toks[cursor]?.type !== 'LPAREN') throw new ParseError(`${name} wymaga nawiasu`);
    const { inner } = extractGroup(toks, cursor);
    const innerTrimmed = trimEof(inner);
    let optionSegments = splitTopLevel(innerTrimmed, 'OR');
    if (optionSegments.length === 1) {
      optionSegments = splitTopLevel(innerTrimmed, 'COMMA');
    }
    const options = optionSegments.map((seg) => parseTerm(seg));
    const choice: EffectChoice = { type: 'choice', options };
    return choice;
  }

  // Specjalna forma: COINFLIP(HEADS:X | TAILS:Y)
  if (name === 'COINFLIP') {
    if (toks[cursor]?.type !== 'LPAREN') throw new ParseError('COINFLIP wymaga nawiasu');
    const { inner } = extractGroup(toks, cursor);
    const sides = splitTopLevel(trimEof(inner), 'PIPE');
    if (sides.length !== 2) throw new ParseError('COINFLIP oczekuje dokładnie HEADS: i TAILS:');
    const parseSide = (side: Token[], label: string): EffectNode => {
      const s = trimEof(side);
      if (s[0]?.type !== 'IDENT' || s[0].value !== label || s[1]?.type !== 'COLON') {
        throw new ParseError(`Oczekiwano "${label}:" w COINFLIP`);
      }
      return parseTerm(s.slice(2));
    };
    const coinflip: EffectCoinflip = {
      type: 'coinflip',
      heads: parseSide(sides[0], 'HEADS'),
      tails: parseSide(sides[1], 'TAILS'),
    };
    return coinflip;
  }

  // Generyczne wywołanie: nazwa + zero lub więcej grup nawiasów, np.
  // ALL_PLAYERS(COND:LOCATION=at_sea)(DISCARD_REGRET(1)) -> dwie grupy, argumenty łączone
  const args: EffectArg[] = [];
  let idx = cursor;
  let sawAnyParen = false;
  while (toks[idx]?.type === 'LPAREN') {
    sawAnyParen = true;
    const { inner, nextIdx } = extractGroup(toks, idx);
    args.push(...parseArgList(inner));
    idx = nextIdx;
  }
  if (idx !== toks.length) {
    throw new ParseError(`Nieoczekiwane tokeny po wywołaniu ${name}`);
  }
  if (!sawAnyParen) {
    // Wywołanie bez nawiasów w ogóle, np. DISCARD_SELF, FLIP_SELF, DISPLAY_FACE_UP
    return { type: 'call', name, args: [] } satisfies EffectCall;
  }
  return { type: 'call', name, args } satisfies EffectCall;
}

/**
 * Parsuje pełny string efektu z CSV (może zawierać wiele efektów rozdzielonych "|").
 * Nigdy nie rzuca wyjątku na zewnątrz — nierozpoznane fragmenty stają się UnparsedEffect,
 * żeby dane karty nigdy nie "zniknęły" przez błąd parsera.
 */
export function parseEffectString(raw: string): EffectNode {
  const cleaned = raw.trim();
  if (cleaned.length === 0) {
    throw new ParseError('parseEffectString: pusty string (użyj parseEffectStringOrNull)');
  }
  try {
    const tokens = tokenize(cleaned);
    const segments = splitTopLevel(trimEof(tokens), 'PIPE');

    // Wiodący guard: "REQ:LOCATION=port | RETURN_TO_HAND(MOUNTED_FISH)" — pierwszy
    // segment to warunek użycia całej reszty zdolności, nie samodzielna akcja.
    const guardMatch = matchConditionSegment(segments[0]);
    if (guardMatch && (guardMatch.prefix === 'REQ' || guardMatch.prefix === 'COND')) {
      const restSegments = segments.slice(1);
      if (restSegments.length === 0) {
        throw new ParseError('Guard bez efektu następującego po nim');
      }
      const effect =
        restSegments.length === 1
          ? parseTerm(restSegments[0])
          : ({ type: 'sequence', effects: restSegments.map((seg) => parseTermSafe(seg, cleaned)) } as const);
      return {
        type: 'guard',
        prefix: guardMatch.prefix as 'REQ' | 'COND',
        key: guardMatch.key,
        value: guardMatch.value,
        effect,
      };
    }

    if (segments.length === 1) {
      return parseTerm(segments[0]);
    }
    return { type: 'sequence', effects: segments.map((seg) => parseTermSafe(seg, cleaned)) };
  } catch (err) {
    return unparsed(cleaned, err);
  }
}

function parseTermSafe(segment: Token[], originalRaw: string): EffectNode {
  try {
    return parseTerm(segment);
  } catch (err) {
    return unparsed(originalRaw, err);
  }
}

function unparsed(raw: string, err: unknown): UnparsedEffect {
  return {
    type: 'unparsed',
    raw,
    reason: err instanceof Error ? err.message : String(err),
  };
}

/** Wersja tolerująca puste/undefined pola z CSV (większość kolumn w Fish/Item/Dink jest opcjonalna). */
export function parseEffectStringOrNull(raw: string | undefined | null): EffectNode | undefined {
  if (!raw || raw.trim().length === 0) return undefined;
  return parseEffectString(raw);
}
