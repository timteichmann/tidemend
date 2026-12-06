// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import {
  MAX_TIER, RUSSET_STAGE, TIERS, addRussets, finishPuzzle, russetPay, russetWaiting, fruitFor, hint, isFloor, isSolved, liveSquares, makeCellar, move, newCider, parseCider,
  path, pullApart, reach, restart, solve, step, undo, walkTo, type CiderState, type Dir,
} from "./logic";
import { cider } from "./index";

/**
 * A state from a drawn cellar: "#" wall, "." floor, "x" bed, "c" crate,
 * "C" crate on a bed, "@" the hedgehog, "r" the russets (one at most), "h" the hatch.
 */
function cellar(rows: string[]): CiderState {
  const s = newCider(1);
  const cols = rows[0]!.length;
  const goals: number[] = [];
  const crates: number[] = [];
  let worker = 0;
  let russet = -1;
  let hatch = -1;
  const map = rows.map((row, y) => [...row].map((ch, x) => {
    const i = y * cols + x;
    if (ch === "x" || ch === "C") goals.push(i);
    if (ch === "c" || ch === "C") crates.push(i);
    if (ch === "@") worker = i;
    if (ch === "r") russet = i;
    if (ch === "h") hatch = i;
    return ch === "#" ? "#" : ".";
  }).join("")).join("");
  if (russet >= 0) crates.push(russet);
  s.puzzle = { ...s.puzzle, cols, rows: rows.length, map, goals, crates, worker, pushes: 0, reward: { fruit: 20 } };
  delete s.puzzle.russet;
  delete s.puzzle.hatch;
  if (russet >= 0) Object.assign(s.puzzle, { russet: crates.length - 1, hatch });
  s.worker = worker;
  s.crates = [...crates];
  s.history = [];
  s.pushes = 0;
  return s;
}

/** Play out a list of pushes, walking to each one first. */
function playPushes(s: CiderState, pushes: { crate: number; dir: Dir }[]): void {
  for (const p of pushes) {
    const c = s.crates[p.crate]!;
    const stand = step(s.puzzle, c, ((p.dir + 2) % 4) as Dir);
    expect(walkTo(s, stand)).not.toBeNull();
    expect(move(s, p.dir).kind).toBe("push");
  }
}

describe("cider press moves", () => {
  it("walks, pushes a crate with room behind it, and stops at walls and crate pairs", () => {
    const s = cellar([
      "######",
      "#@c.x#",
      "#.cc.#",
      "######",
    ]);
    expect(move(s, 0).kind).toBe("blocked");
    expect(move(s, 1)).toEqual({ kind: "push", crate: 0, from: 8, to: 9 });
    expect(s.worker).toBe(8);
    expect(s.pushes).toBe(1);
    expect(move(s, 1).kind).toBe("push");
    expect(isSolved(s)).toBe(false);
    expect(move(s, 1).kind).toBe("blocked");
    // Two crates in a row don't budge.
    expect(walkTo(s, 13)).toEqual([3, 3, 2]);
    expect(move(s, 1).kind).toBe("blocked");
  });

  it("undoes moves and walks one at a time, and starts over", () => {
    const s = cellar([
      "######",
      "#@c.x#",
      "#....#",
      "######",
    ]);
    move(s, 1);
    walkTo(s, 13);
    expect(undo(s)).toBe(true);
    expect(s.worker).toBe(8);
    expect(undo(s)).toBe(true);
    expect(s.worker).toBe(7);
    expect(s.crates).toEqual([8]);
    expect(s.pushes).toBe(0);
    expect(undo(s)).toBe(false);
    move(s, 1);
    move(s, 1);
    expect(isSolved(s)).toBe(true);
    expect(restart(s)).toBe(true);
    expect(s.crates).toEqual([8]);
    expect(restart(s)).toBe(false);
    expect(undo(s)).toBe(true);
    expect(s.crates).toEqual([10]);
    expect(s.pushes).toBe(2);
  });

  it("finds walks around crates", () => {
    const s = cellar([
      "#####",
      "#@c.#",
      "#...#",
      "#####",
    ]);
    expect(path(s.puzzle, s.worker, 8, s.crates)).toEqual([2, 1, 1, 0]);
    expect(path(s.puzzle, s.worker, 7, s.crates)).toBeNull();
    expect(reach(s.puzzle, s.worker, s.crates)[7]).toBe(0);
  });
});

describe("cider press reasoning", () => {
  it("knows corners away from beds are dead", () => {
    const s = cellar([
      "#####",
      "#@..#",
      "#.x.#",
      "#...#",
      "#####",
    ]);
    const live = liveSquares(s.puzzle);
    // In a room this small a crate can only be pushed onto the bed from where it stands.
    expect(live[6]).toBe(0);
    expect(live[7]).toBe(0);
    expect(live[12]).toBe(1);
  });

  it("solves in the fewest pushes, and says when a crate is stuck", () => {
    const s = cellar([
      "#######",
      "#@.c.x#",
      "#.....#",
      "#######",
    ]);
    expect(solve(s.puzzle, s)).toEqual([{ crate: 0, dir: 1 }, { crate: 0, dir: 1 }]);
    const stuck = cellar([
      "#####",
      "#c..#",
      "#.@x#",
      "#####",
    ]);
    expect(solve(stuck.puzzle, stuck)).toBeNull();
    expect(hint(stuck)).toEqual({ kind: "stuck" });
  });

  it("hints the next push and where to stand for it", () => {
    const s = cellar([
      "#######",
      "#@.c.x#",
      "#.....#",
      "#######",
    ]);
    expect(hint(s)).toEqual({ kind: "push", crate: 0, dir: 1, stand: 9 });
  });
});

describe("cider press generation", () => {
  it("pulls crates as far from their beds as the room allows", () => {
    const room = { cols: 7, rows: 3, map: "#######" + "#.....#" + "#######" };
    const r = pullApart(room, [12], 1)!;
    // The hedgehog needs room behind it to pull, so the crate stops one short of the far wall.
    expect(r.pushes).toBe(3);
    expect(r.crates).toEqual([9]);
  });

  it("makes every tier solvable in the pushes it claims", () => {
    const t0 = performance.now();
    for (let tier = 0; tier <= MAX_TIER; tier++) {
      for (let seed = 1; seed <= 3; seed++) {
        const t = TIERS[tier]!;
        const c = makeCellar({ rngState: seed * 7919 + tier }, t);
        expect(c.crates.length).toBe(t.crates);
        expect(c.goals.length).toBe(t.crates);
        expect(c.pushes).toBeGreaterThanOrEqual(Math.min(t.minPushes, 3));
        expect(isFloor(c, c.worker)).toBe(true);
        const sol = solve({ ...c, tier, who: "", ask: "", reward: {} }, c)!;
        expect(sol).not.toBeNull();
        expect(sol.length).toBe(c.pushes);
      }
    }
    warnIfSlow("cider press: 30 cellars", performance.now() - t0, 4000);
  });

  it("plays whole orders at every stage by hints alone", () => {
    for (let stage = 1; stage <= 5; stage++) {
      const s = newCider(stage * 31, stage);
      for (let n = 0; !isSolved(s); n++) {
        const h = hint(s)!;
        expect(h.kind).toBe("push");
        if (h.kind !== "push") break;
        playPushes(s, [h]);
        expect(n).toBeLessThan(200);
      }
      expect(s.pushes).toBe(s.puzzle.pushes);
      const r = finishPuzzle(s)!;
      expect(r.fruit).toBeGreaterThan(0);
      expect(s.solved).toBe(1);
    }
  });

  it("grows harder with the building's stage", () => {
    expect(newCider(5, 1).puzzle.crates.length).toBeLessThan(newCider(5, 5).puzzle.crates.length);
    expect(fruitFor(0)).toBe(15);
    expect(fruitFor(MAX_TIER)).toBe(40);
  });
});

describe("cider press russets", () => {
  it("go down the hatch when pushed onto it, paid once; other crates just stand on it", () => {
    const s = cellar([
      "#######",
      "#@r.h.#",
      "#.c.x.#",
      "#######",
    ]);
    expect(russetWaiting(s)).toBe(true);
    expect(move(s, 1)).toEqual({ kind: "push", crate: 1, from: 9, to: 10 });
    expect(move(s, 1)).toEqual({ kind: "push", crate: 1, from: 10, to: 11, hatch: { paid: true } });
    expect(s.crates[1]).toBe(-1);
    expect(russetWaiting(s)).toBe(false);
    expect(s.russetGot).toBe(true);
    expect(s.russets).toBe(1);
    // The hedgehog walks over the hatch.
    expect(move(s, 1).kind).toBe("walk");
    expect(s.worker).toBe(11);
    // Undone, the russets come back up; sent down again, they don't pay twice.
    undo(s);
    undo(s);
    expect(s.crates[1]).toBe(10);
    expect(move(s, 1)).toMatchObject({ hatch: { paid: false } });
    expect(s.russets).toBe(1);
  });

  it("are left out of the order: it is done with them anywhere", () => {
    const s = cellar([
      "#######",
      "#@c.x.#",
      "#..r.h#",
      "#######",
    ]);
    expect(isSolved(s)).toBe(false);
    move(s, 1);
    move(s, 1);
    expect(isSolved(s)).toBe(true);
    const r = finishPuzzle(s)!;
    expect(r.fruit).toBeGreaterThan(0);
    expect(s.russetGot).toBeUndefined();
  });

  it("are solved around, or down the hatch when asked", () => {
    const s = cellar([
      "#######",
      "#@c.x.#",
      "#.r..h#",
      "#.....#",
      "#######",
    ]);
    const plain = solve(s.puzzle, s)!;
    expect(plain).toHaveLength(2);
    const down = solve(s.puzzle, s, 200_000, true)!;
    expect(down.length).toBeGreaterThan(plain.length);
    playPushes(s, down);
    expect(s.crates[1]).toBe(-1);
    expect(isSolved(s)).toBe(true);
    // The hint leaves them be.
    const t = cellar(["#######", "#@c.x.#", "#.r..h#", "#.....#", "#######"]);
    expect(hint(t)).toMatchObject({ kind: "push", crate: 0 });
  });

  it("come in some cellars from the second stage on, always solvable both ways", () => {
    let seen = 0;
    for (let seed = 1; seed < 30; seed++) {
      expect(newCider(seed, 1).puzzle.russet).toBeUndefined();
      const s = newCider(seed, RUSSET_STAGE + (seed % 4));
      const p = s.puzzle;
      if (p.russet === undefined) continue;
      seen++;
      expect(p.russet).toBe(p.crates.length - 1);
      expect(p.goals).toHaveLength(p.crates.length - 1);
      expect(p.goals).not.toContain(p.hatch);
      expect(solve(p, s)!.length).toBe(p.pushes);
      expect(solve(p, s, 200_000, true)!.length).toBeGreaterThanOrEqual(p.pushes);
    }
    expect(seen).toBeGreaterThan(2);
    expect(russetPay(MAX_TIER).fruit!).toBeGreaterThan(russetPay(2).fruit!);
  });

  it("are only added where they leave the order solvable", () => {
    const s = cellar(["#####", "#@cx#", "#####"]);
    addRussets({ rngState: 3 }, s.puzzle, solve(s.puzzle, s)!);
    expect(s.puzzle.russet).toBeUndefined();
  });

  it("save, even when gone down the hatch", () => {
    const s = cellar([
      "#######",
      "#@r.h.#",
      "#.c.x.#",
      "#######",
    ]);
    move(s, 1);
    move(s, 1);
    const back = parseCider(JSON.parse(JSON.stringify(s)))!;
    expect(back.puzzle.russet).toBe(1);
    expect(back.puzzle.hatch).toBe(11);
    expect(back.crates).toEqual([16, -1]);
    expect(back.russetGot).toBe(true);
    expect(back.history).toHaveLength(2);
    // Only the russets may be gone.
    const raw = JSON.parse(JSON.stringify(s));
    raw.crates = [-1, 10];
    expect(parseCider(raw)!.crates).toEqual(s.puzzle.crates);
  });
});

describe("cider press saves", () => {
  it("round-trips through JSON", () => {
    const s = newCider(9, 3);
    const h = hint(s);
    if (h?.kind === "push") playPushes(s, [h]);
    const back = parseCider(JSON.parse(JSON.stringify(s)), 3)!;
    expect(back).toEqual(s);
  });

  it("replaces a broken cellar but keeps progress, and resets a broken pose", () => {
    const back = parseCider({ rngState: 5, solved: 4, puzzle: { cols: 2 } })!;
    expect(back.solved).toBe(4);
    expect(back.crates.length).toBeGreaterThan(0);
    expect(parseCider(null)).toBeNull();
    const s = newCider(11);
    const raw = JSON.parse(JSON.stringify(s));
    raw.crates = [0, 0];
    const fixed = parseCider(raw)!;
    expect(fixed.crates).toEqual(s.puzzle.crates);
  });

  it("is registered as a trade paying fruit", () => {
    expect(cider.produces).toEqual(["fruit"]);
  });
});
