// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { payOf } from "../pay";
import {
  CART, SEALED, SEALED_STAGE, CELLS, COLS, EMPTY, MAX_TIER, BARREL, SHAPES, TIERS, sealedPay, sealedWaiting, cover, loadsLeft,
  finishPuzzle, fits, fitsAnywhere, fullLines, hint, isSolved, newCargo, parseCargo, place, restart, takeSealed, timberFor, undo,
  type CargoState,
} from "./logic";

const BLOCK = SHAPES.findIndex((s) => s.length === 1);
const ROW4 = SHAPES.findIndex((s) => s.length === 4 && s.every(([, y]) => y === 0));

/** A state with an empty frame and the given shapes on the cart. */
function frame(shapes: number[], need = 3): CargoState {
  const s = newCargo(1);
  s.grid = new Array<number>(CELLS).fill(EMPTY);
  s.cart = shapes.map((shape) => ({ shape, look: 1 }));
  s.puzzle = { ...s.puzzle, need };
  delete s.puzzle.sealAt;
  s.loads = 0;
  s.history = [];
  return s;
}

/** Play an order to the end by following hints. */
function playByHints(s: CargoState): number {
  let n = 0;
  while (!isSolved(s)) {
    const h = hint(s);
    expect(h).not.toBeNull();
    expect(place(s, h!.slot, h!.at)).not.toBeNull();
    if (++n > 500) throw new Error("hints never finish");
  }
  return n;
}

describe("crate shapes", () => {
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
    s.grid[2] = BARREL;
    expect(fits(s.grid, ROW4, 0)).toBe(false);
    expect(fits(s.grid, ROW4, 3)).toBe(true);
  });
});

describe("loading crates", () => {
  it("sends off a full row as a load and frees its bays", () => {
    const s = frame([ROW4, ROW4, BLOCK]);
    expect(place(s, 0, 0)).not.toBeNull();
    const r = place(s, 1, 4)!;
    expect(r.rows).toEqual([0]);
    expect(r.cleared).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(s.loads).toBe(1);
    expect(s.grid.every((v) => v === EMPTY)).toBe(true);
    expect(loadsLeft(s)).toBe(2);
  });

  it("sends off a row and a column at once as two loads", () => {
    const s = frame([BLOCK, BLOCK, BLOCK]);
    for (let c = 1; c < COLS; c++) s.grid[c] = 1;
    for (let r = 1; r < 8; r++) s.grid[r * COLS] = 1;
    const p = place(s, 0, 0)!;
    expect([p.rows, p.cols]).toEqual([[0], [0]]);
    expect(s.loads).toBe(2);
  });

  it("refuses a crate where it doesn't fit, or from an empty slot", () => {
    const s = frame([ROW4, BLOCK, BLOCK]);
    s.grid[1] = BARREL;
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
    expect(s.cart.every((b) => b !== null)).toBe(true);
    expect(s.cart.length).toBe(CART);
  });

  it("swaps crates that fit nowhere for ones that do", () => {
    const big = SHAPES.findIndex((sh) => sh.length === 9);
    const s = frame([BLOCK, big, big], 9);
    // A checkerboard leaves no room for a 3x3 crate; the block goes in, and the big ones are swapped.
    for (let i = 0; i < CELLS; i++) if ((i + Math.floor(i / COLS)) % 2) s.grid[i] = BARREL;
    const r = place(s, 0, 0)!;
    expect(r.swapped).toBe(true);
    expect(s.cart.some((b) => b && fitsAnywhere(s.grid, b.shape))).toBe(true);
  });
});

describe("cargo orders", () => {
  it("finish by following hints at every stage, and pay", () => {
    const t0 = performance.now();
    for (let stage = 1; stage <= 5; stage++) {
      for (let seed = 1; seed <= 4; seed++) {
        const s = newCargo(seed * 101 + stage, stage);
        const reward = s.puzzle.reward;
        playByHints(s);
        expect(s.loads).toBeGreaterThanOrEqual(s.puzzle.need);
        expect(finishPuzzle(s)).toEqual(reward);
        expect(s.solved).toBe(1);
        expect(s.loads).toBe(0);
      }
    }
    warnIfSlow("playing 20 cargo orders by hints", performance.now() - t0, 500);
  });

  it("get longer, rougher and better paid with the building's stage", () => {
    const easy = newCargo(3, 1);
    const hard = newCargo(3, 5);
    expect(easy.puzzle.tier).toBe(0);
    expect(hard.puzzle.tier).toBe(MAX_TIER);
    expect(hard.puzzle.need).toBeGreaterThan(easy.puzzle.need);
    expect(easy.grid.filter((v) => v === BARREL).length).toBe(0);
    expect(hard.grid.filter((v) => v === BARREL).length).toBe(TIERS[MAX_TIER]!.barrels);
    const { rows, cols } = fullLines(hard.grid);
    expect(rows.length + cols.length).toBe(0);
    expect(timberFor(MAX_TIER)).toBeGreaterThan(timberFor(0));
    expect(hard.puzzle.reward.timber).toBeGreaterThanOrEqual(payOf("cargo", timberFor(MAX_TIER)));
  });
});

describe("undo and restart", () => {
  it("take moves back exactly, dealing included", () => {
    const s = newCargo(11, 3);
    const before = JSON.stringify([s.grid, s.cart, s.rngState, s.loads]);
    const first = [] as string[];
    for (let k = 0; k < 6 && !isSolved(s); k++) {
      first.push(JSON.stringify([s.grid, s.cart, s.rngState, s.loads]));
      const h = hint(s)!;
      place(s, h.slot, h.at);
    }
    while (first.length) {
      expect(undo(s)).toBe(true);
      expect(JSON.stringify([s.grid, s.cart, s.rngState, s.loads])).toBe(first.pop());
    }
    expect(undo(s)).toBe(false);
    expect(JSON.stringify([s.grid, s.cart, s.rngState, s.loads])).toBe(before);
  });

  it("restarts to the same frame and crates, and that can be undone", () => {
    const s = newCargo(12, 2);
    const fresh = JSON.stringify([s.grid, s.cart, s.rngState]);
    expect(restart(s)).toBe(false);
    for (let k = 0; k < 5; k++) {
      const h = hint(s)!;
      place(s, h.slot, h.at);
    }
    const played = JSON.stringify([s.grid, s.cart, s.rngState, s.loads]);
    expect(restart(s)).toBe(true);
    expect(JSON.stringify([s.grid, s.cart, s.rngState])).toBe(fresh);
    expect(s.loads).toBe(0);
    undo(s);
    expect(JSON.stringify([s.grid, s.cart, s.rngState, s.loads])).toBe(played);
  });
});

describe("the sealed crate", () => {
  const withSeal = (stage = SEALED_STAGE) => {
    for (let seed = 1; ; seed++) {
      const s = newCargo(seed, stage);
      if (s.puzzle.sealAt !== undefined) return s;
    }
  };

  it("only comes from its stage on", () => {
    for (let seed = 1; seed <= 30; seed++) expect(newCargo(seed, 1).puzzle.sealAt).toBeUndefined();
    expect(withSeal().puzzle.sealAt).toBeLessThan(3);
  });

  it("pays once it goes off in a load before the order is done", () => {
    const s = withSeal();
    while (!isSolved(s) && !s.sealedSet) {
      const h = hint(s)!;
      place(s, h.slot, h.at);
    }
    if (!s.sealedSet) return;
    expect(sealedWaiting(s)).toBe(false);
    expect(s.grid.includes(SEALED)).toBe(false);
    playByHints(s);
    expect(takeSealed(s)).toEqual(sealedPay(s.puzzle.tier));
  });

  it("pays nothing if the order ends first", () => {
    const s = withSeal();
    s.puzzle.need = 1;
    s.sealedSet = false;
    s.loads = 1;
    expect(takeSealed(s)).toBeNull();
  });
});

describe("cargo saves", () => {
  it("round-trip through JSON", () => {
    const s = newCargo(42, 4);
    for (let k = 0; k < 4; k++) {
      const h = hint(s)!;
      place(s, h.slot, h.at);
    }
    expect(parseCargo(JSON.parse(JSON.stringify(s)), 4)).toEqual(s);
  });

  it("reject junk and replace a broken order, keeping progress", () => {
    expect(parseCargo(null)).toBeNull();
    expect(parseCargo({})).toBeNull();
    const s = newCargo(5);
    const broken = parseCargo({ ...JSON.parse(JSON.stringify(s)), grid: [1, 2], solved: 4 })!;
    expect(broken.solved).toBe(4);
    expect(broken.grid.length).toBe(CELLS);
    expect(broken.cart.some((b) => b && fitsAnywhere(broken.grid, b.shape))).toBe(true);
    // A cart saved empty gets fresh crates.
    const raw = JSON.parse(JSON.stringify(s));
    raw.cart = [null, null, null];
    expect(parseCargo(raw)!.cart.every((b) => b !== null)).toBe(true);
  });
});
