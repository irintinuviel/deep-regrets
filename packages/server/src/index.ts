import { createServer } from 'node:http';
import express from 'express';
import { createGameServer } from './gameServer';

const PORT = Number(process.env.PORT ?? 2567);

const app = express();
app.use(express.static('public')); // patrz packages/server/public/index.html — minimalny klient testowy

const httpServer = createServer(app);
const gameServer = createGameServer(httpServer);

gameServer.listen(PORT).then(() => {
  console.log(`Deep Regrets dev server nasłuchuje na http://localhost:${PORT}`);
  console.log(`Otwórz http://localhost:${PORT} w przeglądarce, żeby przetestować.`);
});
