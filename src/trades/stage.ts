// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How the building stages (core/stages.ts) reach the trades.
 *
 * Each trade used to grow harder, and pay more, with every puzzle finished.
 * Now its building's stage sets that: a trade lists, in `STAGE_AT`, the point
 * on its old progress ramp that each stage plays at (the count of puzzles
 * finished that difficulty used to come with), and stays there until the
 * building is upgraded. The last stage is the old ramp's top. The player can
 * also pick any stage the building has passed (levelOf): the trade then sets
 * out a new puzzle for it the next time it is opened (see dealAnew).
 */
import { BUILDINGS } from "../core/buildings";
import type { Game } from "../core/game";
import { STAGES, clampStage, levelOf } from "../core/stages";
import { freshSeed } from "../engine/rng";
import { tideSeed } from "../core/tide";

/** The ramp point stage `stage` plays at. Undefined counts as stage 1. */
export function rampAt(at: readonly number[], stage: number | undefined): number {
  return at[clampStage(stage) - 1]!;
}

/** The ramp point of the stage below, for a breather now and then; the same at stage 1. */
export function rampBelow(at: readonly number[], stage: number | undefined): number {
  return at[Math.max(0, clampStage(stage) - 2)]!;
}

/** The highest stage whose ramp point `count` puzzles had reached. */
export function stageReached(at: readonly number[], count: number): number {
  let s = 1;
  for (let i = 0; i < STAGES; i++) if (count >= at[i]!) s = i + 1;
  return s;
}

/** The building that houses a trade. */
export function buildingOf(tradeId: string): string {
  return BUILDINGS.find((b) => b.unlocksTrade === tradeId)?.id ?? tradeId;
}

/** The stage a trade plays at now: its building's, or the easier one picked. */
export function tradeStage(game: Game, tradeId: string): number {
  return Math.max(1, levelOf(game.state, buildingOf(tradeId)));
}

/**
 * A trade's state at the stage it plays at: the saved one if it parses,
 * otherwise a fresh puzzle. It is put (back) into the game state.
 */
export function loadTrade<S extends { stage?: number }>(
  game: Game,
  tradeId: string,
  parse: (raw: unknown, stage: number) => S | null,
  fresh: (seed: number, stage: number) => S,
): S {
  const stage = tradeStage(game, tradeId);
  if (game.tideTrade === tradeId) {
    // Today's tide puzzle, in its own slot: laid out from the date, the trade's own left as it is.
    const tide = game.state.daily.tide;
    const s = parse(tide.puzzle, stage) ?? fresh(tideSeed(tide), stage);
    s.stage = stage;
    tide.puzzle = s;
    return s;
  }
  const s = parse(game.state.trades[tradeId], stage) ?? fresh(freshSeed(), stage);
  s.stage = stage;
  game.state.trades[tradeId] = s;
  return s;
}

/** Put a trade's state back where loadTrade took it from: its own slot, or the tide puzzle's. */
export function storeTrade(game: Game, tradeId: string, s: unknown): void {
  if (game.tideTrade === tradeId) game.state.daily.tide.puzzle = s;
  else game.state.trades[tradeId] = s;
}

type Raw = Record<string, unknown>;
const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** What a trade's saved state keeps its puzzle in: gone, its parse sets out a new one and keeps the progress. */
const PUZZLES = ["puzzle", "charter", "brew", "batch", "net", "deal", "tiles"];
/** The Tavern keeps a state for each of its tables. */
const TABLES = ["klondike", "tideturn", "pyramid", "squares"];

/**
 * The saved puzzle was set out for another stage than the one the player has
 * picked since. An upgrade alone leaves the puzzle in progress be.
 */
export function levelChanged(game: Game, tradeId: string): boolean {
  if (game.state.levels[buildingOf(tradeId)] === undefined) return false;
  const s = savedTrade(game, tradeId);
  return isObj(s) && typeof s.stage === "number" && s.stage !== tradeStage(game, tradeId);
}

/**
 * Take the puzzle out of a trade's saved state, so opening it sets out a new
 * one at the stage it plays at now. The running boards stay as they are and
 * get new orders: the Workshop's items, the Orchard's trees.
 */
export function dealAnew(game: Game, tradeId: string): void {
  const s = structuredClone(savedTrade(game, tradeId));
  if (!isObj(s)) return;
  const clear = (o: Raw) => {
    if (Array.isArray(o.orders)) o.orders = [];
    else if (Array.isArray(o.baskets)) o.baskets = [];
    else for (const k of PUZZLES) delete o[k];
  };
  clear(s);
  for (const k of TABLES) if (isObj(s[k])) clear(s[k]);
  storeTrade(game, tradeId, s);
}

function savedTrade(game: Game, tradeId: string): unknown {
  return game.tideTrade === tradeId ? game.state.daily.tide.puzzle : game.state.trades[tradeId];
}
