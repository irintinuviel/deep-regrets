import { FishCard } from '../types/fish';
import { PlayerEngineState } from './types';
import { EngineError } from './errors';
import { fishHasPreventTrophy } from './mountedPassiveAbilities';

const CLOCHE_ID = 'i008';

export interface MountSlotDefinition {
  id: string;
  multiplier: number;
}

/**
 * POTWIERDZONE (fizyczna plansza Anglera): TRZY sloty montażowe, mnożniki
 * x2, x3, x2 (nie dwa, jak wcześniej zakładano jako domyślną wartość do
 * potwierdzenia).
 */
export const DEFAULT_MOUNT_SLOTS: readonly MountSlotDefinition[] = [
  { id: 'mount_x2_a', multiplier: 2 },
  { id: 'mount_x3', multiplier: 3 },
  { id: 'mount_x2_b', multiplier: 2 },
];

/** MOUNT FISH (p.16): "You can never unmount Fish" — celowo nie istnieje
 *  żadna funkcja unmountFish() w tym pliku; to jest egzekwowane przez brak
 *  API, nie przez runtime-check. */
export function mountFish(player: PlayerEngineState, fishId: string, slot: MountSlotDefinition): void {
  if (player.mountedFish.some((m) => m.fish.id === fishId)) {
    throw new EngineError('This fish is already mounted');
  }
  // ZGŁOSZONY BŁĄD: sprawdzenie MUSI dotyczyć TEGO KONKRETNEGO slotu (id),
  // nie tylko sumy zamontowanych ryb względem liczby slotów — inaczej
  // dałoby się (błędnie) zamontować dwie ryby w TYM SAMYM slocie.
  if (player.mountedFish.some((m) => m.slotId === slot.id)) {
    throw new EngineError(`The x${slot.multiplier} slot is taken`);
  }
  const fishIdx = player.handFish.findIndex((f) => f.id === fishId);
  if (fishIdx === -1) throw new EngineError('That fish is not in your hand');
  // ZGŁOSZONE SKORYGOWANIE: "nie dało się jej mountować" (Orca/Eversquid)
  // — patrz fishHasPreventTrophy w mountedPassiveAbilities.ts. Sprawdzenie
  // PRZED splice, żeby nie usunąć ryby z ręki, gdy montaż i tak się nie uda.
  if (fishHasPreventTrophy(player.handFish[fishIdx])) {
    throw new EngineError(`"${player.handFish[fishIdx].name}" cannot be mounted`);
  }

  const [fish] = player.handFish.splice(fishIdx, 1);
  player.mountedFish.push({ fish, multiplier: slot.multiplier, slotId: slot.id });
}

// ─────────────────────────────────────────────────────────────────────────
// CLOCHE (i008) — jedyny przedmiot z opisową zdolnością niewykonywaną przez
// generyczny DSL (patrz README, sekcja "Opisowe zdolności Rod/Reel").
// Karta: "you may mount a small fish on this card. at the end of the game,
// if you have the highest regret value, discard it. otherwise, double its
// value." To WŁASNY slot montażowy na karcie przedmiotu, nie na planszy
// Anglera — stąd osobne funkcje, nie reużycie mountFish() powyżej.
// ─────────────────────────────────────────────────────────────────────────

/**
 * Montuje małą rybę na Cloche. Analogicznie do mountFish() — nieodwracalne
 * (p.16, ta sama zasada "never unmount" dotyczy też slotu na Cloche, bo
 * karta nie mówi inaczej), stąd też brak funkcji "unmount" tutaj.
 */
export function mountFishOnCloche(player: PlayerEngineState, fishId: string): void {
  if (player.clocheFish) {
    throw new EngineError('Your Cloche is already in use');
  }
  const clocheIdx = player.ownedSupplies.findIndex((s) => s.id === CLOCHE_ID);
  if (clocheIdx === -1) throw new EngineError('You do not have a Cloche');
  const fishIdx = player.handFish.findIndex((f) => f.id === fishId);
  if (fishIdx === -1) throw new EngineError('That fish is not in your hand');

  const fish = player.handFish[fishIdx];
  if (fish.size !== 'small') {
    throw new EngineError('Only a small fish fits in the Cloche');
  }
  // Ta sama trwała blokada co mountFish — obecnie ani Orca (large), ani
  // Eversquid (middling) nigdy by tu nie dotarły (rozmiar i tak by je
  // wykluczył), ale sprawdzenie zostaje na wypadek przyszłej karty o
  // rozmiarze "small" z tym samym wzorcem PREVENT_TROPHY.
  if (fishHasPreventTrophy(fish)) {
    throw new EngineError(`"${fish.name}" cannot be mounted`);
  }

  player.handFish.splice(fishIdx, 1);
  player.ownedSupplies.splice(clocheIdx, 1);
  player.clocheFish = fish;
}

/** Jedna akcja portowa: od 1 do 3 ryb w wolne sloty. Wszystko albo nic. */
export function mountFishBatch(player: PlayerEngineState, mounts: { fishId: string; slotIndex: number }[]): void {
  if (!Array.isArray(mounts) || mounts.length < 1 || mounts.length > DEFAULT_MOUNT_SLOTS.length) {
    throw new EngineError('Choose one to three fish to mount');
  }
  const handBefore = [...player.handFish];
  const mountedBefore = [...player.mountedFish];
  try {
    for (const { fishId, slotIndex } of mounts) {
      const slot = DEFAULT_MOUNT_SLOTS[slotIndex];
      if (!slot) throw new EngineError('Invalid mounting slot');
      mountFish(player, fishId, slot);
    }
  } catch (err) {
    player.handFish = handBefore;
    player.mountedFish = mountedBefore;
    throw err;
  }
}

export interface ClocheResolution {
  discarded: boolean;
  /** Wartość PO modyfikatorze Madness i PO podwojeniu (jeśli nie odrzucona). */
  finalValue: number;
}

/**
 * Rozstrzyga Cloche na koniec gry (p.22 + tekst karty). Wywoływana przez
 * scoreGame() dla każdego gracza posiadającego zamontowaną rybę na Cloche.
 *
 * ZAŁOŻENIE (do potwierdzenia — tekst karty nie precyzuje interakcji
 * z ogólną zasadą p.18-19 "gracz z najwyższym Regret Value odrzuca swoją
 * najwartościowszą zamontowaną rybę"): traktujemy regułę Cloche jako
 * NIEZALEŻNĄ od reguły ogólnej — dotyczy WYŁĄCZNIE slotu na Cloche, więc
 * gracz z najwyższym Regret Value traci ZARÓWNO swoją najwartościowszą
 * standardową zamontowaną rybę (reguła ogólna), JAK I zawartość Cloche
 * (reguła karty). Karta jest sformułowana jako w pełni samodzielna klauzula
 * ("at the end of the game, if..."), nie jako wyjątek od reguły ogólnej.
 */
export function resolveClocheAtGameEnd(
  clocheFish: FishCard | undefined,
  hasHighestRegretValue: boolean,
  valueAfterMadness: number,
): ClocheResolution {
  if (!clocheFish) return { discarded: false, finalValue: 0 };
  if (hasHighestRegretValue) return { discarded: true, finalValue: 0 };
  return { discarded: false, finalValue: valueAfterMadness * 2 };
}

/** Rejestr kart niewykonywanych przez generyczny DSL — jedyny wpis to Cloche.
 *  Jedno miejsce do sprawdzenia "co jeszcze wymaga bespoke kodu w silniku". */
export const BESPOKE_ITEM_IDS: readonly string[] = ['i008'];
