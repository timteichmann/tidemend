// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The hint sweep: for each trade with a Hint button, deals many puzzles at
 * every building stage and checks that hints never mislead.
 *
 * - From the deal, following the hints and nothing else finishes the puzzle,
 *   every hinted move is legal, and it takes no more than `cap` hints.
 * - From mid-game positions (a few random legal moves in, MID per deal), the
 *   same, whenever the puzzle could still be finished from there. Positions
 *   it can't be finished from count apart: there the hint must say so (or
 *   lead back, for games whose hints can).
 *
 * Too slow for `npm test`, so it only runs when asked:
 *
 *   npm run hints                         # 1000 deals per stage, every game
 *   HINTS=200 npx vitest run tools/hints/garden.test.ts
 *
 * Failures are printed and written to shots/hints/<game>.json with the seed,
 * stage and the random moves that led to the position.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { STAGES } from "../../src/core/stages";
import { hash2, nextRandom, type RngState } from "../../src/engine/rng";

/** Positions a few random moves into each deal. */
export const MID = 5;

export interface HintGame<S> {
  id: string;
  /** What a good hint is for this game, in a sentence or two. */
  rule: string;
  make: (seed: number, stage: number) => S;
  clone?: (s: S) => S;
  solved: (s: S) => boolean;
  /**
   * Do what the hint shows, as a player would. Returns a problem (the hint
   * was missing while unsolved, or its move was refused), else null.
   */
  follow: (s: S) => string | null;
  /** One random legal move; false if there is none. */
  wander: (s: S, rng: RngState) => boolean;
  /** Whether the puzzle can still be finished from here; by default it always can. */
  finishable?: (s: S) => boolean;
  /** For positions that can't be finished: a problem if the hint doesn't say so, else null. */
  stuck?: (s: S) => string | null;
  /** Most hints to finish from here. */
  cap: (s: S) => number;
}

interface Failure {
  seed: number;
  stage: number;
  /** Random moves before following hints: 0 for the deal. */
  wander: number;
  problem: string;
}

/** Deals per stage: HINTS=n, or 1000 for HINTS=1. */
export function dealCount(): number {
  const n = Number(process.env.HINTS);
  return Number.isFinite(n) && n > 1 ? Math.floor(n) : 1000;
}

const seedOf = (i: number, stage: number): number => hash2(i, 0x41e7 + stage) | 0;

/** Follow hints from `s` to the end. Returns a problem, or null and the hints it took. */
function playOut<S>(g: HintGame<S>, s: S): { problem: string | null; steps: number } {
  const cap = g.cap(s);
  let steps = 0;
  while (!g.solved(s)) {
    if (steps >= cap) return { problem: `not finished after ${cap} hints`, steps };
    const p = g.follow(s);
    if (p) return { problem: p, steps };
    steps++;
  }
  return { problem: null, steps };
}

/** Register the hint sweep of `g`; it runs only with HINTS set. */
export function hintSweep<S>(g: HintGame<S>): void {
  describe.runIf(process.env.HINTS)(`hints: ${g.id}`, () => {
    it("never mislead", () => {
      const clone = g.clone ?? ((s: S) => structuredClone(s));
      const failures: Failure[] = [];
      const n = dealCount();
      let deals = 0;
      let mids = 0;
      let stuckMids = 0;
      let steps = 0;
      const t0 = performance.now();
      for (let stage = 1; stage <= STAGES; stage++) {
        for (let i = 0; i < n; i++) {
          const seed = seedOf(i, stage);
          const fail = (wander: number, problem: string) => {
            failures.push({ seed, stage, wander, problem });
            console.log(`${g.id} seed ${seed} stage ${stage}${wander ? ` after ${wander} random moves` : ""}: ${problem}`);
          };
          let deal: S;
          try {
            deal = g.make(seed, stage);
            const r = playOut(g, clone(deal));
            deals++;
            steps += r.steps;
            if (r.problem) fail(0, r.problem);
          } catch (e) {
            fail(0, `threw: ${(e as Error).stack ?? String(e)}`);
            continue;
          }
          const rng: RngState = { rngState: hash2(seed, 0x3a1d) };
          for (let k = 0; k < MID; k++) {
            const s = clone(deal);
            // 1 to 8 random moves in.
            const moves = 1 + Math.floor(nextRandom(rng) * 8);
            let made = 0;
            try {
              while (made < moves && !g.solved(s) && g.wander(s, rng)) made++;
              if (g.solved(s)) continue;
              if (g.finishable && !g.finishable(s)) {
                stuckMids++;
                const p = g.stuck?.(s);
                if (p) fail(made, `stuck position: ${p}`);
                continue;
              }
              mids++;
              const r = playOut(g, s);
              if (r.problem) fail(made, r.problem);
            } catch (e) {
              fail(made, `threw: ${(e as Error).stack ?? String(e)}`);
            }
          }
        }
      }
      const report = { game: g.id, rule: g.rule, dealsPerStage: n, deals, mids, stuckMids, meanHints: deals ? steps / deals : 0, failures, ms: Math.round(performance.now() - t0) };
      mkdirSync("shots/hints", { recursive: true });
      writeFileSync(`shots/hints/${g.id}.json`, JSON.stringify(report, null, 1));
      console.log(`${g.id}: ${deals} deals, ${mids} mid-game positions (${stuckMids} that can't be finished), ${failures.length} failures, ${report.meanHints.toFixed(1)} hints a deal, ${(report.ms / 1000).toFixed(0)} s`);
      expect(failures.map((f) => `${f.seed}@${f.stage}+${f.wander}: ${f.problem}`)).toEqual([]);
    });
  });
}

/** A whole number from 0 to n - 1. */
export const randBelow = (rng: RngState, n: number): number => Math.floor(nextRandom(rng) * n);
