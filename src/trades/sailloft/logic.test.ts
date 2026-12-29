// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { payOf } from "../pay";
import { warnIfSlow } from "../../slow";
import { isPaletteKey } from "../../engine/palette";
import {
  BLANK, CROSS, FILL, MAX_SIZE, MIN_SIZE, clearAll, clothFor, cluesOf, colDone, finishPuzzle, flipRows, generateEmblem, hint, isLineSolvable, isSolved, newSailloft, paint,
  EMBLEM_GRADE, GRADES, KNOT_GRADE, TRICKY_EMBLEM_PASSES, TRICKY_PASSES, inGrade, knotEmblem, makePuzzle, parseSailloft, passesOf, readsOf, rowDone, runsOf, solveGrid, solveLine, strokeCells, strokeTarget, undo, type SailloftState,
} from "./logic";
import { MOTIFS, RECENT, pickMotif, sizeAt } from "./motifs";
import { KNOTS } from "./knots";
import { isHeirloom } from "../heirlooms";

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
  it("finds overlaps, fixes what every arrangement agrees on, and reports contradictions", () => {
    expect(solveLine([4], [-1, -1, -1, -1, -1])).toEqual([-1, 1, 1, 1, -1]);
    expect(solveLine([5], [-1, -1, -1, -1, -1])).toEqual([1, 1, 1, 1, 1]);
    expect(solveLine([], [-1, -1, -1])).toEqual([0, 0, 0]);
    expect(solveLine([1, 1], [-1, -1, -1])).toEqual([1, 0, 1]);
    expect(solveLine([2], [-1, 1, -1, -1, -1])).toEqual([-1, 1, -1, 0, 0]);
    expect(solveLine([1, 2], [-1, -1, -1, -1, -1])).toEqual([-1, -1, -1, 1, -1]);
    expect(solveLine([1, 2], [-1, -1, -1, -1, 0])).toEqual([1, 0, 1, 1, 0]);
    // Contradictions.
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
  it("are all square, cover every size of the ladder, have unique ids and are drawn in palette colours", () => {
    for (const m of MOTIFS) {
      expect(m.rows.length, m.id).toBeGreaterThanOrEqual(MIN_SIZE);
      expect(m.rows.length, m.id).toBeLessThanOrEqual(MAX_SIZE);
      for (const row of m.rows) {
        expect(row.length, m.id).toBe(m.rows.length);
        for (const ch of row) expect(ch === "." || isPaletteKey(ch), `${m.id}: ${ch}`).toBe(true);
      }
    }
    for (let n = MIN_SIZE; n <= MAX_SIZE; n++) expect(MOTIFS.some((m) => m.rows.length === n), `size ${n}`).toBe(true);
    expect(new Set(MOTIFS.map((m) => m.id)).size).toBe(MOTIFS.length);
  });

  it("are uniquely solvable by line logic, mirrored too", () => {
    for (const m of MOTIFS) {
      expect(isLineSolvable(m.rows), m.id).toBe(true);
      expect(isLineSolvable(flipRows(m.rows)), `${m.id} mirrored`).toBe(true);
    }
  });

  it("are many and hard at the last stage, and mostly lopsided", () => {
    const big = MOTIFS.filter((m) => m.rows.length === MAX_SIZE);
    const hard = big.filter((m) => passesOf(m.rows) >= TRICKY_PASSES[MAX_SIZE]!);
    expect(hard.length).toBeGreaterThanOrEqual(650);
    expect(hard.filter((m) => flipRows(m.rows).every((r, y) => r.replace(/[^.]/g, "#") === m.rows[y]!.replace(/[^.]/g, "#"))).length).toBeLessThan(hard.length / 10);
  });

  it("come in two neighbouring sizes at each building stage, only 10x10 at the last", () => {
    for (const [stage, sizes] of [[1, [5, 6]], [2, [6, 7]], [3, [7, 8]], [4, [8, 9]], [5, [10]]] as const) {
      const rng = { rngState: stage };
      expect(sizeAt(rng, stage, true)).toBeLessThanOrEqual(sizes.at(-1)!);
      expect([...new Set(Array.from({ length: 60 }, () => sizeAt(rng, stage)))].sort((a, b) => a - b)).toEqual(sizes);
      const seen = new Set<number>();
      for (let seed = 1; seed <= 40; seed++) {
        const s = newSailloft(seed, stage);
        seen.add(s.puzzle.rows.length);
        s.solved = 1;
        makePuzzle(s);
        seen.add(s.puzzle.rows.length);
      }
      expect([...seen].sort((a, b) => a - b)).toEqual(sizes);
    }
    // The very first sail is a small one, to learn on.
    for (let seed = 1; seed <= 20; seed++) expect(newSailloft(seed).puzzle.rows).toHaveLength(5);
  });

  it("stay away until many others have been set out", () => {
    const rng = { rngState: 8 };
    const recent: string[] = [];
    for (let k = 0; k < 400; k++) {
      const id = pickMotif(rng, MAX_SIZE, recent).id;
      expect(recent.slice(-RECENT)).not.toContain(id);
      recent.push(id);
    }
  });

  it("are all different puzzles, mirrored too", () => {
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
  it("points out wrong marks first, and gives no hint once finished", () => {
    const s = withPicture(HEART);
    s.cells[0] = FILL;
    expect(hint(s)).toEqual({ kind: "mistake", cell: 0 });
    s.cells[0] = BLANK;
    s.cells[6] = CROSS;
    expect(hint(s)).toEqual({ kind: "mistake", cell: 6 });
    solveIt(s);
    expect(hint(s)).toBeNull();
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
});

describe("sail loft orders", () => {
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

  it("counts the passes of line logic a picture takes", () => {
    // A full sail is read off in one pass; a diagonal has more than one answer, so line logic stalls.
    expect(passesOf(["iii", "iii", "iii"])).toBe(1);
    expect(passesOf(["i....", ".i...", "..i..", "...i.", "....i"])).toBe(0);
    for (const m of MOTIFS) expect(passesOf(m.rows), m.id).toBeGreaterThan(0);
  });

  it("makes generated emblems on the largest sails tricky", () => {
    for (let seed = 1; seed <= 30; seed++) {
      expect(passesOf(generateEmblem({ rngState: seed * 31 + 9 }, 9)!)).toBeGreaterThanOrEqual(TRICKY_EMBLEM_PASSES[9]!);
      expect(inGrade(generateEmblem({ rngState: seed * 31 + 10 }, 10)!, EMBLEM_GRADE)).toBe(true);
    }
  });

  it("counts how much reading a picture takes", () => {
    // Every line of a full sail tells all, so each of the six is read once, equal ones together.
    expect(readsOf(["iii", "iii", "iii"])).toBe(6);
    expect(readsOf(["i....", ".i...", "..i..", "...i.", "....i"])).toBe(0);
  });

  it("has enough 10x10 pictures of every grade: two, four and eight times as hard as the plain ones", () => {
    const big = MOTIFS.filter((m) => m.rows.length === MAX_SIZE && passesOf(m.rows) >= TRICKY_PASSES[MAX_SIZE]!);
    const reads = GRADES.map((g) => big.filter((m) => inGrade(m.rows, g)).map((m) => readsOf(m.rows)).sort((a, b) => a - b));
    // The more often a grade is set out, the more pictures it needs.
    reads.forEach((r, i) => expect(r.length, `grade ${i}`).toBeGreaterThanOrEqual([60, 120, 160, 80][i]!));
    // The rest are too easy, not between two grades.
    const easy = big.filter((m) => readsOf(m.rows) < GRADES[0].least);
    expect(easy.length + reads.flat().length).toBe(big.length);
    expect(easy.length).toBeLessThan(big.length / 20);
    // Before there were grades, the 10x10 sails took 44.5 in the middle.
    const [plain, twice, four, eight] = reads.map((r) => r[r.length >> 1]! / 44.5);
    expect(Math.abs(plain! - 1)).toBeLessThan(0.15);
    expect(Math.abs(twice! - 2)).toBeLessThan(0.15);
    expect(Math.abs(four! - 4)).toBeLessThan(0.3);
    expect(Math.abs(eight! - 8)).toBeLessThan(0.8);
    // A mirrored picture takes just as much.
    for (const m of big.slice(0, 100)) expect(readsOf(flipRows(m.rows)), m.id).toBeCloseTo(readsOf(m.rows), 6);
  });

  it("pays the harder 10x10 sails two, four and eight times as much", () => {
    const s = newSailloft(5, 5);
    const seen = new Set<number>();
    for (let k = 0; k < 80; k++) {
      makePuzzle(s);
      const pay = GRADES.find((g) => inGrade(s.puzzle.rows, g))?.pay ?? 1;
      expect(s.puzzle.reward.cloth, s.puzzle.motif).toBe(payOf("sailloft", clothFor(MAX_SIZE) * pay));
      seen.add(s.puzzle.reward.cloth!);
    }
    expect([...seen].sort((a, b) => a - b)).toEqual([125, 250, 495, 990]);
  });

  it("has knots for the 10x10 sails, all different, four times as hard as the plain ones", () => {
    const all = new Set<string>();
    for (const k of KNOTS) {
      expect(k).toMatch(/^[0-9a-v]{10}$/);
      all.add(k).add([...k].reverse().join(""));
    }
    // Neither the same knot twice nor one upside down.
    expect(all.size).toBe(KNOTS.length * 2);
    const rng = { rngState: 3 };
    const seen = new Set<string>();
    for (let i = 0; i < 1500; i++) {
      const rows = knotEmblem(rng);
      const key = rows.join("").replace(/[^.]/g, "#");
      if (seen.has(key)) continue;
      seen.add(key);
      expect(rows).toEqual(flipRows(rows));
      expect(inGrade(rows, KNOT_GRADE), key).toBe(true);
      expect(cluesOf(rows).cols.concat(cluesOf(rows).rows).every((c) => c.length > 0), key).toBe(true);
    }
    expect(seen.size).toBeGreaterThan(KNOTS.length * 1.8);
  });

  it("keeps the pay of the hardest sails through a save", () => {
    const s = newSailloft(5, 5);
    for (let k = 0; k < 60; k++) {
      makePuzzle(s);
      expect(parseSailloft(JSON.parse(JSON.stringify(s)))!.puzzle.reward).toEqual(s.puzzle.reward);
    }
  });

  it("sets out the grades of 10x10 sails in their shares", () => {
    const s = newSailloft(5, 5);
    const n = GRADES.map(() => 0);
    let all = 0;
    for (let k = 0; k < 600; k++) {
      solveIt(s);
      finishPuzzle(s);
      if (isHeirloom(s.puzzle.motif)) continue;
      all++;
      n[GRADES.findIndex((g) => inGrade(s.puzzle.rows, g))]!++;
    }
    GRADES.forEach((g, i) => expect(Math.abs(n[i]! / all - g.share)).toBeLessThan(0.05));
  });

  it("sets out only tricky pictures on the largest sails, with enough of them to go round", () => {
    for (const n of [9, 10]) expect(MOTIFS.filter((m) => m.rows.length === n && passesOf(m.rows) >= TRICKY_PASSES[n]!).length).toBeGreaterThanOrEqual(15);
    for (const stage of [4, 5]) {
      const s = newSailloft(stage * 101, stage);
      s.solved = 30;
      for (let k = 0; k < 40; k++) {
        const n = s.puzzle.rows.length;
        if (TRICKY_PASSES[n] && !isHeirloom(s.puzzle.motif)) expect(passesOf(s.puzzle.rows), s.puzzle.motif).toBeGreaterThanOrEqual(TRICKY_PASSES[n]!);
        solveIt(s);
        finishPuzzle(s);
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

  it("sets out generated emblems from the second stage on, even on a fresh loft (the tide puzzle's)", () => {
    let emblems = 0;
    for (let seed = 1; seed <= 200; seed++) if (newSailloft(seed, 2).puzzle.motif === "emblem") emblems++;
    expect(emblems).toBeGreaterThan(10);
    for (let seed = 1; seed <= 200; seed++) expect(newSailloft(seed, 1).puzzle.motif).not.toBe("emblem");
  });

  it("does not keep setting out an heirloom already in the logbook", () => {
    const s = newSailloft(11, 5);
    const found = ["heirloom_crest", "heirloom_lighthouse", "heirloom_knot", "heirloom_fish"];
    let heirlooms = 0;
    const N = 600;
    for (let k = 0; k < N; k++) {
      solveIt(s);
      finishPuzzle(s, found);
      if (isHeirloom(s.puzzle.motif)) heirlooms++;
    }
    expect(heirlooms / N).toBeLessThan(0.06);
  });

  it("hands in only a finished sail", () => {
    const s = newSailloft(2);
    expect(finishPuzzle(s)).toBeNull();
    expect(s.solved).toBe(0);
    solveIt(s);
    expect(finishPuzzle(s)).not.toBeNull();
    expect(s.solved).toBe(1);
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

  it("rejects junk, and replaces a broken or unsolvable picture keeping progress", () => {
    expect(parseSailloft(null)).toBeNull();
    expect(parseSailloft("x")).toBeNull();
    expect(parseSailloft({})).toBeNull();
    expect(parseSailloft({ rngState: "1" })).toBeNull();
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
    expect(back.puzzle.reward.cloth).toBe(payOf("sailloft", clothFor(back.puzzle.rows.length)));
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
