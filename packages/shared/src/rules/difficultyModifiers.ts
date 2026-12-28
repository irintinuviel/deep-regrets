import { EffectNode } from '../types/effects';
import { FishingContext } from './fishingContext';

/**
 * Predykaty "zakresu" dla persistent modyfikatorów Rodów (p.16-17 rulebooka:
 * "small fish cost -1 difficulty", "foul fish cost -1 difficulty" itd.).
 * To JEDYNE miejsce, gdzie nazwy wywołań z ręcznie napisanego DSL (patrz
 * data/itemDescriptionDsl.ts) są "znane" silnikowi — reszta (ADD_DIFFICULTY,
 * sequence, guard...) to ogólna gramatyka współdzielona z Fish/Dink.
 */
const FISH_SCOPE_PREDICATES: Record<string, (ctx: FishingContext) => boolean> = {
  ALL_FISH: () => true,
  FAIR_FISH: (ctx) => ctx.fish.type === 'fair',
  FOUL_FISH: (ctx) => ctx.fish.type === 'foul',
  SMALL_FISH: (ctx) => ctx.fish.size === 'small',
  MIDDLING_FISH: (ctx) => ctx.fish.size === 'middling',
  LARGE_FISH: (ctx) => ctx.fish.size === 'large',
  FIRST_CATCH_OF_DAY: (ctx) => ctx.isFirstCatchToday,
};

/**
 * Rekurencyjnie oblicza sumaryczny modyfikator Difficulty wynikający z JEDNEGO
 * zaparsowanego opisu przedmiotu, dla danego kontekstu łowienia. Nie wie nic
 * o konkretnych kartach (Narwhal Rod, Lucky Pole...) — działa na strukturze,
 * więc obsługuje każdy przyszły Rod o tym samym kształcie zdolności za darmo.
 */
export function computeDifficultyModifier(node: EffectNode | undefined, ctx: FishingContext): number {
  if (!node) return 0;

  switch (node.type) {
    case 'call': {
      if (node.name in FISH_SCOPE_PREDICATES) {
        if (!FISH_SCOPE_PREDICATES[node.name](ctx)) return 0;
        return node.args
          .filter((a) => a.kind === 'effect')
          .reduce((sum, a) => (a.kind === 'effect' ? sum + computeDifficultyModifier(a.value, ctx) : sum), 0);
      }
      if (node.name === 'ADD_DIFFICULTY') {
        const numArg = node.args.find((a) => a.kind === 'number');
        return numArg?.kind === 'number' ? numArg.value : 0;
      }
      return 0;
    }
    case 'sequence':
      return node.effects.reduce((sum, e) => sum + computeDifficultyModifier(e, ctx), 0);
    case 'guard':
      // REQ:/COND: guard na poziomie ability -> sprawdzenie lokalizacji itp.
      // (dla modyfikatorów trudności aktualnie żaden Rod tego nie używa, ale
      // obsługujemy poprawnie na wypadek przyszłych kart).
      if (node.prefix === 'REQ' && node.key === 'LOCATION' && node.value !== ctx.location) return 0;
      return computeDifficultyModifier(node.effect, ctx);
    default:
      return 0;
  }
}
