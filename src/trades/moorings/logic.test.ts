// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { payOf } from "../pay";
import {
  BARGE_STAGE, BOAT, EMPTY, MAX_TIER, TIERS, WATER, bargeBoat, bargeFirst, bargePay, bargeWaiting, boatsLeft, fillLine, finishPuzzle, fruitFor,
  hint, isSolved, makeField, moors, newMoorings, paint, parseMoorings, restart, solve, takeBarge, trouble, undo,
  type Mark, type MooringsState,
} from "./logic";

/**
 * A state with a chosen field, drawn as rows of "." (water), "o" (buoy) and
 * "b" (a boat where the answer has one); the counts come from the boats.
 */
function field(rows: string[]): MooringsState {
  const s = newMoorings(1);
  const cols = rows[0]!.length;
  const buoys: number[] = [];
  const boats: number[] = [];
  rows.forEach((row, r) => [...row].forEach((ch, c) => {
    if (ch === "o") buoys.push(r * cols + c);
    if (ch === "b") boats.push(r * cols + c);
  }));
  const rowCounts = rows.map((row) => [...row].filter((ch) => ch === "b").length);
  const colCounts = Array.from({ length: cols }, (_, c) => rows.filter((row) => row[c] === "b").length);
  s.puzzle = { ...s.puzzle, cols, rows: rows.length, buoys, boats, rowCounts, colCounts, reward: { fruit: 20 } };
  delete s.puzzle.barge;
  s.marks = new Array<Mark>(cols * rows.length).fill(EMPTY);
  s.history = [];
  delete s.first;
  return s;
}

/** Moor a field by following hints: put boats where they say, take wrong marks off. */
function playByHints(s: MooringsState): number {
  let steps = 0;
  while (!isSolved(s)) {
    const h = hint(s);
    expect(h).not.toBeNull();
    if (h!.kind === "wrong") paint(s, [h!.cell], EMPTY);
    else paint(s, [h!.cell], BOAT);
    if (++steps > 200) throw new Error("hints went round in circles");
  }
  return steps;
}

const SMALL = [
  "b.b..",
  "o.o.b",
  "....o",
  "ob...",
  "...ob",
];

describe("moorings rules", () => {
  it("moors a field only when every rule holds", () => {
    const s = field(SMALL);
    const p = s.puzzle;
    expect(moors(p, p.boats)).toBe(true);
    // One boat short, or one moved off its buoy.
    expect(moors(p, p.boats.slice(1))).toBe(false);
    expect(moors(p, [...p.boats.slice(1), 6])).toBe(false);
  });

  it("refuses boats that touch, even corner to corner", () => {
    const s = field([
      "ob.",
      "..b",
      "..o",
    ]);
    expect(moors(s.puzzle, s.puzzle.boats)).toBe(false);
    paint(s, s.puzzle.boats, BOAT);
    expect(trouble(s).touching).toEqual([1, 5]);
  });

  it("needs a buoy of its own for every boat", () => {
    // Two boats share the one buoy between them; the other buoy has none beside it.
    const s = field([
      "b.o",
      "o..",
      "b..",
    ]);
    expect(moors(s.puzzle, s.puzzle.boats)).toBe(false);
  });

  it("shows lines with too many boats and boats with no buoy beside them", () => {
    const s = field(SMALL);
    paint(s, [0, 2, 4], BOAT);
    const t = trouble(s);
    expect(t.rowsOver).toEqual([0]);
    expect(t.adrift).toEqual([4]);
  });
});

describe("moorings reasoning", () => {
  it("reads a small field to the end with the simple rules", () => {
    const s = field(SMALL);
    const r = solve(s.puzzle);
    expect(r.done).toBe(true);
    expect(r.tries).toBe(0);
    const boats = r.log.filter((x) => x.mark === BOAT).map((x) => x.cell).sort((a, b) => a - b);
    expect(boats).toEqual(s.puzzle.boats);
  });

  it("never proves anything the answer contradicts", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const s = newMoorings(seed, 1 + (seed % 5));
      const r = solve(s.puzzle, undefined, Infinity, true);
      expect(r.done).toBe(true);
      for (const x of r.log) expect(x.mark === BOAT).toBe(s.puzzle.boats.includes(x.cell));
    }
  });

  it("hints wrong marks first, then boats the field proves, to the end", () => {
    const s = field(SMALL);
    paint(s, [1], BOAT);
    expect(hint(s)).toEqual({ kind: "wrong", cell: 1 });
    paint(s, [1], EMPTY);
    paint(s, [0], WATER);
    expect(hint(s)).toEqual({ kind: "wrong", cell: 0 });
    paint(s, [0], EMPTY);
    const h = hint(s)!;
    expect(h.kind).toBe("boat");
    expect(s.puzzle.boats).toContain(h.cell);
    expect(playByHints(s)).toBe(s.puzzle.boats.length);
    expect(hint(s)).toBeNull();
  });
});

describe("moorings play", () => {
  it("paints boats and water as one move each, and undoes them", () => {
    const s = field(SMALL);
    expect(paint(s, [5, 7], BOAT)).toEqual([]);
    expect(paint(s, [6, 8, 6], WATER)).toEqual([6, 8]);
    expect(paint(s, [0], BOAT)).toEqual([0]);
    expect(boatsLeft(s)).toBe(s.puzzle.buoys.length - 1);
    expect(s.first).toBe(0);
    expect(undo(s)).toBe(true);
    expect(s.marks[0]).toBe(EMPTY);
    expect(s.first).toBeUndefined();
    expect(undo(s)).toBe(true);
    expect(s.marks.every((m) => m === EMPTY)).toBe(true);
    expect(undo(s)).toBe(false);
  });

  it("fills a line with water once its boats are all moored", () => {
    const s = field(SMALL);
    expect(fillLine(s, "row", 0)).toEqual([]);
    paint(s, [0, 2], BOAT);
    expect(fillLine(s, "row", 0)).toEqual([1, 3, 4]);
    // Column 1 still waits for its boat; column 3 needs none.
    expect(fillLine(s, "col", 1)).toEqual([]);
    expect(fillLine(s, "col", 3)).toEqual([8, 13, 18]);
    paint(s, [9, 24], BOAT);
    expect(fillLine(s, "col", 4)).toEqual([19]);
  });

  it("restarts to an empty field, and that can be undone", () => {
    const s = field(SMALL);
    paint(s, [0], BOAT);
    paint(s, [1], WATER);
    expect(restart(s)).toBe(true);
    expect(s.marks.every((m) => m === EMPTY)).toBe(true);
    expect(s.first).toBeUndefined();
    expect(restart(s)).toBe(false);
    undo(s);
    expect(s.marks[0]).toBe(BOAT);
    expect(s.marks[1]).toBe(WATER);
    expect(s.first).toBe(0);
  });

  it("hands in a moored field for its pay and sets out the next", () => {
    const s = newMoorings(7);
    expect(finishPuzzle(s)).toBeNull();
    const reward = s.puzzle.reward;
    paint(s, s.puzzle.boats, BOAT);
    expect(finishPuzzle(s)).toEqual(reward);
    expect(s.solved).toBe(1);
    expect(s.marks.every((m) => m === EMPTY)).toBe(true);
  });
});

describe("moorings difficulty", () => {
  it("deals fields of the tier's size that read to the end within its trying", () => {
    const t0 = performance.now();
    TIERS.forEach((t, tier) => {
      for (let seed = 1; seed <= 6; seed++) {
        const f = makeField({ rngState: seed * 977 + tier }, t);
        expect([f.cols, f.rows, f.boats.length]).toEqual([t.cols, t.rows, t.boats]);
        expect(moors(f, f.boats)).toBe(true);
        const r = solve(f, undefined, Infinity, true);
        expect(r.done).toBe(true);
        expect(r.tries).toBeLessThanOrEqual(t.maxTries);
        expect(r.tries).toBeGreaterThanOrEqual(t.minTries);
      }
    });
    warnIfSlow("dealing 60 mooring fields", performance.now() - t0, 500);
  });

  it("gets harder and pays more with the building's stage", () => {
    expect(newMoorings(3, 1).puzzle.tier).toBe(0);
    expect(newMoorings(3, 5).puzzle.tier).toBe(MAX_TIER);
    expect(fruitFor(MAX_TIER)).toBeGreaterThan(fruitFor(0));
    expect(newMoorings(3, 5).puzzle.reward.fruit).toBeGreaterThanOrEqual(payOf("moorings", fruitFor(MAX_TIER)));
  });

  it("can be moored by following hints at every stage", () => {
    for (let stage = 1; stage <= 5; stage++) {
      const s = newMoorings(100 + stage, stage);
      expect(playByHints(s)).toBe(s.puzzle.buoys.length);
    }
  });
});

describe("the fruit barge", () => {
  const withBarge = (stage = BARGE_STAGE) => {
    for (let seed = 1; ; seed++) {
      const s = newMoorings(seed, stage);
      if (s.puzzle.barge !== undefined) return s;
    }
  };

  it("only comes from its stage on, to a buoy with one boat beside it", () => {
    for (let seed = 1; seed <= 30; seed++) expect(newMoorings(seed, 1).puzzle.barge).toBeUndefined();
    const s = withBarge();
    expect(bargeBoat(s.puzzle)).not.toBeNull();
    expect(s.puzzle.boats).toContain(bargeBoat(s.puzzle));
  });

  it("pays when the barge is the first boat moored, and undo takes the race back", () => {
    const s = withBarge();
    const barge = bargeBoat(s.puzzle)!;
    const other = s.puzzle.boats.find((k) => k !== barge)!;
    expect(bargeWaiting(s)).toBe(true);
    paint(s, [other], BOAT);
    expect(bargeWaiting(s)).toBe(false);
    expect(bargeFirst(s)).toBe(false);
    undo(s);
    expect(bargeWaiting(s)).toBe(true);
    paint(s, [barge], BOAT);
    expect(bargeFirst(s)).toBe(true);
    expect(takeBarge(s)).toBeNull();
    paint(s, s.puzzle.boats, BOAT);
    expect(takeBarge(s)).toEqual(bargePay(s.puzzle.tier));
  });

  it("hints the barge's boat first once it is proved", () => {
    const s = withBarge(3);
    const barge = bargeBoat(s.puzzle)!;
    const h = hint(s)!;
    const r = solve(s.puzzle, undefined, Infinity, true);
    if (r.log.some((x) => x.cell === barge)) expect(h.cell).toBe(barge);
  });
});

describe("moorings saves", () => {
  it("round-trips through JSON", () => {
    const s = newMoorings(42, 3);
    paint(s, [s.puzzle.boats[0]!], BOAT);
    paint(s, [s.marks.findIndex((m, i) => m === EMPTY && !s.puzzle.buoys.includes(i) && !s.puzzle.boats.includes(i))], WATER);
    const back = parseMoorings(JSON.parse(JSON.stringify(s)), 3)!;
    expect(back).toEqual(s);
  });

  it("rejects junk and replaces a broken field, keeping progress", () => {
    expect(parseMoorings(null)).toBeNull();
    expect(parseMoorings({})).toBeNull();
    const s = newMoorings(5);
    const broken = parseMoorings({ ...JSON.parse(JSON.stringify(s)), puzzle: { cols: 3 }, solved: 4 })!;
    expect(broken.solved).toBe(4);
    expect(moors(broken.puzzle, broken.puzzle.boats)).toBe(true);
    // Boats moved off the answer don't moor: a fresh field.
    const raw = JSON.parse(JSON.stringify(s));
    raw.puzzle.boats = raw.puzzle.boats.slice(1);
    expect(parseMoorings(raw)!.puzzle.boats.length).toBe(parseMoorings(raw)!.puzzle.buoys.length);
    // Marks on buoys are dropped.
    const marked = JSON.parse(JSON.stringify(s));
    marked.marks[s.puzzle.buoys[0]!] = BOAT;
    expect(parseMoorings(marked)!.marks.every((m) => m === EMPTY)).toBe(true);
  });
});
