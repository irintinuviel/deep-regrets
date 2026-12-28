export type TokenType =
  | 'IDENT'      // DRAW_REGRET, RANDOM, SELF...
  | 'NUMBER'     // 1, -1, +1
  | 'STRING'     // "Can of Worms" — literał tekstowy w cudzysłowie, ze spacjami
  | 'LPAREN'
  | 'RPAREN'
  | 'COMMA'
  | 'PIPE'       // |
  | 'COLON'      // :
  | 'EQUALS'     // =
  | 'ARROW'      // ->
  | 'OR'         // literal keyword OR (word, not symbol)
  | 'EOF';

export interface Token {
  type: TokenType;
  value: string;
  pos: number;
}

/**
 * Tokenizer dla efektów zapisanych w CSV, np.:
 * "ALL_PLAYERS(COND:LOCATION=at_sea)(DISCARD_REGRET(1))"
 *
 * Rozpoznaje identyfikatory (wielkie_znaki_z_podkreśleniem oraz małe wartości
 * jak "at_sea"), liczby ze znakiem, oraz symbole strukturalne.
 */
export function tokenize(input: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  const src = input.trim();

  const isIdentStart = (c: string) => /[A-Za-z_]/.test(c);
  const isIdentChar = (c: string) => /[A-Za-z0-9_]/.test(c);
  const isDigit = (c: string) => /[0-9]/.test(c);

  while (i < src.length) {
    const c = src[i];

    if (/\s/.test(c)) {
      i++;
      continue;
    }

    if (c === '(') {
      tokens.push({ type: 'LPAREN', value: '(', pos: i });
      i++;
      continue;
    }
    if (c === ')') {
      tokens.push({ type: 'RPAREN', value: ')', pos: i });
      i++;
      continue;
    }
    if (c === ',') {
      tokens.push({ type: 'COMMA', value: ',', pos: i });
      i++;
      continue;
    }
    if (c === '|') {
      tokens.push({ type: 'PIPE', value: '|', pos: i });
      i++;
      continue;
    }
    if (c === '-' && src[i + 1] === '>') {
      tokens.push({ type: 'ARROW', value: '->', pos: i });
      i += 2;
      continue;
    }
    if ((c === '-' || c === '+') && isDigit(src[i + 1] ?? '')) {
      let j = i + 1;
      while (j < src.length && isDigit(src[j])) j++;
      tokens.push({ type: 'NUMBER', value: src.slice(i, j), pos: i });
      i = j;
      continue;
    }
    if (isDigit(c)) {
      let j = i;
      while (j < src.length && isDigit(src[j])) j++;
      tokens.push({ type: 'NUMBER', value: src.slice(i, j), pos: i });
      i = j;
      continue;
    }
    // ZGŁOSZONY BRAK: literały tekstowe w cudzysłowie (np.
    // FLIP_CARD("Can of Worms") — 3 karty ryb, Depth II/III) były wcześniej
    // po cichu ROZBIJANE na osobne tokeny IDENT po każdej spacji (parser
    // widział "Can" jako CAŁY argument, potem krztusił się na "of" jako
    // nieoczekiwanym, dodatkowym tokenie) — bo pojedynczy znak '"' nie był
    // w ogóle rozpoznawany (trafiał w domyślny fallback "i++, pomiń").
    if (c === '"') {
      let j = i + 1;
      while (j < src.length && src[j] !== '"') j++;
      const value = src.slice(i + 1, j);
      tokens.push({ type: 'STRING', value, pos: i });
      i = j + 1; // przeskocz też domykający cudzysłów
      continue;
    }
    if (c === ':') {
      tokens.push({ type: 'COLON', value: ':', pos: i });
      i++;
      continue;
    }
    if (c === '=') {
      tokens.push({ type: 'EQUALS', value: '=', pos: i });
      i++;
      continue;
    }
    if (isIdentStart(c)) {
      let j = i;
      while (j < src.length && isIdentChar(src[j])) j++;
      const value = src.slice(i, j);
      tokens.push({ type: value === 'OR' ? 'OR' : 'IDENT', value, pos: i });
      i = j;
      continue;
    }

    // Nieznany znak — pomijamy, ale nie ukrywamy błędu w silniku,
    // parser wyżej i tak oznaczy wynik jako 'unparsed' jeśli struktura się nie zgodzi.
    i++;
  }

  tokens.push({ type: 'EOF', value: '', pos: src.length });
  return tokens;
}
