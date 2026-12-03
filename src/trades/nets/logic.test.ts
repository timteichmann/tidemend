// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { getSprite } from "../../engine/sprites";
import {
  HISTORY, MAX_PAIRS, MAX_SIZE, MIN_SIZE, adjacent, applyStroke, beginStroke, bends, commitStroke, coverGrid, extendStroke,
  finishNet, generateNet, hintPair, isJoined, isSolved, neighbours, newNets, parseNets, restart, solveNet, touchesItself,
  undo, useHint, type Net, type NetsState, type Path, type Stroke,
} from "./logic";
import { LOOKS, floatSprite } from "./sprites";
import { nets } from "./index";

/** A 5x5 net whose solution is one straight line per row. */
function rowsNet(): NetsState {
  const s = newNets(1);
  const solution: Path[] = [0, 1, 2, 3, 4].map((y) => [0, 1, 2, 3, 4].map((x) => y * 5 + x));
  const net: Net = { ...s.net, size: 5, solution, ends: solution.map((p) => [p[0]!, p[4]!]) };
  s.net = net;
  s.paths = net.ends.map(() => []);
  s.history = [];
  return s;
}

/** Drag from `cells[0]` over the rest, then let go. */
function draw(s: NetsState, cells: number[]): Stroke {
  const st = beginStroke(s.net, s.paths, cells[0]!)!;
  expect(st).not.toBeNull();
  for (const c of cells.slice(1)) expect(extendStroke(s.net, st, c)).toBe(true);
  commitStroke(s, st);
  return st;
}

/** Every cell exactly once, lines of three or more that step to neighbours and never brush themselves. */
function expectGoodCover(size: number, paths: Path[]): void {
  const seen = new Uint8Array(size * size);
  for (const p of paths) {
    expect(p.length).toBeGreaterThanOrEqual(3);
    expect(touchesItself(size, p)).toBe(false);
    p.forEach((c, k) => {
      expect(seen[c]).toBe(0);
      seen[c] = 1;
      if (k > 0) expect(adjacent(size, p[k - 1]!, c)).toBe(true);
    });
  }
  expect(seen.every((v) => v === 1)).toBe(true);
}

describe("net grid", () => {
  it("knows neighbours and adjacency without wrapping round the edges", () => {
    expect(neighbours(5, 0).sort((a, b) => a - b)).toEqual([1, 5]);
    expect(neighbours(5, 12).sort((a, b) => a - b)).toEqual([7, 11, 13, 17]);
    expect(adjacent(5, 4, 5)).toBe(false);
    expect(adjacent(5, 3, 4)).toBe(true);
    expect(adjacent(5, 3, 8)).toBe(true);
    expect(adjacent(5, 3, 9)).toBe(false);
  });

  it("measures self-touching lines and bends", () => {
    expect(touchesItself(5, [0, 1, 6, 5])).toBe(true);
    expect(touchesItself(5, [0, 1, 2, 7, 12])).toBe(false);
    expect(bends([0, 1, 2, 7, 12, 13])).toBe(2);
  });
});

describe("drawing twine", () => {
  it("draws from a float to its twin and stops there", () => {
    const s = rowsNet();
    const st = beginStroke(s.net, s.paths, 0)!;
    expect(st).toEqual({ pair: 0, path: [0] });
    for (const c of [1, 2, 3, 4]) expect(extendStroke(s.net, st, c)).toBe(true);
    expect(extendStroke(s.net, st, 9)).toBe(false); // past the twin
    commitStroke(s, st);
    expect(isJoined(s.net, s.paths, 0)).toBe(true);
  });

  it("can start from either float", () => {
    const s = rowsNet();
    draw(s, [4, 3, 2, 1, 0]);
    expect(isJoined(s.net, s.paths, 0)).toBe(true);
  });

  it("only moves to neighbours and never onto other floats", () => {
    const s = rowsNet();
    const st = beginStroke(s.net, s.paths, 0)!;
    expect(extendStroke(s.net, st, 2)).toBe(false);
    expect(extendStroke(s.net, st, 5)).toBe(false); // pair 1's float
    expect(beginStroke(s.net, s.paths, 7)).toBeNull(); // a free cell
  });

  it("goes back over itself to shorten the line", () => {
    const s = rowsNet();
    const st = beginStroke(s.net, s.paths, 0)!;
    for (const c of [1, 6, 7]) extendStroke(s.net, st, c);
    expect(extendStroke(s.net, st, 6)).toBe(true);
    expect(st.path).toEqual([0, 1, 6]);
  });

  it("cuts lines it crosses, and leaves them be while the drag backs off", () => {
    const s = rowsNet();
    draw(s, [10, 11, 12, 13, 14]);
    const st = beginStroke(s.net, s.paths, 0)!;
    for (const c of [1, 2, 7, 12, 17]) extendStroke(s.net, st, c);
    expect(applyStroke(s.paths, st)[2]).toEqual([10, 11]);
    extendStroke(s.net, st, 12);
    extendStroke(s.net, st, 7);
    expect(applyStroke(s.paths, st)[2]).toEqual([10, 11, 12, 13, 14]);
    extendStroke(s.net, st, 12);
    commitStroke(s, st);
    expect(s.paths[2]).toEqual([10, 11]);
    expect(s.paths[0]).toEqual([0, 1, 2, 7, 12]);
  });

  it("drops a line cut back to its bare float", () => {
    const s = rowsNet();
    draw(s, [10, 11, 12]);
    draw(s, [0, 1, 6, 11]);
    expect(s.paths[2]).toEqual([]);
  });

  it("picks a line up from the middle, and a tapped float clears its line", () => {
    const s = rowsNet();
    draw(s, [0, 1, 2, 3, 4]);
    expect(beginStroke(s.net, s.paths, 2)).toEqual({ pair: 0, path: [0, 1, 2] });
    const tap = beginStroke(s.net, s.paths, 4)!;
    expect(commitStroke(s, tap)).toBe(true);
    expect(s.paths[0]).toEqual([]);
  });

  it("undoes changes one by one, restarts undoably, and caps the history", () => {
    const s = rowsNet();
    draw(s, [0, 1, 2]);
    draw(s, [5, 6, 7, 8, 9]);
    expect(commitStroke(s, { pair: 1, path: [5, 6, 7, 8, 9] })).toBe(false);
    expect(s.history).toHaveLength(2);
    expect(restart(s)).toBe(true);
    expect(s.paths.every((p) => p.length === 0)).toBe(true);
    expect(restart(s)).toBe(false);
    expect(undo(s)).toBe(true);
    expect(s.paths[1]).toEqual([5, 6, 7, 8, 9]);
    expect(undo(s)).toBe(true);
    expect(undo(s)).toBe(true);
    expect(s.paths.every((p) => p.length === 0)).toBe(true);
    expect(undo(s)).toBe(false);
    for (let k = 0; k < HISTORY + 10; k++) draw(s, k % 2 ? [0, 1, 2] : [0, 1]);
    expect(s.history).toHaveLength(HISTORY);
  });

  it("is mended only when every pair is joined and every cell covered", () => {
    const s = rowsNet();
    s.net.solution.slice(0, 4).forEach((p) => draw(s, p));
    expect(isSolved(s.net, s.paths)).toBe(false);
    draw(s, s.net.solution[4]!);
    expect(isSolved(s.net, s.paths)).toBe(true);
    // Joined, but with holes left.
    const loose: Net = { ...s.net, ends: [[0, 2]], solution: [] };
    expect(isSolved(loose, [[0, 1, 2]])).toBe(false);
  });

  it("hints the longest wrong line, and hints alone mend the net", () => {
    const s = newNets(5);
    const longest = Math.max(...s.net.solution.map((p) => p.length));
    const p = useHint(s);
    expect(s.net.solution[p]!.length).toBe(longest);
    expect(s.paths[p]).toEqual(s.net.solution[p]);
    expect(undo(s)).toBe(true);
    for (let k = 0; k < MAX_PAIRS && !isSolved(s.net, s.paths); k++) expect(useHint(s)).toBeGreaterThanOrEqual(0);
    expect(isSolved(s.net, s.paths)).toBe(true);
    expect(hintPair(s)).toBe(-1);
  });
});

describe("net solver", () => {
  it("finds the only solution of a small net", () => {
    const s = rowsNet();
    const r = solveNet(5, s.net.ends, 2);
    expect(r.gaveUp).toBe(false);
    expect(r.count).toBe(1);
    expect(isSolved(s.net, r.first!)).toBe(true);
  });

  it("reports nets that cannot be mended", () => {
    // Corner to corner twice: the lines would have to cross.
    const r = solveNet(5, [[0, 24], [4, 20]], 2);
    expect(r).toMatchObject({ count: 0, gaveUp: false, first: null });
    // Joinable, but some cells could never be covered.
    expect(solveNet(5, [[0, 2], [3, 9], [10, 12]], 1).count).toBe(0);
  });
});

describe("net generation", () => {
  it("covers the grid with good lines", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const c = coverGrid({ rngState: seed }, 7, 6);
      if (c) expectGoodCover(7, c);
    }
  });

  it("every generated net is solvable, mostly uniquely, and fast", () => {
    const t0 = performance.now();
    let made = 0;
    let unique = 0;
    for (let size = MIN_SIZE; size <= MAX_SIZE; size++) {
      for (const pairs of size === MAX_SIZE ? [8, 9, 10] : [size - 1, size]) {
        for (let seed = 1; seed <= 40; seed++) {
          const rng = { rngState: seed * 7919 + size * 31 + pairs };
          const sol = generateNet(rng, size, pairs);
          made++;
          expect(sol).toHaveLength(pairs);
          expectGoodCover(size, sol);
          // Solve it again from the floats alone, independently of how it was made.
          const ends = sol.map((p) => [p[0]!, p[p.length - 1]!] as [number, number]);
          const r = solveNet(size, ends, 2, 100_000);
          expect(r.count).toBeGreaterThanOrEqual(1);
          const net: Net = { size, ends, solution: sol, fisher: "", job: "", reward: {} };
          expect(isSolved(net, r.first!)).toBe(true);
          expect(isSolved(net, sol)).toBe(true);
          if (r.count === 1 && !r.gaveUp) unique++;
        }
      }
    }
    expect(unique / made).toBeGreaterThan(0.9);
    // Well under 50 ms per net on average, even here with the checks above.
    warnIfSlow("average net", (performance.now() - t0) / made, 25);
  });

  it("is deterministic for a seed", () => {
    expect(newNets(77)).toEqual(newNets(77));
    expect(newNets(77)).not.toEqual(newNets(78));
  });

  it("starts at 5x5 with 4 pairs, grows to 9x9 with the building's stage, and pays 15-40 fish plus a trickle", () => {
    expect(newNets(9).net.size).toBe(5);
    expect(newNets(9).net.ends).toHaveLength(4);
    let trickle = 0;
    const tops: number[] = [];
    for (let stage = 1; stage <= 5; stage++) {
      const s = newNets(9, stage);
      const sizes: number[] = [];
      for (let i = 0; i < 12; i++) {
        sizes.push(s.net.size);
        expect(s.net.ends.length).toBeLessThanOrEqual(MAX_PAIRS);
        for (const p of s.net.solution) commitStroke(s, { pair: s.net.solution.indexOf(p), path: [...p] });
        const r = finishNet(s)!;
        expect(r.fish).toBeGreaterThanOrEqual(15);
        expect(r.fish).toBeLessThanOrEqual(40);
        if (Object.keys(r).length > 1) trickle++;
      }
      expect(s.mended).toBe(12);
      // Nets mended don't make it bigger: only the stage does.
      expect(sizes.slice(1).filter((n) => n === MIN_SIZE + stage - 1).length).toBeGreaterThan(8);
      tops.push(Math.max(...sizes));
    }
    expect(tops).toEqual([5, 6, 7, 8, MAX_SIZE]);
    expect(trickle).toBeGreaterThan(10);
    expect(trickle).toBeLessThan(40);
  });

  it("only pays out a mended net", () => {
    const s = newNets(3);
    expect(finishNet(s)).toBeNull();
    expect(s.mended).toBe(0);
  });
});

describe("net saves", () => {
  it("round-trips through JSON, keeping undo history", () => {
    const s = newNets(11);
    useHint(s);
    useHint(s);
    const back = parseNets(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back).toEqual(s);
    expect(undo(back)).toBe(true);
    expect(back.paths.filter((p) => p.length > 0)).toHaveLength(1);
  });

  it("rejects garbage", () => {
    expect(parseNets(null)).toBeNull();
    expect(parseNets("x")).toBeNull();
    expect(parseNets({ paths: [] })).toBeNull();
  });

  it("lays out a fresh net when the saved one is broken, keeping progress", () => {
    const s = newNets(13);
    s.mended = 9;
    const raw = JSON.parse(JSON.stringify(s));
    raw.net.solution[0] = raw.net.solution[0].slice(0, -1);
    const fixed = parseNets(raw, 4)!;
    expect(fixed.mended).toBe(9);
    // Laid out for the stage given.
    expect(fixed.net.size).toBe(8);
    expect(isSolved(fixed.net, fixed.net.solution)).toBe(true);
    for (const bad of [{ ...raw.net, size: 99 }, { ...raw.net, ends: [[0, 0]] }, "net"]) {
      const f = parseNets({ ...raw, net: bad })!;
      expect(f.net.ends.length).toBeGreaterThanOrEqual(3);
      expect(isSolved(f.net, f.net.solution)).toBe(true);
    }
  });

  it("clears twine that breaks the rules, and drops undo steps that do", () => {
    const s = newNets(14);
    useHint(s);
    const raw = JSON.parse(JSON.stringify(s));
    const [a, b] = s.net.ends;
    // A line through another pair's float.
    raw.paths[0] = [a![0], b![0]];
    raw.history = [s.net.ends.map(() => []), "junk", [[1, 2, 3]]];
    const fixed = parseNets(raw)!;
    expect(fixed.paths.every((p) => p.length === 0)).toBe(true);
    expect(fixed.history).toEqual([s.net.ends.map(() => [])]);
    // Lines that skip cells or overlap are refused too.
    raw.paths = s.net.ends.map(() => []);
    raw.paths[0] = [s.net.solution[0]![0], s.net.solution[0]![2]];
    expect(parseNets(raw)!.paths[0]).toEqual([]);
  });
});

describe("net art", () => {
  it("has a distinct look and mark for every pair, and a sign icon", () => {
    expect(LOOKS.length).toBeGreaterThanOrEqual(MAX_PAIRS);
    expect(new Set(LOOKS.map((l) => l.base)).size).toBe(LOOKS.length);
    expect(new Set(LOOKS.map((l) => l.mark.join())).size).toBe(LOOKS.length);
    for (let i = 0; i < MAX_PAIRS; i++) expect(getSprite(floatSprite(i)).w).toBe(11);
    expect(getSprite(nets.icon).w).toBeLessThanOrEqual(16);
    expect(nets.id).toBe("nets");
    expect(nets.produces).toEqual(["fish"]);
  });
});
