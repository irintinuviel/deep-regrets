/** Błąd łamanej reguły gry (np. próba zamontowania ryby na zajętym slocie).
 *  Odróżniony od zwykłych błędów programistycznych, żeby serwer mógł go
 *  bezpiecznie zamienić na komunikat dla gracza zamiast crashować pokój. */
export class EngineError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EngineError';
  }
}
