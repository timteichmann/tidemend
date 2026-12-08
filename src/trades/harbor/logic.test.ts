// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { payOf } from "../pay";
import { warnIfSlow } from "../../slow";
import { getSprite } from "../../engine/sprites";
import {
  RAFT_STAGE, raftLanded, raftPay, solveRaft, takeRaft, EXIT_COL, KINDS, LOOKS, SIZE, cellsOf, finishCharter, makeCharter, generateBasin, hint, isBest, isSolved, newHarbor, occupancy, parseHarbor, fishFor, planCharter, restart, slide,
  slideRange, solve, span, undo, type Boat, type HarborState, type Rock,
} from "./logic";
import { boatSprite, raftSprite } from "./sprites";
import {  } from "./index";

const barge: Boat = { len: 2, v: true, line: EXIT_COL, look: 0, kind: 0 };

/** A state with a hand-made basin. */
function withBasin(boats: Boat[], start: number[], rocks: Rock[] = []): HarborState {
  const s = newHarbor(1);
  const optimal = solve(boats, rocks, start)?.length ?? 0;
  s.charter = { ...s.charter, boats, rocks, start: [...start], optimal };
  s.pos = [...start];
  s.moves = [];
  return s;
}

/**
 *   col 0 1 2 3 4 5
 * row 0 . . . A A A    A: east-west, 3 long, blocks the mouth column
 *     1 . . . B . .    B: barge (rows 1-2), wants up to row 0
 *     2 . . . B . .
 *     3 . . . . . .
 */
const simple = (): HarborState => withBasin([barge, { len: 3, v: false, line: 0, look: 1, kind: 0 }], [1, 3]);

describe("harbor sliding", () => {
  it("slides as far as the water is free, and no further", () => {
    const s = simple();
    const grid = occupancy(s.charter.boats, s.charter.rocks, s.pos);
    expect(slideRange(s.charter.boats, grid, s.pos, 0)).toEqual([1, 4]);
    expect(slideRange(s.charter.boats, grid, s.pos, 1)).toEqual([0, 3]);
    expect(slide(s, 0, 0)).toBe(false); // A is in the way
    expect(slide(s, 1, 0)).toBe(true);
    expect(slide(s, 0, 0)).toBe(true);
    expect(isSolved(s.pos)).toBe(true);
    expect(s.moves).toEqual([[1, 3, 0], [0, 1, 0]]);
    expect(cellsOf(barge, 2)).toEqual([2 * SIZE + EXIT_COL, 3 * SIZE + EXIT_COL]);
    expect(cellsOf({ len: 3, v: false, line: 1, look: 1, kind: 0 }, 2)).toEqual([8, 9, 10]);
  });

  it("refuses jumps over boats and rocks, and nonsense input", () => {
    const s = withBasin([barge, { len: 2, v: false, line: 3, look: 1, kind: 0 }], [1, 0], [[3, 4, 0]]);
    // The east-west boat in row 3 passes under the barge (rows 1-2), up to the rock.
    expect(slide(s, 1, 2)).toBe(true);
    expect(slide(s, 1, 3)).toBe(false); // the rock at col 4
    expect(slide(s, 0, 2)).toBe(false); // that boat now sits right below the barge
    expect(slide(s, 7, 1)).toBe(false);
    expect(slide(s, 0, 1.5)).toBe(false);
    expect(slide(s, 0, 1)).toBe(false); // already there
  });

  it("merges repeated slides of one boat into one move", () => {
    const s = simple();
    slide(s, 1, 0);
    slide(s, 1, 1);
    expect(s.moves).toEqual([[1, 3, 1]]);
    slide(s, 1, 3);
    expect(s.moves).toEqual([]);
  });

  it("undoes moves one by one and restarts to the start", () => {
    const s = simple();
    slide(s, 1, 0);
    slide(s, 0, 3);
    expect(undo(s)).toEqual([0, 1, 3]);
    expect(s.pos).toEqual([1, 0]);
    expect(undo(s)).toEqual([1, 3, 0]);
    expect(undo(s)).toBeNull();
    slide(s, 1, 0);
    restart(s);
    expect(s.pos).toEqual([1, 3]);
    expect(s.moves).toEqual([]);
  });
});

describe("harbor solver", () => {
  it("finds the shortest way out, or none", () => {
    const s = simple();
    const sol = solve(s.charter.boats, s.charter.rocks, s.pos)!;
    expect(sol).toHaveLength(2);
    for (const [i, , to] of sol) expect(slide(s, i, to)).toBe(true);
    expect(isSolved(s.pos)).toBe(true);
    expect(isBest(s)).toBe(true);
    // A rock in the mouth column above the barge.
    expect(solve([barge], [[0, EXIT_COL, 0]], [2])).toBeNull();
    expect(solve([barge], [], [0])).toEqual([]);
  });

  it("hints moves that lead out in the fewest moves", () => {
    const s = newHarbor(5);
    s.stage = 4;
    makeCharter(s);
    const optimal = s.charter.optimal;
    for (let k = 0; k < optimal; k++) {
      const m = hint(s)!;
      expect(slide(s, m[0], m[2])).toBe(true);
    }
    expect(isSolved(s.pos)).toBe(true);
    expect(isBest(s)).toBe(true);
  });
});

describe("harbor charters", () => {
  it("every generated basin is well-formed and solvable in exactly its optimal moves", () => {
    const t0 = performance.now();
    let n = 0;
    for (const solved of [0, 3, 8, 14, 20]) {
      for (let seed = 1; seed <= 16; seed++) {
        const l = generateBasin({ rngState: seed * 7919 + solved }, solved);
        expect(l.boats[0]).toMatchObject({ len: 2, v: true, line: EXIT_COL });
        // Fits: in range and no overlaps (occupancy counts every cell once).
        const grid = occupancy(l.boats, l.rocks, l.start);
        const filled = grid.reduce((a, c) => a + (c !== 0 ? 1 : 0), 0);
        expect(filled).toBe(l.rocks.length + l.boats.reduce((a, b) => a + b.len, 0));
        l.start.forEach((p, i) => expect(p).toBeLessThanOrEqual(span(l.boats[i]!)));
        expect(l.boats.slice(1).every((b) => !(b.v && b.line === EXIT_COL))).toBe(true);
        const sol = solve(l.boats, l.rocks, l.start)!;
        expect(sol).not.toBeNull();
        expect(sol).toHaveLength(l.optimal);
        expect(l.optimal).toBeGreaterThanOrEqual(1);
        n++;
      }
    }
    expect(n).toBe(80);
    warnIfSlow("all test basins", performance.now() - t0, 30_000);
  });

  it("only pays a freed barge, with no bonus for a longer way out", () => {
    const s = simple();
    s.charter.reward = { timber: 3 };
    for (const [i, to] of [[1, 0], [0, 3], [1, 1], [0, 4], [1, 0], [0, 0]] as const) expect(slide(s, i, to)).toBe(true);
    expect(s.moves).toHaveLength(6);
    expect(isBest(s)).toBe(false);
    expect(finishCharter(s)).toEqual({ timber: 3 });
    expect(finishCharter(simple())).toBeNull();
  });

  it("a plan made ahead gives exactly the charter finishCharter would make", () => {
    const a = newHarbor(21);
    a.solved = 6;
    a.stage = 3;
    const b = JSON.parse(JSON.stringify(a)) as HarborState;
    const gen = planCharter(b);
    let r = gen.next();
    while (!r.done) r = gen.next();
    for (const s of [a, b]) for (const [i, , to] of solve(s.charter.boats, s.charter.rocks, s.pos)!) slide(s, i, to);
    expect(finishCharter(b, r.value)).toEqual(finishCharter(a));
    expect(b).toEqual(a);
    // A stale plan is ignored.
    for (const [i, , to] of solve(a.charter.boats, a.charter.rocks, a.pos)!) slide(a, i, to);
    const c = JSON.parse(JSON.stringify(a)) as HarborState;
    finishCharter(a, r.value);
    finishCharter(c);
    expect(a).toEqual(c);
    // So is one made before the building was upgraded.
    const d = JSON.parse(JSON.stringify(a)) as HarborState;
    const g2 = planCharter(d);
    let r2 = g2.next();
    while (!r2.done) r2 = g2.next();
    for (const s of [a, d]) for (const [i, , to] of solve(s.charter.boats, s.charter.rocks, s.pos)!) slide(s, i, to);
    a.stage = d.stage = 4;
    finishCharter(d, r2.value);
    finishCharter(a);
    expect(d).toEqual(a);
  });
});

describe("harbor log raft", () => {
  /** The simple basin with a raft in row 4 at columns 2-3, its slipway on the west wall. */
  const rafted = (): HarborState => {
    const s = withBasin([barge, { len: 3, v: false, line: 0, look: 1, kind: 0 }, { len: 2, v: false, line: 4, look: 2, kind: 0 }], [1, 3, 2]);
    s.charter.raft = { boat: 2, berth: 0 };
    return s;
  };

  it("pays a freed barge with the raft against its slipway, not one without", () => {
    const s = rafted();
    expect(solveRaft(s.charter, s.pos)!.length).toBe(s.charter.optimal + 1);
    slide(s, 1, 0);
    slide(s, 0, 0);
    expect(takeRaft(s)).toBeNull();
    restart(s);
    slide(s, 2, 0);
    expect(raftLanded(s.charter, s.pos)).toBe(true);
    expect(takeRaft(s)).toBeNull(); // the barge is not out yet
    slide(s, 1, 0);
    slide(s, 0, 0);
    expect(takeRaft(s)).toEqual(raftPay(s.charter.optimal));
    expect(isBest(s)).toBe(false);
  });

  it("lies in some basins from the second stage on, costing a few moves more than the best route", () => {
    let seen = 0;
    for (let seed = 1; seed < 30; seed++) {
      expect(newHarbor(seed, 1).charter.raft).toBeUndefined();
      const s = newHarbor(seed, RAFT_STAGE + (seed % 2));
      const r = s.charter.raft;
      if (!r) continue;
      seen++;
      expect(s.charter.boats[r.boat]!.len).toBe(2);
      expect(raftLanded(s.charter, s.pos)).toBe(false);
      const extra = solveRaft(s.charter, s.pos)!.length - s.charter.optimal;
      expect(extra).toBeGreaterThanOrEqual(1);
      expect(extra).toBeLessThanOrEqual(6);
    }
    expect(seen).toBeGreaterThan(2);
  });

  it("keeps a saved raft, and drops one that is not a short boat with a slipway", () => {
    const s = rafted();
    expect(parseHarbor(JSON.parse(JSON.stringify(s)))!.charter.raft).toEqual({ boat: 2, berth: 0 });
    for (const raft of [{ boat: 0, berth: 0 }, { boat: 1, berth: 0 }, { boat: 2, berth: 2 }, "x"]) {
      expect(parseHarbor(JSON.parse(JSON.stringify({ ...s, charter: { ...s.charter, raft } })))!.charter.raft).toBeUndefined();
    }
  });
});

describe("harbor saves", () => {
  it("round-trips through JSON, keeping undo history", () => {
    const s = newHarbor(11);
    const m = hint(s)!;
    slide(s, m[0], m[2]);
    const back = parseHarbor(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back).toEqual(s);
    expect(undo(back)).toEqual(m);
  });

  it("rejects garbage, and puts boats back at the start when positions overlap or do not replay", () => {
    expect(parseHarbor(null)).toBeNull();
    expect(parseHarbor("x")).toBeNull();
    expect(parseHarbor({ pos: [] })).toBeNull();
    const s = newHarbor(12);
    const m = hint(s)!;
    slide(s, m[0], m[2]);
    const raw = JSON.parse(JSON.stringify(s));
    raw.pos = raw.pos.map(() => 0);
    const fixed = parseHarbor(raw)!;
    expect(fixed.pos).toEqual(s.charter.start);
    expect(fixed.moves).toEqual([]);
    const raw2 = JSON.parse(JSON.stringify(s));
    raw2.moves = [[0, 9, 0]];
    expect(parseHarbor(raw2)!.moves).toEqual([]);
  });

  it("sets out a fresh charter when the basin is broken, keeping progress", () => {
    const s = newHarbor(13);
    s.solved = 9;
    for (const breakIt of [
      (r: any) => (r.charter.boats[0].v = false),
      (r: any) => (r.charter.boats = "boats"),
      (r: any) => (r.charter.start = r.charter.start.map(() => 0)),
      (r: any) => (r.charter.rocks = [[0, EXIT_COL, 0]]),
      (r: any) => (r.charter.start[0] = 0),
    ]) {
      const raw = JSON.parse(JSON.stringify(s));
      breakIt(raw);
      const fixed = parseHarbor(raw, 3)!;
      expect(fixed.solved).toBe(9);
      expect(solve(fixed.charter.boats, fixed.charter.rocks, fixed.pos)!.length).toBe(fixed.charter.optimal);
      expect(fixed.charter.optimal).toBeGreaterThan(0);
    }
  });

  it("re-derives the optimum instead of trusting it", () => {
    const s = newHarbor(14);
    const raw = JSON.parse(JSON.stringify(s));
    raw.charter.optimal = 99;
    raw.charter.reward = { timber: 1e9, iron: -3, bogus: 4 };
    const fixed = parseHarbor(raw)!;
    expect(fixed.charter.optimal).toBe(s.charter.optimal);
    expect(fixed.charter.reward).toEqual({ timber: 300, fish: payOf("harbor", fishFor(s.charter.optimal)) });
  });
});
describe("harbor art", () => {
  it("has a boat sprite for every look, kind and heading the generator can use, and the raft's", () => {
    for (const v of [true, false]) expect(() => getSprite(raftSprite(v))).not.toThrow();
    for (const len of [2, 3] as const) for (let look = 1; look < LOOKS; look++) for (let kind = 0; kind < KINDS[len]; kind++) {
      for (const v of [true, false]) expect(() => getSprite(boatSprite(len, v, look, kind))).not.toThrow();
    }
    expect(getSprite(boatSprite(2, true, 0, 0)).h).toBe(48);
    expect(getSprite(boatSprite(3, false, 1, 0)).w).toBe(74);
  });
});
