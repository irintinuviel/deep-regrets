import { EngineDie, PlayerEngineState } from './types';
import { EngineError } from './errors';

export type TackleDieColor = 'green' | 'blue' | 'orange';

/**
 * PRZEBUDOWA MECHANIKI SKLEPU (na wyraźne żądanie) — zastępuje wcześniejszy
 * model "cena wg koloru, widoczne sloty". Nowe zasady dla Sklepu z Kośćmi
 * Sprzętu, podane wprost jako źródło prawdy:
 *   $1: dobierz JEDNĄ kość o losowym kolorze z worka.
 *   $3: dobierz DWIE kości z worka.
 *   $5: dobierz TRZY kości z worka.
 * Brak widocznych slotów — dobiera się "w ciemno" bezpośrednio z worka, bez
 * wcześniejszego wglądu w kolor. `TACKLE_DIE_COST` (cena wg koloru) zostaje
 * jako HISTORYCZNA stała (opisowa, do potwierdzenia z fizycznymi kartami),
 * ale NIE jest już używana do ustalania ceny zakupu.
 */
export const TACKLE_DIE_COST: Record<TackleDieColor, number> = { green: 1, blue: 2, orange: 3 };

/** Ile kości dobrać z worka dla danego progu cenowego Sklepu z Kośćmi Sprzętu. */
export const TACKLE_DICE_SHOP_DRAW_COUNT: Record<1 | 3 | 5, number> = { 1: 1, 3: 2, 5: 3 };

/**
 * Contents (p.2-3): "24 TACKLE DICE" łącznie. Rozkład kolorów POTWIERDZONY
 * (przekazany na podstawie fizycznych kości) — NIE jest już równym podziałem
 * 8/8/8, jak wcześniej zakładano.
 */
export const TOTAL_TACKLE_DICE_BY_COLOR: Record<TackleDieColor, number> = { green: 8, blue: 9, orange: 7 };

/**
 * POTWIERDZONE (na podstawie fizycznych kości) zestawy oczek per kolor —
 * każda kość ma 4 ściany z WARTOŚCIAMI Z TEJ LISTY (powtórzenia = wyższe
 * prawdopodobieństwo tej wartości). To NIE jest jednostajny rozkład 1..6:
 * np. niebieska kość pokazuje 0 dwa razy częściej niż 1 albo 2.
 */
export const TACKLE_DIE_FACES: Record<TackleDieColor, number[]> = {
  blue: [0, 0, 1, 2],
  green: [1, 1, 2, 3],
  orange: [2, 2, 3, 3],
};

/** Losuje JEDNOSTAJNIE z listy `faces` danego koloru (nie 1..6!). */
export function rollTackleDie(color: TackleDieColor, rng: () => number): number {
  const faces = TACKLE_DIE_FACES[color];
  return faces[Math.floor(rng() * faces.length)];
}

export interface TackleDiceMarketState {
  bag: TackleDieColor[];
}

function shuffleWithRng<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** SEA SETUP (p.7, zmodyfikowane): "Place all Tackle Dice into the dice bag."
 *  Nowa mechanika NIE wystawia już 4 widocznych kości na start — cały zapas
 *  zostaje w worku, dobierany "w ciemno" przez Sklep z Kośćmi Sprzętu. */
export function buildTackleDiceMarket(rng: () => number = Math.random): TackleDiceMarketState {
  const allDice: TackleDieColor[] = [];
  for (const [color, count] of Object.entries(TOTAL_TACKLE_DICE_BY_COLOR) as [TackleDieColor, number][]) {
    for (let i = 0; i < count; i++) allDice.push(color);
  }
  return { bag: shuffleWithRng(allDice, rng) };
}

/** Losuje jedną kość z worka (do Day Effects Thu/Sat albo Sklepu z Kośćmi Sprzętu). */
export function drawFromBag(market: TackleDiceMarketState, rng: () => number = Math.random): TackleDieColor | null {
  if (market.bag.length === 0) return null;
  const idx = Math.floor(rng() * market.bag.length);
  return market.bag.splice(idx, 1)[0];
}

/**
 * ZGŁOSZONY BŁĄD: poprzednia wersja (`rollAndAddDie`, usunięta) automatycznie
 * wrzucała nowo kupioną kość Tackle do Fresh Pool, jeśli tylko był tam
 * "wolny slot" wynikający z Max Dice (np. 3 Player Dice + limit 4 = 1 wolny
 * slot) — gracz NIGDY nie miał wyboru, kość aktywowała się sama, bez
 * świadomej decyzji. Poprawka: zakup TERAZ TYLKO losuje kości (zawsze, bez
 * względu na to, ile miejsca akurat daje limit Max Dice — "chcę je losować
 * niezależnie od tego na ile ilość kart regret mi nie pozwala") i zwraca je
 * BEZ dotykania stanu gracza. Wołający (GameRoom) pokazuje je na splash
 * screenie, po czym gracz JAWNIE wybiera, które z nich (ewentualnie w
 * zamian za odstawienie jednej ze swoich AKTUALNIE aktywnych kości — "mogę
 * zamienić kość gracza na kość sprzętu") mają wejść do aktywnej puli —
 * patrz `resolveTackleDicePurchaseActivation` niżej. Kości NIEwybrane w tym
 * wyborze wracają WPROST do worka (nie czekają w Spent Pool na kolejny
 * Refresh) — "Niewybrane kupione kości sprzętu znikają".
 */
export function initiateTackleDicePurchase(
  market: TackleDiceMarketState,
  player: PlayerEngineState,
  tier: 1 | 3 | 5,
  rng: () => number = Math.random,
  discount = 0,
): EngineDie[] {
  const cost = Math.max(0, tier - discount);
  if (player.fishbucks < cost) throw new EngineError(`Not enough Fishbucks: you need ${cost}$ and have ${player.fishbucks}$`);
  const count = TACKLE_DICE_SHOP_DRAW_COUNT[tier];
  if (market.bag.length === 0) throw new EngineError('The dice bag is empty');

  player.fishbucks -= cost;
  const dice: EngineDie[] = [];
  for (let i = 0; i < count; i++) {
    const color = drawFromBag(market, rng);
    if (!color) break; // worek się wyczerpał w trakcie — bierzemy, ile się dało
    dice.push({
      value: rollTackleDie(color, rng),
      maxValue: Math.max(...TACKLE_DIE_FACES[color]),
      kind: 'tackle',
      color,
      faces: TACKLE_DIE_FACES[color],
    });
  }
  return dice;
}

/**
 * Rozstrzygnięcie zakupu (po pokazaniu splash screena z wylosowanymi
 * kośćmi): gracz wybiera `activeIndices` — indeksy do LISTY POŁĄCZONEJ
 * `[...player.freshDice, ...player.spentDice, ...drawnDice]` (w TEJ
 * kolejności) — które mają wejść do NOWEJ aktywnej puli (Fresh Pool), do
 * limitu `maxDice`. To pozwala na "zamianę kości gracza na kość sprzętu"
 * (nie wybierając jednej z aktualnie aktywnych Player Dice) w JEDNYM kroku.
 * Kandydaci z zakresu `drawnDice` (indeks >= liczba dotychczasowych kości
 * gracza), którzy NIE zostali wybrani, wracają BEZPOŚREDNIO do worka
 * (`market.bag`) — nie trafiają do Spent Pool. Kandydaci z dotychczasowych
 * kości gracza (Fresh LUB Spent), którzy nie zostali wybrani, trafiają do
 * Spent Pool (dalej "istnieją", tylko nieaktywne — w tym Player Dice, które
 * NIGDY nie znikają, "kości gracza zawsze są tylko 3").
 */
export function resolveTackleDicePurchaseActivation(
  player: PlayerEngineState,
  market: TackleDiceMarketState,
  drawnDice: EngineDie[],
  activeIndices: number[],
  maxDice: number,
): void {
  const candidates = [...player.freshDice, ...player.spentDice, ...drawnDice];
  const uniqueIndices = new Set(activeIndices);
  if (uniqueIndices.size !== activeIndices.length) {
    throw new EngineError('The same die was chosen twice');
  }
  if (activeIndices.length > maxDice) {
    throw new EngineError(`You can choose up to ${maxDice} active dice`);
  }
  for (const i of activeIndices) {
    if (i < 0 || i >= candidates.length) {
      throw new EngineError(`Invalid die: ${i}`);
    }
  }

  const existingCount = player.freshDice.length + player.spentDice.length;
  const active: EngineDie[] = [];
  const spent: EngineDie[] = [];
  candidates.forEach((die, i) => {
    if (uniqueIndices.has(i)) {
      active.push(die);
      return;
    }
    if (i < existingCount) {
      spent.push(die); // dotychczasowa kość gracza, odstawiona -> Spent Pool (nie znika)
    } else if (die.color && die.color !== 'omen') {
      // nowo dobrana kość Tackle, NIEwybrana -> wraca do worka. 'omen' nigdy
      // nie powinno się tu pojawić (Amulet z Agarty ma kind='player', nie
      // 'tackle' — patrz komentarz w types.ts), ale TypeScript nie widzi tego
      // z samego typu EngineDie.color, stąd jawne wykluczenie.
      market.bag.push(die.color);
    }
  });
  player.freshDice = active;
  player.spentDice = spent;
}

