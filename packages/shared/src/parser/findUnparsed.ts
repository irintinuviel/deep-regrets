import { EffectNode, UnparsedEffect } from '../types/effects';

/**
 * Przechodzi CAŁE drzewo EffectNode (sequence/choice/coinflip/trigger_binding/guard/
 * zagnieżdżone wywołania) i zbiera wszystkie węzły 'unparsed', niezależnie od głębokości.
 * Sprawdzanie samego `node.type === 'unparsed'` na korzeniu NIE WYSTARCZA — węzeł
 * unparsed może być ukryty w środku sekwencji (tak jak było z Claw Hammer / i009,
 * gdzie "REQ:LOCATION=port | RETURN_TO_HAND(...)" dawało sequence z jednym unparsed
 * i jednym poprawnym elementem, a top-level type był 'sequence', nie 'unparsed').
 */
export function findUnparsedNodes(node: EffectNode | undefined): UnparsedEffect[] {
  if (!node) return [];
  switch (node.type) {
    case 'unparsed':
      return [node];
    case 'sequence':
      return node.effects.flatMap(findUnparsedNodes);
    case 'choice':
      return node.options.flatMap(findUnparsedNodes);
    case 'coinflip':
      return [...findUnparsedNodes(node.heads), ...findUnparsedNodes(node.tails)];
    case 'trigger_binding':
      return findUnparsedNodes(node.effect);
    case 'guard':
      return findUnparsedNodes(node.effect);
    case 'call':
      return node.args.flatMap((arg) => (arg.kind === 'effect' ? findUnparsedNodes(arg.value) : []));
    default:
      return [];
  }
}
