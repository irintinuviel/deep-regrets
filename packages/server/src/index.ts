import { createServer } from 'node:http';
import path from 'node:path';
import { createApp, tailscaleAddresses } from './app';
import { createGameServer } from './gameServer';

const PORT = Number(process.env.PORT ?? 2567);

const app = createApp(path.resolve('public'), PORT);

const httpServer = createServer(app);
const gameServer = createGameServer(httpServer);

gameServer.listen(PORT).then(() => {
  console.log(`Deep Regrets dev server nasłuchuje na http://localhost:${PORT}`);
  console.log(`Otwórz http://localhost:${PORT} w przeglądarce, żeby przetestować.`);
  const urls = tailscaleAddresses().map((ip) => `http://${ip}:${PORT}`);
  console.log(urls.length ? `Adres dla znajomych (Tailscale): ${urls.join(', ')}` : 'Tailscale nie jest połączony: znajomi nie mogą jeszcze dołączyć.');
});
