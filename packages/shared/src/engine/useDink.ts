import { DinkCard } from '../types/dink';
import { ItemCard } from '../types/item';
import { EffectNode } from '../types/effects';
import { PlayerEngineState, DinkDrawPile } from './types';
import { discardDink } from './dinkPile';
import { executeEffect, ExecutionContext, revealableShoalIndices } from './executeEffect';
import { EngineError } from './errors';

/**
 * USE DINKS & ITEMS (p.10 na morzu, p.17 w Porcie): "Some Dinks ... can be
 * used ... for various benefits. When used, discard them to the bottom of
 * their respective decks." Dinki dzielą się (patrz Deep_Regrets__Dinks.csv)
 * na trzy kształty efektu:
 *  - CHOOSE_FISH(ADD_DIFFICULTY(-N))  -> użycie na MORZU, redukuje Difficulty
 *    aktualnie łowionej ryby (Crab, Eel, Fish Head, ...).
 *  - ADD_SHOP_COST(-N)                -> użycie w PORCIE, redukuje koszt
 *    zakupu (Bearer Bond, Pearl, Tire, ...).
 *  - choice(...)                      -> gracz wybiera GAŁĄŹ w momencie
 *    użycia poprzez KONTEKST, w którym go używa (Ear: na morzu = redukcja
 *    Difficulty, w Porcie = zniżka) — nie osobny parametr wyboru.
 *  - DRAW_REGRET(N) / DISCARD_REGRET(N) / brak efektu -> SAMODZIELNE,
 *    niezależne od morza/portu (Message In A Bottle, Odd Ring, Old Boot...).
 */

function numArg(effect: EffectNode): number | null {
  if (effect.type !== 'call') return null;
  const a = effect.args.find((x) => x.kind === 'number');
  return a?.kind === 'number' ? a.value : null;
}

/** Wyciąga deltę Difficulty (liczbę ujemną, np. -2) z efektu Dinka, jeśli to
 *  ten kształt — obsługuje zarówno prosty CHOOSE_FISH(ADD_DIFFICULTY(N)),
 *  jak i gałąź ADD_DIFFICULTY wewnątrz `choice` (Ear). */
export function extractDinkDifficultyDelta(effect: EffectNode): number | null {
  if (effect.type === 'call' && effect.name === 'CHOOSE_FISH') {
    const inner = effect.args.find((a) => a.kind === 'effect');
    if (inner?.kind === 'effect' && inner.value.type === 'call' && inner.value.name === 'ADD_DIFFICULTY') {
      return numArg(inner.value);
    }
    return null;
  }
  if (effect.type === 'choice') {
    for (const opt of effect.options) {
      if (opt.type === 'call' && opt.name === 'ADD_DIFFICULTY') return numArg(opt);
    }
  }
  if (effect.type === 'sequence') {
    for (const step of effect.effects) {
      const delta = extractDinkDifficultyDelta(step);
      if (delta !== null) return delta;
    }
  }
  return null;
}

/** Analogicznie dla zniżki sklepowej ADD_SHOP_COST (prosto albo w `choice`). */
export function extractDinkShopDiscount(effect: EffectNode): number | null {
  if (effect.type === 'call' && effect.name === 'ADD_SHOP_COST') {
    return numArg(effect);
  }
  if (effect.type === 'choice') {
    for (const opt of effect.options) {
      if (opt.type === 'call' && opt.name === 'ADD_SHOP_COST') return numArg(opt);
    }
  }
  return null;
}

function findDinkInHand(player: PlayerEngineState, dinkId: string): DinkCard {
  const dink = player.handDinks.find((d) => d.id === dinkId);
  if (!dink) throw new EngineError('You do not have that Dink');
  return dink;
}

function removeDinkFromHand(player: PlayerEngineState, dinkId: string): DinkCard {
  const idx = player.handDinks.findIndex((d) => d.id === dinkId);
  if (idx === -1) throw new EngineError('You do not have that Dink');
  return player.handDinks.splice(idx, 1)[0];
}

/** Użycie Dinka jako redukcji Difficulty przy łowieniu (p.10). Zwraca
 *  DODATNIĄ wartość redukcji (do odjęcia od Difficulty) — rzuca, jeśli ten
 *  konkretny Dink nie ma takiego kształtu efektu (np. to Dink kosztowy). */
export function useDinkForFishingDifficulty(player: PlayerEngineState, dinkId: string, dinkPile: DinkDrawPile): number {
  const dink = findDinkInHand(player, dinkId);
  const delta = dink.effectOnUse ? extractDinkDifficultyDelta(dink.effectOnUse) : null;
  if (delta === null) {
    throw new EngineError(`"${dink.name}" does not help with fishing`);
  }
  removeDinkFromHand(player, dinkId);
  discardDink(dink, dinkPile);
  return Math.max(0, -delta);
}

/** Użycie Dinka jako zniżki przy zakupie w Porcie (p.17). Zwraca DODATNIĄ
 *  wartość zniżki (do odjęcia od kosztu). */
export function useDinkForShopDiscount(player: PlayerEngineState, dinkId: string, dinkPile: DinkDrawPile): number {
  const dink = findDinkInHand(player, dinkId);
  const delta = dink.effectOnUse ? extractDinkShopDiscount(dink.effectOnUse) : null;
  if (delta === null) {
    throw new EngineError(`"${dink.name}" gives no discount in Port`);
  }
  removeDinkFromHand(player, dinkId);
  discardDink(dink, dinkPile);
  return Math.max(0, -delta);
}

/** Użycie SAMODZIELNEGO Dinka (DRAW_REGRET/DISCARD_REGRET/brak efektu) — nie
 *  wymaga kontekstu ryby ani zakupu, wykonuje się przez wspólny interpreter
 *  efektów. Rzuca, jeśli ten Dink w rzeczywistości wymaga kontekstu morza/portu
 *  (żeby nie dało się "zmarnować" np. Craba bez korzyści z redukcji). */
export function useStandaloneDink(
  player: PlayerEngineState,
  dinkId: string,
  dinkPile: DinkDrawPile,
  ctx: Omit<ExecutionContext, 'targetFish'>,
): void {
  const dink = findDinkInHand(player, dinkId);
  if (dink.effectOnUse) {
    if (extractDinkDifficultyDelta(dink.effectOnUse) !== null) {
      throw new EngineError(`Use "${dink.name}" while fishing`);
    }
    if (extractDinkShopDiscount(dink.effectOnUse) !== null) {
      throw new EngineError(`Use "${dink.name}" when buying in Port`);
    }
    const result = executeEffect(dink.effectOnUse, ctx);
    if (result.status === 'unsupported') {
      throw new EngineError(`"${dink.name}" is not supported yet`);
    }
    if (result.status === 'pending_choice') {
      throw new EngineError(`"${dink.name}" is not supported yet`);
    }
    if (result.status === 'pending_peek_choice') {
      // POPRAWKA: bez tej gałęzi PEEK_FISH byłby cicho pomijany (traktowany
      // jak 'resolved') zamiast faktycznie działać albo jawnie się nie
      // udać — samodzielne (poza kontekstem łowienia) użycie PEEK_FISH nie
      // jest jeszcze zaimplementowane (wymaga wyboru KTÓRY Shoal podejrzeć).
      throw new EngineError(`"${dink.name}" is not supported yet`);
    }
    if (result.status === 'pending_refresh_dice_choice') {
      // Zabezpieczenie defensywne — żaden obecny Dink w danych nie ma
      // REFRESH_DICE (sprawdzone), ale gdyby się pojawił, lepiej jawny błąd
      // niż ciche pominięcie efektu.
      throw new EngineError(`"${dink.name}" is not supported yet`);
    }
  }
  removeDinkFromHand(player, dinkId);
  discardDink(dink, dinkPile);
}

/**
 * Supply (p.10/17): "Some Dinks AND ITEMS can be used at Sea/Port for
 * various benefits." Karty Supply (np. Jar of Leeches: CHOOSE_FISH(ADD_DIFFICULTY(-4)))
 * mają DOKŁADNIE ten sam kształt efektu co Dinki fishing-context — ta sama
 * funkcja rozpoznawania (`extractDinkDifficultyDelta`) działa bez zmian,
 * bo operuje na samym EffectNode, niezależnie od tego, czy pochodzi z
 * Dinka czy Supply. Zwraca DODATNIĄ wartość redukcji (do odjęcia od
 * Difficulty) — rzuca, jeśli ten konkretny Supply nie ma takiego kształtu
 * efektu. `costs`: pozostałe kroki efektu (Bucket of Chum: DRAW_REGRET(3)),
 * które wywołujący musi wykonać.
 */
export function useSupplyForFishingDifficulty(player: PlayerEngineState, supplyId: string): { item: ItemCard; reduction: number; costs: EffectNode[] } {
  const idx = player.ownedSupplies.findIndex((s) => s.id === supplyId);
  if (idx === -1) throw new EngineError('You do not have that supply');
  const item = player.ownedSupplies[idx];
  const delta = item.effectOnUse ? extractDinkDifficultyDelta(item.effectOnUse) : null;
  if (delta === null) {
    throw new EngineError(`"${item.name}" does not help with fishing`);
  }
  player.ownedSupplies.splice(idx, 1);
  const costs = item.effectOnUse?.type === 'sequence' ? item.effectOnUse.effects.filter((step) => extractDinkDifficultyDelta(step) === null) : [];
  return { item, reduction: Math.max(0, -delta), costs };
}

/**
 * Użycie SAMODZIELNEGO Supply (DRAW_REGRET/DISCARD_REGRET/REFRESH_DICE/sekwencje
 * tych efektów, np. Black Tea, Cask Ale, Cullen Skink, Restless Stone...) — nie
 * wymaga kontekstu ryby, wykonuje się przez wspólny interpreter efektów. Ten sam
 * wzorzec co `useStandaloneDink`, ale operuje na `ownedSupplies` zamiast
 * `handDinks` — Supply NIE mają wspólnej talii-do-odrzucenia jak Dinki (są
 * unikalne per karta w CSV), więc wywołujący (GameRoom) sam decyduje, czy i
 * gdzie odłożyć kartę po zużyciu (p.10: "bottom of their respective decks").
 */
export type UseStandaloneSupplyResult =
  | { status: 'resolved'; item: ItemCard }
  /** REFRESH_DICE (np. Restless Stone, Scotch Egg, Sea Monkey's Paw, Cullen
   *  Skink) — gracz musi wybrać, KTÓRĄ ze swoich nieaktywnych (Spent Pool)
   *  kości chce odzyskać do aktywnej puli (patrz resolveRefreshDiceChoice w
   *  dice.ts). `count` to ile RAZY. `remainingEffects`: patrz komentarz w
   *  ExecutionResult — REFRESH_DICE ZAWSZE poprzedza DRAW_REGRET w tych
   *  samych danych (np. Restless Stone: "REFRESH_DICE(3) | DRAW_REGRET(2)"),
   *  WOŁAJĄCY musi je wykonać PO ostatnim wyborze kości. */
  | { status: 'pending_refresh_dice_choice'; item: ItemCard; count: number; remainingEffects?: EffectNode[] }
  /** ZGŁOSZONA NOWA MECHANIKA: Curious Spyglass — gracz wybiera KTÓRĄ z 3
   *  kolumn podejrzeć. */
  | { status: 'pending_column_peek_choice' | 'pending_row_peek_choice'; item: ItemCard }
  /** ZGŁOSZONA NOWA MECHANIKA: Mermaid Eyes ("działa jak Mermaid onCatch,
   *  ale bez Regret" — CHOOSE_FISH(2, PEEK), TEN SAM mechanizm co
   *  PEEK_FISH). Gracz wybiera KTÓRY Shoal podejrzeć, `count` razy. */
  | { status: 'pending_peek_choice'; item: ItemCard; count: number }
  /** Diving Lantern — gracz wybiera KTÓRY Shoal, potem widzi/przekłada 3
   *  wierzchnie karty. */
  | { status: 'pending_shoal_reorder_choice'; item: ItemCard; count: number };

/**
 * Użycie SAMODZIELNEGO Supply (DRAW_REGRET/DISCARD_REGRET/REFRESH_DICE/sekwencje
 * tych efektów, np. Black Tea, Cask Ale, Cullen Skink, Restless Stone...) — nie
 * wymaga kontekstu ryby, wykonuje się przez wspólny interpreter efektów. Ten sam
 * wzorzec co `useStandaloneDink`, ale operuje na `ownedSupplies` zamiast
 * `handDinks` — Supply NIE mają wspólnej talii-do-odrzucenia jak Dinki (są
 * unikalne per karta w CSV), więc wywołujący (GameRoom) sam decyduje, czy i
 * gdzie odłożyć kartę po zużyciu (p.10: "bottom of their respective decks").
 *
 * Karta jest usuwana z ekwipunku PRZED wykonaniem efektu (nie po) — spójnie
 * z eatFish.ts (ryba odrzucana PRZED efektem onEaten) — żeby sekwencje typu
 * "DRAW_REGRET(1) | REFRESH_DICE(2)" (Sea Monkey's Paw) miały spójny stan:
 * pierwszy krok (DRAW_REGRET) JUŻ się wykonał, zanim dotrzemy do drugiego
 * (REFRESH_DICE, oczekująca decyzja) — karta MUSI być już "zużyta" w tym
 * momencie, nie czekać w ekwipunku na wynik dalszej decyzji.
 */
export function useStandaloneSupply(
  player: PlayerEngineState,
  supplyId: string,
  ctx: Omit<ExecutionContext, 'targetFish'>,
): UseStandaloneSupplyResult {
  const idx = player.ownedSupplies.findIndex((s) => s.id === supplyId);
  if (idx === -1) throw new EngineError('You do not have that supply');
  const item = player.ownedSupplies[idx];
  // Curious Spyglass, Halley's Diving Bell i Diving Lantern mają efekt w
  // `parsedDescription`, reszta Supply w `effectOnUse`.
  const effect = item.effectOnUse ?? item.parsedDescription;
  // Bez efektu (Cloche) nie ma czego użyć — karta zostaje w ekwipunku.
  if (!effect) throw new EngineError(`"${item.name}" cannot be used this way`);
  if (effect.type === 'call' && effect.name === 'MOVE_DEPTH') {
    if (player.location !== 'sea') throw new EngineError(`"${item.name}" can be used only at sea`);
    if (player.boatDepth >= 3) throw new EngineError('Your boat is already at Depth 3');
  }
  if (effect.type === 'call' && effect.name === 'REVEAL_SHOAL' && revealableShoalIndices(ctx.allShoals ?? []).length === 0) {
    throw new EngineError('There is no shoal with hidden cards');
  }
  if (item.effectOnUse) {
    if (extractDinkDifficultyDelta(item.effectOnUse) !== null) {
      throw new EngineError(`Use "${item.name}" while fishing`);
    }
    // ZGŁOSZONY BŁĄD: Claw Hammer ("use only at port. return all of your
    // mounted fish to your hand") — `guard` z niespełnionym warunkiem
    // LOCATION zwraca 'resolved' PO CICHU (efekt "po prostu się nie
    // wydarza", executeEffect.ts case 'guard') — ale karta była USUWANA
    // Z EKWIPUNKU PRZED wykonaniem efektu (linia niżej), więc gracz
    // MARNOWAŁBY kartę BEZ ŻADNEGO SKUTKU, próbując użyć jej poza Portem.
    // Sprawdzamy guard TERAZ, PRZED usunięciem, żeby jasno odmówić
    // zamiast cicho zmarnować.
    if (item.effectOnUse.type === 'guard' && item.effectOnUse.prefix === 'REQ' && item.effectOnUse.key === 'LOCATION' && item.effectOnUse.value !== ctx.location) {
      throw new EngineError(`"${item.name}" can be used only in Port`);
    }
  }
  player.ownedSupplies.splice(idx, 1);
  {
    const result = executeEffect(effect, {
      ...ctx,
      // Claw Hammer: RETURN_TO_HAND(MOUNTED_FISH) — WYJĄTEK od "You can
      // never unmount Fish" (p.16), więc potrzebuje dedykowanego callbacku
      // z bezpośrednim dostępem do player.mountedFish/handFish (mamy go tu
      // za darmo, `player` to parametr TEJ funkcji, nie trzeba przekazywać
      // z zewnątrz przez wywołującego).
      returnMountedFishToHand: () => {
        for (const entry of player.mountedFish) player.handFish.push(entry.fish);
        player.mountedFish = [];
      },
    });
    if (result.status === 'unsupported') {
      throw new EngineError(`"${item.name}" is not supported yet`);
    }
    if (result.status === 'pending_choice') {
      throw new EngineError(`"${item.name}" is not supported yet`);
    }
    if (result.status === 'pending_peek_choice') {
      // ZGŁOSZONA NOWA MECHANIKA: Mermaid Eyes (CHOOSE_FISH(2,PEEK)) —
      // patrz komentarz przy statusie w UseStandaloneSupplyResult. PRZY
      // OKAZJI naprawia TEŻ Book of the Deep (DRAW_REGRET(1)+PEEK_FISH(1))
      // — DRAW_REGRET wykonuje się normalnie, PEEK_FISH zatrzymuje
      // sekwencję (pojedynczy-gracz pending), dociera TU zamiast być
      // gubione. Gracz wybiera KTÓRY Shoal podejrzeć, `count` razy —
      // rozstrzygane przez TEN SAM mechanizm co PEEK_FISH w kontekście
      // łowienia (RESOLVE_PEEK_CHOICE, resolvePeekChoice).
      return { status: 'pending_peek_choice', item, count: result.count };
    }
    if (result.status === 'pending_column_peek_choice' || result.status === 'pending_row_peek_choice') {
      // Curious Spyglass (kolumna) i Book of the Deep (rząd wybranej głębokości).
      return { status: result.status, item };
    }
    if (result.status === 'pending_shoal_reorder_choice') {
      // Diving Lantern (Rod of the Deep/Infinite mają WŁASNĄ integrację w
      // fishing.ts, nie przechodzą przez tę funkcję — to WYŁĄCZNIE Supply).
      return { status: 'pending_shoal_reorder_choice', item, count: result.count };
    }
    if (result.status === 'pending_refresh_dice_choice') {
      // ZGŁOSZONY BŁĄD: bez tej gałęzi, REFRESH_DICE z Supply (Restless
      // Stone, Scotch Egg, Sea Monkey's Paw, Cullen Skink) cicho by "spadał"
      // do 'resolved' niżej, tracąc efekt całkowicie.
      return { status: 'pending_refresh_dice_choice', item, count: result.count, remainingEffects: result.remainingEffects };
    }
  }
  return { status: 'resolved', item };
}


