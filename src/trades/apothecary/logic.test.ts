// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { getSprite } from "../../engine/sprites";
import {
  CAPACITY, EMPTY_BOTTLES, MOON_STAGE, canEmpty, moonPay, moonWaiting, MAX_COLORS, MIN_COLORS, RECIPES, cloneShelf, finishBrew, generateShelf, hasMoves, hint, isComplete,
  isSolved, isTrivial, newApothecary, parseApothecary, playout, pour, pourAmount, restart, solve, stuckShare, undo,
  type ApothecaryState, type Bottle,
} from "./logic";
import { LIQUIDS } from "./sprites";
import { apothecary } from "./index";

/** A state with a hand-made shelf. */
function withShelf(bottles: Bottle[], colors = 3): ApothecaryState {
  const s = newApothecary(1);
  s.brew = { ...s.brew, colors, start: cloneShelf(bottles) };
  s.bottles = cloneShelf(bottles);
  s.moves = [];
  return s;
}

function play(s: ApothecaryState, moves: readonly (readonly number[])[]): void {
  for (const [a, b] of moves) expect(pour(s, a!, b!)).toBeGreaterThan(0);
}

describe("apothecary pouring", () => {
  it("pours the whole top run into an empty bottle", () => {
    const s = withShelf([[0, 1, 1], [2], []]);
    expect(pour(s, 0, 2)).toBe(2);
    expect(s.bottles).toEqual([[0], [2], [1, 1]]);
  });

  it("pours only as much as fits (partial pour)", () => {
    const s = withShelf([[0, 1, 1, 1], [2, 2, 1], []]);
    expect(pour(s, 0, 1)).toBe(1);
    expect(s.bottles).toEqual([[0, 1, 1], [2, 2, 1, 1], []]);
  });

  it("refuses full targets, mismatched tops, empty sources and self-pours", () => {
    const s = withShelf([[0, 1], [1, 1, 1, 1], [2], []]);
    expect(pour(s, 0, 1)).toBe(0);
    expect(pour(s, 0, 2)).toBe(0);
    expect(pour(s, 3, 0)).toBe(0);
    expect(pour(s, 0, 0)).toBe(0);
    expect(pourAmount(s.bottles, 0, 9)).toBe(0);
    expect(s.moves).toHaveLength(0);
  });

  it("detects completed bottles and a solved shelf", () => {
    expect(isComplete([1, 1, 1, 1])).toBe(true);
    expect(isComplete([1, 1, 1])).toBe(false);
    expect(isComplete([0, 1, 1, 1])).toBe(false);
    expect(isSolved([[0, 0, 0, 0], [], [1, 1, 1, 1]])).toBe(true);
    expect(isSolved([[0, 0, 0], [0], [1, 1, 1, 1]])).toBe(false);
  });

  it("undoes pours one by one and restarts to the start", () => {
    const start: Bottle[] = [[0, 1, 0, 1], [1, 0, 1, 0], [], []];
    const s = withShelf(start, 2);
    play(s, [[0, 2], [1, 3], [0, 3]]);
    expect(s.bottles).toEqual([[0, 1], [1, 0, 1], [1], [0, 0]]);
    expect(undo(s)).toEqual([0, 3, 1]);
    expect(s.bottles).toEqual([[0, 1, 0], [1, 0, 1], [1], [0]]);
    play(s, [[1, 2]]);
    restart(s);
    expect(s.bottles).toEqual(start);
    expect(s.moves).toEqual([]);
    expect(undo(s)).toBeNull();
  });

  it("knows when a shelf has no legal pours left", () => {
    expect(hasMoves([[0, 1, 0, 1], [1, 0, 1, 0]])).toBe(false);
    expect(hasMoves([[0, 1, 0, 1], [1, 0, 1]])).toBe(true);
  });
});

describe("apothecary solver", () => {
  it("solves a small shelf with a valid sequence of pours", () => {
    const shelf: Bottle[] = [[0, 1, 2, 0], [1, 2, 0, 1], [2, 0, 1, 2], [], []];
    const s = withShelf(shelf);
    const sol = solve(shelf)!;
    expect(sol).not.toBeNull();
    for (const [a, b, n] of sol) expect(pour(s, a, b)).toBe(n);
    expect(isSolved(s.bottles)).toBe(true);
  });

  it("reports unsolvable shelves", () => {
    expect(solve([[0, 1, 0, 1], [1, 0, 1, 0]])).toBeNull();
    expect(solve([[0, 1, 0, 1], [1, 0, 1, 0], [2, 2, 2]])).toBeNull();
    // Has pours, but no way to finish: the search must exhaust and give up.
    expect(solve([[0, 1, 0, 1], [1, 0, 1, 0], [0]])).toBeNull();
  });

  it("hints a pour that keeps the brew solvable", () => {
    const s = newApothecary(5);
    for (let k = 0; k < 40 && !isSolved(s.bottles); k++) {
      const m = hint(s)!;
      expect(pour(s, m[0], m[1])).toBe(m[2]);
    }
    expect(isSolved(s.bottles)).toBe(true);
  });
});

describe("apothecary brews", () => {
  it("every generated shelf is well-formed, non-trivial and solvable", () => {
    const t0 = performance.now();
    for (let colors = MIN_COLORS; colors <= MAX_COLORS; colors++) {
      for (let seed = 1; seed <= 150; seed++) {
        const shelf = generateShelf({ rngState: seed * 7919 + colors }, colors);
        expect(shelf).toHaveLength(colors + EMPTY_BOTTLES);
        const counts = new Array<number>(colors).fill(0);
        for (const b of shelf) for (const c of b) counts[c]!++;
        expect(counts.every((n) => n === CAPACITY)).toBe(true);
        expect(isTrivial(shelf, colors)).toBe(false);
        expect(solve(shelf)).not.toBeNull();
      }
    }
    warnIfSlow("generating and solving all test shelves", performance.now() - t0, 5000);
  });

  it("sets out every stage's recipe: solvable, with its spare bottles, trapping careless players", () => {
    const t0 = performance.now();
    RECIPES.forEach((r, k) => {
      const shares: number[] = [];
      for (let seed = 1; seed <= 12; seed++) {
        const rng = { rngState: seed * 104729 + k };
        const shelf = generateShelf(rng, r.colors, r.spares, r.stuck);
        expect(shelf).toHaveLength(r.colors + r.spares);
        expect(shelf.filter((b) => b.length === 0)).toHaveLength(r.spares);
        expect(solve(shelf)).not.toBeNull();
        shares.push(stuckShare(shelf, rng));
      }
      // Re-measured with other dice, most shelves still trap about as many playouts as asked.
      expect(shares.filter((x) => x >= r.stuck - 0.2).length).toBeGreaterThanOrEqual(9);
    });
    warnIfSlow("generating every stage's shelves", performance.now() - t0, 3000);
  });

  it("plays careless playouts to the end of easy shelves and gets stuck on locked ones", () => {
    expect(playout([[0, 1, 0, 1], [1, 0, 1, 0], [], []], { rngState: 3 })).toBe(true);
    expect(playout([[0, 1, 0, 1], [1, 0, 1, 0]], { rngState: 3 })).toBe(false);
  });

  it("never sets out more than nine bottles, and each stage is harder than the one before", () => {
    for (const r of RECIPES) expect(r.colors + r.spares).toBeLessThanOrEqual(9);
    for (let k = 1; k < RECIPES.length; k++) {
      const [a, b] = [RECIPES[k - 1]!, RECIPES[k]!];
      expect(b.stuck).toBeGreaterThan(a.stuck);
      expect(b.tincture).toBeGreaterThan(a.tincture);
    }
  });

  it("is deterministic for a seed", () => {
    expect(newApothecary(77)).toEqual(newApothecary(77));
  });

  it("follows the building stage's recipe and pays 15-40 tinctures plus a trickle", () => {
    let trickle = 0;
    let last = 0;
    for (let stage = 1; stage <= 5; stage++) {
      const s = newApothecary(9, stage);
      const seen: string[] = [];
      const recipe = RECIPES[stage - 1]!;
      const own = `${recipe.colors}+${recipe.spares}`;
      let paid = 0;
      for (let i = 0; i < 12; i++) {
        seen.push(`${s.brew.colors}+${s.bottles.length - s.brew.colors}`);
        for (const m of solve(s.bottles)!) pour(s, m[0], m[1]);
        const r = finishBrew(s)!;
        expect(r.tincture).toBeGreaterThanOrEqual(15);
        expect(r.tincture).toBeLessThanOrEqual(40);
        paid += r.tincture!;
        if (Object.keys(r).length > 1) trickle++;
      }
      expect(s.brewed).toBe(12);
      // Brews finished don't make it harder: only the stage does (with a rare breather from the stage below).
      expect(seen.filter((c) => c === own).length).toBeGreaterThan(8);
      if (stage > 1) {
        const below = RECIPES[stage - 2]!;
        expect(seen.every((c) => c === own || c === `${below.colors}+${below.spares}`)).toBe(true);
      }
      expect(paid).toBeGreaterThan(last);
      last = paid;
    }
    expect(trickle).toBeGreaterThan(10);
    expect(trickle).toBeLessThan(35);
  });

  it("only pays out a solved brew", () => {
    const s = newApothecary(3);
    expect(finishBrew(s)).toBeNull();
    expect(s.brewed).toBe(0);
  });
});

describe("apothecary moonwater", () => {
  it("is bottled when its bottle is emptied, once, and the brew finishes without it too", () => {
    const s = withShelf([[0, 1], [1, 0], []], 2);
    s.brew.moon = 0;
    expect(moonWaiting(s)).toBe(true);
    play(s, [[0, 2]]);
    expect(s.moonGot).toBeUndefined();
    play(s, [[0, 1]]);
    expect(s.bottles[0]).toEqual([]);
    expect(s.moonGot).toBe(true);
    expect(s.moons).toBe(1);
    expect(moonWaiting(s)).toBe(false);
    // Undo and restart don't take it back, nor pay it twice.
    undo(s);
    play(s, [[0, 1]]);
    restart(s);
    expect(s.moonGot).toBe(true);
    expect(s.moons).toBe(1);

    // A brew finished with the drop still in its bottle.
    const t = withShelf([[0, 0, 0, 1], [1, 1, 1, 0], []], 2);
    t.brew.moon = 0;
    play(t, [[0, 2], [1, 0], [1, 2]]);
    expect(isSolved(t.bottles)).toBe(true);
    expect(t.moonGot).toBeUndefined();
    expect(finishBrew(t)).not.toBeNull();
  });

  it("knows which bottles can be emptied on the way to a finished brew", () => {
    // Two spare-less bottles: neither can ever be emptied.
    expect(canEmpty([[0, 1, 0, 1], [1, 0, 1, 0]], 0)).toBe(false);
    expect(canEmpty([[0, 1, 0, 1], [1, 0, 1, 0], [], []], 0)).toBe(true);
  });

  it("comes in some brews from the second stage on, always in a bottle that can be emptied, and pays more later", () => {
    let seen = 0;
    for (let seed = 1; seed < 25; seed++) {
      const first = newApothecary(seed, 1);
      expect(first.brew.moon).toBeUndefined();
      const s = newApothecary(seed, MOON_STAGE + (seed % 4));
      if (s.brew.moon === undefined) continue;
      seen++;
      expect(s.brew.start[s.brew.moon]!.length).toBeGreaterThan(0);
      expect(canEmpty(s.brew.start, s.brew.moon)).toBe(true);
    }
    expect(seen).toBeGreaterThan(2);
    expect(moonPay(newApothecary(1, 5)).tincture!).toBeGreaterThan(moonPay(newApothecary(1, 2)).tincture!);
  });

  it("each new brew starts with its drop waiting", () => {
    const s = withShelf([[0, 0, 0, 0], [1, 1, 1, 1], []], 2);
    s.moonGot = true;
    finishBrew(s);
    expect(s.moonGot).toBeUndefined();
  });

  it("saves the drop and whether it was bottled", () => {
    const s = withShelf([[0, 1, 2, 0], [1, 2, 0, 1], [2, 0, 1, 2], [], []], 3);
    s.brew.moon = 1;
    s.moonGot = true;
    s.moons = 3;
    const back = parseApothecary(JSON.parse(JSON.stringify(s)))!;
    expect(back.brew.moon).toBe(1);
    expect(back.moonGot).toBe(true);
    expect(back.moons).toBe(3);
    // A drop in an empty spare bottle makes no sense.
    const bad = JSON.parse(JSON.stringify(s));
    bad.brew.moon = 3;
    expect(parseApothecary(bad)!.brew.moon).toBeUndefined();
  });
});

describe("apothecary saves", () => {
  it("round-trips through JSON, keeping undo history", () => {
    const s = newApothecary(11);
    const m = solve(s.bottles)!;
    pour(s, m[0]![0], m[0]![1]);
    const back = parseApothecary(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back).toEqual(s);
    expect(undo(back)).toEqual(m[0]);
  });

  it("rejects garbage", () => {
    expect(parseApothecary(null)).toBeNull();
    expect(parseApothecary("x")).toBeNull();
    expect(parseApothecary({ bottles: [] })).toBeNull();
  });

  it("repairs a shelf with wrong colour counts from the brew's start", () => {
    const s = newApothecary(12);
    const raw = JSON.parse(JSON.stringify(s));
    raw.bottles[0] = [0, 0, 0, 0];
    raw.moves = [[0, 1, 1]];
    const fixed = parseApothecary(raw)!;
    expect(fixed.bottles).toEqual(s.brew.start);
    expect(fixed.moves).toEqual([]);
  });

  it("sets out a fresh brew when the start shelf is broken, keeping progress", () => {
    const s = newApothecary(13);
    s.brewed = 9;
    const raw = JSON.parse(JSON.stringify(s));
    raw.brew.start[0] = [0, 0, 0, 0, 0];
    const fixed = parseApothecary(raw)!;
    expect(fixed.brewed).toBe(9);
    expect(fixed.bottles).toHaveLength(fixed.brew.colors + RECIPES[0]!.spares);
    expect(solve(fixed.bottles)).not.toBeNull();
    const raw2 = JSON.parse(JSON.stringify(s));
    raw2.brew.colors = 99;
    expect(parseApothecary(raw2)!.brew.colors).toBeLessThanOrEqual(MAX_COLORS);
  });

  it("keeps shelves with one spare bottle and old ones with two", () => {
    const one = newApothecary(15, 5);
    expect(one.bottles.length).toBeLessThan(one.brew.colors + EMPTY_BOTTLES);
    expect(parseApothecary(JSON.parse(JSON.stringify(one)), 5)).toEqual(one);
    const old = newApothecary(16, 1);
    old.brew.colors = 3;
    old.brew.start = [[0, 1, 2, 0], [1, 2, 0, 1], [2, 0, 1, 2], [], []];
    old.bottles = cloneShelf(old.brew.start);
    expect(parseApothecary(JSON.parse(JSON.stringify(old)), 1)!.brew.start).toEqual(old.brew.start);
  });

  it("drops a move history that does not replay", () => {
    const s = newApothecary(14);
    const raw = JSON.parse(JSON.stringify(s));
    raw.moves = [[0, 0, 4]];
    const fixed = parseApothecary(raw)!;
    expect(fixed.moves).toEqual([]);
    expect(fixed.bottles).toEqual(s.brew.start);
  });
});

describe("apothecary art", () => {
  it("has a look for every colour and a sign icon", () => {
    expect(LIQUIDS.length).toBeGreaterThanOrEqual(MAX_COLORS);
    expect(new Set(LIQUIDS.map((l) => l.base)).size).toBe(LIQUIDS.length);
    expect(new Set(LIQUIDS.map((l) => l.mark.join())).size).toBe(LIQUIDS.length);
    const icon = getSprite(apothecary.icon);
    expect(icon.w).toBeLessThanOrEqual(16);
    expect(apothecary.id).toBe("apothecary");
  });
});
