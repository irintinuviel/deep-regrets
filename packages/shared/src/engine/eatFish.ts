import { FishCard } from '../types/fish';
import { EffectNode } from '../types/effects';
import { PlayerEngineState, ShoalState } from './types';
import { executeEffect, ExecutionContext } from './executeEffect';
import { EngineError } from './errors';

export type EatFishResult =
  | { status: 'resolved'; fish: FishCard; coinflipResult?: 'heads' | 'tails' }
  | { status: 'pending_choice'; fish: FishCard; options: EffectNode[] }
  /** REFRESH_DICE po zjedzeniu (np. Cax, Corpse, Geist — patrz onEaten w
   *  danych) — gracz musi wybrać, KTÓRĄ ze swoich nieaktywnych (Spent Pool)
   *  kości chce odzyskać do aktywnej puli (patrz komentarz przy
   *  resolveRefreshDiceChoice w dice.ts). `count` to ile RAZY.
   *  `remainingEffects`: patrz komentarz w ExecutionResult — REFRESH_DICE
   *  ZAWSZE poprzedza DRAW_REGRET w tych samych danych (np. Cax:
   *  "REFRESH_DICE(2) | DRAW_REGRET(2)"), WOŁAJĄCY musi je wykonać PO
   *  ostatnim wyborze kości. */
  | { status: 'pending_refresh_dice_choice'; fish: FishCard; count: number; remainingEffects?: EffectNode[] }
  /** ZGŁOSZONA NOWA MECHANIKA: "w przypadku jakiejkolwiek ryby czy
   *  przedmiotu z increment dice chcę mieć jako gracz wybór, którą z
   *  aktywnych kości chce zwiększyć o 1" — dotyczy WIĘKSZOŚCI kart onEaten
   *  w danych (Barracuda, Black Scabbardfish, Black Seabass, Coelacanth i
   *  ~25 innych — patrz README). Bez tej gałęzi status by cicho "spadał"
   *  do 'resolved', tracąc efekt CAŁKOWICIE (analogicznie do wcześniej
   *  naprawionego braku obsługi pending_refresh_dice_choice powyżej). */
  | { status: 'pending_increment_dice_choice'; fish: FishCard; count: number; remainingEffects?: EffectNode[] };

/**
 * EAT FISH (p.10): "If a Fish has an eat ability, it may be used at any
 * stage of the fishing process by discarding the Fish to its respective
 * Graveyard." WOLNA akcja (p.10: "You may also do any of the following on
 * your turn, they don't count as actions") — wywołujący (GameRoom) NIE
 * powinien wołać consumeTurn() po niej.
 *
 * Działa na rybie już złowionej, siedzącej w RĘCE gracza (nie na rybie
 * dopiero odkrytej na Shoalu — "eat" to jeden z 4 typów zdolności równoległy
 * do reveal/catch/persistent, patrz Fish Anatomy p.15, i narracyjnie ma sens
 * tylko dla ryby, którą już masz).
 *
 * Rzuca, jeśli ryba nie ma zdolności "eat" w ogóle (`abilities.onEaten`
 * puste) — to NIE jest cichy no-op, żeby UI/gracz jasno wiedział, że próba
 * się nie powiodła z konkretnego powodu.
 */
export function eatFish(
  player: PlayerEngineState,
  fishId: string,
  shoals: ShoalState[],
  ctx: Omit<ExecutionContext, 'player' | 'targetFish'>,
): EatFishResult {
  const idx = player.handFish.findIndex((f) => f.id === fishId);
  if (idx === -1) throw new EngineError('That fish is not in your hand');
  const fish = player.handFish[idx];
  if (!fish.abilities.onEaten) {
    throw new EngineError(`"${fish.name}" cannot be eaten`);
  }

  player.handFish.splice(idx, 1);
  // "discarding the Fish to its respective Graveyard" — graveyard jest
  // przypisany do GŁĘBOKOŚCI (p.7: "Leave space for Graveyards to the right
  // of each Depth row"), nie do pojedynczego Shoala — szukamy dowolnego
  // Shoala tej głębokości jako miejsca przechowania (ta sama uproszczona
  // konwencja co przy innych odrzutach w projekcie).
  const graveyardShoal = shoals.find((s) => s.depth === fish.depth);
  graveyardShoal?.graveyard.push(fish);

  const result = executeEffect(fish.abilities.onEaten, { ...ctx, player });
  if (player.coinflip) player.coinflip.fishName = fish.name;
  if (result.status === 'pending_choice') {
    return { status: 'pending_choice', fish, options: result.options };
  }
  if (result.status === 'pending_refresh_dice_choice') {
    // ZGŁOSZONY BŁĄD: bez tej gałęzi, REFRESH_DICE po zjedzeniu (Cax, Corpse,
    // Eyefish, Foot, Geist, Ghoul Ray, Halley's Folly, Scrat, Tumorous Fish —
    // wszystkie mają REFRESH_DICE w onEaten) cicho by "spadało" do gałęzi
    // 'resolved' niżej, tracąc efekt całkowicie.
    return { status: 'pending_refresh_dice_choice', fish, count: result.count, remainingEffects: result.remainingEffects };
  }
  // ZGŁOSZONA NOWA MECHANIKA: patrz komentarz przy pending_increment_dice_
  // choice w EatFishResult.
  if (result.status === 'pending_increment_dice_choice') {
    return { status: 'pending_increment_dice_choice', fish, count: result.count, remainingEffects: result.remainingEffects };
  }
  // 'unsupported' traktujemy jak 'resolved' z perspektywy EAT FISH — ryba i
  // tak jest już zjedzona (nieodwracalne, p.10), silnik tylko nie umie
  // jeszcze wykonać SKUTKU; to samo podejście co przy 'unsupported' z reveal/
  // catch w fishing.ts (efekt karty bywa poza zasięgiem, akcja gracza — nie).
  return { status: 'resolved', fish, coinflipResult: 'coinflipResult' in result ? result.coinflipResult : undefined };
}

/** Krok 2 dla ryb z wyborem przy zjedzeniu (np. Cutthroat Trout: INCREMENT_DICE(1)
 *  albo DISCARD_REGRET(1, RANDOM)) — wykonuje WYBRANĄ gałąź. Ryba jest już
 *  odrzucona (zrobione w eatFish), więc ta funkcja tylko rozstrzyga efekt.
 *
 *  `chosenDiceIndex`: jeśli wybrana gałąź to INCREMENT_DICE, gracz może
 *  wskazać, KTÓRĄ konkretną kość zwiększyć (indeks we freshDice), zamiast
 *  polegać na automatycznym wyborze `incrementDice()` (sortowanie po
 *  "największym zapasie do podniesienia" — rozsądny domyślny wybór, ale
 *  rulebook nie precyzuje, więc gracz powinien móc zdecydować sam, skoro
 *  UI mu na to pozwala). Ignorowane dla innych gałęzi (np. DISCARD_REGRET). */
export function resolveEatFishChoice(
  chosenEffect: EffectNode,
  ctx: Omit<ExecutionContext, 'targetFish'>,
  chosenDiceIndex?: number,
): void {
  if (chosenEffect.type === 'call' && chosenEffect.name === 'INCREMENT_DICE' && chosenDiceIndex !== undefined) {
    const die = ctx.player.freshDice[chosenDiceIndex];
    if (!die) throw new EngineError(`Invalid die: ${chosenDiceIndex}`);
    die.value = Math.min(die.value + 1, die.maxValue);
    return;
  }
  executeEffect(chosenEffect, ctx);
}
