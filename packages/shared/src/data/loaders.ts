import Papa from 'papaparse';
import { parseEffectStringOrNull } from '../parser/effectParser';
import { findUnparsedNodes } from '../parser/findUnparsed';
import { ITEM_DESCRIPTION_DSL } from './itemDescriptionDsl';
import { FishCard, FishCsvRow } from '../types/fish';
import { ItemCard, ItemCsvRow } from '../types/item';
import { DinkCard, DinkCsvRow } from '../types/dink';
import { RegretCard } from '../types/regret';
import { Depth, FishSize, FishType, ItemCategory } from '../types/common';

export interface LoadWarning {
  cardId: string;
  field: string;
  raw: string;
  reason: string;
}

export interface LoadResult<T> {
  cards: T[];
  warnings: LoadWarning[];
}

/**
 * Naprawia dwa znane, jawnie udokumentowane błędy zapisu w źródłowych
 * arkuszach: (1) w Deep_Regrets__Dinks.csv — nadmiarowy domykający nawias,
 * np. "ADD_SHOP_COST(-2))" zamiast "ADD_SHOP_COST(-2)"; (2) w
 * Deep_Regrets_Fish.xlsx (f117, Writhing Mass) — BRAKUJĄCY domykający
 * nawias, np. "ALL_PLAYERS(DRAW_REGRET(1)" zamiast "ALL_PLAYERS(DRAW_REGRET(1))".
 * W obu przypadkach usuwamy/dodajemy WYŁĄCZNIE JEDEN nawias, TYLKO gdy
 * liczba '(' i ')' różni się DOKŁADNIE o jeden — parser i tak odrzuciłby
 * zdanie jako unparsed, więc to czysto kosmetyczna naprawa jawnie
 * udokumentowanej literówki w źródle, nie "zgadywanie" semantyki.
 */
function sanitizeEffectSource(raw: string): string {
  const opens = (raw.match(/\(/g) ?? []).length;
  const closes = (raw.match(/\)/g) ?? []).length;
  if (closes === opens + 1 && raw.trimEnd().endsWith(')')) {
    return raw.trimEnd().slice(0, -1);
  }
  if (opens === closes + 1) {
    return raw.trimEnd() + ')';
  }
  return raw;
}

function tryParseEffect(
  raw: string | undefined,
  cardId: string,
  field: string,
  warnings: LoadWarning[],
): ReturnType<typeof parseEffectStringOrNull> {
  const sanitized = raw ? sanitizeEffectSource(raw) : raw;
  const node = parseEffectStringOrNull(sanitized);
  for (const bad of findUnparsedNodes(node)) {
    warnings.push({ cardId, field, raw: raw ?? '', reason: bad.reason });
  }
  return node;
}

const VALID_SIZES: FishSize[] = ['small', 'middling', 'large'];
const VALID_TYPES: FishType[] = ['fair', 'foul'];

export function loadFishFromCsv(csvText: string): LoadResult<FishCard> {
  const { data } = Papa.parse<FishCsvRow>(csvText, { header: true, skipEmptyLines: true });
  const warnings: LoadWarning[] = [];

  const cards: FishCard[] = data.map((row) => {
    const size = VALID_SIZES.includes(row.size as FishSize) ? (row.size as FishSize) : null;
    const type = VALID_TYPES.includes(row.type as FishType) ? (row.type as FishType) : null;

    return {
      id: row.id,
      name: row.name,
      depth: Number(row.depth) as Depth,
      value: row.value?.trim() ? Number(row.value) : null,
      difficulty: row.difficulty?.trim() ? Number(row.difficulty) : null,
      size,
      type,
      abilities: {
        onReveal: tryParseEffect(row.trigger_on_reveal, row.id, 'trigger_on_reveal', warnings),
        onCatch: tryParseEffect(row.trigger_on_catch, row.id, 'trigger_on_catch', warnings),
        onEaten: tryParseEffect(row.trigger_on_eaten, row.id, 'trigger_on_eaten', warnings),
      },
      specialCondition: row.conditions?.trim() ? row.conditions.trim() : undefined,
    };
  });

  return { cards, warnings };
}

export function loadItemsFromCsv(csvText: string): LoadResult<ItemCard> {
  const { data } = Papa.parse<ItemCsvRow>(csvText, { header: true, skipEmptyLines: true });
  const warnings: LoadWarning[] = [];

  const cards: ItemCard[] = data.map((row) => {
    const rawCategory = row['Column 5']?.trim();
    const isStartingPersonalItem = rawCategory === 'x5';
    const category: ItemCategory = isStartingPersonalItem
      ? 'supply'
      : ((rawCategory as ItemCategory) ?? 'supply');

    return {
      id: row.id,
      name: row.name,
      category,
      isStartingPersonalItem: isStartingPersonalItem || undefined,
      effectOnUse: tryParseEffect(row.skill_effect_on_discard, row.id, 'skill_effect_on_discard', warnings),
      parsedDescription: ITEM_DESCRIPTION_DSL[row.id]
        ? tryParseEffect(ITEM_DESCRIPTION_DSL[row.id], row.id, 'description (ręczny DSL)', warnings)
        : undefined,
      description: row['Column 4']?.trim() ? row['Column 4'].trim() : undefined,
    };
  });

  return { cards, warnings };
}

export function loadDinksFromCsv(csvText: string): LoadResult<DinkCard> {
  const { data } = Papa.parse<DinkCsvRow>(csvText, { header: true, skipEmptyLines: true });
  const warnings: LoadWarning[] = [];

  const cards: DinkCard[] = data.map((row) => ({
    id: row.id,
    name: row.name,
    effectOnUse: tryParseEffect(row.skill_effect_on_discard, row.id, 'skill_effect_on_discard', warnings),
  }));

  return { cards, warnings };
}

/**
 * ZGŁOSZONE (na wyraźne żądanie): "Jest ogółem 60 kart regret, mają
 * wartości 0 (6 szt.), 1 (18 szt.), 2 (18 szt) lub 3 (18 szt)". Wczytuje
 * dosłownie z regrets.txt (format: nagłówek "Value,Regret", potem
 * wiersze "wartość,tekst") — POPRAWKA nad wcześniejszym błędnym założeniem
 * (buildRegretPile zakładał równy rozkład 15/15/15/15).
 */
export function loadRegretsFromCsv(csvText: string): RegretCard[] {
  const { data } = Papa.parse<{ Value: string; Regret: string }>(csvText, { header: true, skipEmptyLines: true });
  return data.map((row) => ({
    value: Number(row.Value) as 0 | 1 | 2 | 3,
    text: row.Regret.trim(),
  }));
}
