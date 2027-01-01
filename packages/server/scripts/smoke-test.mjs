/**
 * Szybki "czy w ogóle działa" test na URUCHOMIONYM serwerze (npm run dev musi
 * już działać w innym terminalu). Łączy się jak prawdziwa przeglądarka:
 * dołącza do dev_room, sprawdza że shoale mają karty, próbuje złowić rybę.
 *
 * Użycie: npm run smoke-test  (patrz package.json)
 */
import { Client } from 'colyseus.js';

const URL = process.env.DEV_SERVER_URL ?? 'ws://localhost:2567';

async function main() {
  console.log(`Łączę się z ${URL}...`);
  const client = new Client(URL);
  const room = await client.joinOrCreate('dev_room');
  console.log(`✅ Połączono, sessionId: ${room.sessionId}`);

  let handReceived = false;
  room.onMessage('YOUR_HAND', () => { handReceived = true; });

  let fishResult = null;
  room.onMessage('FISH_RESULT', (msg) => { fishResult = msg; });
  let errorMsg = null;
  room.onMessage('ERROR', (msg) => { errorMsg = msg; });

  await new Promise((r) => setTimeout(r, 400));

  if (room.state.shoals.length !== 3) {
    throw new Error(`Oczekiwano 3 shoali, dostano ${room.state.shoals.length}`);
  }
  console.log(`✅ Shoale zsynchronizowane: ${room.state.shoals.map((s) => s.remainingCount).join(', ')} kart`);
  if (!handReceived) throw new Error('Nie dostano wiadomości YOUR_HAND');
  console.log('✅ Prywatna ręka dotarła');

  // Day Octopus (specialCondition: "must be caught with exactly one die") w
  // danych CSV wymaga DOKŁADNIE 1 kości — wysłanie 3 rzuciłoby ERROR. Warunek
  // jest znany DOPIERO po odkryciu (czyli w trakcie TEGO SAMEGO FISH_ACTION),
  // więc nie da się sprawdzić go z wyprzedzeniem — próbujemy normalnie (3
  // kości, pasuje większości ryb), a jeśli akurat trafimy na Day Octopus,
  // ponawiamy z dokładnie 1 kością na TĘ SAMĄ (już odkrytą) rybę.
  room.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0, 1, 2] });
  await new Promise((r) => setTimeout(r, 400));

  if (errorMsg && /exactly.*di(?:e|ce)/i.test(errorMsg.message)) {
    console.log(`ℹ️  Trafiono rybę z warunkiem specjalnym (${errorMsg.message}) — ponawiam z 1 kością.`);
    errorMsg = null;
    fishResult = null;
    room.send('FISH_ACTION', { shoalIndex: 0, diceIndices: [0] });
    await new Promise((r) => setTimeout(r, 400));
  }

  if (errorMsg) throw new Error(`Serwer zwrócił ERROR zamiast FISH_RESULT: ${errorMsg.message}`);
  if (!fishResult) throw new Error('Nie dostano FISH_RESULT');
  console.log(`✅ FISH_ACTION zadziałał: ${fishResult.outcome}${fishResult.fish ? ' — ' + fishResult.fish.name : ''}`);

  await room.leave();
  console.log('\n✅ dev_room (interfejs jednoakcyjny, do debugowania) — OK.');

  // ── game_room: prawdziwy pokój produkcyjny, z NOWYM dwuetapowym przepływem
  // (REVEAL_FISH -> FISH_ACTION jako DWIE osobne akcje) — sprawdzamy go
  // OSOBNO, bo to jedyne miejsce faktycznie używane przez prawdziwych graczy. ─
  console.log('\nŁączę się z game_room...');
  const gameRoom = await client.joinOrCreate('game_room');
  console.log(`✅ Połączono, sessionId: ${gameRoom.sessionId}`);

  let revealResult = null;
  gameRoom.onMessage('REVEAL_FISH_RESULT', (msg) => { revealResult = msg; });
  let gameFishResult = null;
  gameRoom.onMessage('FISH_RESULT', (msg) => { gameFishResult = msg; });
  let gameErrorMsg = null;
  gameRoom.onMessage('ERROR', (msg) => { gameErrorMsg = msg; });

  gameRoom.onMessage('REFRESH_CHOICE_PENDING', () => gameRoom.send('CHOOSE_DICE_TO_REROLL', { freshIndicesToReroll: [] }));
  gameRoom.send('START_GAME', {});
  await new Promise((r) => setTimeout(r, 400));

  gameRoom.send('REVEAL_FISH', { shoalIndex: 0 });
  await new Promise((r) => setTimeout(r, 400));
  if (gameErrorMsg) throw new Error(`REVEAL_FISH zwrócił ERROR: ${gameErrorMsg.message}`);
  if (!revealResult) throw new Error('Nie dostano REVEAL_FISH_RESULT');
  console.log(`✅ REVEAL_FISH zadziałał: ${revealResult.outcome}${revealResult.fish ? ' — ' + revealResult.fish.name : ''}`);

  if (revealResult.outcome === 'revealed' || revealResult.outcome === 'already_revealed') {
    const needsExactlyOne = /exactly\s+one\s+di(?:e|ce)\b/i.test(revealResult.fish?.specialCondition ?? '');
    gameRoom.send('FISH_ACTION', { shoalIndex: 0, diceIndices: needsExactlyOne ? [0] : [0, 1, 2] });
    await new Promise((r) => setTimeout(r, 400));
    if (gameErrorMsg && gameErrorMsg !== revealResult) throw new Error(`FISH_ACTION zwrócił ERROR: ${gameErrorMsg.message}`);
    if (!gameFishResult) throw new Error('Nie dostano FISH_RESULT po REVEAL_FISH');
    console.log(`✅ FISH_ACTION (PAY) zadziałał: ${gameFishResult.outcome}${gameFishResult.fish ? ' — ' + gameFishResult.fish.name : ''}`);
  } else {
    console.log(`ℹ️  REVEAL sam w sobie w pełni rozstrzygnął los ryby (${revealResult.outcome}) — PAY pominięty, to poprawne zachowanie.`);
  }

  await gameRoom.leave();
  console.log('✅ game_room (dwuetapowy REVEAL_FISH -> FISH_ACTION) — OK.');

  console.log('\n🎉 Smoke test przeszedł — serwer działa poprawnie.');
  process.exit(0);
}

main().catch((err) => {
  console.error('❌ Smoke test nie przeszedł:', err.message);
  console.error('   Upewnij się, że `npm run dev` działa w innym terminalu.');
  process.exit(1);
});
