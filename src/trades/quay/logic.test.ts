// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { payOf } from "../pay";
import {
  BARROW, CARVED, CARVED_STAGE, CELLS, COLS, EMPTY, MAX_TIER, RUBBLE, SHAPES, TIERS, carvedPay, carvedWaiting, cover, coursesLeft,
  finishPuzzle, fits, fitsAnywhere, fullLines, hint, isSolved, newQuay, parseQuay, place, restart, takeCarved, timberFor, undo,
  type QuayState,
} from "./logic";

const BLOCK = SHAPES.findIndex((s) => s.length === 1);
const ROW4 = SHAPES.findIndex((s) => s.length === 4 && s.every(([, y]) => y === 0));

/** A state with an empty frame and the given shapes on the barrow. */
function frame(shapes: number[], need = 3): QuayState {
  const s = newQuay(1);
  s.grid = new Array<number>(CELLS).fill(EMPTY);
  s.barrow = shapes.map((shape) => ({ shape, look: 1 }));
  s.puzzle = { ...s.puzzle, need };
  delete s.puzzle.carveAt;
  s.courses = 0;
  s.history = [];
  return s;
}

/** Play an order to the end by following hints. */
function playByHints(s: QuayState): number {
  let n = 0;
  while (!isSolved(s)) {
    const h = hint(s);
    expect(h).not.toBeNull();
    expect(place(s, h!.slot, h!.at)).not.toBeNull();
    if (++n > 500) throw new Error("hints never finish");
  }
  return n;
}

describe("stone shapes", () => {
  it("are distinct, start at their top left and fit a 3x3 square", () => {
    const keys = SHAPES.map((s) => s.map(([x, y]) => `${x},${y}`).join(" "));
    expect(new Set(keys).size).toBe(SHAPES.length);
    for (const s of SHAPES) {
      expect(Math.min(...s.map(([x]) => x))).toBe(0);
      expect(Math.min(...s.map(([, y]) => y))).toBe(0);
      expect(Math.max(...s.map(([x, y]) => Math.max(x, y)))).toBeLessThan(5);
    }
  });

  it("cover the bays from their top left, and refuse to run off the frame", () => {
    expect(cover(ROW4, 0)).toEqual([0, 1, 2, 3]);
    expect(cover(ROW4, COLS - 3)).toBeNull();
    const s = frame([ROW4]);
    s.grid[2] = RUBBLE;
    expect(fits(s.grid, ROW4, 0)).toBe(false);
    expect(fits(s.grid, ROW4, 3)).toBe(true);
  });
});

describe("laying stones", () => {
  it("lays a full row as a course and frees its bays", () => {
    const s = frame([ROW4, ROW4, BLOCK]);
    expect(place(s, 0, 0)).not.toBeNull();
    const r = place(s, 1, 4)!;
    expect(r.rows).toEqual([0]);
    expect(r.cleared).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(s.courses).toBe(1);
    expect(s.grid.every((v) => v === EMPTY)).toBe(true);
    expect(coursesLeft(s)).toBe(2);
  });

  it("lays a row and a column at once as two courses", () => {
    const s = frame([BLOCK, BLOCK, BLOCK]);
    for (let c = 1; c < COLS; c++) s.grid[c] = 1;
    for (let r = 1; r < 8; r++) s.grid[r * COLS] = 1;
    const p = place(s, 0, 0)!;
    expect([p.rows, p.cols]).toEqual([[0], [0]]);
    expect(s.courses).toBe(2);
  });

  it("refuses a stone where it doesn't fit, or from an empty slot", () => {
    const s = frame([ROW4, BLOCK, BLOCK]);
    s.grid[1] = RUBBLE;
    expect(place(s, 0, 0)).toBeNull();
    expect(place(s, 1, 1)).toBeNull();
    place(s, 1, 0);
    expect(place(s, 1, 2)).toBeNull();
  });

  it("deals three more once all three are set", () => {
    const s = frame([BLOCK, BLOCK, BLOCK], 9);
    place(s, 0, 0);
    place(s, 1, 9);
    const r = place(s, 2, 18)!;
    expect(r.dealt).toBe(true);
    expect(s.barrow.every((b) => b !== null)).toBe(true);
    expect(s.barrow.length).toBe(BARROW);
  });

  it("swaps stones that fit nowhere for ones that do", () => {
    const big = SHAPES.findIndex((sh) => sh.length === 9);
    const s = frame([BLOCK, big, big], 9);
    // A checkerboard leaves no room for a 3x3 stone; the block goes in, and the big ones are swapped.
    for (let i = 0; i < CELLS; i++) if ((i + Math.floor(i / COLS)) % 2) s.grid[i] = RUBBLE;
    const r = place(s, 0, 0)!;
    expect(r.swapped).toBe(true);
    expect(s.barrow.some((b) => b && fitsAnywhere(s.grid, b.shape))).toBe(true);
  });
});

describe("quay orders", () => {
  it("finish by following hints at every stage, and pay", () => {
    const t0 = performance.now();
    for (let stage = 1; stage <= 5; stage++) {
      for (let seed = 1; seed <= 4; seed++) {
        const s = newQuay(seed * 101 + stage, stage);
        const reward = s.puzzle.reward;
        playByHints(s);
        expect(s.courses).toBeGreaterThanOrEqual(s.puzzle.need);
        expect(finishPuzzle(s)).toEqual(reward);
        expect(s.solved).toBe(1);
        expect(s.courses).toBe(0);
      }
    }
    warnIfSlow("playing 20 quay orders by hints", performance.now() - t0, 500);
  });

  it("get longer, rougher and better paid with the building's stage", () => {
    const easy = newQuay(3, 1);
    const hard = newQuay(3, 5);
    expect(easy.puzzle.tier).toBe(0);
    expect(hard.puzzle.tier).toBe(MAX_TIER);
    expect(hard.puzzle.need).toBeGreaterThan(easy.puzzle.need);
    expect(easy.grid.filter((v) => v === RUBBLE).length).toBe(0);
    expect(hard.grid.filter((v) => v === RUBBLE).length).toBe(TIERS[MAX_TIER]!.rubble);
    const { rows, cols } = fullLines(hard.grid);
    expect(rows.length + cols.length).toBe(0);
    expect(timberFor(MAX_TIER)).toBeGreaterThan(timberFor(0));
    expect(hard.puzzle.reward.timber).toBeGreaterThanOrEqual(payOf("quay", timberFor(MAX_TIER)));
  });
});

describe("undo and restart", () => {
  it("take moves back exactly, dealing included", () => {
    const s = newQuay(11, 3);
    const before = JSON.stringify([s.grid, s.barrow, s.rngState, s.courses]);
    const first = [] as string[];
    for (let k = 0; k < 6 && !isSolved(s); k++) {
      first.push(JSON.stringify([s.grid, s.barrow, s.rngState, s.courses]));
      const h = hint(s)!;
      place(s, h.slot, h.at);
    }
    while (first.length) {
      expect(undo(s)).toBe(true);
      expect(JSON.stringify([s.grid, s.barrow, s.rngState, s.courses])).toBe(first.pop());
    }
    expect(undo(s)).toBe(false);
    expect(JSON.stringify([s.grid, s.barrow, s.rngState, s.courses])).toBe(before);
  });

  it("restarts to the same frame and stones, and that can be undone", () => {
    const s = newQuay(12, 2);
    const fresh = JSON.stringify([s.grid, s.barrow, s.rngState]);
    expect(restart(s)).toBe(false);
    for (let k = 0; k < 5; k++) {
      const h = hint(s)!;
      place(s, h.slot, h.at);
    }
    const played = JSON.stringify([s.grid, s.barrow, s.rngState, s.courses]);
    expect(restart(s)).toBe(true);
    expect(JSON.stringify([s.grid, s.barrow, s.rngState])).toBe(fresh);
    expect(s.courses).toBe(0);
    undo(s);
    expect(JSON.stringify([s.grid, s.barrow, s.rngState, s.courses])).toBe(played);
  });
});

describe("the carved stone", () => {
  const withCarving = (stage = CARVED_STAGE) => {
    for (let seed = 1; ; seed++) {
      const s = newQuay(seed, stage);
      if (s.puzzle.carveAt !== undefined) return s;
    }
  };

  it("only comes from its stage on", () => {
    for (let seed = 1; seed <= 30; seed++) expect(newQuay(seed, 1).puzzle.carveAt).toBeUndefined();
    expect(withCarving().puzzle.carveAt).toBeLessThan(3);
  });

  it("pays once it goes into a course before the order is done", () => {
    const s = withCarving();
    while (!isSolved(s) && !s.carvedSet) {
      const h = hint(s)!;
      place(s, h.slot, h.at);
    }
    if (!s.carvedSet) return;
    expect(carvedWaiting(s)).toBe(false);
    expect(s.grid.includes(CARVED)).toBe(false);
    playByHints(s);
    expect(takeCarved(s)).toEqual(carvedPay(s.puzzle.tier));
  });

  it("pays nothing if the order ends first", () => {
    const s = withCarving();
    s.puzzle.need = 1;
    s.carvedSet = false;
    s.courses = 1;
    expect(takeCarved(s)).toBeNull();
  });
});

describe("quay saves", () => {
  it("round-trip through JSON", () => {
    const s = newQuay(42, 4);
    for (let k = 0; k < 4; k++) {
      const h = hint(s)!;
      place(s, h.slot, h.at);
    }
    expect(parseQuay(JSON.parse(JSON.stringify(s)), 4)).toEqual(s);
  });

  it("reject junk and replace a broken order, keeping progress", () => {
    expect(parseQuay(null)).toBeNull();
    expect(parseQuay({})).toBeNull();
    const s = newQuay(5);
    const broken = parseQuay({ ...JSON.parse(JSON.stringify(s)), grid: [1, 2], solved: 4 })!;
    expect(broken.solved).toBe(4);
    expect(broken.grid.length).toBe(CELLS);
    expect(broken.barrow.some((b) => b && fitsAnywhere(broken.grid, b.shape))).toBe(true);
    // A barrow saved empty gets fresh stones.
    const raw = JSON.parse(JSON.stringify(s));
    raw.barrow = [null, null, null];
    expect(parseQuay(raw)!.barrow.every((b) => b !== null)).toBe(true);
  });
});
