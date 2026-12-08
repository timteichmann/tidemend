// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The puzzle sweep: deals many puzzles of a game at every building stage,
 * and every tide puzzle from today to the end of next year, and checks each
 * against the game's stated rule of what a fair puzzle is (solvable, and not
 * done or trivial from the start). Too slow for `npm test`, so it only runs
 * when asked:
 *
 *   npm run sweep                        # 300 seeds per stage, every game
 *   SWEEP=2000 npx vitest run tools/sweep/garden.test.ts
 *
 * Every failing seed is printed and written, with each game's rule and some
 * numbers about its puzzles, to shots/sweep/<game>.json. A failing seed can
 * be dealt again with the game's `new...(seed, stage)`.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { dayFromNumber, dayNumber, dayKey } from "../../src/core/days";
import { tideSeed } from "../../src/core/tide";
import { STAGES } from "../../src/core/stages";
import { hash2 } from "../../src/engine/rng";

export interface SweepGame<S> {
  /** The trade's id (or the Tavern table's). */
  id: string;
  /** What a fair puzzle of this game is, in a sentence or two. */
  rule: string;
  /** A fresh puzzle, as the trade deals it. */
  make: (seed: number, stage: number) => S;
  /** Problems with a puzzle: an empty list if it is fair. */
  check: (s: S, stage: number) => string[];
  /** Numbers to sum up over the sweep (e.g. the length of the shortest solution). */
  stats?: (s: S) => Record<string, number>;
  /**
   * Tide puzzles: the trade that hosts them and which of its seeds this game
   * deals. Left out for running boards that have none.
   */
  tide?: { trade: string; deals?: (seed: number) => boolean };
}

/** Seeds per stage: SWEEP=n, or 300 for SWEEP=1. */
export function seedCount(): number {
  const n = Number(process.env.SWEEP);
  return Number.isFinite(n) && n > 1 ? Math.floor(n) : 300;
}

/** The i-th seed of a sweep: spread over the whole 32-bit range, negatives too, like freshSeed's. */
export const seedOf = (i: number, stage: number): number => hash2(i, 0x5eed + stage) | 0;

/** The last day the sweep checks tide puzzles for. */
export const LAST_TIDE_DAY = "2027-12-31";

/** Every day from today to LAST_TIDE_DAY. */
export function tideDays(): string[] {
  const out: string[] = [];
  for (let n = dayNumber(dayKey()); n <= dayNumber(LAST_TIDE_DAY); n++) out.push(dayFromNumber(n));
  return out;
}

interface Failure {
  seed: number;
  stage: number;
  day?: string;
  problems: string[];
}

interface Summary {
  min: number;
  mean: number;
  max: number;
}

/** Register the sweep of `game`; it runs only with SWEEP set. */
export function sweep<S>(game: SweepGame<S>): void {
  describe.runIf(process.env.SWEEP)(`sweep: ${game.id}`, () => {
    it("deals only fair puzzles", () => {
      const failures: Failure[] = [];
      const stats: Record<string, number[]>[] = [];
      let dealt = 0;
      const one = (seed: number, stage: number, day?: string) => {
        let problems: string[];
        let s: S | undefined;
        try {
          s = game.make(seed, stage);
          problems = game.check(s, stage);
        } catch (e) {
          problems = [`threw: ${(e as Error).stack ?? String(e)}`];
        }
        dealt++;
        if (problems.length) {
          failures.push({ seed, stage, day, problems });
          console.log(`${game.id} seed ${seed} stage ${stage}${day ? ` (tide ${day})` : ""}: ${problems.join("; ")}`);
        }
        if (s && game.stats && !problems.length) {
          const st = (stats[stage - 1] ??= {});
          for (const [k, v] of Object.entries(game.stats(s))) (st[k] ??= []).push(v);
        }
      };
      const n = seedCount();
      const t0 = performance.now();
      for (let stage = 1; stage <= STAGES; stage++) for (let i = 0; i < n; i++) one(seedOf(i, stage), stage);
      let tides = 0;
      if (game.tide) {
        for (const day of tideDays()) {
          const seed = tideSeed({ day, trade: game.tide.trade, solved: false, puzzle: null, stamps: 0 });
          if (game.tide.deals && !game.tide.deals(seed)) continue;
          for (let stage = 1; stage <= STAGES; stage++) one(seed, stage, day);
          tides++;
        }
      }
      const summary = stats.map((st) => Object.fromEntries(Object.entries(st).map(([k, v]) => [k, summarise(v)])));
      const report = { game: game.id, rule: game.rule, seedsPerStage: n, tideDays: tides, dealt, failures, stats: summary, ms: Math.round(performance.now() - t0) };
      mkdirSync("shots/sweep", { recursive: true });
      writeFileSync(`shots/sweep/${game.id}.json`, JSON.stringify(report, null, 1));
      console.log(`${game.id}: ${dealt} puzzles, ${failures.length} unfair, ${(report.ms / 1000).toFixed(0)} s`);
      for (const [i, st] of summary.entries()) {
        const line = Object.entries(st).map(([k, v]) => `${k} ${fmt(v.min)}/${fmt(v.mean)}/${fmt(v.max)}`).join("  ");
        if (line) console.log(`  stage ${i + 1}: ${line}`);
      }
      expect(failures.map((f) => `${f.seed}@${f.stage}${f.day ? ` ${f.day}` : ""}: ${f.problems.join("; ")}`)).toEqual([]);
    });
  });
}

const fmt = (v: number) => (Number.isInteger(v) ? String(v) : v.toFixed(1));

function summarise(v: number[]): Summary {
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const x of v) {
    min = Math.min(min, x);
    max = Math.max(max, x);
    sum += x;
  }
  return { min, mean: sum / v.length, max };
}

/** Run a list of checks; each returns a problem or nothing. */
export function problems(...checks: (string | false | null | undefined)[]): string[] {
  return checks.filter((c): c is string => typeof c === "string" && c.length > 0);
}
