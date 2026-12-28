import { EngineDie, PlayerEngineState } from './types';
import { TackleDieColor } from './tackleDice';
import { EngineError } from './errors';

export interface SpendDiceResult {
  totalValue: number;
  /** Kolory kości Tackle, które trzeba wrócić do worka rynku (p.10 NOTE:
   *  "Tackle Dice are returned to the bag when they are spent instead of
   *  moving to the Spent Pool") — silnik `fishing.ts` nie ma dostępu do
   *  worka rynku, więc tylko RAPORTUJE które kolory trzeba tam wrócić;
   *  wywołujący (GameRoom) faktycznie je dokłada do `TackleDiceMarketState.bag`. */
  returnedTackleDiceColors: TackleDieColor[];
}

/**
 * Usuwa WSKAZANE kości (po indeksie we `freshDice`) z puli gracza i konsumuje
 * je zgodnie z ich rodzajem: Player Dice -> Spent Pool (wracają przy Refresh),
 * Tackle Dice -> wracają do worka rynku (nie do Spent Pool — to jest różnica
 * explicite podana w rulebooku, p.10).
 *
 * Rzuca EngineError przy nieprawidłowych indeksach (spoza zakresu, duplikaty) —
 * to jest MIEJSCE, w którym silnik faktycznie waliduje, że gracz próbuje
 * wydać kości, które REALNIE posiada, zamiast ufać samej liczbie od klienta.
 *
 * ZGŁOSZONA NOWA MECHANIKA: Bone Wheel (Reel, "retain unspent points on
 * dice" — appendix p.27: "To track unspent points, rotate the die to a
 * lower Value"). Normalnie (p.11): "You cannot spend half-dice, so if a
 * Fish costs less than the dice you're paying, any additional points are
 * lost" — CAŁY nadmiar przepada, WSZYSTKIE wskazane kości idą w całości do
 * Spent Pool. Z wyekwipowanym Bone Wheel (`retainExcessAboveValue` = trudność
 * ryby): jeśli suma PRZEKRACZA tę wartość, JEDNA kość (o NAJMNIEJSZEJ
 * wartości spośród wskazanych — minimalizuje "utracony" potencjał) NIE
 * trafia w całości do Spent Pool — zamiast tego wraca do Fresh Pool z
 * NOWĄ wartością równą dokładnie nadmiarowi (przykład zgłaszającego:
 * kości 3+2 na rybę o trudności 4 -> kość "2" wraca jako "1" do Fresh Pool,
 * kość "3" idzie normalnie do Spent). Jeśli nadmiar wynosi 0 (dokładne
 * dopasowanie) — bez zmian, wszystko idzie normalnie do Spent.
 */
export function spendDice(player: PlayerEngineState, indices: number[], retainExcessAboveValue?: number): SpendDiceResult {
  const uniqueIndices = [...new Set(indices)];
  if (uniqueIndices.length !== indices.length) {
    throw new EngineError('The same die was chosen twice');
  }
  for (const i of uniqueIndices) {
    if (i < 0 || i >= player.freshDice.length || !Number.isInteger(i)) {
      throw new EngineError(`Invalid die: ${i}`);
    }
  }

  // Sortuj OD NAJWYŻSZEGO indeksu, żeby splice() nie przesuwało indeksów
  // jeszcze-do-usunięcia w trakcie iteracji.
  const sortedDesc = [...uniqueIndices].sort((a, b) => b - a);
  const removed: EngineDie[] = [];
  for (const i of sortedDesc) {
    removed.push(...player.freshDice.splice(i, 1));
  }

  let totalValue = 0;
  const returnedTackleDiceColors: TackleDieColor[] = [];
  // Bone Wheel: jeśli suma PRZEKRACZA `retainExcessAboveValue`, wybieramy
  // JEDNĄ kość (NAJMNIEJSZEJ wartości spośród `removed` — minimalizuje ile
  // "tracimy" z powrotem do Fresh) do zatrzymania z obniżoną wartością.
  // Musimy to ustalić PRZED pętlą konsumującą, bo ta kość ma pominąć
  // normalne "idzie do Spent/worka" traktowanie.
  let retainedDie: EngineDie | null = null;
  let retainedNewValue = 0;
  if (retainExcessAboveValue !== undefined) {
    const sum = removed.reduce((acc, d) => acc + d.value, 0);
    const excess = sum - retainExcessAboveValue;
    if (excess > 0) {
      // Kość o najmniejszej wartości >= excess (żeby po redukcji wciąż
      // pokazywała DODATNIĄ, sensowną wartość — kość nie może pokazać 0).
      // Jeśli ŻADNA pojedyncza kość nie ma wystarczającej wartości (excess
      // > największa pojedyncza kość — nie powinno się zdarzyć przy
      // poprawnym PAY, ale defensywnie), bierzemy kość o NAJWYŻSZEJ wartości.
      const candidates = removed.filter((d) => d.value >= excess);
      retainedDie = candidates.length > 0
        ? candidates.reduce((best, d) => (d.value < best.value ? d : best))
        : removed.reduce((best, d) => (d.value > best.value ? d : best));
      retainedNewValue = excess;
    }
  }
  for (const die of removed) {
    totalValue += die.value;
    if (die === retainedDie) {
      // ZGŁOSZONA NOWA MECHANIKA: Bone Wheel — ta kość NIE idzie do Spent
      // Pool ani do worka Tackle — wraca do Fresh Pool z obniżoną wartością.
      die.value = retainedNewValue;
      player.freshDice.push(die);
      continue;
    }
    // 'omen' (Amulet z Agarty) ma zawsze kind==='player' (Appendix p.27:
    // "Treat it exactly like a Player Die") — nigdy nie współwystępuje z
    // kind==='tackle', ale TS nie zawęzi tego automatycznie bez jawnego
    // sprawdzenia (color i kind to niezależne pola, nie discriminated union).
    if (die.kind === 'tackle' && (die.color === 'green' || die.color === 'blue' || die.color === 'orange')) {
      returnedTackleDiceColors.push(die.color);
    } else {
      player.spentDice.push(die);
    }
  }

  return { totalValue, returnedTackleDiceColors };
}
