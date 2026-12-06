// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { REWARD_SCALE } from "../../core/resources";
import { warnIfSlow } from "../../slow";
import {
  MAX_TIER, PEARL_STAGE, TIERS, around, pearlPay, pearlWaiting, takePearl, clamsLeft, counts, deduce, dig, digAround, finishPuzzle, fishFor, hint, isSolved, makeFlat,
  newClams, open, parseClams, payFor, solvable, toggleMark, type ClamState,
} from "./logic";
import { clams } from "./index";

/** A state with a chosen flat, drawn as rows of "." (sand) and "c" (clam); "s" is the dry start. */
function flat(rows: string[]): ClamState {
  const s = newClams(1);
  const cols = rows[0]!.length;
  const cl: number[] = [];
  let start = 0;
  rows.forEach((row, r) => [...row].forEach((ch, c) => {
    if (ch === "c") cl.push(r * cols + c);
    if (ch === "s") start = r * cols + c;
  }));
  s.puzzle = { ...s.puzzle, cols, rows: rows.length, clams: cl, start, reward: { fish: 20 } };
  delete s.puzzle.pearl;
  s.dug = new Array<number>(cols * rows.length).fill(0);
  open(s.puzzle, s.dug, start);
  s.marks = [];
  s.escaped = [];
  return s;
}

/** Play a flat to the end by following hints, marking and digging as they say. */
function playByHints(s: ClamState): number {
  let steps = 0;
  while (!isSolved(s)) {
    const h = hint(s)!;
    expect(h).not.toBeNull();
    if (h.kind === "clam" || h.kind === "wrong") toggleMark(s, h.cell);
    else expect(dig(s, h.cell).kind).toBe("opened");
    if (++steps > 1000) throw new Error("hints went round in circles");
  }
  return steps;
}

describe("clam flats grid", () => {
  it("finds neighbours inside the flat", () => {
    expect(around(3, 3, 4).sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 5, 6, 7, 8]);
    expect(around(3, 3, 0).sort((a, b) => a - b)).toEqual([1, 3, 4]);
    expect(around(3, 3, 8).sort((a, b) => a - b)).toEqual([4, 5, 7]);
  });

  it("counts clams around each square", () => {
    const p = { cols: 3, rows: 2, clams: [0, 5] };
    expect(counts(p)).toEqual([0, 2, 1, 1, 2, 0]);
  });

  it("opens the neighbours of squares with no clams around", () => {
    const s = flat([
      "s....",
      ".....",
      "....c",
    ]);
    // The spread reaches every square but the clam's.
    expect(s.dug.reduce((a, b) => a + b, 0)).toBe(14);
    expect(isSolved(s)).toBe(true);
  });
});

describe("clam flats play", () => {
  it("lets a dug clam get away instead of ending the order", () => {
    const s = flat([
      "s..",
      "...",
      "..c",
      "..c",
    ]);
    expect(dig(s, 11).kind).toBe("escaped");
    expect(s.escaped).toEqual([11]);
    expect(dig(s, 11).kind).toBe("none");
    expect(clamsLeft(s)).toBe(1);
  });

  it("marks and unmarks covered squares only", () => {
    const s = flat([
      "s..",
      "...",
      "..c",
    ]);
    expect(toggleMark(s, 0)).toBe(false);
    expect(toggleMark(s, 8)).toBe(true);
    expect(s.marks).toEqual([8]);
    expect(dig(s, 8).kind).toBe("none");
    expect(toggleMark(s, 8)).toBe(true);
    expect(s.marks).toEqual([]);
  });

  it("digs around a number whose clams are all marked", () => {
    const s = flat([
      "s...",
      "....",
      "..c.",
      "....",
    ]);
    // The 1 above the clam has two covered neighbours: the clam and the square right of it.
    expect(s.dug[6]).toBe(1);
    expect(s.dug[11]).toBe(0);
    expect(digAround(s, 6)).toEqual([]);
    toggleMark(s, 10);
    expect(digAround(s, 6)).toEqual([{ kind: "opened", cells: [11] }]);
    expect(s.dug[10]).toBe(0);
  });

  it("pays a tenth less for every clam that got away, down to half", () => {
    const p = { reward: { fish: 40, herbs: 5 } };
    expect(payFor(p, 0)).toEqual({ fish: 40, herbs: 5 });
    expect(payFor(p, 1)).toEqual({ fish: 35, herbs: 5 });
    expect(payFor(p, 3)).toEqual({ fish: 25, herbs: 5 });
    expect(payFor({ reward: { fish: 15 } }, 1)).toEqual({ fish: 10 });
    expect(payFor(p, 9)).toEqual({ fish: 20, herbs: 5 });
    expect(payFor({ reward: { fish: 5 } }, 9).fish).toBe(REWARD_SCALE);
  });

  it("hands in a finished order and sets out the next", () => {
    const s = newClams(3);
    expect(finishPuzzle(s)).toBeNull();
    playByHints(s);
    const r = finishPuzzle(s)!;
    expect(r.fish).toBe(fishFor(0));
    expect(s.solved).toBe(1);
    expect(isSolved(s)).toBe(false);
  });
});

describe("clam flats reasoning", () => {
  it("reads a single number", () => {
    // The 1 next to the only covered square can only mean that square.
    const s = flat(["s.c"]);
    const d = deduce(s.puzzle, s.dug, new Set());
    expect([...d.clams]).toEqual([2]);
  });

  it("reads a pair of overlapping numbers", () => {
    // Known pattern on an edge: 1-2-1 under three covered squares puts clams under the 1s.
    const p = { cols: 3, rows: 2, clams: [0, 2] };
    const dug = [0, 0, 0, 1, 1, 1];
    const d = deduce(p, dug, new Set());
    expect([...d.clams].sort()).toEqual([0, 2]);
    expect([...d.safe]).toEqual([1]);
  });

  it("uses the count of clams left", () => {
    // Two covered squares that no number tells apart, but the flat has no clams left.
    const p = { cols: 5, rows: 1, clams: [0] };
    const dug = [0, 1, 0, 0, 0];
    const d = deduce(p, dug, new Set([0]));
    expect([...d.safe].sort()).toEqual([2, 3, 4]);
  });

  it("tells a wrong mark before anything else", () => {
    const s = flat([
      "s...",
      "....",
      "...c",
    ]);
    // Only the dry square open.
    s.dug.fill(0);
    s.dug[0] = 1;
    const empty = 5;
    toggleMark(s, empty);
    expect(hint(s)).toEqual({ kind: "wrong", cell: empty });
  });
});

describe("clam flats generation", () => {
  it("makes every tier readable without a guess, and hints play it out", () => {
    const t0 = performance.now();
    for (let tier = 0; tier <= MAX_TIER; tier++) {
      for (let seed = 1; seed <= 8; seed++) {
        const t = TIERS[tier]!;
        const rng = { rngState: seed * 7919 + tier };
        const { clams: cl, start } = makeFlat(rng, t);
        expect(cl.length).toBe(t.clams);
        const p = { cols: t.cols, rows: t.rows, clams: cl };
        expect(around(t.cols, t.rows, start).some((j) => cl.includes(j))).toBe(false);
        const dug = new Array<number>(t.cols * t.rows).fill(0);
        open(p, dug, start);
        expect(solvable(p, dug)).toBe(true);
      }
    }
    warnIfSlow("clam flats: 80 flats", performance.now() - t0, 1500);
  });

  it("plays whole orders at every stage by hints alone", () => {
    for (let stage = 1; stage <= 5; stage++) {
      const s = newClams(stage * 101, stage);
      for (let k = 0; k < 3; k++) {
        playByHints(s);
        expect(s.escaped).toEqual([]);
        finishPuzzle(s);
      }
    }
  });

  it("grows harder with the building's stage", () => {
    const size = (stage: number) => {
      const s = newClams(5, stage);
      return s.puzzle.clams.length;
    };
    expect(size(1)).toBeLessThan(size(3));
    expect(size(3)).toBeLessThan(size(5));
  });

  it("pays more for harder flats", () => {
    expect(fishFor(0)).toBe(15);
    expect(fishFor(MAX_TIER)).toBe(40);
  });
});

describe("clam flats pearl", () => {
  const rows = ["s....", ".....", "...c.", "....."];

  it("is found on a finished flat where no clam got away, once", () => {
    const s = flat(rows);
    s.puzzle.pearl = s.puzzle.clams[0];
    expect(pearlWaiting(s)).toBe(true);
    expect(takePearl(s)).toBeNull();
    playByHints(s);
    expect(takePearl(s)).toEqual(pearlPay(s.puzzle.tier));
    expect(s.pearls).toBe(1);
    expect(takePearl(s)).toBeNull();
    expect(finishPuzzle(s)).not.toBeNull();
  });

  it("is lost once a clam gets away", () => {
    const s = flat(rows);
    s.puzzle.pearl = s.puzzle.clams[0];
    expect(dig(s, s.puzzle.clams[0]!).kind).toBe("escaped");
    expect(pearlWaiting(s)).toBe(false);
    playByHints(s);
    expect(takePearl(s)).toBeNull();
    expect(s.pearls).toBeUndefined();
  });

  it("is in some flats from the second stage on, in one of their clams, and pays more later", () => {
    let seen = 0;
    for (let seed = 1; seed < 30; seed++) {
      expect(newClams(seed, 1).puzzle.pearl).toBeUndefined();
      const s = newClams(seed, PEARL_STAGE + (seed % 4));
      if (s.puzzle.pearl === undefined) continue;
      seen++;
      expect(s.puzzle.clams).toContain(s.puzzle.pearl);
    }
    expect(seen).toBeGreaterThan(5);
    expect(pearlPay(MAX_TIER).fish!).toBeGreaterThan(pearlPay(2).fish!);
  });

  it("saves, and drops a pearl that is not in a clam", () => {
    const s = flat(rows);
    s.puzzle.pearl = s.puzzle.clams[0];
    s.pearls = 2;
    const back = parseClams(JSON.parse(JSON.stringify(s)))!;
    expect(back.puzzle.pearl).toBe(s.puzzle.clams[0]);
    expect(back.pearls).toBe(2);
    const raw = JSON.parse(JSON.stringify(s));
    raw.puzzle.pearl = 0;
    expect(parseClams(raw)!.puzzle.pearl).toBeUndefined();
  });
});

describe("clam flats saves", () => {
  it("round-trips through JSON", () => {
    const s = newClams(9, 3);
    toggleMark(s, s.dug.findIndex((v) => !v));
    const back = parseClams(JSON.parse(JSON.stringify(s)), 3)!;
    expect(back).toEqual(s);
  });

  it("replaces a broken flat but keeps progress", () => {
    const back = parseClams({ rngState: 5, solved: 4, puzzle: { cols: 99 } })!;
    expect(back.solved).toBe(4);
    expect(back.puzzle.clams.length).toBeGreaterThan(0);
    expect(parseClams(null)).toBeNull();
    expect(parseClams({ solved: 2 })).toBeNull();
  });

  it("drops digging that would uncover a clam", () => {
    const s = newClams(11);
    const raw = JSON.parse(JSON.stringify(s));
    raw.dug[s.puzzle.clams[0]!] = 1;
    const back = parseClams(raw)!;
    expect(back.dug[s.puzzle.clams[0]!]).toBe(0);
    expect(back.dug[s.puzzle.start]).toBe(1);
  });

  it("is registered as a trade paying fish", () => {
    expect(clams.produces).toEqual(["fish"]);
  });
});
