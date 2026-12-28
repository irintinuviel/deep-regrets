import { ItemCard } from '../types/item';
import { PlayerEngineState } from './types';
import { EngineError } from './errors';

/**
 * PRZEBUDOWA MECHANIKI SKLEPÓW (na wyraźne żądanie, zastępuje wcześniejszy
 * model "widoczne sloty, kup za stałą cenę z p.16-17 rulebooka"). Nowe
 * zasady, podane wprost i potraktowane jako źródło prawdy (prawdopodobnie
 * z fizycznej planszy Portu, bardziej szczegółowej niż zsumowany tekst
 * rulebooka, do którego mam dostęp):
 *
 * TRZY OSOBNE SKLEPY, każdy odwiedzalny TYLKO RAZ DZIENNIE:
 *  - Sklep z Wędkami i Kołowrotkami (osobne talie Rod/Reel, WSPÓLNY limit
 *    odwiedzin — jedna transakcja na dzień, z JEDNEJ z dwóch talii):
 *      $1: dobierz wierzchnią kartę, zatrzymaj ją.
 *      $3: dobierz TRZY karty, zatrzymaj JEDNĄ, resztę wtasuj do talii.
 *      $5: dobierz PIĘĆ kart, zatrzymaj DWIE, resztę wtasuj do talii.
 *  - Sklep z Zapasami (talia Supply):
 *      $1: dobierz wierzchnią kartę, zatrzymaj ją.
 *      $3: dobierz TRZY karty, zatrzymaj DWIE, resztę wtasuj do talii.
 *      $5: dobierz PIĘĆ kart, zatrzymaj TRZY, resztę wtasuj do talii.
 *  - Sklep z Kośćmi Sprzętu (Tackle Dice, worek):
 *      $1: dobierz JEDNĄ kość o losowym kolorze z worka.
 *      $3: dobierz DWIE kości z worka.
 *      $5: dobierz TRZY kości z worka.
 *
 * ZAŁOŻENIE (do potwierdzenia): "Sprzęt dobierany jest po deklaracji
 * wyprawy na morze... Pozostają tylko przez ten dzień" — odczytuję to jako:
 * Rody/Reele zdobyte w Sklepie z Wędkami i Kołowrotkami są TYMCZASOWE,
 * tracone na koniec dnia (nie trafiają do trwałej kolekcji jak wcześniej) —
 * implementowane jako reset `ownedRods`/`ownedReels`/`equippedRod`/
 * `equippedReel` przy Red Sky at Morning (dayStart.ts). Supply items NIE są
 * tym objęte (wzmianka dotyczy wyłącznie "Sprzętu" = Rod/Reel) — zostają
 * trwałe w ekwipunku, jak dotychczas, do czasu ręcznego zużycia.
 */

// ZGŁOSZONE ŻĄDANIE: "Sklep z wędkami i sklep z kołowrotkami to mają być
// oddzielne sklepy" — wcześniej połączone jako jeden 'rodReel' z parametrem
// `which` do rozróżnienia talii, dzielące WSPÓLNY limit "1 wizyta dziennie".
// Rozdzielone na dwa niezależne identyfikatory sklepu — gracz może teraz
// odwiedzić OBA (Rod i Reel) tego samego dnia, bo to formalnie różne sklepy.
export type ShopType = 'rod' | 'reel' | 'supply' | 'tackleDice';
export type ShopTier = 1 | 3 | 5;

/** Ile kart dobrać / ile zatrzymać dla danego sklepu i progu cenowego.
 *  Rod i Reel mają IDENTYCZNE progi (ta sama tabela co dawne 'rodReel') —
 *  rozdzielenie dotyczy WYŁĄCZNIE limitu odwiedzin, nie cennika. */
const DRAW_KEEP_TABLE: Record<'rod' | 'reel' | 'supply', Record<ShopTier, { draw: number; keep: number }>> = {
  rod: {
    1: { draw: 1, keep: 1 },
    3: { draw: 3, keep: 1 },
    5: { draw: 5, keep: 2 },
  },
  reel: {
    1: { draw: 1, keep: 1 },
    3: { draw: 3, keep: 1 },
    5: { draw: 5, keep: 2 },
  },
  supply: {
    1: { draw: 1, keep: 1 },
    3: { draw: 3, keep: 2 },
    5: { draw: 5, keep: 3 },
  },
};

export interface MarketState {
  /** Koniec tablicy = wierzch talii. */
  rodDeck: ItemCard[];
  reelDeck: ItemCard[];
  supplyDeck: ItemCard[];
}

function shuffleWithRng<T>(arr: T[], rng: () => number): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/** SETUP: trzy osobne talie, potasowane, BEZ widocznych slotów (nowa
 *  mechanika — kupuje się "w ciemno", dobierając wierzch talii, nie
 *  wybierając spośród odkrytych kart). Can of Worms/Lifeboat
 *  (isStartingPersonalItem) nadal wyłączone — idą do Player Setup (p.6). */
export function buildMarket(allItems: ItemCard[], rng: () => number = Math.random): MarketState {
  const byCategory = (cat: 'rod' | 'reel' | 'supply') =>
    shuffleWithRng(allItems.filter((i) => i.category === cat && !i.isStartingPersonalItem), rng);
  return { rodDeck: byCategory('rod'), reelDeck: byCategory('reel'), supplyDeck: byCategory('supply') };
}

function deckFor(market: MarketState, shop: 'rod' | 'reel' | 'supply'): ItemCard[] {
  if (shop === 'supply') return market.supplyDeck;
  if (shop === 'reel') return market.reelDeck;
  return market.rodDeck;
}

/**
 * Krok 1 zakupu w Sklepie z Wędkami LUB Kołowrotkami LUB Zapasami: płaci
 * cenę, dobiera `draw` kart z wierzchu talii. Jeśli `keep === draw` (próg
 * $1), rozstrzyga się NATYCHMIAST (nie ma czego wybierać) — zwraca
 * `resolved: true`. W przeciwnym razie ($3/$5) zwraca `resolved: false` i
 * dobrane karty — WOŁAJĄCY (GameRoom) musi zapamiętać je jako "oczekujący
 * wybór" (ten sam wzorzec co Can of Worms peek/wybór ryby do odrzucenia) i
 * rozstrzygnąć przez `resolveDrawKeepChoice` po decyzji gracza.
 */
export function initiateDrawKeepPurchase(
  market: MarketState,
  shop: 'rod' | 'reel' | 'supply',
  tier: ShopTier,
  player: PlayerEngineState,
  discount = 0,
): { drawn: ItemCard[]; keep: number; resolved: boolean } {
  const cost = Math.max(0, tier - discount);
  if (player.fishbucks < cost) throw new EngineError(`Not enough Fishbucks: you need ${cost}$ and have ${player.fishbucks}$`);

  const { draw, keep } = DRAW_KEEP_TABLE[shop][tier];
  const deck = deckFor(market, shop);
  if (deck.length === 0) throw new EngineError('This deck is empty');

  player.fishbucks -= cost;
  const drawn: ItemCard[] = [];
  for (let i = 0; i < draw && deck.length > 0; i++) {
    drawn.push(deck.pop()!);
  }

  if (drawn.length <= keep) {
    // Dobrano mniej niż próg (talia się skończyła) albo próg $1 (draw===keep)
    // — nic do wyboru, zatrzymaj WSZYSTKO od razu.
    for (const item of drawn) grantItem(player, item);
    return { drawn, keep: drawn.length, resolved: true };
  }
  return { drawn, keep, resolved: false };
}

function grantItem(player: PlayerEngineState, item: ItemCard): void {
  if (item.category === 'rod') player.ownedRods.push(item);
  else if (item.category === 'reel') player.ownedReels.push(item);
  else player.ownedSupplies.push(item);
}

/** Krok 2 (tylko dla progów $3/$5): gracz wybrał, które karty z dobranych
 *  zatrzymać — reszta wraca, POTASOWANA, na SPÓD talii (żeby nie dało się
 *  policzyć/przewidzieć, co jest teraz na wierzchu). */
export function resolveDrawKeepChoice(
  market: MarketState,
  shop: 'rod' | 'reel' | 'supply',
  player: PlayerEngineState,
  drawn: ItemCard[],
  chosenIds: string[],
  rng: () => number,
): ItemCard[] {
  const chosen = drawn.filter((c) => chosenIds.includes(c.id));
  const returned = drawn.filter((c) => !chosenIds.includes(c.id));
  const deck = deckFor(market, shop);
  deck.unshift(...shuffleWithRng(returned, rng)); // spód talii = początek tablicy
  for (const item of chosen) grantItem(player, item);
  return chosen;
}

export function getItemCost(item: ItemCard): number {
  // Zachowane dla wyświetlania orientacyjnej "wartości" karty gdzie indziej
  // (np. panel przedmiotów) — NIE używane już do ustalania ceny zakupu,
  // która teraz zależy WYŁĄCZNIE od wybranego progu ($1/$3/$5), nie kategorii
  // karty.
  const DEFAULT_ITEM_COST_BY_CATEGORY: Record<string, number> = { rod: 4, reel: 3, supply: 2 };
  return item.cost ?? DEFAULT_ITEM_COST_BY_CATEGORY[item.category] ?? 2;
}
