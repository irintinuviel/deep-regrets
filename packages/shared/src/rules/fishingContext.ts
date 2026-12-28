import { FishSize, FishType } from '../types/common';

/** Minimalny kontekst potrzebny silnikowi do rozstrzygnięcia, czy dany
 *  persistent modyfikator przedmiotu (Rod) dotyczy aktualnie łowionej ryby. */
export interface FishingContext {
  fish: { size: FishSize | null; type: FishType | null };
  isFirstCatchToday: boolean;
  location: 'sea' | 'port';
}
