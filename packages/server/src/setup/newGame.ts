import {
  FISH_CARDS,
  ITEM_CARDS,
  DINK_CARDS,
  REGRET_CARDS,
  RegretDrawPile,
  DinkDrawPile,
  ShoalState,
  buildMarket,
  buildTackleDiceMarket,
  MarketState,
  TackleDiceMarketState,
} from '@deep-regrets/shared';

/** Tasowanie Fisher-Yates (in-place). */
function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/**
 * UWAGA (znana luka danych, patrz README shared): projektowy CSV zawiera
 * WYŁĄCZNIE ryby Depth I (39 kart) — pełna gra ma 117 kart na 3 głębokościach
 * (p.7 rulebooka: "Do the same for Depths II and III"). Dopóki nie dostarczysz
 * pełnego eksportu CSV dla Depth II/III, budujemy shoale WYŁĄCZNIE z Depth I,
 * podzielone na 3 stosy.
 */
/**
 * ZGŁOSZONY BRAK: wcześniejsza wersja budowała TYLKO shoale Głębokości I —
 * nawet po dodaniu 117 ryb (39 na każdą głębokość, patrz build-data.ts),
 * Depth II/III NIGDY nie pojawiały się w faktycznej grze, bo tu nie były
 * budowane wcale. p.7 (Sea Setup, kroki 14-15): "Shuffle all Depth I Fish
 * and deal them out in piles of 13 to form a row of three Shoals at Depth
 * I. Do the same for Depths II and III." — 3 głębokości × 3 shoale = 9
 * shoali łącznie, po 13 kart w każdym (39÷3=13).
 */
export function buildShoals(): ShoalState[] {
  const depths: (1 | 2 | 3)[] = [1, 2, 3];
  return depths.flatMap((depth) => {
    const fishAtDepth = shuffle([...FISH_CARDS.filter((f) => f.depth === depth)]);
    const shoalSize = Math.floor(fishAtDepth.length / 3);
    return [0, 1, 2].map((i) => ({
      depth,
      hidden: fishAtDepth.slice(i * shoalSize, i === 2 ? undefined : (i + 1) * shoalSize),
      revealed: null,
      graveyard: [],
      revealedDifficultyDelta: 0,
    }));
  });
}

/**
 * POTWIERDZONY skład 60-kartowej talii Regret (na wyraźne żądanie, wczytane
 * z regrets.txt): 0 (6 szt.), 1 (18 szt.), 2 (18 szt.), 3 (18 szt.) —
 * ZASTĘPUJE wcześniejsze błędne założenie o równym rozkładzie 15/15/15/15.
 * Bierzemy PEŁNE karty {value, text} — mechanika (Madness, Regret Value)
 * używa TYLKO .value/.length, ale tekst jest teraz zachowany dla
 * wyświetlenia graczowi przy wyborze KTÓRĄ kartę oddać/odrzucić (p.18:
 * "Has no bearing on gameplay" dotyczy WYNIKU rundy, nie oznacza że tekst
 * musi być architektonicznie gubiony).
 */
export function buildRegretPile(playerCount: number): RegretDrawPile {
  // ZGŁOSZONA NOWA MECHANIKA: "chcę widzieć wartości regret kart które
  // oddaję oraz ich opis" — wcześniej wyciągano TYLKO .value, gubiąc
  // NIEODWRACALNIE powiązanie z tekstem KAŻDEJ fizycznej karty. Teraz
  // tasujemy i przekazujemy PEŁNE obiekty {value, text} przez cały flow.
  const drawPile = shuffle([...REGRET_CARDS]).slice(0, playerCount === 1 ? undefined : playerCount * 10); // p.7: 10 kart na gracza, solo (p.24): cała talia
  return { drawPile, discardPile: [] };
}

/** DINKS: 13 kart, całość do talii dobierania (p.7: "Shuffle the Dinks deck"). */
export function buildDinkPile(): DinkDrawPile {
  return { drawPile: shuffle([...DINK_CARDS]), discardPile: [] };
}

export function buildItemMarket(): MarketState {
  return buildMarket(ITEM_CARDS);
}

export function buildTackleMarket(): TackleDiceMarketState {
  return buildTackleDiceMarket();
}
