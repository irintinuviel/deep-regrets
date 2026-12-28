import { PlayerEngineState, RegretDrawPile } from './types';
import { discardRegret } from './regretPile';
import { EngineError } from './errors';

/**
 * MAKE PORT (p.16): "Immediately upon arriving at Port, whether during the
 * Declaration phase OR when using your lifeboat:
 * 1. MUSTER YOUR COURAGE, AGAIN
 * 2. FLIP YOUR CAN OF WORMS FACE-UP (if not already)
 * 3. DISCARD ONE REGRET CARD (optional — "you can always just sulk")
 *
 * ZGŁOSZONY BŁĄD (skorygowane): krok 1 (Refresh kości) NIE wykonuje się już
 * automatycznie w tym pliku — ma być TAK SAMO interaktywny jak Refresh na
 * początku dnia (dwuetapowy wybór gracza: które Fresh przerzucić
 * opcjonalnie, potem które kandydaty aktywować do limitu Max Dice) — patrz
 * GameRoom.ts (beginPortArrivalRefresh), która woła bezpośrednio
 * rollRefreshCandidates/applyActiveDiceSelection, tak samo jak dzienny
 * Refresh. Krok 2 wykonuje `flipCanOfWormsAtPort()` poniżej — zawsze
 * natychmiastowy, bez wyboru gracza (sama karta nie daje wyboru "czy
 * odwrócić"). Krok 3 jest OPCJONALNY z definicji reguły — osobna funkcja
 * `discardOneRegretAtPort()`, wywoływana na życzenie gracza.
 */
export function flipCanOfWormsAtPort(player: PlayerEngineState): void {
  player.canOfWorms.faceUp = true;
}

/** Krok 3 Make Port — OPCJONALNY, wywoływany osobno na życzenie gracza.
 *  `index`: KTÓRĄ konkretnie kartę (indeks we WŁASNEJ, sekretnej ręce)
 *  odrzucić — na wyraźne żądanie: gracz widzi wartości swoich kart i
 *  wybiera świadomie, nie losowo/domyślnie. */
export function discardOneRegretAtPort(player: PlayerEngineState, regretPile: RegretDrawPile, index?: number): void {
  discardRegret(player.regretHand, regretPile, { index });
}

/**
 * ABANDON SHIP / Lifeboat (p.10, druga z dwóch akcji na morzu, obok Fish) —
 * na wyraźne żądanie ("dodać szalupę"). Znaleziony realny brak: typ
 * `LifeboatState` istniał w silniku (i był poprawnie liczony w scoringu,
 * +10 do Regret Value jeśli odwrócona), ale ŻADEN handler nigdy go nie
 * używał — mechanika była całkowicie niedostępna dla graczy.
 *
 * "If your lifeboat is face-up, you may flip it over to immediately Make
 * Port... You can now only take Port actions for the rest of the Day...
 * Once the lifeboat is face-down, it can never be flipped back over...
 * You cannot abandon ship once you have passed."
 *
 * UPROSZCZENIE (jawnie udokumentowane): wyjątek "If all other players have
 * passed when a player uses their lifeboat, they may still take FOUR
 * actions at Port" NIE jest tu precyzyjnie odwzorowany — wymagałby
 * niestandardowej integracji z maszyną stanu dnia (mechanizm
 * "lastToPass" jest ściśle powiązany ze zdarzeniem PLAYER_PASSED, którym
 * Abandon Ship formalnie NIE jest — gracz nie pasuje, tylko zmienia
 * lokalizację w trakcie swojej tury). Gracz w tym rzadkim przypadku
 * brzegowym po prostu kontynuuje normalne tury (bez sztucznego limitu 4) —
 * BARDZIEJ hojne niż reguła, nigdy mniej, więc nie krzywdzi gracza.
 */
export function abandonShip(player: PlayerEngineState): void {
  if (player.location !== 'sea') {
    throw new EngineError('Abandon Ship works only at sea');
  }
  if (player.lifeboat.flipped) {
    throw new EngineError('You have already used your lifeboat');
  }
  player.lifeboat.flipped = true;
  player.lifeboatFlipped = true; // pole @deprecated, zostawione dla kompatybilności ze scoring.ts
  player.location = 'port';
  player.boatDepth = 1; // ten sam reset co normalne przybycie do Portu (p.11 DROP SINKERS)
}
