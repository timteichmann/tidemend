// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import {  } from "../../engine/sprites";
import {
  KINDS, MAX_SIZE, TART_KIND, addTart, tartOnWarm, tartPay, takeTart, MAX_TIER, MIN_SIZE, TIERS, cellsAt, extent, finishBatch, fits, generateTray, hint, isConnected, isSolved,
  makeBatch, newBakery, normalise, occupancy, orientations, parseBakery, place, restart, rotated, shapeKey, solve, turn, turnOnTray, undo, type BakeryState, type Cell, type Spot,
} from "./logic";
import {  } from "./sprites";
import {  } from "./index";

/** A state with a hand-made tray. */
function withTray(cols: number, rows: number, shapes: Cell[][], blocked: number[] = []): BakeryState {
  const s = newBakery(1);
  s.batch = {
    ...s.batch, cols, rows, blocked, pieces: shapes.map((c, i) => ({ cells: normalise(c), kind: i % KINDS })),
    startRot: shapes.map(() => 0),
  };
  restart(s);
  return s;
}

const L: Cell[] = [[0, 0], [0, 1], [0, 2], [1, 2]];
const DOMINO: Cell[] = [[0, 0], [1, 0]];

describe("bakery shapes", () => {
  it("turns shapes, knows their distinct orientations, keeps mirror images apart and checks connectedness", () => {
    expect(rotated(DOMINO, 1)).toEqual([[0, 0], [0, 1]]);
    expect(rotated(L, 1)).toEqual([[0, 0], [1, 0], [2, 0], [0, 1]]);
    expect(rotated(L, 4)).toEqual(normalise(L));
    expect(extent(rotated(L, 1))).toEqual([3, 2]);
    expect(orientations([[0, 0], [1, 0], [0, 1], [1, 1]])).toEqual([0]);
    expect(orientations(DOMINO)).toEqual([0, 1]);
    expect(orientations(L)).toHaveLength(4);
    const J: Cell[] = [[1, 0], [1, 1], [1, 2], [0, 2]];
    expect(shapeKey(L)).toBe(shapeKey(rotated(L, 3)));
    expect(shapeKey(L)).not.toBe(shapeKey(J));
    expect(isConnected(L)).toBe(true);
    expect(isConnected([[0, 0], [1, 1]])).toBe(false);
  });
});

describe("bakery placing", () => {
  it("places pieces where they fit and refuses overlaps, burnt cells and edges", () => {
    // 3x2 tray, top-right burnt: an L-tromino and a domino.
    const s = withTray(3, 2, [[[0, 0], [1, 0], [0, 1]], DOMINO], [2]);
    expect(place(s, 1, [0, 2, 0])).toBe(false); // on the burnt cell
    expect(place(s, 1, [0, 2, 1])).toBe(false); // over the edge
    expect(place(s, 1, [0, 0, 1])).toBe(true);
    expect(place(s, 0, [0, 0, 0])).toBe(false); // overlaps the domino
    expect(fits(s.batch, s.spots, 0, [2, 0, 0])).toBe(false);
    expect(place(s, 1, [0, 1, 1])).toBe(true);
    expect(place(s, 0, [0, 0, 0])).toBe(true);
    expect(isSolved(s)).toBe(true);
    expect(occupancy(s.batch, s.spots)).toEqual([0, 0, -2, 0, 1, 1]);
  });

  it("turns pieces on the counter and on the tray, about the tapped cell", () => {
    const s = withTray(4, 4, [L, [[0, 0], [1, 0], [2, 0], [3, 0]], [[0, 0], [1, 0], [2, 0], [3, 0]], [[0, 0], [1, 0], [2, 0], [3, 0]]]);
    expect(turn(s, 1)).toBe(true);
    expect(s.spots[1]).toEqual([1, -1, -1]);
    expect(place(s, 1, [1, 1, 0])).toBe(true);
    expect(turn(s, 1)).toBe(false); // on the tray: use turnOnTray
    // Vertical bar in column 1; tap its third cell: it turns into a row through that cell.
    expect(turnOnTray(s, 1, [1, 2])).toEqual([2, 0, 2]);
    expect(cellsAt(s.batch.pieces[1]!, s.spots[1]!)).toEqual([[0, 2], [1, 2], [2, 2], [3, 2]]);
  });

  it("falls back to the corner, and stays put when a turn doesn't fit", () => {
    const s = withTray(2, 4, [L, [[1, 0], [1, 1], [1, 2], [0, 2]], ...[]] as Cell[][]);
    // Vertical L in the left column fills (0,0),(0,1),(0,2),(1,2); the tray is only 2 wide.
    expect(place(s, 0, [0, 0, 0])).toBe(true);
    expect(turnOnTray(s, 0, [0, 0])).toBeNull();
    expect(s.spots[0]).toEqual([0, 0, 0]);
    expect(s.moves).toHaveLength(1);
  });

  it("undoes moves one by one, restarts to the counter and ignores moves that change nothing", () => {
    const s = withTray(3, 2, [[[0, 0], [1, 0], [0, 1]], DOMINO], [2]);
    s.batch.startRot = [1, 0];
    restart(s);
    expect(turn(s, 0)).toBe(true);
    expect(place(s, 1, [0, 1, 1])).toBe(true);
    expect(place(s, 1, [0, -1, -1])).toBe(true);
    expect(undo(s)).toBe(1);
    expect(s.spots[1]).toEqual([0, 1, 1]);
    expect(undo(s)).toBe(1);
    expect(undo(s)).toBe(0);
    expect(s.spots).toEqual([[1, -1, -1], [0, -1, -1]]);
    expect(undo(s)).toBeNull();
    place(s, 1, [0, 1, 1]);
    restart(s);
    expect(s.spots).toEqual([[1, -1, -1], [0, -1, -1]]);
    expect(s.moves).toEqual([]);
    // Moves that change nothing aren't recorded.
    expect(place(s, 1, [0, -1, -1])).toBe(false);
    expect(place(s, 7, [0, 0, 0])).toBe(false);
    expect(s.moves).toHaveLength(0);
  });

});

describe("bakery solver", () => {
  it("finds and counts solutions, respects pieces on the tray, and reports trays that can't be filled", () => {
    // A 2x2 square out of two dominoes: side by side or stacked.
    const s = withTray(2, 2, [DOMINO, DOMINO]);
    const r = solve(s.batch, [], 10);
    expect(r.count).toBe(2);
    expect(r.first).not.toBeNull();
    // With a piece already on the tray, only one way is left.
    place(s, 0, [1, 0, 0]);
    const p = solve(s.batch, s.spots, 10);
    expect(p.count).toBe(1);
    expect(p.first![1]).toEqual([1, 1, 0]);
    // A straight and a bent tromino can't fill a 3x2 tray.
    const t = withTray(3, 2, [[[0, 0], [1, 0], [2, 0]], [[0, 0], [1, 0], [0, 1]]]);
    expect(solve(t.batch).first).toBeNull();
  });

  it("hints the next piece, and which piece to lift when stuck", () => {
    const s = newBakery(5);
    for (let k = 0; k < 20 && !isSolved(s); k++) {
      const h = hint(s)!;
      expect(h.kind).toBe("place");
      if (h.kind === "place") expect(place(s, h.piece, h.spot)).toBe(true);
    }
    expect(isSolved(s)).toBe(true);
    expect(hint(s)).toBeNull();

    // 4x1 bar: an L can't help; a domino in the middle blocks everything.
    const t = withTray(4, 2, [DOMINO, DOMINO, DOMINO, DOMINO]);
    place(t, 0, [0, 1, 0]);
    place(t, 1, [1, 0, 0]);
    // Now (0,0) can only be reached by a vertical domino: still fine.
    expect(hint(t)!.kind).toBe("place");
    // Two bent trominoes; the first set so it leaves three loose cells.
    const u = withTray(3, 2, [[[0, 0], [1, 0], [0, 1]], [[0, 0], [1, 0], [0, 1]]]);
    expect(place(u, 0, [1, 0, 0])).toBe(true);
    expect(occupancy(u.batch, u.spots)).toEqual([0, 0, -1, -1, 0, -1]);
    const h = hint(u)!;
    expect(h).toEqual({ kind: "lift", pieces: [0] });
  });
});

describe("bakery batches", () => {
  it("every generated tray is cut into connected pieces that cover it, and generation is quick", () => {
    let worst = 0;
    for (let tier = 0; tier <= MAX_TIER; tier++) {
      const t = TIERS[tier]!;
      for (let seed = 1; seed <= 60; seed++) {
        const t0 = performance.now();
        const { blocked, cut } = generateTray({ rngState: seed * 7919 + tier }, t);
        worst = Math.max(worst, performance.now() - t0);
        expect(blocked).toHaveLength(t.blocked);
        const cells = new Set<string>();
        for (const p of cut) {
          expect(p.length).toBeGreaterThanOrEqual(MIN_SIZE);
          expect(p.length).toBeLessThanOrEqual(MAX_SIZE);
          expect(isConnected(p)).toBe(true);
          for (const c of p) cells.add(c.join());
        }
        expect(cells.size).toBe(t.cols * t.rows - t.blocked);
        for (const i of blocked) expect(cells.has(`${i % t.cols},${Math.floor(i / t.cols)}`)).toBe(false);
      }
    }
    // Generous for slow CI machines; typical batches take a few milliseconds.
    warnIfSlow("slowest batch", worst, 400);
  });

  it("whole batches can be finished from their counter by the solver", () => {
    for (let seed = 1; seed <= 40; seed++) {
      for (const stage of [1, 2, 3, 4, 5]) {
        const s = newBakery(seed);
        s.stage = stage;
        makeBatch(s);
        expect(s.spots.every((sp) => sp[1] === -1)).toBe(true);
        const r = solve(s.batch);
        expect(r.first).not.toBeNull();
        expect(r.gaveUp).toBe(false);
        // A cherry tart, if any, is one piece, and its warm spot isn't burnt.
        if (s.batch.tart !== undefined) {
          expect(s.batch.pieces.filter((p) => p.kind === TART_KIND)).toHaveLength(1);
          expect(s.batch.blocked).not.toContain(s.batch.warm);
        }
      }
    }
  });

});

describe("bakery cherry tart", () => {
  const SQUARE: Cell[] = [[0, 0], [1, 0], [0, 1], [1, 1]];
  /** A 3 x 2 tray with a square and a domino: the square goes left or right. */
  const two = () => withTray(3, 2, [SQUARE, DOMINO]);

  it("goes on a piece and a warm spot that some fillings cover and some don't", () => {
    const s = two();
    addTart({ rngState: 4 }, s.batch);
    const b = s.batch;
    expect(b.tart).toBeDefined();
    expect(b.pieces[b.tart!]!.kind).toBe(TART_KIND);
    let on = 0;
    let off = 0;
    solve(b, [], 10, 10_000, (spots) => (tartOnWarm(b, spots) ? on++ : off++));
    expect(on).toBeGreaterThan(0);
    expect(off).toBeGreaterThan(0);
    // Never on a tray with only one way to fill it.
    const one = withTray(2, 2, [SQUARE]);
    addTart({ rngState: 1 }, one.batch);
    expect(one.batch.tart).toBeUndefined();
  });

  it("pays when the filled tray has the tart over the warm spot, not otherwise, and only a filled tray pays", () => {
    const s = two();
    s.batch.pieces[1]!.kind = TART_KIND;
    s.batch.tart = 1;
    s.batch.warm = 2; // top right
    expect(takeTart(s)).toBeNull();
    expect(place(s, 0, [0, 0, 0])).toBe(true);
    expect(place(s, 1, [1, 2, 0])).toBe(true);
    expect(isSolved(s)).toBe(true);
    expect(takeTart(s)).toEqual(tartPay(s.batch.tier));
    // The other way round: filled, but the tart is cold.
    const t = two();
    t.batch.pieces[1]!.kind = TART_KIND;
    t.batch.tart = 1;
    t.batch.warm = 2;
    expect(place(t, 1, [1, 0, 0])).toBe(true);
    expect(place(t, 0, [0, 1, 0])).toBe(true);
    expect(isSolved(t)).toBe(true);
    expect(takeTart(t)).toBeNull();
    expect(finishBatch(withTray(3, 2, [SQUARE, DOMINO]))).toBeNull();
  });

});

describe("bakery saves", () => {
  it("round-trips through JSON, keeping undo history and the tart", () => {
    const s = newBakery(11);
    const sol = solve(s.batch).first!;
    turn(s, 0);
    place(s, 1, sol[1]!);
    const back = parseBakery(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back).toEqual(s);
    expect(undo(back)).toBe(1);
    expect(undo(back)).toBe(0);
    const t = withTray(3, 2, [[[0, 0], [1, 0], [0, 1], [1, 1]], DOMINO]);
    t.batch.pieces[1]!.kind = TART_KIND;
    t.batch.tart = 1;
    t.batch.warm = 2;
    expect(parseBakery(JSON.parse(JSON.stringify(t)))).toEqual(t);
  });

  it("rejects garbage, clears overlapping pieces and drops a tart look on any other piece", () => {
    expect(parseBakery(null)).toBeNull();
    expect(parseBakery("x")).toBeNull();
    expect(parseBakery({ spots: [] })).toBeNull();
    const s = newBakery(12);
    const raw = JSON.parse(JSON.stringify(s));
    raw.spots[0] = [0, 0, 0];
    raw.spots[1] = [0, 0, 0];
    raw.moves = [[0, 0, -1, -1]];
    const fixed = parseBakery(raw)!;
    expect(fixed.spots.every((sp) => sp[1] === -1)).toBe(true);
    expect(fixed.moves).toEqual([]);
    const tart = newBakery(12);
    const rt = JSON.parse(JSON.stringify(tart));
    rt.batch.pieces[0].kind = TART_KIND;
    delete rt.batch.tart;
    expect(parseBakery(rt)!.batch.pieces.every((p) => p.kind !== TART_KIND)).toBe(true);
  });

  it("sets out a fresh batch when the tray can't be filled, keeping progress", () => {
    const s = newBakery(13);
    s.baked = 9;
    const raw = JSON.parse(JSON.stringify(s));
    raw.batch.pieces[0].cells = [[0, 0], [2, 0]];
    const fixed = parseBakery(raw)!;
    expect(fixed.baked).toBe(9);
    expect(solve(fixed.batch).first).not.toBeNull();
    const raw2 = JSON.parse(JSON.stringify(s));
    raw2.batch.cols = 99;
    expect(parseBakery(raw2)!.batch.cols).toBeLessThanOrEqual(7);
    // Right cell count, but the shapes can't fill it.
    const raw3 = JSON.parse(JSON.stringify(withTray(3, 2, [[[0, 0], [1, 0], [2, 0]], [[0, 0], [1, 0], [0, 1]]])));
    expect(solve(parseBakery(raw3)!.batch).first).not.toBeNull();
  });

  it("drops a history that does not step back legally", () => {
    const s = newBakery(14);
    const sol = solve(s.batch).first!;
    place(s, 0, sol[0]!);
    const raw = JSON.parse(JSON.stringify(s));
    // Claims piece 1 used to sit exactly where piece 0 is now: an overlap one step back.
    raw.moves = [[1, ...sol[0]!] as unknown as Spot, ...raw.moves];
    raw.moves = [[0, 0, -1, -1], [1, sol[0]![0], sol[0]![1], sol[0]![2]]];
    const fixed = parseBakery(raw)!;
    expect(fixed.spots).toEqual(s.spots);
    expect(fixed.moves).toEqual([]);
  });
});
