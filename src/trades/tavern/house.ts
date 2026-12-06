// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Tavern's tables: Tideturn (logic.ts), Pyramid (pyramid.ts) and Poker
 * Squares (squares.ts). Each keeps its own deal and counts; the house
 * remembers which one was played last, and the Tavern opens on it.
 *
 * Saves from before the other tables held Tideturn's state on its own; it
 * is read as the house with only Tideturn in it. A table's state is made
 * the first time it is opened. The tide puzzle (core/tide.ts) holds a house
 * of its own with one table, picked from the day's seed.
 */
import { msg } from "../../engine/i18n";
import type { Chalk } from "./room";
import { newTavern, parseTavern, type TavernState } from "./logic";
import { newPyramid, parsePyramid, type PyramidState } from "./pyramid";
import { newSquares, parseSquares, type SquaresState } from "./squares";

export const TABLES = ["tideturn", "pyramid", "squares"] as const;
export type TableId = (typeof TABLES)[number];

interface TableInfo {
  /** Its name on the signs over the table. */
  name: string;
  /** The house rules on the chalkboard. */
  chalk: Chalk;
}

export const TABLE_INFO: Record<TableId, TableInfo> = {
  tideturn: { name: msg("Tideturn"), chalk: [msg("Tideturn"), msg("One up or down"), msg("K and A meet")] },
  pyramid: { name: msg("Pyramid"), chalk: [msg("Pyramid"), msg("Pairs make 13"), msg("K goes alone")] },
  squares: { name: msg("Squares"), chalk: [msg("Poker Squares"), msg("Every row and"), msg("column scores")] },
};

export interface HouseState {
  /** The table on show. */
  table: TableId;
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
  if (table === "tideturn") house.tideturn = newTavern(seed, stage);
  else if (table === "pyramid") house.pyramid = newPyramid(seed, stage);
  else house.squares = newSquares(seed, stage);
}

/** A house with one table, at `table`, dealt from `seed`. */
export function newHouse(seed: number, stage = 1, table: TableId = "tideturn"): HouseState {
  const h: HouseState = { table, stage };
  freshTable(h, table, seed, stage);
  return h;
}

/** Make sure `table` has a state (dealt from `seed()` if it has none yet) and pass the house's stage on to it. */
export function openTable(h: HouseState, table: TableId, seed: () => number): TavernState | PyramidState | SquaresState {
  const stage = h.stage ?? 1;
  if (!h[table]) freshTable(h, table, seed(), stage);
  const s = h[table]!;
  s.stage = stage;
  return s;
}

/** Restore the saved house, or null if there is nothing usable. Reads an old save of Tideturn alone too. */
export function parseHouse(raw: unknown, stage = 1): HouseState | null {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  if ("deal" in r || "rngState" in r) {
    const tideturn = parseTavern(raw, stage);
    return tideturn ? { table: "tideturn", tideturn, stage } : null;
  }
  const h: HouseState = { table: isTableId(r.table) ? r.table : "tideturn", stage };
  const tideturn = parseTavern(r.tideturn, stage);
  const pyramid = parsePyramid(r.pyramid, stage);
  const squares = parseSquares(r.squares, stage);
  if (tideturn) h.tideturn = tideturn;
  if (pyramid) h.pyramid = pyramid;
  if (squares) h.squares = squares;
  return h;
}

/** Tideturn's raw saved state in a raw house (or an old save of Tideturn alone), for the old progress ramp (see TradeDef.legacyStage). */
export function tideturnRaw(raw: unknown): unknown {
  if (typeof raw !== "object" || raw === null) return raw;
  const r = raw as Record<string, unknown>;
  return "tideturn" in r ? r.tideturn : raw;
}
