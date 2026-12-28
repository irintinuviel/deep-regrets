import { existsSync, statSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import express from 'express';

/** Adresy tego komputera w sieci Tailscale (zakres 100.64.0.0/10). */
export function tailscaleAddresses(interfaces = networkInterfaces()): string[] {
  return Object.values(interfaces)
    .flatMap((list) => list ?? [])
    .filter((a) => a.family === 'IPv4' && !a.internal)
    .map((a) => a.address)
    .filter((ip) => {
      const [a, b] = ip.split('.').map(Number);
      return a === 100 && b >= 64 && b <= 127;
    });
}

export function createApp(publicDir: string, port: number) {
  const app = express();

  // Adres, który gospodarz wysyła znajomym.
  app.get('/invite', (_req, res) => {
    res.json({ urls: tailscaleAddresses().map((ip) => `http://${ip}:${port}`) });
  });

  // Obrazki kart PNG mają po kilka MB. Jeśli obok leży nowsza wersja WebP,
  // przeglądarka dostaje ją pod tym samym adresem.
  app.get(/^\/assets\/[\w-]+\/[\w-]+\.png$/, (req, res, next) => {
    const png = path.join(publicDir, req.path);
    const webp = png.replace(/\.png$/, '.webp');
    res.vary('Accept');
    if (!(req.headers.accept ?? '').includes('image/webp') || !existsSync(webp)) return next();
    if (existsSync(png) && statSync(png).mtimeMs > statSync(webp).mtimeMs + 60_000) return next();
    res.sendFile(webp);
  });

  app.use(express.static(publicDir));
  return app;
}
