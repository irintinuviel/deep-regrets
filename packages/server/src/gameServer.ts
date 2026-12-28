import { Server } from 'colyseus';
import { WebSocketTransport } from '@colyseus/ws-transport';
import type { Server as HttpServer } from 'node:http';
import { DevRoom } from './rooms/DevRoom';
import { GameRoom } from './rooms/GameRoom';

/**
 * Wspólna fabryka gameServer — używana zarówno przez src/index.ts (produkcja,
 * z Express serwującym statyczny plik testowego klienta) jak i przez
 * test/DevRoom.test.ts (headless, przez @colyseus/testing, bez Express).
 */
export function createGameServer(httpServer?: HttpServer): Server {
  const gameServer = new Server({
    transport: new WebSocketTransport(httpServer ? { server: httpServer } : {}),
  });
  gameServer.define('dev_room', DevRoom);
  gameServer.define('game_room', GameRoom);
  return gameServer;
}
