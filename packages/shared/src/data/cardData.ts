import fishData from './fish.json';
import itemsData from './items.json';
import dinksData from './dinks.json';
import regretsData from './regrets.json';
import { FishCard } from '../types/fish';
import { ItemCard } from '../types/item';
import { DinkCard } from '../types/dink';
import { RegretCard } from '../types/regret';

/**
 * Dane kart wygenerowane raz przez `npm run build:data` (czyta CSV z /mnt/project)
 * i odtąd wersjonowane jako zwykły JSON w repo. Runtime (serwer, testy) NIGDY
 * nie czyta CSV bezpośrednio — CSV to źródło do autorowania, JSON to artefakt
 * uruchomieniowy. Odsprzęga to serwer od lokalizacji plików projektu.
 */
export const FISH_CARDS = fishData as unknown as FishCard[];
export const ITEM_CARDS = itemsData as unknown as ItemCard[];
export const DINK_CARDS = dinksData as unknown as DinkCard[];
/** POTWIERDZONE (na wyraźne żądanie): 60 kart, rozkład wartości 0(6szt.)/
 *  1(18szt.)/2(18szt.)/3(18szt.) — wczytane z regrets.txt, ZASTĘPUJE
 *  wcześniejsze błędne założenie o równym rozkładzie 15/15/15/15. */
export const REGRET_CARDS = regretsData as unknown as RegretCard[];
