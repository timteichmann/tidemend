// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How the building stages (core/stages.ts) reach the trades.
 *
 * Each trade used to grow harder, and pay more, with every puzzle finished.
 * Now its building's stage sets that: a trade lists, in `STAGE_AT`, the point
 * on its old progress ramp that each stage plays at (the count of puzzles
 * finished that difficulty used to come with), and stays there until the
 * building is upgraded. The last stage is the old ramp's top.
 *
 * Saves from before stages are moved over with the same table: a building
 * gets the highest stage its trade's progress had already reached.
 */
import { BUILDINGS } from "../core/buildings";
import type { Game } from "../core/game";
import { STAGES, clampStage, stageOf } from "../core/stages";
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

/** A non-negative count field of raw saved trade data, 0 if missing. */
export function countOf(raw: unknown, key: string): number {
  if (typeof raw !== "object" || raw === null) return 0;
  const n = (raw as Record<string, unknown>)[key];
  return typeof n === "number" && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** The building that houses a trade. */
export function buildingOf(tradeId: string): string {
  return BUILDINGS.find((b) => b.unlocksTrade === tradeId)?.id ?? tradeId;
}

/** The stage a trade plays at now: its building's. */
export function tradeStage(game: Game, tradeId: string): number {
  return Math.max(1, stageOf(game.state, buildingOf(tradeId)));
}

/**
 * A trade's state at its building's stage: the saved one if it parses,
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
