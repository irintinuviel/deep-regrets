import { EngineDie, PlayerEngineState } from './types';
import { EngineError } from './errors';

/**
 * PLAYER DICE (p.6 Player Setup: "3 Player Dice in their color"): rozkład
 * oczek POTWIERDZONY (na podstawie fizycznych kości) — 1, 2, 3 z "1"
 * podwojonym, czyli DOKŁADNIE ten sam zestaw co zielona kość Tackle (patrz
 * TACKLE_DIE_FACES.green w tackleDice.ts). Nie jest to jednostajne 1..6.
 */
export const PLAYER_DIE_FACES = [1, 1, 2, 3];

/**
 * OMEN DIE (Fish Anatomy p.15, Appendix p.27 "AMULET OF AGARTA"): "When you
 * catch it, take the red Omen Die, roll it, and put it into your Fresh Pool
 * if your Max Dice allows... Treat it exactly like a Player Die." Rozkład
 * oczek POTWIERDZONY (na podstawie fizycznej kości): 1, 2, 3, 4 — nie 1..6.
 *
 * UWAGA — świadomie NIEPODŁĄCZONE do żadnego wyzwalacza: "Amulet of Agarta"
 * to karta Depth I wg Appendix, ale NIE WYSTĘPUJE w `Deep_Regrets__Fish.csv`
 * tego projektu (sprawdzone — brak dopasowania po nazwie w całych danych).
 * Ta stała/fabryka są gotowe do użycia, gdyby karta pojawiła się w
 * przyszłych danych, ale samo złapanie-i-przyznanie kości nie ma dziś skąd
 * się wywołać.
 */
export const OMEN_DIE_FACES = [1, 2, 3, 4];

/** Fabryka kości Omen — do użycia W MOMENCIE złapania Amuletu z Agarty
 *  (obecnie nieosiągalne, patrz komentarz wyżej). kind='player' zgodnie z
 *  Appendix ("Treat it exactly like a Player Die"). */
export function createOmenDie(rng: () => number): EngineDie {
  return {
    value: OMEN_DIE_FACES[Math.floor(rng() * OMEN_DIE_FACES.length)],
    maxValue: Math.max(...OMEN_DIE_FACES),
    kind: 'player',
    color: 'omen',
    faces: OMEN_DIE_FACES,
  };
}

/** INCREMENT_DICE (ikona: strzałka w górę): obróć kość na następną wyższą
 *  wydrukowaną wartość, nie przekraczając jej maksimum (ICON REFERENCE). */
export function incrementDice(dice: EngineDie[], count: number): void {
  // Inkrementujemy najpierw kości z największym zapasem do podniesienia,
  // żeby "count" wywołań miało jak największy efekt (rulebook nie precyzuje
  // kolejności wyboru kości przy INCREMENT_DICE(2+) — gracz zwykle wybiera sam;
  // tu dajemy rozsądny domyślny porządek, silnik wywołujący może nadpisać wybór).
  const sorted = [...dice].sort((a, b) => b.maxValue - b.value - (a.maxValue - a.value));
  for (let i = 0; i < count && i < sorted.length; i++) {
    const die = sorted[i];
    die.value = Math.min(die.value + 1, die.maxValue);
  }
}

/** ZGŁOSZONA NOWA MECHANIKA: "w przypadku jakiejkolwiek ryby czy
 *  przedmiotu z increment dice chcę mieć jako gracz wybór, którą z
 *  aktywnych kości chce zwiększyć o 1" — świadomy wybór KONKRETNEJ kości
 *  (przez indeks we freshDice), w przeciwieństwie do incrementDice
 *  (automatyczna heurystyka) wyżej. Kość na maksimum jest DOZWOLONYM
 *  wyborem (rulebook nie zabrania "marnowania" wzmocnienia), po prostu
 *  nic się wtedy nie zmienia — gracz i tak MUSI wskazać jedną z
 *  aktywnych kości, wybór nie jest opcjonalny (rulebook: "Increase one
 *  Player Die you have not yet used this Round").
 */
export function incrementSpecificDie(dice: EngineDie[], freshIndex: number): void {
  if (freshIndex < 0 || freshIndex >= dice.length) {
    throw new EngineError(`Invalid die: ${freshIndex}`);
  }
  const die = dice[freshIndex];
  die.value = Math.min(die.value + 1, die.maxValue);
}

/** REFRESH_DICE (ikona: dwie strzałki): przerzuć kość, wylosuj nowy wynik.
 *  Jeśli kość ma potwierdzony rozkład (`faces` — Tackle Dice wg koloru,
 *  Omen Die), losujemy JEDNOSTAJNIE Z TEJ LISTY (powtórzone wartości = wyższe
 *  prawdopodobieństwo). W przeciwnym razie (Player Dice) — wciąż uproszczony
 *  model 1..maxValue, patrz komentarz przy EngineDie w types.ts. */
export function refreshDice(dice: EngineDie[], count: number, rng: () => number): void {
  for (let i = 0; i < count && i < dice.length; i++) {
    const die = dice[i];
    die.value = die.faces
      ? die.faces[Math.floor(rng() * die.faces.length)]
      : 1 + Math.floor(rng() * die.maxValue);
  }
}

/**
 * REFRESH_DICE (zdolność karty — glosariusz p.28: "Refresh (single action):
 * Take one of your dice from the Spent OR Fresh Pool, roll it, and put it
 * into your Fresh Pool (if your Max Dice allows)"). NIE jest to automatyczny
 * przerzut istniejącej aktywnej kości "w miejscu" (to robi `refreshDice`
 * wyżej, używane np. przez Lionfish's REROLL_REFRESH_DICE) — to ODZYSKANIE
 * jednej z NIEAKTYWNYCH (Spent Pool) kości gracza z powrotem do aktywnej
 * puli, z nową, losową wartością ("reroll to po prostu zmiana wartości
 * kości"). Gracz WYBIERA, KTÓRĄ ze swoich nieaktywnych kości chce odzyskać
 * — stąd `spentIndex`, nie automatyczny wybór.
 *
 * Rzuca, jeśli Fresh Pool jest już na limicie Max Dice (brak miejsca — karta
 * dająca REFRESH_DICE nie zwiększa samego limitu, tylko pozwala wykorzystać
 * już dostępne miejsce) albo wskazany indeks jest nieprawidłowy.
 */
export function resolveRefreshDiceChoice(
  player: PlayerEngineState,
  spentIndex: number,
  rng: () => number,
  maxDice: number,
  pool: 'spent' | 'fresh' = 'spent',
): EngineDie {
  if (pool === 'fresh') {
    // Aktywna kość jest przerzucana na miejscu, więc limit kości nie przeszkadza.
    const fresh = player.freshDice[spentIndex];
    if (!fresh) throw new EngineError(`Invalid active die: ${spentIndex}`);
    fresh.value = fresh.faces ? fresh.faces[Math.floor(rng() * fresh.faces.length)] : 1 + Math.floor(rng() * fresh.maxValue);
    return fresh;
  }
  if (player.freshDice.length >= maxDice) {
    throw new EngineError(
      `You already have the maximum of ${maxDice} active dice`,
    );
  }
  if (spentIndex < 0 || spentIndex >= player.spentDice.length) {
    throw new EngineError(`Invalid spent die: ${spentIndex}`);
  }
  const [die] = player.spentDice.splice(spentIndex, 1);
  die.value = die.faces
    ? die.faces[Math.floor(rng() * die.faces.length)]
    : 1 + Math.floor(rng() * die.maxValue);
  player.freshDice.push(die);
  return die;
}

/**
 * ZGŁOSZONY BŁĄD (skorygowane): Lionfish i podobne (onReveal,
 * CHOOSE_DICE(FRESH, 1, REROLL)) — gracz WYBIERA, KTÓRĄ ze swoich AKTYWNYCH
 * (Fresh Pool) kości przerzucić (w PRZECIWIEŃSTWIE do
 * resolveRefreshDiceChoice powyżej, który dotyczy NIEAKTYWNEJ Spent Pool).
 * Kość ZOSTAJE w Fresh Pool — tylko jej wartość się zmienia.
 */
export function resolveFreshDiceRerollChoice(
  player: PlayerEngineState,
  freshIndex: number,
  rng: () => number,
): EngineDie {
  if (freshIndex < 0 || freshIndex >= player.freshDice.length) {
    throw new EngineError(`Invalid active die: ${freshIndex}`);
  }
  const die = player.freshDice[freshIndex];
  die.value = die.faces
    ? die.faces[Math.floor(rng() * die.faces.length)]
    : 1 + Math.floor(rng() * die.maxValue);
  return die;
}

/** SET_DICE_MAX: ustawia wskazaną świeżą kość na jej najwyższą wartość. */
export function setFreshDieToMax(dice: EngineDie[], freshIndex: number): void {
  const die = dice[freshIndex];
  if (!die) throw new EngineError(`Invalid die: ${freshIndex}`);
  if (die.value >= die.maxValue) throw new EngineError('That die is already at its highest value');
  die.value = die.maxValue;
}

function requireDistinct(indices: number[]): void {
  if (new Set(indices).size !== indices.length) throw new EngineError('Choose different dice');
}

/** Ile różnych kości gracz może naraz odświeżyć: nieaktywne tylko w ramach Max Dice. */
export function refreshableDiceCount(player: PlayerEngineState, count: number, maxDice: number): number {
  const room = Math.max(0, maxDice - player.freshDice.length);
  return Math.min(count, player.freshDice.length + Math.min(player.spentDice.length, room));
}

/** "Refresh N dice": gracz wskazuje N różnych kości, potem rzuca wszystkimi naraz. */
export function refreshChosenDice(
  player: PlayerEngineState,
  chosen: { spentIndices: number[]; freshIndices: number[] },
  rng: () => number,
  maxDice: number,
  count: number,
): EngineDie[] {
  const { spentIndices, freshIndices } = chosen;
  requireDistinct(spentIndices);
  requireDistinct(freshIndices);
  const needed = refreshableDiceCount(player, count, maxDice);
  if (spentIndices.length + freshIndices.length !== needed) {
    throw new EngineError(`Choose exactly ${needed} ${needed === 1 ? 'die' : 'dice'}`);
  }
  if (spentIndices.some((i) => !player.spentDice[i])) throw new EngineError('Invalid spent die');
  if (freshIndices.some((i) => !player.freshDice[i])) throw new EngineError('Invalid active die');
  if (spentIndices.length > Math.max(0, maxDice - player.freshDice.length)) {
    throw new EngineError(`You can have at most ${maxDice} active dice`);
  }
  const rolled = freshIndices.map((i) => resolveRefreshDiceChoice(player, i, rng, maxDice, 'fresh'));
  // Od najwyższego indeksu, żeby wyjęcie jednej kości nie przesuwało następnych.
  for (const i of [...spentIndices].sort((a, b) => b - a)) rolled.push(resolveRefreshDiceChoice(player, i, rng, maxDice));
  return rolled;
}

/** "Reroll N": N różnych aktywnych kości, jeden wspólny rzut. */
export function rerollChosenFreshDice(player: PlayerEngineState, freshIndices: number[], rng: () => number, count: number): EngineDie[] {
  requireDistinct(freshIndices);
  const needed = Math.min(count, player.freshDice.length);
  if (freshIndices.length !== needed) throw new EngineError(`Choose exactly ${needed} ${needed === 1 ? 'die' : 'dice'}`);
  if (freshIndices.some((i) => !player.freshDice[i])) throw new EngineError('Invalid active die');
  return freshIndices.map((i) => resolveFreshDiceRerollChoice(player, i, rng));
}
