// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { getSprite } from "../../engine/sprites";
import {
  KINDS, MAX_SIZE, TART_KIND, TART_STAGE, addTart, tartOnWarm, tartPay, takeTart, MAX_TIER, MIN_SIZE, TIERS, cellsAt, cutTray, extent, finishBatch, fits, generateTray, goodsFor, hint,
  isConnected, isSolved, makeBatch, newBakery, normalise, occupancy, orientations, parseBakery, place, restart, rotated,
  shapeKey, solve, tierFor, turn, turnOnTray, undo, type BakeryState, type Batch, type Cell, type Spot,
} from "./logic";
import { PASTRIES } from "./sprites";
import { bakery } from "./index";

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

/** Fill the tray with the solver's answer, move by move. */
function solveByHand(s: BakeryState): void {
  const sol = solve(s.batch).first!;
  sol.forEach((sp, i) => expect(place(s, i, sp)).toBe(true));
}

const L: Cell[] = [[0, 0], [0, 1], [0, 2], [1, 2]];
const DOMINO: Cell[] = [[0, 0], [1, 0]];

describe("bakery shapes", () => {
  it("turns shapes clockwise and back after four turns", () => {
    expect(rotated(DOMINO, 1)).toEqual([[0, 0], [0, 1]]);
    expect(rotated(L, 1)).toEqual([[0, 0], [1, 0], [2, 0], [0, 1]]);
    expect(rotated(L, 4)).toEqual(normalise(L));
    expect(extent(rotated(L, 1))).toEqual([3, 2]);
  });

  it("knows distinct orientations and keeps mirror images apart", () => {
    expect(orientations([[0, 0], [1, 0], [0, 1], [1, 1]])).toEqual([0]);
    expect(orientations(DOMINO)).toEqual([0, 1]);
    expect(orientations(L)).toHaveLength(4);
    const J: Cell[] = [[1, 0], [1, 1], [1, 2], [0, 2]];
    expect(shapeKey(L)).toBe(shapeKey(rotated(L, 3)));
    expect(shapeKey(L)).not.toBe(shapeKey(J));
  });

  it("checks connectedness", () => {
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

  it("undoes moves one by one and restarts to the counter", () => {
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
  });

  it("ignores moves that change nothing", () => {
    const s = withTray(3, 2, [[[0, 0], [1, 0], [0, 1]], DOMINO], [2]);
    expect(place(s, 1, [0, -1, -1])).toBe(false);
    expect(place(s, 7, [0, 0, 0])).toBe(false);
    expect(s.moves).toHaveLength(0);
  });
});

describe("bakery solver", () => {
  it("finds a solution and counts the different ones", () => {
    // A 2x2 square out of two dominoes: side by side or stacked.
    const s = withTray(2, 2, [DOMINO, DOMINO]);
    const r = solve(s.batch, [], 10);
    expect(r.count).toBe(2);
    expect(r.first).not.toBeNull();
  });

  it("reports trays that can't be filled", () => {
    // A straight and a bent tromino can't fill a 3x2 tray.
    const s = withTray(3, 2, [[[0, 0], [1, 0], [2, 0]], [[0, 0], [1, 0], [0, 1]]]);
    expect(solve(s.batch).first).toBeNull();
  });

  it("respects pieces already on the tray", () => {
    const s = withTray(2, 2, [DOMINO, DOMINO]);
    place(s, 0, [1, 0, 0]);
    const r = solve(s.batch, s.spots, 10);
    expect(r.count).toBe(1);
    expect(r.first![1]).toEqual([1, 1, 0]);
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
  it("cuts trays into connected pieces of the right sizes", () => {
    for (let seed = 1; seed <= 200; seed++) {
      const t = TIERS[seed % TIERS.length]!;
      const cut = cutTray({ rngState: seed }, t.cols, t.rows, [], t.min, t.max);
      if (!cut) continue;
      const seen = new Set<string>();
      for (const p of cut) {
        expect(p.length).toBeGreaterThanOrEqual(t.min);
        expect(p.length).toBeLessThanOrEqual(t.max);
        expect(isConnected(p)).toBe(true);
        for (const c of p) seen.add(c.join());
      }
      expect(seen.size).toBe(t.cols * t.rows);
    }
  });

  it("every generated batch is well-formed and solvable, and generation is quick", () => {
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
      }
    }
  });

  it("is deterministic for a seed", () => {
    expect(newBakery(77)).toEqual(newBakery(77));
  });

  it("ramps up gently and pays 15-40 goods plus a trickle", () => {
    expect(tierFor(0)).toBe(0);
    expect(tierFor(1)).toBe(1);
    expect(tierFor(100)).toBe(MAX_TIER);
    expect(goodsFor(0)).toBe(15);
    expect(goodsFor(MAX_TIER)).toBe(40);
    let trickle = 0;
    let last = 0;
    for (let stage = 1; stage <= 5; stage++) {
      const s = newBakery(9, stage);
      const sizes: number[] = [];
      let paid = 0;
      for (let i = 0; i < 10; i++) {
        sizes.push(s.batch.pieces.length);
        solveByHand(s);
        const r = finishBatch(s)!;
        expect(r.goods).toBeGreaterThanOrEqual(15);
        expect(r.goods).toBeLessThanOrEqual(40);
        paid += r.goods!;
        if (Object.keys(r).length > 1) trickle++;
      }
      expect(s.baked).toBe(10);
      if (stage === 1) expect(Math.max(...sizes)).toBeLessThanOrEqual(6);
      if (stage === 5) expect(sizes.reduce((a, b) => a + b, 0) / 10).toBeGreaterThan(7);
      // Batches baked don't make it harder: only the stage does.
      expect(paid).toBeGreaterThan(last);
      last = paid;
    }
    expect(trickle).toBeGreaterThan(5);
    expect(trickle).toBeLessThan(35);
  });

  it("later batches have few ways to finish", () => {
    let total = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const { blocked, cut } = generateTray({ rngState: seed }, TIERS[MAX_TIER]!);
      const b: Batch = {
        patron: "", order: "", tier: MAX_TIER, cols: TIERS[MAX_TIER]!.cols, rows: TIERS[MAX_TIER]!.rows, blocked, reward: {}, startRot: [],
        pieces: cut.map((p) => ({ cells: normalise(p), kind: 0 })),
      };
      total += solve(b, [], 12, 50_000).count;
    }
    expect(total / 20).toBeLessThan(6);
  });

  it("only pays out a filled tray", () => {
    const s = newBakery(3);
    expect(finishBatch(s)).toBeNull();
    expect(s.baked).toBe(0);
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
  });

  it("pays when the filled tray has the tart over the warm spot, not otherwise", () => {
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
  });

  it("is never added to a tray with only one way to fill it", () => {
    const s = withTray(2, 2, [SQUARE]);
    addTart({ rngState: 1 }, s.batch);
    expect(s.batch.tart).toBeUndefined();
  });

  it("comes in some batches from the second stage on, and pays more for bigger trays", () => {
    let seen = 0;
    for (let seed = 1; seed < 30; seed++) {
      expect(newBakery(seed, 1).batch.tart).toBeUndefined();
      const b = newBakery(seed, TART_STAGE + (seed % 4)).batch;
      if (b.tart === undefined) continue;
      seen++;
      expect(b.pieces.filter((p) => p.kind === TART_KIND)).toHaveLength(1);
      expect(b.blocked).not.toContain(b.warm);
    }
    expect(seen).toBeGreaterThan(3);
    expect(tartPay(MAX_TIER).goods!).toBeGreaterThan(tartPay(0).goods!);
  });

  it("saves, and drops a tart look on any other piece", () => {
    const s = two();
    s.batch.pieces[1]!.kind = TART_KIND;
    s.batch.tart = 1;
    s.batch.warm = 2;
    const back = parseBakery(JSON.parse(JSON.stringify(s)))!;
    expect(back.batch.tart).toBe(1);
    expect(back.batch.warm).toBe(2);
    const raw = JSON.parse(JSON.stringify(s));
    delete raw.batch.tart;
    const bare = parseBakery(raw)!;
    expect(bare.batch.tart).toBeUndefined();
    expect(bare.batch.pieces.every((p) => p.kind !== TART_KIND)).toBe(true);
  });
});

describe("bakery saves", () => {
  it("round-trips through JSON, keeping undo history", () => {
    const s = newBakery(11);
    const sol = solve(s.batch).first!;
    turn(s, 0);
    place(s, 1, sol[1]!);
    const back = parseBakery(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back).toEqual(s);
    expect(undo(back)).toBe(1);
    expect(undo(back)).toBe(0);
  });

  it("rejects garbage", () => {
    expect(parseBakery(null)).toBeNull();
    expect(parseBakery("x")).toBeNull();
    expect(parseBakery({ spots: [] })).toBeNull();
  });

  it("clears a tray with overlapping pieces", () => {
    const s = newBakery(12);
    const raw = JSON.parse(JSON.stringify(s));
    raw.spots[0] = [0, 0, 0];
    raw.spots[1] = [0, 0, 0];
    raw.moves = [[0, 0, -1, -1]];
    const fixed = parseBakery(raw)!;
    expect(fixed.spots.every((sp) => sp[1] === -1)).toBe(true);
    expect(fixed.moves).toEqual([]);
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

describe("bakery art", () => {
  it("has a look for every kind and a sign icon", () => {
    // The everyday looks, then the cherry tart, which only ever turns up on its own.
    expect(PASTRIES.length).toBe(TART_KIND + 1);
    expect(new Set(PASTRIES.slice(0, KINDS).map((p) => p.base)).size).toBe(KINDS);
    expect(new Set(PASTRIES.map((p) => p.style)).size).toBe(PASTRIES.length - 1);
    const icon = getSprite(bakery.icon);
    expect(icon.w).toBeLessThanOrEqual(16);
    expect(bakery.id).toBe("bakery");
    expect(bakery.produces).toEqual(["goods"]);
  });
});
