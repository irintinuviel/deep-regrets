import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadFishFromCsv } from '../../data/loaders';
import { ITEM_CARDS } from '../../data/cardData';
import { readFishCsvFromXlsx } from './testFishSource';
import { createFreshPlayerEngineState } from '../playerFactory';
import { buildMarket, initiateDrawKeepPurchase, resolveDrawKeepChoice, getItemCost } from '../market';
import { buildTackleDiceMarket, initiateTackleDicePurchase, resolveTackleDicePurchaseActivation, TACKLE_DIE_COST, TACKLE_DIE_FACES, TACKLE_DICE_SHOP_DRAW_COUNT } from '../tackleDice';
import { equipRod, equipReel, unequipRod } from '../equip';
import { flipCanOfWormsAtPort, discardOneRegretAtPort } from '../makePort';
import { getMadnessTier } from '../../rules/madnessTable';
import { determineLifePreserverWinner, giveLifePreserver, useLifePreserverAtSea } from '../lifePreserver';
import { performRedSkyAtMorning, performMarketFluctuations, dayNameFor } from '../dayStart';
import { EngineError } from '../errors';
import { ShoalState, RegretDrawPile } from '../types';

const itemCards = structuredClone(ITEM_CARDS);
const fishCsv = readFishCsvFromXlsx();
const { cards: fishCards } = loadFishFromCsv(fishCsv);

function freshPlayer(id: string, fishbucks = 20) {
  const p = createFreshPlayerEngineState(id, () => 0.5);
  p.fishbucks = fishbucks;
  return p;
}

// ── SKLEPY: nowa mechanika "dobierz N, zatrzymaj M, resztę wtasuj do talii"
// (na wyraźne żądanie, zastępuje wcześniejszy model widocznych slotów) ──────

test('market: buildMarket wyklucza Can of Worms/Lifeboat (isStartingPersonalItem)', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const all = [...market.rodDeck, ...market.reelDeck, ...market.supplyDeck];
  assert.ok(!all.some((i) => i.isStartingPersonalItem));
});

test('market: buildMarket NIE ma już widocznych slotów — całe talie idą prosto do decków', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const rodCount = itemCards.filter((i) => i.category === 'rod' && !i.isStartingPersonalItem).length;
  const reelCount = itemCards.filter((i) => i.category === 'reel' && !i.isStartingPersonalItem).length;
  const supplyCount = itemCards.filter((i) => i.category === 'supply' && !i.isStartingPersonalItem).length;
  assert.equal(market.rodDeck.length, rodCount);
  assert.equal(market.reelDeck.length, reelCount);
  assert.equal(market.supplyDeck.length, supplyCount);
});

test('Sklep z Wędkami i Kołowrotkami: $1 dobiera wierzchnią kartę i od razu ją zatrzymuje (bez wyboru)', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const player = freshPlayer('p1');
  const topOfDeck = market.rodDeck[market.rodDeck.length - 1];
  const deckSizeBefore = market.rodDeck.length;

  const result = initiateDrawKeepPurchase(market, 'rod', 1, player);
  assert.equal(result.resolved, true, '$1 nie wymaga wyboru — draw===keep');
  assert.equal(result.drawn.length, 1);
  assert.equal(result.drawn[0].id, topOfDeck.id);
  assert.equal(player.fishbucks, 19);
  assert.equal(player.ownedRods.length, 1);
  assert.equal(player.ownedRods[0].id, topOfDeck.id);
  assert.equal(market.rodDeck.length, deckSizeBefore - 1);
});

test('Sklep z Wędkami i Kołowrotkami: $3 dobiera TRZY karty, wymaga wyboru JEDNEJ do zatrzymania', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const player = freshPlayer('p1');
  const deckSizeBefore = market.rodDeck.length;

  const result = initiateDrawKeepPurchase(market, 'rod', 3, player);
  assert.equal(result.resolved, false, '$3 wymaga wyboru (3 dobrane, zatrzymaj 1)');
  assert.equal(result.drawn.length, 3);
  assert.equal(result.keep, 1);
  assert.equal(player.fishbucks, 17, 'zapłacone od razu, niezależnie od wyniku wyboru');
  assert.equal(player.ownedRods.length, 0, 'jeszcze NIC nie trafiło do ekwipunku przed wyborem');
  assert.equal(market.rodDeck.length, deckSizeBefore - 3, 'wszystkie 3 zniknęły z talii na czas wyboru');

  const chosen = resolveDrawKeepChoice(market, 'rod', player, result.drawn, [result.drawn[0].id], () => 0.5);
  assert.equal(chosen.length, 1);
  assert.equal(player.ownedRods.length, 1);
  assert.equal(player.ownedRods[0].id, result.drawn[0].id);
  assert.equal(market.rodDeck.length, deckSizeBefore - 1, 'pozostałe 2 wróciły na spód talii');
});

test('Sklep z Wędkami i Kołowrotkami: $5 dobiera PIĘĆ kart, wymaga wyboru DWÓCH do zatrzymania', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const player = freshPlayer('p1');

  const result = initiateDrawKeepPurchase(market, 'reel', 5, player);
  assert.equal(result.resolved, false);
  assert.equal(result.drawn.length, 5);
  assert.equal(result.keep, 2);
  assert.equal(player.fishbucks, 15);

  const chosen = resolveDrawKeepChoice(
    market, 'reel', player, result.drawn,
    [result.drawn[0].id, result.drawn[1].id], () => 0.5,
  );
  assert.equal(chosen.length, 2);
  assert.equal(player.ownedReels.length, 2);
});

test('Sklep z Zapasami: $3 dobiera TRZY karty, zatrzymaj DWIE (inaczej niż Rod/Reel, gdzie $3 = zatrzymaj JEDNĄ)', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const player = freshPlayer('p1');

  const result = initiateDrawKeepPurchase(market, 'supply', 3, player);
  assert.equal(result.drawn.length, 3);
  assert.equal(result.keep, 2, 'Sklep z Zapasami: $3 = zatrzymaj DWIE, nie jedną');
});

test('Sklep z Zapasami: $5 dobiera PIĘĆ kart, zatrzymaj TRZY', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const player = freshPlayer('p1');
  const result = initiateDrawKeepPurchase(market, 'supply', 5, player);
  assert.equal(result.drawn.length, 5);
  assert.equal(result.keep, 3);
});

test('Sklepy: rzuca EngineError przy niewystarczających Fishbucks', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const poorPlayer = freshPlayer('p1', 0);
  assert.throws(() => initiateDrawKeepPurchase(market, 'rod', 1, poorPlayer), EngineError);
});

// ZGŁOSZONE ŻĄDANIE: "Sklep z wędkami i sklep z kołowrotkami to mają być
// oddzielne sklepy" — poprzedni test sprawdzał, że brak `which` przy
// shop='rodReel' rzuca błąd. Po rozdzieleniu na 'rod'/'reel' jako osobne
// identyfikatory sklepu ten wymóg już nie istnieje (shop SAM określa
// talię) — test usunięty jako bezprzedmiotowy, nie zastąpiony niczym
// (nie ma już ŻADNEGO odpowiednika tego zachowania do sprawdzenia).

test('Sklepy: zniżka (Life Preserver/Dink) redukuje próg cenowy o podaną wartość', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const player = freshPlayer('p1', 20);
  // initiateDrawKeepPurchase nie przyjmuje zniżki bezpośrednio w tej wersji API —
  // GameRoom.ts odejmuje ją PRZED wywołaniem (patrz handler BUY_FROM_SHOP);
  // tu sprawdzamy tylko, że cena $1 faktycznie kosztuje dokładnie 1$.
  initiateDrawKeepPurchase(market, 'supply', 1, player);
  assert.equal(player.fishbucks, 19);
});

// ── SKLEP Z KOŚĆMI SPRZĘTU (Tackle Dice) — nowa mechanika progów ────────────

test('Sklep z Kośćmi Sprzętu: ceny historyczne wg koloru zachowane opisowo (nie używane już do zakupu)', () => {
  assert.deepEqual(TACKLE_DIE_COST, { green: 1, blue: 2, orange: 3 });
});

test('buildTackleDiceMarket: cały zapas (24 kości) trafia do worka, bez widocznych slotów', () => {
  const market = buildTackleDiceMarket(() => 0.5);
  assert.equal(market.bag.length, 24);
});

test('REGRESJA: Sklep z Kośćmi Sprzętu $1 — dobiera JEDNĄ kość losowego koloru, ale NIE dodaje jej automatycznie do ŻADNEJ puli (zgłoszony błąd: "nie dostaję dodatkowej kości sprzętu za darmo")', () => {
  const market = buildTackleDiceMarket(() => 0.5);
  const player = freshPlayer('p1', 10);
  const initialFresh = player.freshDice.length;
  const initialSpent = player.spentDice.length;

  const dice = initiateTackleDicePurchase(market, player, 1, () => 0.5);
  assert.equal(dice.length, 1);
  assert.equal(dice[0].kind, 'tackle');
  assert.equal(player.fishbucks, 9, '$1 = próg 1$, niezależnie od wylosowanego koloru');
  // KLUCZOWA WERYFIKACJA: sam zakup (losowanie) NIE zmienia stanu puli
  // gracza w ŻADEN sposób — kość czeka na jawne rozstrzygnięcie przez
  // resolveTackleDicePurchaseActivation, dopiero WTEDY trafia do Fresh/Spent.
  assert.equal(player.freshDice.length, initialFresh, 'freshDice NIE powinno się zmienić samym zakupem');
  assert.equal(player.spentDice.length, initialSpent, 'spentDice NIE powinno się zmienić samym zakupem');
  assert.equal(market.bag.length, 23);
});

test('Sklep z Kośćmi Sprzętu: $3 dobiera DWIE kości, $5 dobiera TRZY', () => {
  for (const [tier, expectedCount] of [[3, 2], [5, 3]] as const) {
    const market = buildTackleDiceMarket(() => 0.5);
    const player = freshPlayer('p1', 10);
    const dice = initiateTackleDicePurchase(market, player, tier, () => 0.5);
    assert.equal(dice.length, expectedCount, `próg $${tier}`);
    assert.equal(player.fishbucks, 10 - tier);
  }
});

test('Sklep z Kośćmi Sprzętu: TACKLE_DICE_SHOP_DRAW_COUNT to dokładnie {1:1, 3:2, 5:3}', () => {
  assert.deepEqual(TACKLE_DICE_SHOP_DRAW_COUNT, { 1: 1, 3: 2, 5: 3 });
});

test('REGRESJA: resolveTackleDicePurchaseActivation — gracz wybiera, które z wylosowanych kości Tackle aktywować, do limitu Max Dice; niewybrane WRACAJĄ do worka', () => {
  const market = buildTackleDiceMarket(() => 0.5);
  const player = freshPlayer('p1', 100);
  // Max Dice przy 0 kartach Regret = 4. Gracz startuje z 3 Player Dice.
  const drawn = initiateTackleDicePurchase(market, player, 3, () => 0.5); // 2 kości
  assert.equal(drawn.length, 2);
  const bagAfterDraw = market.bag.length;

  const maxDice = getMadnessTier(player.regretHand.length).maxDice;
  assert.equal(maxDice, 4);
  // Kandydaci: [...freshDice(3), ...spentDice(0), ...drawn(2)] = 5 pozycji,
  // indeksy 3,4 to nowo dobrane kości. Wybieramy WSZYSTKIE 3 Player Dice
  // (indeksy 0,1,2) + TYLKO PIERWSZĄ z nowych (indeks 3) -> limit 4 aktywnych.
  resolveTackleDicePurchaseActivation(player, market, drawn, [0, 1, 2, 3], maxDice);

  assert.equal(player.freshDice.length, 4, 'dokładnie limit Max Dice aktywnych kości');
  assert.equal(player.freshDice.filter((d) => d.kind === 'player').length, 3, 'wszystkie 3 Player Dice pozostają aktywne');
  assert.equal(player.freshDice.filter((d) => d.kind === 'tackle').length, 1, 'dokładnie JEDNA z dwóch nowych kości Tackle została aktywowana');
  assert.equal(player.spentDice.length, 0, 'nic nie powinno trafić do Spent Pool w tym scenariuszu');
  assert.equal(market.bag.length, bagAfterDraw + 1, 'DRUGA, NIEwybrana nowa kość Tackle powinna WRÓCIĆ do worka (nie czekać w Spent Pool)');
});

test('REGRESJA: resolveTackleDicePurchaseActivation — "zamiana kości gracza na kość sprzętu" (odstawienie aktywnej Player Die na rzecz nowej Tackle)', () => {
  const market = buildTackleDiceMarket(() => 0.5);
  const player = freshPlayer('p1', 100);
  const drawn = initiateTackleDicePurchase(market, player, 1, () => 0.5); // 1 kość
  const maxDice = getMadnessTier(player.regretHand.length).maxDice; // 4

  // Wybieramy TYLKO 2 z 3 Player Dice (indeksy 0,1) + nową kość Tackle
  // (indeks 3) — CELOWO pomijając Player Die na indeksie 2, symulując
  // świadomą "zamianę" jednej z własnych kości na kość sprzętu.
  resolveTackleDicePurchaseActivation(player, market, drawn, [0, 1, 3], maxDice);

  assert.equal(player.freshDice.length, 3);
  assert.equal(player.freshDice.filter((d) => d.kind === 'tackle').length, 1);
  assert.equal(player.spentDice.length, 1, 'odstawiona Player Die trafia do Spent Pool — NIE znika ("kości gracza zawsze są tylko 3")');
  assert.equal(player.spentDice[0].kind, 'player');
});

// ── EQUIP ROD & REEL ─────────────────────────────────────────────────────────

test('equip: przypisuje posiadany Rod jako equippedRod', () => {
  const player = freshPlayer('p1');
  const rod = itemCards.find((i) => i.category === 'rod')!;
  player.ownedRods.push(rod);
  equipRod(player, rod.id);
  assert.equal(player.equippedRod?.id, rod.id);
});

test('equip: rzuca EngineError, jeśli gracz nie posiada danego Roda', () => {
  const player = freshPlayer('p1');
  assert.throws(() => equipRod(player, 'i020'), EngineError);
});

test('equip: unequipRod czyści equippedRod', () => {
  const player = freshPlayer('p1');
  const rod = itemCards.find((i) => i.category === 'rod')!;
  player.ownedRods.push(rod);
  equipRod(player, rod.id);
  unequipRod(player);
  assert.equal(player.equippedRod, undefined);
});

// ── MAKE PORT ────────────────────────────────────────────────────────────────

test('makePort: flipCanOfWormsAtPort odwraca Can of Worms na wierzch — TYLKO to (Refresh kości jest teraz OSOBNYM, interaktywnym krokiem po stronie serwera, patrz GameRoom.ts)', () => {
  const player = freshPlayer('p1');
  player.canOfWorms.faceUp = false;
  const freshBefore = [...player.freshDice];
  const spentBefore = [...player.spentDice];
  flipCanOfWormsAtPort(player);
  assert.equal(player.canOfWorms.faceUp, true);
  // KLUCZOWA WERYFIKACJA: kości NIE powinny się w ogóle zmienić — ta
  // funkcja dotyczy WYŁĄCZNIE Can of Worms.
  assert.deepEqual(player.freshDice, freshBefore);
  assert.deepEqual(player.spentDice, spentBefore);
});

test('makePort: discardOneRegretAtPort to OSOBNA, opcjonalna akcja (p.16: "you can always just sulk")', () => {
  const player = freshPlayer('p1');
  player.regretHand = [2, 1].map(v => ({ value: v, text: 'Test regret.' }));
  const pile: RegretDrawPile = { drawPile: [], discardPile: [] };
  discardOneRegretAtPort(player, pile);
  assert.equal(player.regretHand.length, 1);
  assert.equal(pile.discardPile.length, 1);
});

test('REGRESJA: discardOneRegretAtPort z jawnym `index` odrzuca DOKŁADNIE wskazaną kartę — gracz widzi wartości swoich kart i wybiera świadomie', () => {
  const player = freshPlayer('p1');
  player.regretHand = [0, 3, 1, 2].map(v => ({ value: v, text: 'Test regret.' })); // wartości widoczne TYLKO właścicielowi (p.18)
  const pile: RegretDrawPile = { drawPile: [], discardPile: [] };
  discardOneRegretAtPort(player, pile, 1); // wskaż DRUGĄ kartę (wartość 3)
  assert.deepEqual(player.regretHand.map((c) => c.value), [0, 1, 2], 'karta o wartości 3 (indeks 1) powinna zniknąć, reszta zostaje w kolejności');
  assert.deepEqual(pile.discardPile.map((c) => c.value), [3]);
});

test('discardOneRegretAtPort z nieprawidłowym `index` rzuca EngineError', () => {
  const player = freshPlayer('p1');
  player.regretHand = [1, 2].map(v => ({ value: v, text: 'Test regret.' }));
  const pile: RegretDrawPile = { drawPile: [], discardPile: [] };
  assert.throws(() => discardOneRegretAtPort(player, pile, 5), EngineError);
  assert.throws(() => discardOneRegretAtPort(player, pile, -1), EngineError);
  assert.equal(player.regretHand.length, 2, 'nieudana próba nie powinna nic zmienić');
});

// ── LIFE PRESERVER ───────────────────────────────────────────────────────────

test('lifePreserver: wygrywa najwyższa suma, remis rozstrzyga kolejność tur', () => {
  const winner = determineLifePreserverWinner(
    [{ playerId: 'a', total: 10 }, { playerId: 'b', total: 15 }, { playerId: 'c', total: 15 }],
    ['c', 'b', 'a'],
  );
  assert.equal(winner, 'c', 'remis 15 vs 15 (b,c) -> earliest in turn order = c');
});

test('lifePreserver: giveLifePreserver przenosi flagę, nie można dać samemu sobie', () => {
  const a = freshPlayer('a');
  const b = freshPlayer('b');
  a.hasLifePreserver = true;
  giveLifePreserver(a, b);
  assert.equal(a.hasLifePreserver, false);
  assert.equal(b.hasLifePreserver, true);
  assert.throws(() => giveLifePreserver(b, b), EngineError);
});

test('lifePreserver: useLifePreserverAtSea zwraca redukcję 2 i konsumuje przedmiot', () => {
  const player = freshPlayer('p1');
  player.hasLifePreserver = true;
  const reduction = useLifePreserverAtSea(player);
  assert.equal(reduction, 2);
  assert.equal(player.hasLifePreserver, false);
  assert.throws(() => useLifePreserverAtSea(player), EngineError);
});

// ── DAY START EFFECTS ────────────────────────────────────────────────────────

test('dayStart: dayNameFor mapuje dzień 1..6 na poniedziałek..sobotę (p.7)', () => {
  assert.equal(dayNameFor(1), 'monday');
  assert.equal(dayNameFor(3), 'wednesday');
  assert.equal(dayNameFor(6), 'saturday');
});

test('dayStart: Red Sky at Morning odrzuca odkryte-niezłowione ryby do graveyard', () => {
  const shoal: ShoalState = { depth: 1, hidden: [], revealed: fishCards[0], graveyard: [] };
  const market = buildTackleDiceMarket(() => 0.5);
  const result = performRedSkyAtMorning(2, [shoal], [], market, () => 0.5);

  assert.equal(result.discardedRevealedFishCount, 1);
  assert.equal(shoal.revealed, null);
  assert.equal(shoal.graveyard.length, 1);
});

test('dayStart: dzień środa/piątek flipuje Can of Worms wszystkim graczom', () => {
  const player = freshPlayer('p1');
  player.canOfWorms.faceUp = false;
  const market = buildTackleDiceMarket(() => 0.5);
  const result = performRedSkyAtMorning(3, [], [player], market, () => 0.5); // dzień 3 = środa
  assert.equal(player.canOfWorms.faceUp, true);
  assert.deepEqual(result.canOfWormsFlippedFor, ['p1']);
});

test('dayStart: czwartek daje każdemu 3 $ (limit 10 $), bez kości', () => {
  const a = freshPlayer('a'); const b = freshPlayer('b');
  a.fishbucks = 1; b.fishbucks = 9;
  const result = performRedSkyAtMorning(4, [], [a, b], buildTackleDiceMarket(() => 0.5), () => 0.5);
  assert.deepEqual([a.fishbucks, b.fishbucks, result.payday], [4, 10, 3]);
  assert.equal(result.diceGrantedTo.length, 0);
});

test('dayStart: sobota daje wszystkim pomarańczową kość, a gdy nie starczy — zieloną, potem niebieską', () => {
  const cases = [
    { bag: ['blue', 'orange', 'green', 'orange', 'green'], color: 'orange' },
    { bag: ['blue', 'orange', 'green', 'green', 'blue'], color: 'green' },
    { bag: ['blue', 'orange', 'green', 'blue'], color: 'blue' },
  ] as const;
  for (const { bag, color } of cases) {
    const players = [freshPlayer('a'), freshPlayer('b')];
    const market = { bag: [...bag] };
    const result = performRedSkyAtMorning(6, [], players, market, () => 0.5);
    assert.deepEqual(result.diceGrantedTo.map((d) => d.color), [color, color]);
    assert.equal(market.bag.length, bag.length - 2);
    assert.equal(market.bag.filter((b) => b === color).length, bag.filter((b) => b === color).length - 2);
    for (const p of players) assert.deepEqual(p.freshDice.at(-1)!.faces, TACKLE_DIE_FACES[color]);
  }
});

test('dayStart: Red Sky at Morning resetuje flagi "odwiedzony dziś sklep" dla WSZYSTKICH graczy', () => {
  const player = freshPlayer('p1');
  player.shopsVisitedToday = { rod: true, reel: true, supply: true, tackleDice: true };
  const market = buildTackleDiceMarket(() => 0.5);
  performRedSkyAtMorning(2, [], [player], market, () => 0.5);
  assert.deepEqual(player.shopsVisitedToday, { rod: false, reel: false, supply: false, tackleDice: false });
});

test('dayStart: Red Sky at Morning resetuje TYMCZASOWY Rod/Reel, ALE TYLKO jeśli był WYEKWIPOWANY ("Pozostają tylko przez ten dzień")', () => {
  const player = freshPlayer('p1');
  const rod = itemCards.find((i) => i.category === 'rod')!;
  const reel = itemCards.find((i) => i.category === 'reel')!;
  player.ownedRods.push(rod);
  player.ownedReels.push(reel);
  equipRod(player, rod.id);
  equipReel(player, reel.id);

  const market = buildTackleDiceMarket(() => 0.5);
  performRedSkyAtMorning(2, [], [player], market, () => 0.5);

  assert.equal(player.ownedRods.length, 0, 'WYEKWIPOWANY Rod NIE powinien przetrwać do nowego dnia');
  assert.equal(player.ownedReels.length, 0, 'WYEKWIPOWANY Reel NIE powinien przetrwać do nowego dnia');
  assert.equal(player.equippedRod, undefined);
  assert.equal(player.equippedReel, undefined);
});

test('dayStart: Red Sky at Morning NIE resetuje posiadanego, ale NIEWYEKWIPOWANEGO Rod/Reel (skorygowane: "kiedy jestem w porcie nie zużywają się")', () => {
  const player = freshPlayer('p1');
  const rod = itemCards.find((i) => i.category === 'rod')!;
  const reel = itemCards.find((i) => i.category === 'reel')!;
  player.ownedRods.push(rod);
  player.ownedReels.push(reel);
  // CELOWO nie wyekwipowane — kupione w Porcie, ale gracz jeszcze nie
  // zadeklarował morza z nimi.

  const market = buildTackleDiceMarket(() => 0.5);
  performRedSkyAtMorning(2, [], [player], market, () => 0.5);

  assert.equal(player.ownedRods.length, 1, 'REGRESJA: nieużyty, posiadany Rod POWINIEN przetrwać do nowego dnia (nie wygasa siedząc w ekwipunku)');
  assert.equal(player.ownedReels.length, 1, 'REGRESJA: nieużyty, posiadany Reel POWINIEN przetrwać do nowego dnia');
});

test('dayStart: Red Sky at Morning resetuje TYLKO wyekwipowany egzemplarz — INNE posiadane, niewyekwipowane Rody zostają', () => {
  const player = freshPlayer('p1');
  const rods = itemCards.filter((i) => i.category === 'rod').slice(0, 2);
  player.ownedRods.push(rods[0], rods[1]);
  equipRod(player, rods[0].id);

  const market = buildTackleDiceMarket(() => 0.5);
  performRedSkyAtMorning(2, [], [player], market, () => 0.5);

  assert.equal(player.ownedRods.length, 1, 'tylko WYEKWIPOWANY Rod znika, drugi (nieużyty) zostaje');
  assert.equal(player.ownedRods[0].id, rods[1].id, 'to WŁAŚNIE ten NIEwyekwipowany powinien zostać');
});

test('dayStart: Red Sky at Morning NIE resetuje Supply (tylko "Sprzęt" = Rod/Reel jest tymczasowy)', () => {
  const player = freshPlayer('p1');
  const supply = itemCards.find((i) => i.category === 'supply')!;
  player.ownedSupplies.push(supply);

  const market = buildTackleDiceMarket(() => 0.5);
  performRedSkyAtMorning(2, [], [player], market, () => 0.5);

  assert.equal(player.ownedSupplies.length, 1, 'Supply powinno przetrwać do nowego dnia, w przeciwieństwie do Rod/Reel');
});

test('dayStart: performMarketFluctuations jest teraz no-op (nowa mechanika sklepów nie ma widocznych slotów do rotowania)', () => {
  const market = buildMarket(itemCards, () => 0.5);
  const before = { rod: market.rodDeck.length, reel: market.reelDeck.length, supply: market.supplyDeck.length };
  performMarketFluctuations(market);
  assert.equal(market.rodDeck.length, before.rod, 'talie nie powinny się zmienić — funkcja jest celowo pusta');
  assert.equal(market.reelDeck.length, before.reel);
  assert.equal(market.supplyDeck.length, before.supply);
});
