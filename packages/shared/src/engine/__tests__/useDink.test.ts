import { discardChosenRegrets } from '../regretPile';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DINK_CARDS, ITEM_CARDS } from '../../data/cardData';
import { createFreshPlayerEngineState } from '../playerFactory';
import {
  useDinkForFishingDifficulty,
  useDinkForShopDiscount,
  useStandaloneDink,
  useSupplyForFishingDifficulty,
  useStandaloneSupply,
  extractDinkDifficultyDelta,
  extractDinkShopDiscount,
} from '../useDink';
import { EngineError } from '../errors';
import { executeEffect } from '../executeEffect';
import { resolveRefreshDiceChoice } from '../dice';
import { getMadnessTier } from '../../rules/madnessTable';
import { DinkDrawPile } from '../types';

const dinkCards = structuredClone(DINK_CARDS);
function dinkByName(name: string) {
  const d = dinkCards.find((c) => c.name === name);
  if (!d) throw new Error(`Nie znaleziono Dinka o nazwie ${name} w CSV`);
  return d;
}

const itemCards = structuredClone(ITEM_CARDS);
function itemByName(name: string) {
  const it = itemCards.find((c) => c.name === name);
  if (!it) throw new Error(`Nie znaleziono przedmiotu o nazwie ${name} w CSV`);
  return it;
}

function freshPlayerWithDink(dinkName: string) {
  const p = createFreshPlayerEngineState('p1', () => 0.5);
  p.handDinks.push(dinkByName(dinkName));
  return p;
}

function freshDinkPile(): DinkDrawPile {
  return { drawPile: [...dinkCards], discardPile: [] };
}

// ── Rozpoznawanie kształtu efektu ───────────────────────────────────────────

test('extractDinkDifficultyDelta: Crab (CHOOSE_FISH(ADD_DIFFICULTY(-2))) -> -2', () => {
  const crab = dinkByName('Crab');
  assert.equal(extractDinkDifficultyDelta(crab.effectOnUse!), -2);
  assert.equal(extractDinkShopDiscount(crab.effectOnUse!), null, 'Crab NIE jest Dinkiem kosztowym');
});

test('extractDinkShopDiscount: Bearer Bond (ADD_SHOP_COST(-2)) -> -2', () => {
  const bond = dinkByName('Bearer Bond');
  assert.equal(extractDinkShopDiscount(bond.effectOnUse!), -2);
  assert.equal(extractDinkDifficultyDelta(bond.effectOnUse!), null, 'Bearer Bond NIE redukuje Difficulty');
});

test('Ear (choice): obie gałęzie rozpoznawalne w zależności od kontekstu', () => {
  const ear = dinkByName('Ear');
  assert.equal(extractDinkDifficultyDelta(ear.effectOnUse!), -1);
  assert.equal(extractDinkShopDiscount(ear.effectOnUse!), -1);
});

// ── Użycie na morzu (redukcja Difficulty) ───────────────────────────────────

test('useDinkForFishingDifficulty: Crab daje redukcję 2, usuwa z ręki, trafia na discard Dinków', () => {
  const player = freshPlayerWithDink('Crab');
  const dinkId = player.handDinks[0].id;
  const pile = freshDinkPile();

  const reduction = useDinkForFishingDifficulty(player, dinkId, pile);

  assert.equal(reduction, 2, 'zwrócona wartość to DODATNIA redukcja, nie surowa -2');
  assert.equal(player.handDinks.length, 0, 'Dink zniknął z ręki');
  assert.ok(pile.discardPile.some((d) => d.id === dinkId), 'Dink trafił na discard (p.10: "bottom of their respective decks")');
});

test('useDinkForFishingDifficulty: Bearer Bond (kosztowy) rzuca błąd — zły kontekst użycia', () => {
  const player = freshPlayerWithDink('Bearer Bond');
  const dinkId = player.handDinks[0].id;
  assert.throws(() => useDinkForFishingDifficulty(player, dinkId, freshDinkPile()), EngineError);
  assert.equal(player.handDinks.length, 1, 'nieudana próba NIE zużywa Dinka');
});

test('useDinkForFishingDifficulty: Ear użyty na morzu daje redukcję 1', () => {
  const player = freshPlayerWithDink('Ear');
  const dinkId = player.handDinks[0].id;
  const reduction = useDinkForFishingDifficulty(player, dinkId, freshDinkPile());
  assert.equal(reduction, 1);
});

// ── Użycie w Porcie (zniżka) ─────────────────────────────────────────────────

test('useDinkForShopDiscount: Bearer Bond daje zniżkę 2', () => {
  const player = freshPlayerWithDink('Bearer Bond');
  const dinkId = player.handDinks[0].id;
  const discount = useDinkForShopDiscount(player, dinkId, freshDinkPile());
  assert.equal(discount, 2);
  assert.equal(player.handDinks.length, 0);
});

test('useDinkForShopDiscount: Crab (redukcja Difficulty) rzuca błąd w kontekście Portu', () => {
  const player = freshPlayerWithDink('Crab');
  const dinkId = player.handDinks[0].id;
  assert.throws(() => useDinkForShopDiscount(player, dinkId, freshDinkPile()), EngineError);
});

test('useDinkForShopDiscount: Ear użyty w Porcie daje zniżkę 1 (ta sama karta, inna gałąź niż na morzu)', () => {
  const player = freshPlayerWithDink('Ear');
  const dinkId = player.handDinks[0].id;
  const discount = useDinkForShopDiscount(player, dinkId, freshDinkPile());
  assert.equal(discount, 1);
});

// ── Użycie samodzielne (DRAW/DISCARD_REGRET, brak efektu) ───────────────────

test('useStandaloneDink: Sea Glass (DISCARD_REGRET(1)) odrzuca 1 kartę Regret', () => {
  const player = freshPlayerWithDink('Sea Glass');
  player.regretHand = [1, 2, 3].map(v => ({ value: v, text: 'Test regret.' }));
  const dinkId = player.handDinks[0].id;
  const regretPile = { drawPile: [], discardPile: [] };

  useStandaloneDink(player, dinkId, freshDinkPile(), {
    player, otherPlayers: [], regretPile, rng: () => 0.5, location: 'sea',
  });

  discardChosenRegrets(player, regretPile, [2]);
  assert.deepEqual(player.regretHand.map((c) => c.value), [1, 2], 'odrzucona karta wskazana przez gracza');
  assert.equal(player.handDinks.length, 0);
});

test('useStandaloneDink: Odd Ring (DRAW_REGRET(3)) — "zły" Dink, dociąga karty Regret', () => {
  const player = freshPlayerWithDink('Odd Ring');
  const dinkId = player.handDinks[0].id;
  const regretPile = { drawPile: [10, 11, 12, 13].map(v => ({ value: v, text: 'Test regret.' })), discardPile: [] };

  useStandaloneDink(player, dinkId, freshDinkPile(), {
    player, otherPlayers: [], regretPile, rng: () => 0.5, location: 'sea',
  });

  assert.equal(player.regretHand.length, 3, 'dociągnięte 3 karty Regret — to Dink, którego zwykle NIE opłaca się używać');
});

test('useStandaloneDink: Old Boot (brak effectOnUse) po prostu odrzuca kartę bez efektu', () => {
  const player = freshPlayerWithDink('Old Boot');
  const dinkId = player.handDinks[0].id;
  const pile = freshDinkPile();

  useStandaloneDink(player, dinkId, pile, {
    player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng: () => 0.5, location: 'sea',
  });

  assert.equal(player.handDinks.length, 0);
  assert.ok(pile.discardPile.some((d) => d.id === dinkId));
});

test('useStandaloneDink: Crab (redukcja Difficulty) rzuca błąd, gdy próbujesz użyć go samodzielnie', () => {
  const player = freshPlayerWithDink('Crab');
  const dinkId = player.handDinks[0].id;
  assert.throws(
    () => useStandaloneDink(player, dinkId, freshDinkPile(), {
      player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng: () => 0.5, location: 'sea',
    }),
    EngineError,
  );
  assert.equal(player.handDinks.length, 1, 'nieudana próba nie zużywa karty');
});

test('nieznane id Dinka w ręce rzuca czytelny błąd', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  assert.throws(() => useDinkForFishingDifficulty(player, 'nieistniejace-id', freshDinkPile()), EngineError);
});

// ── SUPPLY podczas łowienia (Jar of Leeches i podobne) ──────────────────────
// Zgłoszony problem: "Jar of Leeches nie działa, nie pojawia się nigdzie" —
// Supply mają DOKŁADNIE ten sam kształt efektu co Dinki fishing-context
// (CHOOSE_FISH(ADD_DIFFICULTY(-N))), więc reużywamy tę samą logikę
// rozpoznawania (extractDinkDifficultyDelta), tylko z innego źródła karty.

test('useSupplyForFishingDifficulty: Jar of Leeches redukuje Difficulty o 4 i znika z ekwipunku', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const jarOfLeeches = itemByName('Jar of Leeches');
  player.ownedSupplies.push(jarOfLeeches);

  const { item, reduction } = useSupplyForFishingDifficulty(player, jarOfLeeches.id);
  assert.equal(item.name, 'Jar of Leeches');
  assert.equal(reduction, 4, 'CHOOSE_FISH(ADD_DIFFICULTY(-4)) -> redukcja DODATNIA 4');
  assert.equal(player.ownedSupplies.length, 0, 'Supply znika z ekwipunku po użyciu');
});

test('useSupplyForFishingDifficulty: Supply BEZ efektu redukcji Difficulty (np. Black Tea: DISCARD_REGRET) rzuca czytelny błąd', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const blackTea = itemByName('Black Tea');
  player.ownedSupplies.push(blackTea);

  assert.throws(() => useSupplyForFishingDifficulty(player, blackTea.id), EngineError);
  assert.equal(player.ownedSupplies.length, 1, 'nieudana próba NIE zużywa karty');
});

test('useSupplyForFishingDifficulty: nieznane id w ekwipunku rzuca czytelny błąd', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  assert.throws(() => useSupplyForFishingDifficulty(player, 'nieistniejace-id'), EngineError);
});

test('useStandaloneSupply: Black Tea (DISCARD_REGRET) działa samodzielnie i znika z ekwipunku', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const blackTea = itemByName('Black Tea');
  player.ownedSupplies.push(blackTea);
  player.regretHand = [1, 2].map(v => ({ value: v, text: 'Test regret.' }));

  const used = useStandaloneSupply(player, blackTea.id, {
    player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng: () => 0.5, location: 'port',
  });
  assert.equal(used.status, 'resolved');
  assert.equal(used.item.name, 'Black Tea');
  assert.equal(player.ownedSupplies.length, 0, 'Supply znika z ekwipunku po użyciu');
  assert.equal(player.regretsToDiscard, 1, 'gracz wybiera, którą kartę Regret odrzuca');
});

test('useStandaloneSupply: Jar of Leeches (redukcja Difficulty) rzuca błąd, gdy próbujesz użyć go samodzielnie', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const jarOfLeeches = itemByName('Jar of Leeches');
  player.ownedSupplies.push(jarOfLeeches);

  assert.throws(
    () => useStandaloneSupply(player, jarOfLeeches.id, {
      player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng: () => 0.5, location: 'sea',
    }),
    EngineError,
  );
  assert.equal(player.ownedSupplies.length, 1, 'nieudana próba nie zużywa karty');
});

// ── RETURN_TO_HAND (Claw Hammer) — ZGŁOSZONE PYTANIE: "co to robi?" ─────────
// Wcześniej w ogóle nieobsłużone w silniku (rzucało EngineError "nie jest
// jeszcze obsługiwane"), ten sam wzorzec co wcześniej DRAW_SUPPLIES.

test('REGRESJA: Claw Hammer RETURN_TO_HAND(MOUNTED_FISH) — zwraca WSZYSTKIE zamontowane ryby do ręki, w Porcie', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const clawHammer = itemByName('Claw Hammer');
  player.ownedSupplies.push(clawHammer);

  const fishA = { id: 'fA', name: 'Fish A' } as any;
  const fishB = { id: 'fB', name: 'Fish B' } as any;
  player.mountedFish = [
    { fish: fishA, multiplier: 2, slotId: 'mount_x2_a' },
    { fish: fishB, multiplier: 3, slotId: 'mount_x3' },
  ];
  player.handFish = [];

  const used = useStandaloneSupply(player, clawHammer.id, {
    player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng: () => 0.5, location: 'port',
  });

  assert.equal(used.status, 'resolved');
  assert.equal(used.item.name, 'Claw Hammer');
  assert.equal(player.ownedSupplies.length, 0, 'Supply znika z ekwipunku po użyciu');
  assert.equal(player.mountedFish.length, 0, 'WSZYSTKIE zamontowane ryby powinny zniknąć ze slotów montażowych');
  assert.equal(player.handFish.length, 2, 'WSZYSTKIE zamontowane ryby powinny wrócić do ręki');
  assert.ok(player.handFish.some((f) => f.id === 'fA'));
  assert.ok(player.handFish.some((f) => f.id === 'fB'));
});

test('REGRESJA (skorygowane): Claw Hammer: REQ:LOCATION=port — użycie NA MORZU rzuca błąd, karta NIE zostaje zmarnowana', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const clawHammer = itemByName('Claw Hammer');
  player.ownedSupplies.push(clawHammer);
  const fishA = { id: 'fA', name: 'Fish A' } as any;
  player.mountedFish = [{ fish: fishA, multiplier: 2, slotId: 'mount_x2_a' }];

  // ZGŁOSZONY BŁĄD: poprzednia wersja pozwalała na CICHE zmarnowanie karty
  // (guard niespełniony -> 'resolved', ale karta i tak była USUWANA z
  // ekwipunku PRZED sprawdzeniem) — gracz tracił Claw Hammer bez ŻADNEGO
  // skutku, próbując użyć go poza Portem. Naprawione: rzuca JASNY błąd
  // PRZED usunięciem karty, ekwipunek pozostaje nietknięty.
  assert.throws(
    () => useStandaloneSupply(player, clawHammer.id, {
      player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng: () => 0.5, location: 'sea',
    }),
    EngineError,
    'użycie na morzu MUSI rzucić błąd, nie cicho się nie udać',
  );

  assert.equal(player.mountedFish.length, 1, 'zamontowana ryba pozostaje nietknięta');
  assert.equal(player.handFish.length, 0);
  assert.equal(player.ownedSupplies.length, 1, 'Claw Hammer NIE zostaje zużyty — wciąż w ekwipunku, gotowy do użycia w Porcie');
});

test('Claw Hammer: brak zamontowanych ryb -> RETURN_TO_HAND to bezpieczny no-op (nie rzuca błędu)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const clawHammer = itemByName('Claw Hammer');
  player.ownedSupplies.push(clawHammer);
  player.mountedFish = [];

  const used = useStandaloneSupply(player, clawHammer.id, {
    player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng: () => 0.5, location: 'port',
  });

  assert.equal(used.status, 'resolved');
  assert.equal(used.item.name, 'Claw Hammer');
  assert.equal(player.handFish.length, 0);
});

// ── REFRESH_DICE (zgłoszony błąd — poprzednio przerzucał AKTYWNE kości "w
// miejscu", zamiast pozwolić wybrać NIEAKTYWNĄ kość do odzyskania) ─────────

test('REGRESJA: Restless Stone (REFRESH_DICE(3) | DRAW_REGRET(2)) — zatrzymuje się na wyborze kości, NIE wykonuje od razu DRAW_REGRET', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const restlessStone = itemByName('Restless Stone');
  player.ownedSupplies.push(restlessStone);
  player.spentDice = [
    { value: 1, maxValue: 3, kind: 'player' },
    { value: 1, maxValue: 3, kind: 'player' },
    { value: 1, maxValue: 3, kind: 'player' },
  ];
  player.freshDice = []; // wszystkie 3 nieaktywne, dużo miejsca do odzyskania

  const used = useStandaloneSupply(player, restlessStone.id, {
    player, otherPlayers: [], regretPile: { drawPile: [], discardPile: [] }, rng: () => 0.5, location: 'port',
  });

  assert.equal(used.status, 'pending_refresh_dice_choice');
  if (used.status === 'pending_refresh_dice_choice') {
    assert.equal(used.count, 3, 'Restless Stone pozwala odzyskać 3 kości');
    assert.ok(used.remainingEffects, 'sekwencja MUSI przekazać pozostały DRAW_REGRET(2) do wykonania po wyborze');
  }
  assert.equal(player.regretHand.length, 0, 'DRAW_REGRET NIE powinno się wykonać PRZED rozstrzygnięciem wyboru kości');
  assert.equal(player.ownedSupplies.length, 0, 'karta i tak jest już "zużyta" (usunięta z ekwipunku) w momencie użycia');
});

test('REGRESJA: pełny przepływ REFRESH_DICE — po ostatnim wyborze kości, wykonanie remainingEffects daje DRAW_REGRET', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const restlessStone = itemByName('Restless Stone');
  player.ownedSupplies.push(restlessStone);
  player.spentDice = [
    { value: 1, maxValue: 3, kind: 'player' },
    { value: 1, maxValue: 3, kind: 'player' },
  ];
  player.freshDice = [];
  player.regretHand = [1].map(v => ({ value: v, text: 'Test regret.' })); // 1 karta startowa, do sprawdzenia przyrostu

  const ctx = { player, otherPlayers: [], regretPile: { drawPile: [0, 0, 0].map(v => ({ value: v, text: 'Test regret.' })), discardPile: [] }, rng: () => 0.5, location: 'port' as const };
  const used = useStandaloneSupply(player, restlessStone.id, ctx);
  assert.equal(used.status, 'pending_refresh_dice_choice');
  if (used.status !== 'pending_refresh_dice_choice') return;

  const maxDice = getMadnessTier(player.regretHand.length).maxDice;
  // Odzyskaj OBIE kości (count=... ale worek miał tylko 2 nieaktywne -> resolveRefreshDiceChoice x2)
  resolveRefreshDiceChoice(player, 0, () => 0.5, maxDice);
  resolveRefreshDiceChoice(player, 0, () => 0.5, maxDice);
  assert.equal(player.freshDice.length, 2, 'obie odzyskane kości powinny trafić do Fresh Pool');
  assert.equal(player.spentDice.length, 0);

  // Dopiero TERAZ wykonaj resztę sekwencji (DRAW_REGRET(2)).
  if (used.remainingEffects) {
    for (const effect of used.remainingEffects) executeEffect(effect, ctx);
  }
  assert.equal(player.regretHand.length, 3, 'DRAW_REGRET(2) powinno dociągnąć 2 karty PO rozstrzygnięciu wyboru kości (1 startowa + 2 = 3)');
});

test('resolveRefreshDiceChoice: rzuca EngineError, gdy Fresh Pool jest już na limicie Max Dice', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  player.spentDice = [{ value: 1, maxValue: 3, kind: 'player' }];
  player.freshDice = [
    { value: 1, maxValue: 3, kind: 'player' },
    { value: 1, maxValue: 3, kind: 'player' },
    { value: 1, maxValue: 3, kind: 'player' },
    { value: 1, maxValue: 3, kind: 'tackle', color: 'green', faces: [1, 1, 2, 3] },
  ]; // już 4 aktywne = limit przy 0 kartach Regret
  assert.throws(() => resolveRefreshDiceChoice(player, 0, () => 0.5, 4), EngineError);
});

test('resolveRefreshDiceChoice: wartość kości faktycznie się zmienia (reroll = zmiana wartości, nie nowa kość)', () => {
  const player = createFreshPlayerEngineState('p1', () => 0.5);
  const originalDie = { value: 1, maxValue: 3, kind: 'player' as const, faces: [1, 1, 2, 3] };
  player.spentDice = [originalDie];
  player.freshDice = [];

  const recovered = resolveRefreshDiceChoice(player, 0, () => 0.99, 4); // rng=0.99 -> ostatni element listy faces
  assert.equal(recovered, originalDie, 'to TA SAMA kość (referencja), nie nowa — reroll to zmiana wartości, nie wymiana');
  assert.equal(recovered.value, 3, 'wartość powinna się zmienić na podstawie rng (faces=[1,1,2,3], rng=0.99 -> indeks 3 -> wartość 3)');
  assert.equal(player.freshDice.length, 1, 'kość powinna trafić do Fresh Pool');
  assert.equal(player.spentDice.length, 0, 'i zniknąć ze Spent Pool');
});
