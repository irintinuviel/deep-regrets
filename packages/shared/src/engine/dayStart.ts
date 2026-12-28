import { PlayerEngineState, ShoalState } from './types';
import { MarketState } from './market';
import { gainFishbucks } from './economy';
import { TackleDiceMarketState, TACKLE_DIE_FACES } from './tackleDice';

/** Dzień 1 = poniedziałek dla "normalnej" gry 30min/gracza (p.7 Port Setup). */
export const DAY_NAMES = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'] as const;
export type DayName = (typeof DAY_NAMES)[number];

export function dayNameFor(day: number): DayName | undefined {
  return DAY_NAMES[day - 1];
}

export interface RedSkyResult {
  /** Ile ryb zostało odrzuconych z shoali (odkryte, ale niezłowione z wczoraj). */
  discardedRevealedFishCount: number;
  /** Gracze, którym Can of Worms wrócił face-up (dzień Wed/Fri). */
  canOfWormsFlippedFor: string[];
  /** Kości przyznane graczom (dzień Thu/Sat) — kolor 'green' oznacza, że w
   *  worku/rynku nie było już blue/orange (p.8: "If there are not enough
   *  available, all players take one green die instead"). */
  diceGrantedTo: { playerId: string; color: 'blue' | 'orange' | 'green' }[];
  /** Ile Fishbucks dostał dziś każdy gracz (czwartek), inaczej 0. */
  payday: number;
}

/**
 * RED SKY AT MORNING (p.8, START phase, krok 1): przesuwa dzień, odrzuca
 * odkryte-ale-niezłowione ryby, wykonuje efekty dnia tygodnia. Rotacja first
 * player i inkrementacja `day` dzieją się w dayPhaseMachine (redSkyAtMorning
 * action) — ta funkcja odpowiada TYLKO za skutki na Shoalach/graczach, które
 * maszyna stanów (świadomie) nie modeluje.
 */
export function performRedSkyAtMorning(
  newDay: number,
  shoals: ShoalState[],
  players: PlayerEngineState[],
  tackleDiceMarket: TackleDiceMarketState,
  rng: () => number = Math.random,
): RedSkyResult {
  let discardedRevealedFishCount = 0;
  for (const shoal of shoals) {
    if (shoal.revealed) {
      shoal.graveyard.push(shoal.revealed);
      shoal.revealed = null;
      // Defensywnie: te pola mają sens TYLKO, gdy coś jest odkryte —
      // revealFish() i tak je resetuje przy KOLEJNYM świeżym odkryciu, ale
      // czyścimy je też tutaj, żeby stan Shoala nie trzymał nieaktualnych
      // wartości między dniami bez wyraźnego powodu.
      shoal.revealedDifficultyDelta = 0;
      shoal.dinkTakenForRevealed = false;
      discardedRevealedFishCount++;
    }
  }

  const dayName = dayNameFor(newDay);
  const canOfWormsFlippedFor: string[] = [];
  const diceGrantedTo: RedSkyResult['diceGrantedTo'] = [];

  for (const p of players) {
    p.caughtFishToday = 0;
    // Nowy dzień = nowa szansa użycia zdolności ONCE_PER_DAY (Reel of Fortune,
    // Manifold Reel...).
    p.oncePerDayItemUsage = {};
    // Nowa mechanika sklepów: limit "1 odwiedziny dziennie" resetuje się
    // każdego dnia. Rod/Reel są TYMCZASOWE, ale TYLKO gdy faktycznie
    // WYEKWIPOWANE i użyte na dany dzień ("Pozostają tylko przez ten
    // dzień") — dopóki siedzą w ekwipunku NIEUŻYTE (kupione w Porcie, ale
    // jeszcze nie wyekwipowane), NIE wygasają (skorygowane po informacji
    // zwrotnej: "kiedy jestem w porcie nie zużywają się"). Usuwamy więc z
    // `ownedRods`/`ownedReels` WYŁĄCZNIE ten konkretny egzemplarz, który był
    // wyekwipowany — reszta zakupionego, nieużytego sprzętu zostaje.
    p.shopsVisitedToday = { rod: false, reel: false, supply: false, tackleDice: false };
    if (p.equippedRod) {
      p.ownedRods = p.ownedRods.filter((r) => r.id !== p.equippedRod!.id);
      p.equippedRod = undefined;
    }
    if (p.equippedReel) {
      p.ownedReels = p.ownedReels.filter((r) => r.id !== p.equippedReel!.id);
      p.equippedReel = undefined;
    }
  }

  if (dayName === 'wednesday' || dayName === 'friday') {
    for (const p of players) {
      p.canOfWorms.faceUp = true;
      canOfWormsFlippedFor.push(p.id);
    }
  }

  // Czwartek: wypłata 3 $ dla każdego (limit 10 $ obowiązuje).
  let payday = 0;
  if (dayName === 'thursday') {
    payday = 3;
    for (const p of players) gainFishbucks(p, payday);
  }

  // Sobota: wszyscy dostają kość tego samego koloru — pomarańczową, a gdy nie
  // starczy dla każdego, zieloną, potem niebieską.
  if (dayName === 'saturday') {
    const color = (['orange', 'green', 'blue'] as const).find(
      (c) => tackleDiceMarket.bag.filter((b) => b === c).length >= players.length,
    );
    if (color) {
      for (const p of players) {
        tackleDiceMarket.bag.splice(tackleDiceMarket.bag.indexOf(color), 1);
        const faces = TACKLE_DIE_FACES[color];
        p.freshDice.push({
          value: faces[Math.floor(rng() * faces.length)],
          maxValue: Math.max(...faces),
          kind: 'tackle',
          color,
          faces,
        });
        diceGrantedTo.push({ playerId: p.id, color });
      }
    }
  }

  return { discardedRevealedFishCount, canOfWormsFlippedFor, diceGrantedTo, payday };
}


/** MARKET FLUCTUATIONS (p.8, START phase, krok 2): odłóż "dolny wiersz"
 *  Marketu na spód talii, odkryj nową kartę z wierzchu talii. Przy naszym
 *  modelu 2 slotów: slot[1] traktujemy jako "dolny". */
export function performMarketFluctuations(_market: MarketState): void {
  // Celowo puste — patrz komentarz wyżej: nowa mechanika sklepów (kupowanie
  // "w ciemno" z wierzchu talii za progi $1/$3/$5) nie ma widocznych slotów
  // do rotowania, więc ta reguła (p.8) jest już nieaktualna.
}
