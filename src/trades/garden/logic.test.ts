// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { stageReached } from "../stage";
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import {
  SIZES, TARGET_GIVENS, bitOf, candidates, clearPatch, conflicts, countPlanted, countSolutions, finishPuzzle, fullGrid,
  generate, hint, isSolved, isValidSolution, levelFor, makePuzzle, STAGE_AT, newGarden, parseGarden, plant, shapeOf, solveLogic,
  toggleNote, undo, type GardenState, type Size,
} from "./logic";

/** A classic, fairly easy 9x9 (0 = empty). */
const CLASSIC = [
  5, 3, 0, 0, 7, 0, 0, 0, 0,
  6, 0, 0, 1, 9, 5, 0, 0, 0,
  0, 9, 8, 0, 0, 0, 0, 6, 0,
  8, 0, 0, 0, 6, 0, 0, 0, 3,
  4, 0, 0, 8, 0, 3, 0, 0, 1,
  7, 0, 0, 0, 2, 0, 0, 0, 6,
  0, 6, 0, 0, 0, 0, 2, 8, 0,
  0, 0, 0, 4, 1, 9, 0, 0, 5,
  0, 0, 0, 0, 8, 0, 0, 7, 9,
];

/** Fill in the solution. */
function solveIt(s: GardenState): void {
  s.cells = [...s.puzzle.solution];
}

/** A state at the given building stage, as the game would set it out. */
function gardenAt(stage: number, seed = 7): GardenState {
  const s = newGarden(seed);
  s.stage = stage;
  makePuzzle(s);
  return s;
}

/** First bare patch. */
const bare = (s: GardenState) => s.cells.findIndex((v) => v === 0);

describe("garden shape", () => {
  it("splits plots into beds of 2x2, 3x2 and 3x3", () => {
    expect([4, 6, 9].map((n) => shapeOf(n as Size)).map((s) => [s.boxW, s.boxH])).toEqual([[2, 2], [3, 2], [3, 3]]);
    for (const size of SIZES) {
      const sh = shapeOf(size);
      expect(sh.units).toHaveLength(3 * size);
      for (const u of sh.units) expect(new Set(u).size).toBe(size);
      // Every patch sees (size-1) in its row and column, plus the rest of its bed outside those lines.
      expect(sh.peers[0]).toHaveLength(2 * (size - 1) + (sh.boxW - 1) * (sh.boxH - 1));
    }
  });

  it("knows a valid plot and spots repeats", () => {
    const sol = solveLogic(9, CLASSIC, false)!.grid;
    expect(isValidSolution(9, sol)).toBe(true);
    const bad = [...sol];
    [bad[0], bad[1]] = [bad[1]!, bad[0]!];
    expect(isValidSolution(9, bad)).toBe(false);
    const g = [...CLASSIC];
    g[2] = 5; // a second 5 in the top row
    expect(conflicts(shapeOf(9), g)).toEqual(new Set([0, 2]));
  });
});

describe("garden solver", () => {
  it("solves a classic puzzle with singles alone, and it has one solution", () => {
    const r = solveLogic(9, CLASSIC, false);
    expect(r).not.toBeNull();
    expect(r!.hard).toBe(false);
    expect(r!.grid.slice(0, 9)).toEqual([5, 3, 4, 6, 7, 8, 9, 1, 2]);
    expect(countSolutions(9, CLASSIC)).toBe(1);
  });

  it("gets stuck rather than guess, and counts several solutions on an open plot", () => {
    const open = new Array(81).fill(0);
    expect(solveLogic(9, open, true)).toBeNull();
    expect(countSolutions(9, open, 2)).toBe(2);
  });

  it("uses locked candidates and pairs only when allowed", () => {
    // A puzzle known to need more than singles.
    const p = [
      0, 0, 0, 0, 0, 0, 0, 1, 2,
      0, 0, 0, 0, 3, 5, 0, 0, 0,
      0, 0, 0, 6, 0, 0, 0, 7, 0,
      7, 0, 0, 0, 0, 0, 3, 0, 0,
      0, 0, 0, 4, 0, 0, 8, 0, 0,
      1, 0, 0, 0, 0, 0, 0, 0, 0,
      0, 0, 0, 1, 2, 0, 0, 0, 0,
      0, 8, 0, 0, 0, 0, 0, 4, 0,
      0, 5, 0, 0, 0, 0, 6, 0, 0,
    ];
    // Whatever these techniques manage, they must never produce a wrong grid.
    const r = solveLogic(9, p, true);
    if (r) expect(isValidSolution(9, r.grid)).toBe(true);
    // Generated hard plots need the extra techniques at least sometimes.
    let needed = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const { givens } = generate({ rngState: seed }, 9, 2);
      const easy = solveLogic(9, givens, false);
      const hard = solveLogic(9, givens, true);
      expect(hard).not.toBeNull();
      if (!easy) needed++;
    }
    expect(needed).toBeGreaterThan(0);
  });
});

describe("garden generation", () => {
  it("makes full plots without repeats", () => {
    for (const size of SIZES) {
      for (let seed = 1; seed <= 5; seed++) expect(isValidSolution(size, fullGrid({ rngState: seed }, size))).toBe(true);
    }
  });

  it("makes plots with one solution that the tier's techniques solve, near the target size", () => {
    const t0 = performance.now();
    let runs = 0;
    for (const size of SIZES) {
      for (const tier of [0, 1, 2] as const) {
        for (let seed = 1; seed <= 4; seed++) {
          const { givens, solution } = generate({ rngState: seed * 31 + tier }, size, tier);
          runs++;
          expect(isValidSolution(size, solution)).toBe(true);
          expect(givens.every((v, i) => v === 0 || v === solution[i])).toBe(true);
          const r = solveLogic(size, givens, tier === 2);
          expect(r?.grid).toEqual(solution);
          expect(countSolutions(size, givens)).toBe(1);
          const n = givens.filter((v) => v).length;
          expect(n).toBeGreaterThanOrEqual(TARGET_GIVENS[size][tier]);
          // Mirrored: a patch is planted exactly when its opposite is.
          expect(givens.every((v, i) => !v === !givens[givens.length - 1 - i])).toBe(true);
        }
      }
    }
    warnIfSlow(`generating ${runs} plots`, performance.now() - t0, 1500);
  });

  it("thins 9x9 plots well below half full", () => {
    let total = 0;
    for (let seed = 1; seed <= 8; seed++) total += generate({ rngState: seed }, 9, 1).givens.filter((v) => v).length;
    expect(total / 8).toBeLessThan(36);
  });

  it("grows from 4x4 to 6x6 to 9x9 and gets harder with the building's stage", () => {
    const at = (stage: number, solved = 0) => {
      const s = newGarden(1);
      s.stage = stage;
      s.solved = solved;
      return levelFor(s);
    };
    expect(at(1)).toEqual({ size: 4, tier: 0 });
    // Plots finished no longer make it harder: only upgrades do.
    expect(at(1, 30)).toEqual({ size: 4, tier: 0 });
    expect(at(2)).toEqual({ size: 6, tier: 0 });
    expect(at(3)).toEqual({ size: 9, tier: 0 });
    expect(at(4)).toEqual({ size: 9, tier: 1 });
    const s = newGarden(1);
    s.stage = 5;
    const late = Array.from({ length: 40 }, () => levelFor(s).tier);
    expect(late.filter((t) => t === 2).length).toBeGreaterThan(25);
  });

  it("moves old saves to the stage their progress had reached", () => {
    expect(stageReached(STAGE_AT, 0)).toBe(1);
    expect(stageReached(STAGE_AT, 4)).toBe(2);
    expect(stageReached(STAGE_AT, 100)).toBe(5);
  });

  it("pays herbs, more for bigger and harder plots", () => {
    const small = gardenAt(1).puzzle.reward.herbs!;
    const big = gardenAt(5).puzzle.reward.herbs!;
    expect(small).toBeGreaterThan(0);
    expect(big).toBeGreaterThan(small);
  });

  it("is deterministic for a seed", () => {
    expect(newGarden(42).puzzle).toEqual(newGarden(42).puzzle);
  });
});

describe("garden play", () => {
  it("plants, digs up again, and leaves starting plants alone", () => {
    const s = gardenAt(1);
    const i = bare(s);
    const v = s.puzzle.solution[i]!;
    expect(plant(s, i, v)).toBe(true);
    expect(s.cells[i]).toBe(v);
    expect(plant(s, i, v)).toBe(true);
    expect(s.cells[i]).toBe(0);
    const given = s.puzzle.givens.findIndex((x) => x > 0);
    expect(plant(s, given, 1)).toBe(false);
    expect(clearPatch(s, given)).toBe(false);
  });

  it("tidies away seed markers for a herb planted nearby, and undoes it all in one step", () => {
    const s = gardenAt(5);
    const sh = shapeOf(s.puzzle.size);
    const i = bare(s);
    const v = s.puzzle.solution[i]!;
    const peer = sh.peers[i]!.find((j) => s.cells[j] === 0)!;
    const far = s.cells.findIndex((x, j) => x === 0 && j !== i && !sh.peers[i]!.includes(j));
    toggleNote(s, peer, v);
    toggleNote(s, far, v);
    toggleNote(s, i, v);
    expect(s.notes[peer]! & bitOf(v)).toBeTruthy();
    plant(s, i, v);
    expect(s.notes[i]).toBe(0);
    expect(s.notes[peer]! & bitOf(v)).toBe(0);
    expect(s.notes[far]! & bitOf(v)).toBeTruthy();
    expect(undo(s)).not.toBeNull();
    expect(s.cells[i]).toBe(0);
    expect(s.notes[i]! & bitOf(v)).toBeTruthy();
    expect(s.notes[peer]! & bitOf(v)).toBeTruthy();
  });

  it("only marks seeds on bare soil", () => {
    const s = gardenAt(1);
    const i = bare(s);
    plant(s, i, 1);
    expect(toggleNote(s, i, 2)).toBe(false);
    expect(undo(s)).not.toBeNull();
    expect(undo(s)).toBeNull();
  });

  it("is finished only when every patch holds the right herb", () => {
    const s = gardenAt(2);
    expect(isSolved(s)).toBe(false);
    expect(finishPuzzle(s)).toBeNull();
    solveIt(s);
    expect(isSolved(s)).toBe(true);
    const r = finishPuzzle(s);
    expect(r?.herbs).toBeGreaterThan(0);
    expect(s.solved).toBe(1);
    expect(s.puzzle.size).toBe(6);
    expect(isSolved(s)).toBe(false);
  });

  it("counts planted herbs", () => {
    const s = gardenAt(1);
    solveIt(s);
    for (let v = 1; v <= 4; v++) expect(countPlanted(s, v)).toBe(4);
  });
});

describe("garden hint", () => {
  it("points out a wrongly planted herb first", () => {
    const s = gardenAt(5);
    const i = bare(s);
    const wrong = (s.puzzle.solution[i]! % 9) + 1;
    plant(s, i, wrong);
    expect(hint(s)).toEqual({ kind: "mistake", cell: i });
  });

  it("always gives a correct next step, all the way to a finished plot", () => {
    for (const k of [1, 2, 3, 4, 5]) {
      const s = gardenAt(k, 11);
      let steps = 0;
      for (;;) {
        const h = hint(s);
        if (!h) break;
        expect(h.kind).toBe("step");
        if (h.kind !== "step") break;
        expect(h.herb).toBe(s.puzzle.solution[h.cell]);
        expect(s.cells[h.cell]).toBe(0);
        // The reason holds: the herb is the only one left there, or the unit has no other place for it.
        const sh = shapeOf(s.puzzle.size);
        const cand = candidates(sh, s.cells);
        if (!h.deep) {
          if (h.why === "cell") expect(cand[h.cell]).toBe(bitOf(h.herb));
          else expect(sh.units[h.unit]!.filter((j) => cand[j]! & bitOf(h.herb))).toEqual([h.cell]);
        }
        plant(s, h.cell, h.herb);
        steps++;
      }
      expect(isSolved(s)).toBe(true);
      expect(steps).toBeGreaterThan(0);
    }
  });

  it("ignores wrong seed markers", () => {
    const s = gardenAt(1);
    s.notes = s.notes.map(() => 0b1111);
    expect(hint(s)?.kind).toBe("step");
  });
});

describe("garden saves", () => {
  it("round-trips through JSON, mid-plot", () => {
    const s = gardenAt(5);
    const i = bare(s);
    plant(s, i, s.puzzle.solution[i]!);
    toggleNote(s, bare(s), 3);
    s.numbers = true;
    const back = parseGarden(JSON.parse(JSON.stringify(s)), s.stage);
    expect(back).toEqual(s);
  });

  it("rejects junk and repairs damage, keeping progress", () => {
    expect(parseGarden(null)).toBeNull();
    expect(parseGarden({})).toBeNull();
    const s = gardenAt(5);
    s.solved = 6;
    // A broken solution: a fresh plot, same progress, made for the stage given.
    const broken = JSON.parse(JSON.stringify(s));
    broken.puzzle.solution[0] = broken.puzzle.solution[1];
    const fixed = parseGarden(broken, 5)!;
    expect(fixed.solved).toBe(6);
    expect(fixed.puzzle.size).toBe(9);
    expect(isValidSolution(fixed.puzzle.size, fixed.puzzle.solution)).toBe(true);
    // Too few starting plants to work out without guessing.
    const open = JSON.parse(JSON.stringify(s));
    open.puzzle.givens = open.puzzle.givens.map(() => 0);
    expect(parseGarden(open)!.puzzle.givens.some((v: number) => v > 0)).toBe(true);
    // Plantings that overwrite a starting plant are cleared; the plot is kept.
    const over = JSON.parse(JSON.stringify(s));
    const g = s.puzzle.givens.findIndex((v) => v > 0);
    over.cells[g] = 0;
    const kept = parseGarden(over)!;
    expect(kept.puzzle).toEqual(s.puzzle);
    expect(kept.cells).toEqual(s.puzzle.givens);
    // Undo records that touch a starting plant are dropped.
    const hist = JSON.parse(JSON.stringify(s));
    hist.history = [[g, 0, 0]];
    expect(parseGarden(hist)!.history).toEqual([]);
  });
});
