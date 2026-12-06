// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { getSprite } from "../../engine/sprites";
import {
  BOAT, BUOY, BUOY_STAGE, MAX_TIER, buoyLit, buoyPay, takeBuoy, TIERS, allLit, boatsOf, finishPuzzle, generateBay, hint, ironFor, isSolved, isTurnable, lampIndex,
  minFlips, newLighthouse, parseLighthouse, restart, solve, trace, turn, undo, type Dir, type LighthouseState, type Puzzle,
} from "./logic";
import { lighthouse } from "./index";

/** A puzzle from a picture: one row per string, "/" and "\" are turnable mirrors, "M"/"N" fixed "/"/"\". */
function bay(rows: string[], lampDir: Dir, splitters: Record<string, string> = {}): Puzzle {
  const cols = rows[0]!.length;
  let cells = "";
  const start: number[] = [];
  for (const row of rows) {
    for (const ch of row) {
      const k = splitters[ch] ?? ch;
      if (k === "/" || k === "\\") cells += "m";
      else if (k === "N") cells += "M";
      else if (k === "{" || k === "}") cells += "s";
      else cells += k;
      start.push(k === "\\" || k === "N" || k === "}" ? 1 : 0);
    }
  }
  return { rows: rows.length, cols, cells, lampDir, start, tier: 0, vessel: "the Tern", ask: "is out in the fog", reward: { iron: 3 } };
}

function withBay(p: Puzzle): LighthouseState {
  const s = newLighthouse(1);
  s.puzzle = p;
  restart(s);
  return s;
}

const at = (p: Puzzle, x: number, y: number) => y * p.cols + x;

describe("lamp room beams", () => {
  it("shines straight and stops at the edge of the bay", () => {
    const p = bay(["L..o"], 1);
    const t = trace(p, p.start);
    expect(t.lit[3]).toBe(true);
    expect(t.pieces.at(-1)).toMatchObject({ x1: 4, y1: 0.5, d1: 3.5 });
    expect(allLit(p, t.lit)).toBe(true);
  });

  it("turns at mirrors: / sends a beam going right upwards, \\ downwards", () => {
    const up = bay(["..o", "L./"], 1);
    expect(trace(up, up.start).lit[at(up, 2, 0)]).toBe(true);
    const down = bay(["L.\\", "..o"], 1);
    expect(trace(down, down.start).lit[at(down, 2, 1)]).toBe(true);
    const left = bay(["/.L", "o.."], 3);
    expect(trace(left, left.start).lit[at(left, 0, 1)]).toBe(true);
  });

  it("is stopped by rocks and the lamp, and lets boats pass", () => {
    const p = bay(["Lo#o"], 1);
    const t = trace(p, p.start);
    expect(t.lit[1]).toBe(true);
    expect(t.lit[3]).toBe(false);
    const back = bay(["L.o\\", "...N"], 1);
    // Down at the "\", then the fixed "\" on the row below sends it right, out of the bay.
    const tb = trace(back, back.start);
    expect(tb.lit[2]).toBe(true);
    expect(tb.hits).toEqual([3, 7]);
  });

  it("splits at splitters: one beam goes on, a copy turns", () => {
    const p = bay(["..o", "L.{", "..o"], 1);
    const t = trace(p, p.start);
    expect(t.lit[at(p, 2, 0)]).toBe(true);
    expect(t.lit[at(p, 2, 2)]).toBe(false);
    const q = bay(["..o.", "L.{o", "...."], 1);
    const tq = trace(q, q.start);
    expect(tq.lit[at(q, 2, 0)] && tq.lit[at(q, 3, 1)]).toBe(true);
  });

  it("ends beams that run in circles", () => {
    // The splitter feeds a ring of four mirrors that leads back into it, both ways round.
    const p = bay(["L.}.\\", ".....", "..\\./"], 1);
    const t = trace(p, p.start);
    expect(t.hits).toHaveLength(4);
    expect(t.pieces.length).toBeLessThan(30);
  });
});

describe("lamp room play", () => {
  it("turns only turnable cells, undoes and restarts", () => {
    const s = withBay(bay(["..o", "L.\\", "..M"], 1));
    expect(isSolved(s)).toBe(false);
    expect(turn(s, at(s.puzzle, 2, 2))).toBe(false);
    expect(turn(s, at(s.puzzle, 0, 0))).toBe(false);
    expect(turn(s, at(s.puzzle, 2, 1))).toBe(true);
    expect(isSolved(s)).toBe(true);
    expect(turn(s, at(s.puzzle, 2, 1))).toBe(true);
    expect(undo(s)).toBe(at(s.puzzle, 2, 1));
    expect(isSolved(s)).toBe(true);
    restart(s);
    expect(s.moves).toEqual([]);
    expect(s.orient).toEqual(s.puzzle.start);
    expect(undo(s)).toBeNull();
  });

  it("needs every boat lit at once", () => {
    const s = withBay(bay(["o.o", "L.\\", "..o"], 1));
    expect(isSolved(s)).toBe(false);
    turn(s, at(s.puzzle, 2, 1));
    expect(isSolved(s)).toBe(false);
  });
});

describe("lamp room solver", () => {
  it("finds the one route and how many turns it takes", () => {
    const p = bay(["o./.", "....", "L.\\.", "...."], 1);
    const sols = solve(p);
    expect(sols.complete).toBe(true);
    expect(sols.list).toHaveLength(1);
    expect(minFlips(p, p.start)).toBe(2);
    const s = withBay(p);
    for (let k = 0; k < 4 && !isSolved(s); k++) expect(turn(s, hint(s)!)).toBe(true);
    expect(isSolved(s)).toBe(true);
    expect(hint(s)).toBeNull();
  });

  it("reports bays that cannot be solved", () => {
    expect(solve(bay(["L#o"], 1)).list).toHaveLength(0);
    expect(minFlips(bay(["L#o"], 1), [0, 0, 0])).toBe(Infinity);
  });

  it("hints the first wrong mirror along the beam", () => {
    const p = bay(["o./.", "....", "L.\\.", "...."], 1);
    const s = withBay(p);
    expect(hint(s)).toBe(at(p, 2, 2));
  });
});

describe("lamp room generation", () => {
  it("every generated bay is well-formed, unsolved at the start and solvable", () => {
    const t0 = performance.now();
    let worst = 0;
    for (let tier = 0; tier <= MAX_TIER; tier++) {
      const t = TIERS[tier]!;
      for (let seed = 1; seed <= 120; seed++) {
        const g0 = performance.now();
        const b = generateBay({ rngState: seed * 7919 + tier }, tier);
        worst = Math.max(worst, performance.now() - g0);
        const p: Puzzle = { ...b, tier, vessel: "", ask: "", reward: {} };
        expect(p.cells).toHaveLength(t.rows * t.cols);
        expect(boatsOf(p)).toHaveLength(t.boats);
        const lamp = lampIndex(p);
        expect(p.cells.indexOf("L", lamp + 1)).toBe(-1);
        expect(allLit(p, trace(p, p.start).lit)).toBe(false);
        const sols = solve(p);
        expect(sols.complete).toBe(true);
        expect(sols.list.length).toBeGreaterThan(0);
        expect(minFlips(p, p.start, sols.list)).toBeGreaterThanOrEqual(1);
        // The solver's answer really works when played.
        const orient = p.start.map((o, i) => (sols.list[0]![i]! >= 0 ? sols.list[0]![i]! : o));
        expect(allLit(p, trace(p, orient).lit)).toBe(true);
      }
    }
    warnIfSlow("slowest bay", worst, 200);
    warnIfSlow("all test bays", performance.now() - t0, 10_000);
  });

  it("mostly meets each tier's bar for turns and a single route", () => {
    for (const tier of [0, 4, MAX_TIER]) {
      const t = TIERS[tier]!;
      let ok = 0;
      for (let seed = 1; seed <= 40; seed++) {
        const b = generateBay({ rngState: seed * 31 + tier }, tier);
        const p: Puzzle = { ...b, tier, vessel: "", ask: "", reward: {} };
        const sols = solve(p);
        if (sols.list.length <= t.maxSolutions && minFlips(p, p.start, sols.list) >= t.minFlips) ok++;
      }
      expect(ok).toBeGreaterThanOrEqual(38);
    }
  });

  it("places splitters from tier 4 on, fixed at first", () => {
    const p4 = generateBay({ rngState: 3 }, 4);
    expect(p4.cells).toContain("S");
    expect(p4.cells).not.toContain("s");
    const p9 = generateBay({ rngState: 3 }, MAX_TIER);
    expect((p9.cells.match(/s|S/g) ?? []).length).toBe(2);
    expect(p9.cells).toContain("s");
  });

  it("is deterministic for a seed", () => {
    expect(newLighthouse(77)).toEqual(newLighthouse(77));
  });

  it("ramps from one boat to four with the building's stage and pays 15-40 iron plus a trickle", () => {
    let trickle = 0;
    const tops: number[] = [];
    for (let stage = 1; stage <= 5; stage++) {
      const s = newLighthouse(9, stage);
      const tiers: number[] = [];
      for (let i = 0; i < 10; i++) {
        tiers.push(s.puzzle.tier);
        const sol = solve(s.puzzle).list[0]!;
        sol.forEach((o, c) => {
          if (o >= 0 && isTurnable(s.puzzle.cells[c]) && s.orient[c] !== o) turn(s, c);
        });
        const r = finishPuzzle(s)!;
        expect(r.iron).toBeGreaterThanOrEqual(15);
        expect(r.iron).toBeLessThanOrEqual(40);
        if (Object.keys(r).length > 1) trickle++;
      }
      expect(s.solved).toBe(10);
      tops.push(Math.max(...tiers));
    }
    // Puzzles solved don't make it harder: only the stage does.
    expect(tops).toEqual([0, 2, 4, 6, MAX_TIER]);
    expect(ironFor(0)).toBe(15);
    expect(ironFor(MAX_TIER)).toBe(40);
    expect(trickle).toBeGreaterThan(5);
    expect(trickle).toBeLessThan(30);
  });

  it("only pays out a solved puzzle", () => {
    const s = newLighthouse(3);
    expect(finishPuzzle(s)).toBeNull();
    expect(s.solved).toBe(0);
  });
});

describe("lamp room bell buoy", () => {
  /**
   * Two routes to the boat: up and along the top past the buoy, or down and
   * along the bottom.
   */
  const two = () => bay(["./.b\\", "L/..o", "./../"], 1);

  it("is lit like a boat, but the night is solved without it", () => {
    const p = two();
    const up = [...p.start];
    up[at(p, 1, 1)] = 0;
    up[at(p, 1, 0)] = 0;
    up[at(p, 4, 0)] = 1;
    expect(allLit(p, trace(p, up).lit)).toBe(true);
    expect(buoyLit(p, up)).toBe(true);
    const down = [...p.start];
    down[at(p, 1, 1)] = 1;
    down[at(p, 1, 2)] = 1;
    down[at(p, 4, 2)] = 0;
    // Past the boat the beam meets the top-right mirror: turned this way it leaves the bay.
    down[at(p, 4, 0)] = 0;
    expect(allLit(p, trace(p, down).lit)).toBe(true);
    expect(buoyLit(p, down)).toBe(false);
    // Both are solutions: the buoy is never needed.
    expect(solve(p).list.length).toBeGreaterThanOrEqual(2);
  });

  it("pays a solved night with the buoy lit, not one without", () => {
    const s = withBay(two());
    // Turned down into the bottom-left mirror, which sends the beam out of the bay: nothing lit.
    s.orient[at(s.puzzle, 1, 1)] = 1;
    s.orient[at(s.puzzle, 1, 2)] = 0;
    expect(isSolved(s)).toBe(false);
    expect(takeBuoy(s)).toBeNull();
    s.orient[at(s.puzzle, 1, 1)] = 0;
    s.orient[at(s.puzzle, 1, 0)] = 0;
    s.orient[at(s.puzzle, 4, 0)] = 1;
    expect(isSolved(s)).toBe(true);
    expect(takeBuoy(s)).toEqual(buoyPay(s.puzzle.tier));
    s.orient[at(s.puzzle, 1, 1)] = 1;
    s.orient[at(s.puzzle, 1, 2)] = 1;
    s.orient[at(s.puzzle, 4, 2)] = 0;
    s.orient[at(s.puzzle, 4, 0)] = 0;
    expect(isSolved(s)).toBe(true);
    expect(takeBuoy(s)).toBeNull();
  });

  it("bobs in some bays from the second stage on, where some routes light it and some don't", () => {
    let seen = 0;
    for (let seed = 1; seed < 25; seed++) {
      expect(newLighthouse(seed, 1).puzzle.cells).not.toContain(BUOY);
      const p = newLighthouse(seed, BUOY_STAGE + (seed % 4)).puzzle;
      if (!p.cells.includes(BUOY)) continue;
      seen++;
      const sols = solve(p).list;
      expect(sols.some((o) => buoyLit(p, o))).toBe(true);
      expect(sols.some((o) => !buoyLit(p, o))).toBe(true);
    }
    expect(seen).toBeGreaterThan(2);
    expect(buoyPay(MAX_TIER).iron!).toBeGreaterThan(buoyPay(0).iron!);
  });

  it("saves, one buoy at most", () => {
    const s = withBay(two());
    const back = parseLighthouse(JSON.parse(JSON.stringify(s)))!;
    expect(back.puzzle.cells).toContain(BUOY);
    const raw = JSON.parse(JSON.stringify(s));
    raw.puzzle.cells = raw.puzzle.cells.replace(".", BUOY);
    expect(parseLighthouse(raw)!.puzzle.cells).not.toBe(raw.puzzle.cells);
  });
});

describe("lamp room saves", () => {
  const someTurns = (s: LighthouseState) => {
    const cells = [...s.puzzle.cells].flatMap((k, i) => (isTurnable(k) ? [i] : []));
    turn(s, cells[0]!);
    turn(s, cells[1]!);
  };

  it("round-trips through JSON, keeping undo history", () => {
    const s = newLighthouse(11);
    someTurns(s);
    const back = parseLighthouse(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back).toEqual(s);
    expect(undo(back)).toBe(s.moves[1]);
  });

  it("rejects garbage", () => {
    expect(parseLighthouse(null)).toBeNull();
    expect(parseLighthouse("x")).toBeNull();
    expect(parseLighthouse({ puzzle: {} })).toBeNull();
  });

  it("drops a turn history that does not match, keeping the bay", () => {
    const s = newLighthouse(12);
    someTurns(s);
    const raw = JSON.parse(JSON.stringify(s));
    raw.moves = [lampIndex(s.puzzle)];
    const fixed = parseLighthouse(raw)!;
    expect(fixed.puzzle.cells).toBe(s.puzzle.cells);
    expect(fixed.moves).toEqual([]);
    expect(fixed.orient).toEqual(s.puzzle.start);
    const raw2 = JSON.parse(JSON.stringify(s));
    raw2.orient[raw2.moves[0]] = 1 - raw2.orient[raw2.moves[0]];
    expect(parseLighthouse(raw2)!.moves).toEqual([]);
  });

  it("sets out a fresh bay when the saved one is broken or unsolvable, keeping progress", () => {
    const s = newLighthouse(13);
    s.solved = 9;
    for (const breakIt of [
      (r: { puzzle: Record<string, unknown> }) => (r.puzzle.cells = "L"),
      (r: { puzzle: Record<string, unknown> }) => (r.puzzle.cells = (r.puzzle.cells as string).replaceAll(BOAT, "#")),
      (r: { puzzle: Record<string, unknown> }) => (r.puzzle.rows = 99),
      (r: { puzzle: Record<string, unknown> }) => (r.puzzle.start = [2]),
      // Walled-in lamp: still well-formed, but no longer solvable.
      (r: { puzzle: Record<string, unknown> }) => {
        const c = [...(r.puzzle.cells as string)];
        const p = s.puzzle;
        const l = lampIndex(p);
        for (const d of [-1, 1, -p.cols, p.cols]) if (c[l + d] !== undefined && Math.abs(((l + d) % p.cols) - (l % p.cols)) <= 1) c[l + d] = "#";
        r.puzzle.cells = c.join("");
      },
    ]) {
      const raw = JSON.parse(JSON.stringify(s));
      breakIt(raw);
      const fixed = parseLighthouse(raw)!;
      expect(fixed.solved).toBe(9);
      expect(solve(fixed.puzzle).list.length).toBeGreaterThan(0);
      expect(fixed.orient).toEqual(fixed.puzzle.start);
    }
  });

  it("repairs a missing reward and keeps the story short", () => {
    const s = newLighthouse(14);
    const raw = JSON.parse(JSON.stringify(s));
    raw.puzzle.reward = { iron: "lots" };
    raw.puzzle.vessel = "x".repeat(200);
    const fixed = parseLighthouse(raw)!;
    expect(fixed.puzzle.reward.iron).toBe(ironFor(fixed.puzzle.tier));
    expect(fixed.puzzle.vessel.length).toBeLessThanOrEqual(20);
  });
});

describe("lamp room art", () => {
  it("has a small sign icon", () => {
    const icon = getSprite(lighthouse.icon);
    expect(icon.w).toBeLessThanOrEqual(16);
    expect(lighthouse.id).toBe("lighthouse");
    expect(lighthouse.produces).toEqual(["iron"]);
    expect(lighthouse.createScene).toBeTypeOf("function");
  });
});
