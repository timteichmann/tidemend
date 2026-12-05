// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import {
  E, MAX_TIER, N, S, TIERS, W, ends, finishPuzzle, flumes, growTree, hint, isSolved, leaks, makeMill, newTideMill,
  parseTideMill, restart, solve, timberFor, togglePin, turn, turnCW, turnings, undo, wet, wheelCount,
  type Puzzle, type TideMillState,
} from "./logic";

/**
 * A state from a drawn mill, one string per row and one character per
 * square: the flume as its open sides ("n", "e", "s", "w" in any order, e.g.
 * "ns"), or "#" for rock, separated by spaces. The sluice is over `sluice`.
 * The drawing is the solution; `turned` lists squares turned out of true.
 */
function mill(rows: string[], sluice: number, turned: Record<number, number> = {}): TideMillState {
  const s = newTideMill(1);
  const grid = rows.map((r) => r.trim().split(/\s+/));
  const cols = grid[0]!.length;
  const rocks: number[] = [];
  const solution = grid.flat().map((cell, i) => {
    if (cell === "#") {
      rocks.push(i);
      return 0;
    }
    return [...cell].reduce((m, ch) => m | ({ n: N, e: E, s: S, w: W } as Record<string, number>)[ch]!, 0);
  });
  const start = solution.map((m, i) => {
    let t = m;
    for (let k = 0; k < (turned[i] ?? 0); k++) t = turnCW(t);
    return t;
  });
  s.puzzle = { ...s.puzzle, cols, rows: grid.length, rocks, sluice, solution, nailed: [], start, reward: { timber: 20 } };
  s.tiles = [...start];
  s.pins = [];
  s.history = [];
  s.turns = 0;
  return s;
}

describe("tide mill flumes", () => {
  it("turns flumes clockwise and knows their distinct turnings", () => {
    expect(turnCW(N)).toBe(E);
    expect(turnCW(W)).toBe(N);
    expect(turnCW(N | E)).toBe(E | S);
    expect(turnings(N | S)).toEqual([N | S, E | W]);
    expect(turnings(N)).toHaveLength(4);
    expect(turnings(N | E | S)).toHaveLength(4);
    expect(turnings(15)).toEqual([15]);
    expect(ends(N | E | W)).toBe(3);
  });

  it("runs water from the sluice through meeting ends, and finds the spills", () => {
    // Sluice over the middle top square; a tee feeding a wheel each side of it, one down a run.
    const s = mill([
      "e  nsw  #",
      "#  ns   #",
      "e  nw   #",
    ], 1);
    expect(isSolved(s)).toBe(true);
    expect(wheelCount(s)).toEqual({ turning: 2, all: 2 });
    // The corner turned to face the rock: it spills there, and the lower wheel stays dry.
    s.tiles[7] = N | E;
    expect([...wet(s.puzzle, s.tiles)]).toEqual([1, 1, 0, 0, 1, 0, 0, 1, 0]);
    expect(leaks(s.puzzle, s.tiles)).toEqual([{ cell: 7, side: 1 }]);
    expect(isSolved(s)).toBe(false);
    // Facing the wheel's back: it spills there instead.
    s.tiles[7] = N | W;
    s.tiles[6] = W;
    expect(leaks(s.puzzle, s.tiles)).toEqual([{ cell: 7, side: 3 }]);
    expect(wheelCount(s)).toEqual({ turning: 1, all: 2 });
    s.tiles[6] = E;
    expect(isSolved(s)).toBe(true);
  });

  it("spills where an end opens onto the edge, rock or a closed side", () => {
    const s = mill([
      "s   e   w",
      "ne  ws  #",
    ], 0);
    // Square 0 isn't open to the sluice: nothing is wet.
    expect(wet(s.puzzle, s.tiles).every((v) => !v)).toBe(true);
    s.tiles[0] = N | S;
    expect(leaks(s.puzzle, s.tiles)).toEqual([{ cell: 4, side: 2 }]);
    s.tiles[4] = S | E;
    // The corner turned away is dry, so only the end facing its closed side spills.
    expect(leaks(s.puzzle, s.tiles)).toEqual([{ cell: 3, side: 1 }]);
  });
});

describe("tide mill play", () => {
  const twoTurns = () => mill([
    "es  new  ws",
    "n   e    nw",
  ], 1, { 0: 1, 4: 2 });

  it("turns, refuses nailed and pinned flumes, and undoes", () => {
    const s = twoTurns();
    s.puzzle.nailed = [1];
    expect(turn(s, 1)).toBe("nailed");
    expect(turn(s, 99)).toBe("rock");
    expect(togglePin(s, 0)).toBe(true);
    expect(turn(s, 0)).toBe("pinned");
    expect(togglePin(s, 0)).toBe(true);
    expect(turn(s, 0)).toBe("turned");
    expect(s.turns).toBe(1);
    expect(undo(s)).toBe(true);
    expect(s.tiles[0]).toBe(s.puzzle.start[0]);
    expect(s.turns).toBe(0);
    expect(undo(s)).toBe(false);
  });

  it("is solved once every flume is set right, and starts over", () => {
    const s = twoTurns();
    for (let k = 0; k < 3; k++) turn(s, 0);
    turn(s, 4);
    turn(s, 4);
    expect(isSolved(s)).toBe(true);
    expect(restart(s)).toBe(true);
    expect(s.tiles).toEqual(s.puzzle.start);
    expect(s.turns).toBe(0);
    expect(undo(s)).toBe(true);
    expect(isSolved(s)).toBe(true);
  });

  it("hints a wrongly pinned flume first, then one by the water, and pins it", () => {
    const s = twoTurns();
    togglePin(s, 4);
    let h = hint(s)!;
    expect(h).toEqual({ cell: 4, wasPinned: true });
    expect(s.tiles[4]).toBe(s.puzzle.solution[4]);
    h = hint(s)!;
    expect(h.cell).toBe(0);
    expect(s.pins).toEqual([0, 4]);
    expect(isSolved(s)).toBe(true);
    expect(hint(s)).toBeNull();
    // A hint can be undone, pin and all.
    expect(undo(s)).toBe(true);
    expect(s.pins).toEqual([4]);
  });

  it("pays out and sets out the next mill", () => {
    const s = twoTurns();
    expect(finishPuzzle(s)).toBeNull();
    s.tiles = [...s.puzzle.solution];
    expect(finishPuzzle(s)).toEqual({ timber: 20 });
    expect(s.solved).toBe(1);
    expect(isSolved(s)).toBe(false);
  });
});

describe("tide mill solving", () => {
  it("finds the one way of a small mill", () => {
    const s = mill([
      "e  nsw  #",
      "#  ns   #",
      "e  nw   #",
    ], 1);
    expect(solve(s.puzzle)).toEqual([s.puzzle.solution]);
  });

  it("finds two ways where the flumes alone allow them", () => {
    let found = 0;
    for (let seed = 1; seed < 200 && !found; seed++) {
      const g = { cols: 5, rows: 5, rocks: [], sluice: 2 };
      const masks = growTree({ rngState: seed }, g);
      if (!masks) continue;
      const p = { ...g, solution: masks, nailed: [], start: masks, tier: 0, who: "", ask: "", reward: {} } as Puzzle;
      const ways = solve(p, 2);
      expect(ways.length).toBeGreaterThanOrEqual(1);
      if (ways.length < 2) continue;
      found++;
      expect(ways[0]).not.toEqual(ways[1]);
      for (const way of ways) expect(isSolved({ puzzle: p, tiles: way })).toBe(true);
    }
    expect(found).toBe(1);
  });
});

describe("tide mill generation", () => {
  it("grows a tree over every flume without crossings", () => {
    const rng = { rngState: 7 };
    const g = { cols: 6, rows: 6, rocks: [8, 20], sluice: 2 };
    let masks: number[] | null = null;
    while (!masks) masks = growTree(rng, g);
    const p = { ...g, solution: masks };
    expect(isSolved({ puzzle: p, tiles: masks })).toBe(true);
    for (const i of flumes(p)) expect(ends(masks[i]!)).toBeGreaterThanOrEqual(1);
    for (const i of flumes(p)) expect(ends(masks[i]!)).toBeLessThanOrEqual(3);
  });

  it("makes mills of every tier with exactly one way to set them right", () => {
    for (let tier = 0; tier <= MAX_TIER; tier++) {
      for (let seed = 1; seed <= 6; seed++) {
        const t0 = performance.now();
        const m = makeMill({ rngState: seed * 977 + tier }, TIERS[tier]!);
        warnIfSlow(`tide mill tier ${tier}`, performance.now() - t0, 150);
        const p = { ...m, tier, who: "", ask: "", reward: {} } as Puzzle;
        expect(m.cols).toBe(TIERS[tier]!.cols);
        expect(m.rocks.length).toBeLessThanOrEqual(TIERS[tier]!.rocks);
        expect(isSolved({ puzzle: p, tiles: m.solution })).toBe(true);
        expect(isSolved({ puzzle: p, tiles: m.start })).toBe(false);
        expect(solve(p, 2)).toEqual([m.solution]);
        for (const i of m.nailed) expect(m.start[i]).toBe(m.solution[i]);
      }
    }
  });

  it("nails only a few flumes", () => {
    let nails = 0;
    let squares = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const m = makeMill({ rngState: seed }, TIERS[MAX_TIER]!);
      nails += m.nailed.length;
      squares += flumes(m).length;
    }
    expect(nails / squares).toBeLessThan(0.25);
  });

  it("follows the building's stage and pays more for harder mills", () => {
    expect(newTideMill(3, 1).puzzle.tier).toBe(0);
    expect(newTideMill(3, 5).puzzle.tier).toBeGreaterThanOrEqual(MAX_TIER - 1);
    expect(timberFor(0)).toBe(15);
    expect(timberFor(MAX_TIER)).toBe(40);
  });
});

describe("tide mill saves", () => {
  it("round-trips through JSON", () => {
    const s = newTideMill(42, 3);
    turn(s, flumes(s.puzzle).find((i) => !s.puzzle.nailed.includes(i))!);
    togglePin(s, flumes(s.puzzle).find((i) => !s.puzzle.nailed.includes(i))!);
    const back = parseTideMill(JSON.parse(JSON.stringify(s)), 3)!;
    expect(back).toEqual(s);
  });

  it("replaces a broken mill and drops broken parts", () => {
    expect(parseTideMill(null)).toBeNull();
    expect(parseTideMill({})).toBeNull();
    const s = newTideMill(5);
    const broken = parseTideMill({ ...JSON.parse(JSON.stringify(s)), puzzle: { cols: 3 }, solved: 4 })!;
    expect(broken.solved).toBe(4);
    expect(isSolved({ puzzle: broken.puzzle, tiles: broken.puzzle.solution })).toBe(true);
    const raw = JSON.parse(JSON.stringify(s));
    raw.tiles[0] = 99;
    raw.pins = [3, 1];
    raw.history = [{ cells: [0], masks: [99], pins: [] }];
    const fixed = parseTideMill(raw)!;
    expect(fixed.tiles).toEqual(s.puzzle.start);
    expect(fixed.pins).toEqual([]);
    expect(fixed.history).toEqual([]);
  });
});

describe("tide mill orders", () => {
  it("fit every ask on one line of the order card on the narrowest screen", async () => {
    const { textWidth } = await import("../../engine/font");
    const { ASKS } = await import("./logic");
    // The card is 172 px wide there: the sign on the left and the reward column on the right leave this much.
    for (const a of ASKS) expect(textWidth(a), a).toBeLessThanOrEqual(172 - 22 - 34);
  });
});
