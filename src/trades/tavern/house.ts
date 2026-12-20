// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Tavern's tables: Klondike (klondike.ts), Tideturn (logic.ts), Pyramid
 * (pyramid.ts) and Poker Squares (squares.ts). Each keeps its own deal and
 * counts; the house remembers which one was played last, and the Tavern
 * opens on it: on Klondike, the patience everyone knows, the first time.
 *
 * A table's state is made the first time it is opened. The tide puzzle (core/tide.ts) holds a house
 * of its own with one table, picked from the day's seed.
 */
import { msg } from "../../engine/i18n";
import type { Chalk } from "./room";
import { newKlondike, parseKlondike, type KlondikeState } from "./klondike";
import { newTavern, parseTavern, type TavernState } from "./logic";
import { newPyramid, parsePyramid, type PyramidState } from "./pyramid";
import { newSquares, parseSquares, type SquaresState } from "./squares";

export const TABLES = ["klondike", "tideturn", "pyramid", "squares"] as const;
export type TableId = (typeof TABLES)[number];

interface TableInfo {
  /** Its name on the signs over the table. */
  name: string;
  /** The house rules on the chalkboard. */
  chalk: Chalk;
}

export const TABLE_INFO: Record<TableId, TableInfo> = {
  klondike: { name: msg("Klondike"), chalk: [msg("Klondike"), msg("Down, warm on cool"), msg("Each suit A to K")] },
  tideturn: { name: msg("Tideturn"), chalk: [msg("Tideturn"), msg("One up or down"), msg("K and A meet")] },
  pyramid: { name: msg("Pyramid"), chalk: [msg("Pyramid"), msg("Pairs make 13"), msg("K goes alone")] },
  squares: { name: msg("Squares"), chalk: [msg("Poker Squares"), msg("Every row and"), msg("column scores")] },
};

export interface HouseState {
  /** The table on show. */
  table: TableId;
  klondike?: KlondikeState;
  tideturn?: TavernState;
  pyramid?: PyramidState;
  squares?: SquaresState;
  /** The building's stage (1..5), set by loadTrade; every table's difficulty follows it. */
  stage?: number;
}

const isTableId = (v: unknown): v is TableId => typeof v === "string" && (TABLES as readonly string[]).includes(v);

/** The table today's tide puzzle is played at, from its seed. */
export const tideTable = (seed: number): TableId => TABLES[(seed >>> 0) % TABLES.length]!;

/** A table's state, made fresh from `seed`. */
function freshTable(house: HouseState, table: TableId, seed: number, stage: number): void {
  if (table === "klondike") house.klondike = newKlondike(seed, stage);
  else if (table === "tideturn") house.tideturn = newTavern(seed, stage);
  else if (table === "pyramid") house.pyramid = newPyramid(seed, stage);
  else house.squares = newSquares(seed, stage);
}

/** A house with one table, at `table`, dealt from `seed`. */
export function newHouse(seed: number, stage = 1, table: TableId = "klondike"): HouseState {
  const h: HouseState = { table, stage };
  freshTable(h, table, seed, stage);
  return h;
}

/** Make sure `table` has a state (dealt from `seed()` if it has none yet) and pass the house's stage on to it. */
export function openTable(h: HouseState, table: TableId, seed: () => number): KlondikeState | TavernState | PyramidState | SquaresState {
  const stage = h.stage ?? 1;
  if (!h[table]) freshTable(h, table, seed(), stage);
  const s = h[table]!;
  s.stage = stage;
  return s;
}

/** Restore the saved house, or null if there is nothing usable. */
export function parseHouse(raw: unknown, stage = 1): HouseState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  const h: HouseState = { table: isTableId(r.table) ? r.table : "klondike", stage };
  const klondike = parseKlondike(r.klondike, stage);
  const tideturn = parseTavern(r.tideturn, stage);
  const pyramid = parsePyramid(r.pyramid, stage);
  const squares = parseSquares(r.squares, stage);
  if (klondike) h.klondike = klondike;
  if (tideturn) h.tideturn = tideturn;
  if (pyramid) h.pyramid = pyramid;
  if (squares) h.squares = squares;
  return h;
}

