// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { isPaletteKey } from "../../engine/palette";
import {
  BLANK, CROSS, FILL, MAX_SIZE, MIN_SIZE, clearAll, clothFor, cluesOf, colDone, finishPuzzle, flipRows, generateEmblem,
  hint, isLineSolvable, isSolved, newSailloft, paint, parseSailloft, rowDone, runsOf, solveGrid, solveLine, strokeCells,
  strokeTarget, undo, type SailloftState,
} from "./logic";
import { MOTIFS } from "./motifs";

/** A state with a hand-made picture. */
function withPicture(rows: string[]): SailloftState {
  const s = newSailloft(1);
  s.puzzle = { ...s.puzzle, rows, motif: "test" };
  s.cells = new Array<number>(rows.length * rows.length).fill(BLANK);
  s.history = [];
  return s;
}

/** Stitch exactly the picture's squares. */
function solveIt(s: SailloftState): void {
  const w = s.puzzle.rows.length;
  s.puzzle.rows.forEach((row, r) => [...row].forEach((ch, c) => (s.cells[r * w + c] = ch === "." ? CROSS : FILL)));
}

const HEART = [".i.i.", "iiiii", "iiiii", ".iii.", "..i.."];

describe("sail loft clues", () => {
  it("lists runs of stitched squares", () => {
    expect(runsOf([1, 1, 0, 1, 0, 0, 1, 1, 1])).toEqual([2, 1, 3]);
    expect(runsOf([0, 0, 0])).toEqual([]);
    expect(runsOf([true, true, true])).toEqual([3]);
    expect(cluesOf(HEART)).toEqual({
      rows: [[1, 1], [5], [5], [3], [1]],
      cols: [[2], [4], [4], [4], [2]],
    });
  });

  it("dims a line once its stitches match the clue, ignoring crosses", () => {
    const s = withPicture(HEART);
    expect(rowDone(s.cells, cluesOf(s.puzzle.rows), 0)).toBe(false);
    s.cells[1] = FILL;
    s.cells[3] = FILL;
    s.cells[0] = CROSS;
    expect(rowDone(s.cells, cluesOf(s.puzzle.rows), 0)).toBe(true);
    s.cells[2] = FILL;
    expect(rowDone(s.cells, cluesOf(s.puzzle.rows), 0)).toBe(false);
    // Column 0 wants a run of 2.
    s.cells[5] = FILL;
    s.cells[10] = FILL;
    s.cells[0] = BLANK;
    expect(colDone(s.cells, cluesOf(s.puzzle.rows), 0)).toBe(true);
  });

  it("is solved exactly when the picture's squares are stitched", () => {
    const s = withPicture(HEART);
    expect(isSolved(s)).toBe(false);
    solveIt(s);
    expect(isSolved(s)).toBe(true);
    s.cells[0] = BLANK;
    expect(isSolved(s)).toBe(true);
    s.cells[0] = FILL;
    expect(isSolved(s)).toBe(false);
  });
});

describe("sail loft line solver", () => {
  it("finds overlaps and fixes what every arrangement agrees on", () => {
    expect(solveLine([4], [-1, -1, -1, -1, -1])).toEqual([-1, 1, 1, 1, -1]);
    expect(solveLine([5], [-1, -1, -1, -1, -1])).toEqual([1, 1, 1, 1, 1]);
    expect(solveLine([], [-1, -1, -1])).toEqual([0, 0, 0]);
    expect(solveLine([1, 1], [-1, -1, -1])).toEqual([1, 0, 1]);
    expect(solveLine([2], [-1, 1, -1, -1, -1])).toEqual([-1, 1, -1, 0, 0]);
    expect(solveLine([1, 2], [-1, -1, -1, -1, -1])).toEqual([-1, -1, -1, 1, -1]);
    expect(solveLine([1, 2], [-1, -1, -1, -1, 0])).toEqual([1, 0, 1, 1, 0]);
  });

  it("reports contradictions", () => {
    expect(solveLine([3], [-1, 0, -1, 0, -1])).toBeNull();
    expect(solveLine([1], [1, -1, 1])).toBeNull();
    expect(solveLine([], [-1, 1])).toBeNull();
  });

  it("solves a picture line by line, and knows when guessing would be needed", () => {
    expect(isLineSolvable(HEART)).toBe(true);
    // Two diagonals have the same clues: no line can decide anything.
    expect(isLineSolvable(["i....", ".i...", "..i..", "...i.", "....i"])).toBe(false);
    const g = solveGrid(cluesOf(["i.", ".i"]))!;
    expect(g.every((v) => v === -1)).toBe(true);
  });
});

describe("sail loft motifs", () => {
  it("are all square, sized for the ladder, and drawn in palette colours", () => {
    for (const m of MOTIFS) {
      expect(m.rows.length, m.id).toBeGreaterThanOrEqual(MIN_SIZE);
      expect(m.rows.length, m.id).toBeLessThanOrEqual(MAX_SIZE);
      for (const row of m.rows) {
        expect(row.length, m.id).toBe(m.rows.length);
        for (const ch of row) expect(ch === "." || isPaletteKey(ch), `${m.id}: ${ch}`).toBe(true);
      }
    }
  });

  it("are uniquely solvable by line logic, mirrored too", () => {
    for (const m of MOTIFS) {
      expect(isLineSolvable(m.rows), m.id).toBe(true);
      expect(isLineSolvable(flipRows(m.rows)), `${m.id} mirrored`).toBe(true);
    }
  });

  it("cover every size with at least three pictures and have unique ids", () => {
    for (let n = MIN_SIZE; n <= MAX_SIZE; n++) expect(MOTIFS.filter((m) => m.rows.length === n).length, `size ${n}`).toBeGreaterThanOrEqual(3);
    expect(new Set(MOTIFS.map((m) => m.id)).size).toBe(MOTIFS.length);
    expect(MOTIFS.length).toBeGreaterThanOrEqual(20);
  });

  it("are all different puzzles, mirrored too, and give at least 450 of them", () => {
    // Only the stitched squares make the puzzle, so pictures are told apart by shape alone.
    const shape = (rows: readonly string[]) => rows.map((r) => r.replace(/[^.]/g, "#")).join("/");
    const seen = new Map<string, string>();
    for (const m of MOTIFS) {
      const own = shape(m.rows);
      expect(seen.get(own), `${m.id} has the same shape`).toBeUndefined();
      seen.set(own, m.id);
      if (m.mirror === false) continue;
      const mirrored = shape(flipRows(m.rows));
      // A symmetric picture is its own mirror image; any other may not match an earlier one.
      if (mirrored !== own) expect(seen.get(mirrored), `${m.id} mirrored has the same shape`).toBeUndefined();
      seen.set(mirrored, m.id);
    }
    expect(seen.size).toBeGreaterThanOrEqual(450);
  });
});

describe("sail loft strokes", () => {
  it("toggles in the chosen mode", () => {
    expect(strokeTarget(BLANK, FILL)).toBe(FILL);
    expect(strokeTarget(FILL, FILL)).toBe(BLANK);
    expect(strokeTarget(CROSS, FILL)).toBe(FILL);
    expect(strokeTarget(BLANK, CROSS)).toBe(CROSS);
    expect(strokeTarget(CROSS, CROSS)).toBe(BLANK);
  });

  it("drags along the main axis over squares like the first one", () => {
    const s = withPicture(HEART);
    s.cells[2] = CROSS;
    expect(strokeCells(s, 0, 4)).toEqual([0, 1, 3, 4]);
    // Mostly downwards: follows the column.
    expect(strokeCells(s, 0, 21)).toEqual([0, 5, 10, 15, 20]);
    expect(strokeCells(s, 24, 20)).toEqual([24, 23, 22, 21, 20]);
    expect(strokeCells(s, 7, 7)).toEqual([7]);
  });

  it("paints, undoes stroke by stroke and clears undoably", () => {
    const s = withPicture(HEART);
    expect(paint(s, [0, 1, 2], FILL)).toBe(3);
    expect(paint(s, [2, 3], CROSS)).toBe(2);
    expect(paint(s, [3], CROSS)).toBe(0);
    expect(s.history).toHaveLength(2);
    expect(s.cells.slice(0, 4)).toEqual([FILL, FILL, CROSS, CROSS]);
    expect(undo(s)?.sort()).toEqual([2, 3]);
    expect(s.cells.slice(0, 4)).toEqual([FILL, FILL, FILL, BLANK]);
    expect(clearAll(s)).toBe(3);
    expect(s.cells.every((c) => c === BLANK)).toBe(true);
    undo(s);
    expect(s.cells.slice(0, 4)).toEqual([FILL, FILL, FILL, BLANK]);
    undo(s);
    expect(undo(s)).toBeNull();
    expect(s.cells.every((c) => c === BLANK)).toBe(true);
  });
});

describe("sail loft hints", () => {
  it("points out wrong marks first", () => {
    const s = withPicture(HEART);
    s.cells[0] = FILL;
    expect(hint(s)).toEqual({ kind: "mistake", cell: 0 });
    s.cells[0] = BLANK;
    s.cells[6] = CROSS;
    expect(hint(s)).toEqual({ kind: "mistake", cell: 6 });
  });

  it("shows a square the clues decide, and following hints always finishes the sail", () => {
    for (const m of MOTIFS) {
      const s = withPicture([...m.rows]);
      for (let steps = 0; !isSolved(s); steps++) {
        expect(steps, m.id).toBeLessThan(200);
        const h = hint(s);
        expect(h?.kind, m.id).toBe("step");
        if (h?.kind !== "step") break;
        expect(s.cells[h.cell]).toBe(BLANK);
        paint(s, [h.cell], h.fill ? FILL : CROSS);
      }
    }
  });

  it("gives no hint once finished", () => {
    const s = withPicture(HEART);
    solveIt(s);
    expect(hint(s)).toBeNull();
  });
});

describe("sail loft orders", () => {
  it("grows from 5x5 to 10x10 with the building's stage, not the number solved", () => {
    const sizes: number[][] = [];
    for (let stage = 1; stage <= 5; stage++) {
      const s = newSailloft(7, stage);
      const seen: number[] = [];
      for (let k = 0; k < 12; k++) {
        seen.push(s.puzzle.rows.length);
        solveIt(s);
        expect(finishPuzzle(s)).not.toBeNull();
      }
      sizes.push(seen);
    }
    expect(sizes.map((ns) => Math.max(...ns))).toEqual([5, 7, 8, 9, MAX_SIZE]);
    expect(sizes[0]!.every((n) => n === 5)).toBe(true);
    expect(sizes[4]!.filter((n) => n === MAX_SIZE).length).toBeGreaterThan(6);
  });

  it("only sets out sails that are line-solvable, quickly, over many seeds", () => {
    const t0 = performance.now();
    let count = 0;
    for (let seed = 0; seed < 60; seed++) {
      const s = newSailloft(seed * 7919, 1 + (seed % 5));
      for (let k = 0; k < 25; k++) {
        const n = s.puzzle.rows.length;
        expect(s.cells).toHaveLength(n * n);
        expect(isLineSolvable(s.puzzle.rows), `${s.puzzle.motif}`).toBe(true);
        solveIt(s);
        finishPuzzle(s);
        count++;
      }
    }
    warnIfSlow("average sail", (performance.now() - t0) / count, 20);
  });

  it("generates solvable emblems at every size", () => {
    for (let n = MIN_SIZE; n <= MAX_SIZE; n++) {
      for (let seed = 1; seed <= 100; seed++) {
        const rows = generateEmblem({ rngState: seed * 31 + n }, n);
        expect(rows).not.toBeNull();
        expect(rows!).toHaveLength(n);
        expect(isLineSolvable(rows!)).toBe(true);
      }
    }
  });

  it("avoids repeating a picture until the size runs out", () => {
    const s = newSailloft(3, 5);
    s.solved = 30;
    const seen: string[] = [];
    for (let k = 0; k < 4; k++) {
      solveIt(s);
      finishPuzzle(s);
      if (s.puzzle.motif !== "emblem" && s.puzzle.rows.length === MAX_SIZE) seen.push(s.puzzle.motif);
    }
    expect(new Set(seen).size).toBe(seen.length);
  });

  it("pays 15 to 40 canvas by size, with an occasional small trickle of something else", () => {
    expect(clothFor(5)).toBe(15);
    expect(clothFor(10)).toBe(40);
    let trickles = 0;
    const n = 400;
    for (let seed = 0; seed < n; seed++) {
      const r = newSailloft(seed).puzzle.reward;
      expect(r.cloth).toBe(15);
      const others = Object.entries(r).filter(([id]) => id !== "cloth");
      expect(others.length).toBeLessThanOrEqual(1);
      if (others.length) {
        trickles++;
        expect(others[0]![1]).toBe(5);
      }
    }
    expect(trickles / n).toBeGreaterThan(0.25);
    expect(trickles / n).toBeLessThan(0.45);
  });

  it("does not hand in an unfinished sail", () => {
    const s = newSailloft(2);
    expect(finishPuzzle(s)).toBeNull();
    expect(s.solved).toBe(0);
  });

  it("is deterministic for a seed", () => {
    const a = newSailloft(99);
    const b = newSailloft(99);
    for (let k = 0; k < 12; k++) {
      expect(a.puzzle).toEqual(b.puzzle);
      solveIt(a);
      solveIt(b);
      finishPuzzle(a);
      finishPuzzle(b);
    }
    expect(a).toEqual(b);
  });
});

describe("sail loft saves", () => {
  it("round-trips through JSON and resumes the same sequence", () => {
    const s = newSailloft(42);
    paint(s, [0, 1], FILL);
    paint(s, [2], CROSS);
    const back = parseSailloft(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back).toEqual(s);
    solveIt(s);
    solveIt(back);
    finishPuzzle(s);
    finishPuzzle(back);
    expect(back.puzzle).toEqual(s.puzzle);
  });

  it("rejects junk", () => {
    expect(parseSailloft(null)).toBeNull();
    expect(parseSailloft("x")).toBeNull();
    expect(parseSailloft({})).toBeNull();
    expect(parseSailloft({ rngState: "1" })).toBeNull();
  });

  it("replaces a broken or unsolvable picture and keeps progress", () => {
    const s = newSailloft(5);
    s.solved = 9;
    const raw = JSON.parse(JSON.stringify(s));
    raw.puzzle.rows = ["i....", ".i...", "..i..", "...i.", "....i"];
    const back = parseSailloft(raw)!;
    expect(back.solved).toBe(9);
    expect(isLineSolvable(back.puzzle.rows)).toBe(true);
    expect(back.cells).toHaveLength(back.puzzle.rows.length ** 2);
    for (const rows of [["xxxxx"], "nope", [1, 2, 3, 4, 5], Array(11).fill("i".repeat(11)), ["iii", "iii", "iii"]]) {
      const r = JSON.parse(JSON.stringify(s));
      r.puzzle.rows = rows;
      const p = parseSailloft(r)!;
      expect(isLineSolvable(p.puzzle.rows)).toBe(true);
      expect(p.solved).toBe(9);
    }
  });

  it("clears a damaged grid, drops a damaged history and repairs the rest", () => {
    const s = newSailloft(6);
    paint(s, [0], FILL);
    const n = s.cells.length;
    const raw = JSON.parse(JSON.stringify(s));
    raw.cells = raw.cells.map(() => 7);
    raw.puzzle.reward = { cloth: -3, junk: 5 };
    raw.puzzle.patron = 12;
    raw.solved = -4;
    raw.recent = ["ok", 3, "x".repeat(99)];
    const back = parseSailloft(raw)!;
    expect(back.cells).toEqual(new Array(n).fill(BLANK));
    expect(back.history).toEqual([]);
    expect(back.puzzle.reward.cloth).toBe(clothFor(back.puzzle.rows.length));
    expect(typeof back.puzzle.patron).toBe("string");
    expect(back.solved).toBe(0);
    expect(back.recent).toEqual(["ok"]);

    const raw2 = JSON.parse(JSON.stringify(s));
    raw2.history = [[0, 1, 999, 0]];
    const back2 = parseSailloft(raw2)!;
    expect(back2.cells[0]).toBe(FILL);
    expect(back2.history).toEqual([]);
  });
});
