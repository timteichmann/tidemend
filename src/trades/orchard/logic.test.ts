// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { getSprite } from "../../engine/sprites";
import {
  BASKET_SLOTS, COLS, GOLDEN_AT, KINDS, KIND_DEFS, ROWS, TRICKLE, TASK_DEFS, fillOrder, findGroups, findMove, findRuns, fixed, goldenDown, goldenPay, idx, isTask, kindsInPlay, makeBasket, newBoard,
  newOrchard, obstaclesFor, rampOf, parseOrchard, reshuffle, specialFor, spriteFor, sprout, trySwap, type Kind, type OrchardState, type Tile,
} from "./logic";
import "./sprites";

const LETTER: Record<string, Kind> = { a: "apple", p: "pear", u: "plum", m: "mint", c: "chamomile", l: "lavender" };

/**
 * The base pattern (x + 2y) % 6 has no lines and no moves at all; tests
 * override a few cells to set up exactly the move they need.
 */
function base(): Tile[] {
  const t: Tile[] = [];
  for (let y = 0; y < ROWS; y++) for (let x = 0; x < COLS; x++) t.push({ kind: KINDS[(x + 2 * y) % 6]! });
  return t;
}

function setup(over: Record<string, string> = {}): OrchardState {
  const s = newOrchard(5);
  s.tiles = base();
  for (const [at, v] of Object.entries(over)) {
    const [x, y] = at.split(",").map(Number) as [number, number];
    // "a:row" is a special, "a:bramble" a brambled apple, "x" a stone and "x:1" a cracked one, "g" the golden apple.
    const [letter, special] = v.split(":");
    if (letter === "g") s.tiles[idx(x, y)] = { kind: "apple", golden: true };
    else if (letter === "x") s.tiles[idx(x, y)] = { kind: "apple", stone: special ? Number(special) : 2 };
    else if (special === "bramble") s.tiles[idx(x, y)] = { kind: LETTER[letter!]!, bramble: true };
    else s.tiles[idx(x, y)] = { kind: LETTER[letter!]!, ...(special ? { special: special as Tile["special"] } : {}) };
  }
  expect(findRuns(s.tiles)).toEqual([]);
  return s;
}

const kinds = (s: OrchardState) => s.tiles.map((t) => t.kind);

describe("orchard board", () => {
  it("starts without lines but with a move, for many seeds", () => {
    for (let seed = 1; seed < 60; seed++) {
      const s = newOrchard(seed);
      expect(s.tiles).toHaveLength(COLS * ROWS);
      expect(findRuns(s.tiles)).toEqual([]);
      expect(findMove(s.tiles)).not.toBeNull();
      expect(s.baskets).toHaveLength(BASKET_SLOTS);
    }
  });

  it("is deterministic for a seed", () => {
    expect(kinds(newOrchard(9))).toEqual(kinds(newOrchard(9)));
  });

  it("rejects swaps that make no line, or that are not neighbours", () => {
    const s = setup();
    const before = kinds(s);
    expect(trySwap(s, idx(0, 0), idx(1, 0))).toBeNull();
    expect(trySwap(s, idx(0, 0), idx(2, 0))).toBeNull();
    expect(trySwap(s, idx(6, 0), idx(0, 1))).toBeNull(); // wraps around a row edge
    expect(kinds(s)).toEqual(before);
  });

  it("finds lines of 3, 4 and 5 and joins L/T shapes", () => {
    const t: (Tile | null)[] = new Array(COLS * ROWS).fill(null);
    const put = (x: number, y: number, k: Kind) => (t[idx(x, y)] = { kind: k });
    for (let x = 0; x < 3; x++) put(x, 0, "apple");
    for (let x = 0; x < 4; x++) put(x, 2, "pear");
    for (let y = 3; y < 8; y++) put(6, y, "plum");
    // L: corner at (0,7).
    for (let x = 0; x < 3; x++) put(x, 7, "mint");
    for (let y = 5; y < 7; y++) put(0, y, "mint");
    const groups = findGroups(t);
    const by = (k: Kind) => groups.find((g) => g.kind === k)!;
    expect(groups).toHaveLength(4);
    expect(specialFor(by("apple"))).toBeNull();
    expect(specialFor(by("pear"))).toEqual({ i: idx(1, 2), special: "row" });
    expect(specialFor(by("plum"))).toEqual({ i: idx(6, 5), special: "sun" });
    expect(by("mint").cells).toHaveLength(5);
    expect(specialFor(by("mint"))).toEqual({ i: idx(0, 7), special: "sun" });
    // Specials go where the player moved, if that is part of the group.
    expect(specialFor(by("pear"), [idx(3, 2)])).toEqual({ i: idx(3, 2), special: "row" });
  });

  it("clears a line, drops tiles down and refills from the top", () => {
    // Row 6: a a u ...; an apple below the plum at (2,7).
    const s = setup({ "1,6": "a", "2,7": "a", "0,7": "l", "0,4": "l", "0,5": "l" });
    const above = s.tiles[idx(1, 5)]!;
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    expect(r).not.toBeNull();
    const first = r.steps[0]!;
    expect(first.cleared.map((c) => c.i).sort((a, b) => a - b)).toEqual([idx(0, 6), idx(1, 6), idx(2, 6)]);
    // The tile above (1,6) fell one row; a new tile dropped in at the top.
    expect(first.falls).toContainEqual({ i: idx(1, 6), from: 5, tile: above });
    expect(first.falls.some((f) => f.i === idx(1, 0) && f.from === -1)).toBe(true);
    expect(s.tiles.every((t) => t !== null)).toBe(true);
    expect(findRuns(s.tiles)).toEqual([]);
  });

  it("chains cascades when fallen tiles line up", () => {
    // Clearing row 6 drops the lavenders in column 0 onto the one at the bottom.
    const s = setup({ "1,6": "a", "2,7": "a", "0,7": "l", "0,4": "l", "0,5": "l" });
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    expect(r.steps.length).toBeGreaterThanOrEqual(2);
    const second = r.steps[1]!.cleared.map((c) => c.i);
    expect(second).toEqual(expect.arrayContaining([idx(0, 5), idx(0, 6), idx(0, 7)]));
    expect(findRuns(s.tiles)).toEqual([]);
  });

  it("settles every move and never gets stuck over long play", () => {
    for (let seed = 1; seed < 15; seed++) {
      const s = newOrchard(seed);
      for (let m = 0; m < 40; m++) {
        const mv = findMove(s.tiles)!;
        expect(trySwap(s, mv[0], mv[1])).not.toBeNull();
        expect(findRuns(s.tiles)).toEqual([]);
        expect(findMove(s.tiles)).not.toBeNull();
      }
    }
  });

  it("reshuffles a stuck board into one with a move and no lines", () => {
    const s = setup();
    expect(findMove(s.tiles)).toBeNull();
    const before = kinds(s);
    const perm = reshuffle(s);
    expect(findRuns(s.tiles)).toEqual([]);
    expect(findMove(s.tiles)).not.toBeNull();
    expect([...kinds(s)].sort()).toEqual([...before].sort());
    perm.forEach((from, to) => expect(s.tiles[to]!.kind).toBe(before[from]));
  });

  it("reshuffles after a move that leaves no moves", () => {
    // Search seeds for a move result with a shuffle; the board must be playable afterwards.
    let found = false;
    for (let seed = 1; seed < 60 && !found; seed++) {
      // All six kinds in play: with four, boards almost never get stuck.
      const s = newOrchard(seed);
      s.stage = 4;
      s.tiles = newBoard(s);
      for (let m = 0; m < 60 && !found; m++) {
        const mv = findMove(s.tiles)!;
        const r = trySwap(s, mv[0], mv[1])!;
        if (r.shuffle) {
          found = true;
          expect(r.shuffle).toHaveLength(COLS * ROWS);
          expect(findMove(s.tiles)).not.toBeNull();
        }
      }
    }
    expect(found).toBe(true);
  });
});

describe("orchard specials", () => {
  it("a line of four leaves a bee that clears its row when matched", () => {
    // Row 6: a a u a with an apple below the plum.
    const s = setup({ "1,6": "a", "3,6": "a", "2,7": "a" });
    const r = trySwap(s, idx(2, 7), idx(2, 6))!;
    expect(r.steps[0]!.created).toEqual([{ i: idx(2, 6), tile: { kind: "apple", special: "row" } }]);
    expect(s.tiles[idx(2, 7)]).toEqual({ kind: "plum" });

    // A vertical line of four makes a column bee.
    const v = setup({ "0,4": "l", "0,5": "l", "0,7": "l", "1,6": "l" });
    const rv = trySwap(v, idx(1, 6), idx(0, 6))!;
    expect(rv.steps[0]!.created).toEqual([{ i: idx(0, 6), tile: { kind: "lavender", special: "col" } }]);

    // A bee cleared by a match fires along its line.
    const s3 = setup({ "0,6": "a:row", "1,6": "a", "2,7": "a" });
    const r3 = trySwap(s3, idx(2, 7), idx(2, 6))!;
    expect(r3.steps[0]!.effects).toContainEqual({ type: "row", at: idx(0, 6) });
    const cleared = r3.steps[0]!.cleared.map((c) => c.i);
    for (let x = 0; x < COLS; x++) expect(cleared).toContain(idx(x, 6));
  });

  it("a sunbeam swapped with a neighbour clears every tile of that kind", () => {
    const s = setup({ "3,3": "a:sun" });
    const target = s.tiles[idx(4, 3)]!.kind;
    const count = s.tiles.filter((t) => t.kind === target && t.special !== "sun").length;
    const r = trySwap(s, idx(3, 3), idx(4, 3))!;
    expect(r).not.toBeNull();
    const first = r.steps[0]!;
    expect(first.effects[0]).toMatchObject({ type: "sun", target });
    expect(first.cleared.filter((c) => c.tile.kind === target && c.tile.special !== "sun")).toHaveLength(count);
    expect(first.cleared.some((c) => c.tile.special === "sun")).toBe(true);
  });

  it("two sunbeams clear the whole board", () => {
    const s = setup({ "3,3": "a:sun", "4,3": "p:sun" });
    const r = trySwap(s, idx(3, 3), idx(4, 3))!;
    expect(r.steps[0]!.cleared).toHaveLength(COLS * ROWS);
  });

  it("a line of five or an L shape leaves a sunbeam", () => {
    // Row 6: a a u a a, apple below the plum.
    const s = setup({ "0,6": "a", "1,6": "a", "3,6": "a", "4,6": "a", "2,7": "a", "4,7": "u" });
    const r = trySwap(s, idx(2, 7), idx(2, 6))!;
    expect(r.steps[0]!.created[0]).toEqual({ i: idx(2, 6), tile: { kind: "apple", special: "sun" } });
    // L: apples at (0,4),(0,5) above and (1,6),(2,6) right of (0,6); swap an apple into (0,6).
    const l = setup({ "0,3": "m", "0,4": "a", "0,5": "a", "1,6": "a", "2,6": "a", "0,7": "a", "0,6": "m" });
    const rl = trySwap(l, idx(0, 7), idx(0, 6))!;
    expect(rl.steps[0]!.created[0]).toEqual({ i: idx(0, 6), tile: { kind: "apple", special: "sun" } });
  });
});

describe("orchard obstacles", () => {
  it("brambled tiles and stones can't be swapped", () => {
    const s = setup({ "1,6": "a:bramble", "2,7": "a", "3,3": "x" });
    expect(trySwap(s, idx(1, 6), idx(1, 7))).toBeNull();
    expect(trySwap(s, idx(3, 3), idx(4, 3))).toBeNull();
    expect(trySwap(s, idx(3, 3), idx(3, 4))).toBeNull();
    // (2,7) is plain, so moving it up into the row still works.
    expect(findMove(s.tiles)).not.toBeNull();
  });

  it("a line through a bramble cuts it free; the tile stays and isn't collected", () => {
    const s = setup({ "0,6": "a:bramble", "1,6": "a", "2,7": "a" });
    s.baskets[0] = { id: 99, patron: "Fern", wants: [{ kind: "apple", n: 10, have: 0 }], reward: { fruit: 4 } };
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    const first = r.steps[0]!;
    expect(first.cleared.map((c) => c.i).sort((a, b) => a - b)).toEqual([idx(1, 6), idx(2, 6)]);
    expect(first.cut).toEqual([{ i: idx(0, 6), tile: { kind: "apple" } }]);
    expect(s.baskets[0]!.wants[0]!.have).toBe(2);
    // It stays put while its neighbours fall.
    expect(first.falls.some((f) => f.i === idx(0, 6) || f.from === 6 && f.i % COLS === 0)).toBe(false);
  });

  it("no special lands on a brambled tile", () => {
    // Row 6: a a u a with the first apple brambled; swapping an apple in at (2,6) makes four.
    const s = setup({ "0,6": "a:bramble", "1,6": "a", "3,6": "a", "2,7": "a" });
    const r = trySwap(s, idx(2, 7), idx(2, 6))!;
    expect(r.steps[0]!.created).toEqual([{ i: idx(2, 6), tile: { kind: "apple", special: "row" } }]);
  });

  it("matches beside a stone crack then break it, and produce falls past it", () => {
    // Row 6: a a [a] after the swap; stone above (1,6).
    const s = setup({ "1,6": "a", "2,7": "a", "1,5": "x" });
    const above = s.tiles[idx(1, 4)]!;
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    const first = r.steps[0]!;
    expect(first.chipped).toEqual([{ i: idx(1, 5), tile: { kind: "apple", stone: 1 } }]);
    expect(s.tiles[idx(1, 5)]).toEqual({ kind: "apple", stone: 1 });
    // The tile above the stone slipped past it into the gap below.
    expect(first.falls).toContainEqual({ i: idx(1, 6), from: 4, tile: above });

    const c = setup({ "1,6": "a", "2,7": "a", "1,5": "x:1" });
    const rc = trySwap(c, idx(2, 6), idx(2, 7))!;
    expect(rc.steps[0]!.chipped).toEqual([{ i: idx(1, 5), tile: null }]);
    expect(c.tiles.some((t) => t.stone)).toBe(false);
  });

  it("a bee cuts brambles and chips stones on its line", () => {
    const s = setup({ "0,6": "a:row", "1,6": "a", "2,7": "a", "4,6": "m:bramble", "5,6": "x" });
    const r = trySwap(s, idx(2, 7), idx(2, 6))!;
    const first = r.steps[0]!;
    expect(first.cut.map((c) => c.i)).toEqual([idx(4, 6)]);
    expect(first.chipped.map((c) => c.i)).toEqual([idx(5, 6)]);
    expect(first.cleared.map((c) => c.i)).not.toContain(idx(4, 6));
  });

  it("grows obstacles with the building's stage and tops them up on delivery", () => {
    expect(obstaclesFor(0)).toEqual({ brambles: 0, stones: 0 });
    expect(obstaclesFor(14).brambles).toBeGreaterThan(obstaclesFor(4).brambles);
    for (let seed = 1; seed < 30; seed++) {
      const s = newOrchard(seed);
      expect(s.tiles.some(fixed)).toBe(false);
      s.stage = 5;
      const cells = sprout(s);
      const want = obstaclesFor(14);
      expect(s.tiles.filter((t) => t.bramble)).toHaveLength(want.brambles);
      expect(s.tiles.filter((t) => t.stone)).toHaveLength(want.stones);
      expect(cells).toHaveLength(want.brambles + want.stones);
      expect(findMove(s.tiles)).not.toBeNull();
      expect(sprout(s)).toEqual([]);
    }
  });

  it("keeps obstacles in place when reshuffling", () => {
    const s = setup({ "0,0": "x", "3,4": "u:bramble" });
    expect(findMove(s.tiles)).toBeNull();
    const perm = reshuffle(s);
    expect(perm[idx(0, 0)]).toBe(idx(0, 0));
    expect(perm[idx(3, 4)]).toBe(idx(3, 4));
    expect(s.tiles[idx(0, 0)]!.stone).toBe(2);
    expect(s.tiles[idx(3, 4)]!.bramble).toBe(true);
    expect(findMove(s.tiles)).not.toBeNull();
  });

  it("settles and never gets stuck over long play with obstacles", () => {
    for (let seed = 1; seed < 12; seed++) {
      const s = newOrchard(seed);
      s.stage = 5;
      s.tiles = newBoard(s);
      sprout(s);
      for (let m = 0; m < 60; m++) {
        const mv = findMove(s.tiles)!;
        expect(trySwap(s, mv[0], mv[1])).not.toBeNull();
        expect(findRuns(s.tiles)).toEqual([]);
        expect(findMove(s.tiles)).not.toBeNull();
        expect(s.tiles.every((t) => !!t && !(t.bramble && t.special))).toBe(true);
      }
    }
  });
});

describe("orchard baskets", () => {
  it("cleared tiles fill baskets, and a full basket is delivered and replaced", () => {
    const s = setup({ "1,6": "a", "2,7": "a" });
    s.baskets[0] = { id: 99, patron: "Fern", wants: [{ kind: "apple", n: 3, have: 0 }], reward: { fruit: 4 } };
    s.baskets[1] = { id: 98, patron: "Ivy", wants: [{ kind: "apple", n: 10, have: 0 }], reward: { fruit: 5 } };
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    const apples = r.steps[0]!.cleared.filter((c) => c.tile.kind === "apple");
    expect(apples.map((c) => c.basket)).toEqual([0, 0, 0]);
    expect(r.deliveries).toHaveLength(1);
    expect(r.deliveries[0]).toMatchObject({ slot: 0, reward: { fruit: 4 } });
    expect(s.delivered).toBe(1);
    expect(s.baskets[0]!.id).not.toBe(99);
    expect(s.baskets[1]!.wants[0]!.have).toBe(0);
  });

  it("overflow goes to the next basket that wants the kind", () => {
    const s = setup({ "1,6": "a", "2,7": "a" });
    s.baskets[0] = { id: 99, patron: "Fern", wants: [{ kind: "apple", n: 5, have: 4 }], reward: { fruit: 4 } };
    s.baskets[1] = { id: 98, patron: "Ivy", wants: [{ kind: "apple", n: 10, have: 0 }], reward: { fruit: 5 } };
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    expect(r.steps[0]!.cleared.filter((c) => c.tile.kind === "apple").map((c) => c.basket)).toEqual([0, 1, 1]);
  });

  it("fills the focused basket first, then the others left to right", () => {
    const s = setup({ "1,6": "a", "2,7": "a" });
    s.baskets[0] = { id: 99, patron: "Fern", wants: [{ kind: "apple", n: 10, have: 0 }], reward: { fruit: 4 } };
    s.baskets[1] = { id: 98, patron: "Ivy", wants: [{ kind: "mint", n: 10, have: 0 }], reward: { fruit: 5 } };
    s.baskets[2] = { id: 97, patron: "Otto", wants: [{ kind: "apple", n: 2, have: 0 }], reward: { fruit: 5 } };
    s.focus = 2;
    expect(fillOrder(s)).toEqual([2, 0, 1]);
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    expect(r.steps[0]!.cleared.filter((c) => c.tile.kind === "apple").map((c) => c.basket)).toEqual([2, 2, 0]);
  });

  it("starts with four kinds and brings in the rest over the first baskets", () => {
    const s = newOrchard(3);
    expect(new Set(s.tiles.map((t) => t.kind)).size).toBe(4);
    expect(kindsInPlay(0)).toHaveLength(4);
    expect(kindsInPlay(2)).toHaveLength(5);
    expect(kindsInPlay(5)).toHaveLength(6);
    for (let seed = 1; seed < 50; seed++) {
      const e = newOrchard(seed);
      for (const w of makeBasket(e).wants) expect(kindsInPlay(0)).toContain(w.kind);
    }
  });

  it("pays 15-60 fruit and herbs in proportion, plus an occasional trickle, growing with the stage", () => {
    let trickles = 0;
    const N = 400;
    for (let seed = 1; seed <= N; seed++) {
      const s = newOrchard(seed);
      s.stage = 1 + (seed % 5);
      const b = makeBasket(s);
      const total = b.wants.reduce((a, w) => a + (isTask(w.kind) ? TASK_DEFS[w.kind].worth * w.n : w.n), 0);
      const main = (b.reward.fruit ?? 0) + (b.reward.herbs ?? 0);
      expect(main).toBeGreaterThanOrEqual(15);
      expect(main).toBeLessThanOrEqual(60);
      expect(new Set(b.wants.map((w) => w.kind)).size).toBe(b.wants.length);
      if (b.wants.every((w) => !isTask(w.kind) && KIND_DEFS[w.kind].resource === "fruit")) expect(b.reward.herbs ?? 0).toBe(0);
      if (b.wants.every((w) => !isTask(w.kind) && KIND_DEFS[w.kind].resource === "herbs")) expect(b.reward.fruit ?? 0).toBe(0);
      expect(b.wants.length).toBeLessThanOrEqual(3);
      expect(b.wants.filter((w) => !isTask(w.kind)).length).toBeGreaterThanOrEqual(1);
      if (TRICKLE.some((id) => (b.reward[id] ?? 0) > 0)) trickles++;
      expect(total).toBeGreaterThanOrEqual(9);
    }
    expect(trickles / N).toBeGreaterThan(0.25);
    expect(trickles / N).toBeLessThan(0.45);
    const early = newOrchard(1);
    const late = newOrchard(1);
    late.stage = 4;
    const size = (s: OrchardState) => makeBasket(s).wants.reduce((a, w) => a + (isTask(w.kind) ? TASK_DEFS[w.kind].worth * w.n : w.n), 0);
    expect(size(late)).toBeGreaterThan(size(early) + 30);
  });
});

describe("orchard tasks", () => {
  it("later baskets sometimes ask for tasks, only for obstacles the board can hold", () => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const s = newOrchard(seed);
      s.stage = 1;
      expect(makeBasket(s).wants.some((w) => isTask(w.kind))).toBe(false);
      s.stage = 2 + (seed % 4);
      for (const w of makeBasket(s).wants) {
        if (!isTask(w.kind)) continue;
        seen.add(w.kind);
        const obs = obstaclesFor(rampOf(s));
        if (w.kind === "bramble") expect(w.n).toBeLessThanOrEqual(obs.brambles);
        if (w.kind === "stone") expect(w.n).toBeLessThanOrEqual(obs.stones);
      }
    }
    expect([...seen].sort()).toEqual(["bee", "bramble", "stone", "sun"]);
  });

  it("bees, sunbeams, cut brambles and broken stones count toward baskets", () => {
    const s = setup({ "0,6": "a:row", "1,6": "a", "2,7": "a", "4,6": "m:bramble", "5,6": "x:1" });
    s.baskets[0] = { id: 99, patron: "Fern", wants: [{ kind: "bee", n: 1, have: 0 }, { kind: "mint", n: 30, have: 0 }], reward: { fruit: 4 } };
    s.baskets[1] = { id: 98, patron: "Ivy", wants: [{ kind: "bramble", n: 2, have: 0 }, { kind: "stone", n: 2, have: 0 }], reward: { fruit: 5 } };
    s.focus = 1;
    const r = trySwap(s, idx(2, 7), idx(2, 6))!;
    const tasks = r.steps[0]!.tasks;
    expect(tasks).toContainEqual({ i: idx(0, 6), task: "bee", basket: 0 });
    expect(tasks).toContainEqual({ i: idx(4, 6), task: "bramble", basket: 1 });
    expect(tasks).toContainEqual({ i: idx(5, 6), task: "stone", basket: 1 });
    expect(s.baskets[0]!.wants[0]!.have).toBe(1);
    expect(s.baskets[1]!.wants.map((w) => w.have)).toEqual([1, 1]);
  });

  it("regrows obstacles while a basket still asks for them", () => {
    const s = setup({ "1,6": "a", "2,7": "a" });
    s.stage = 4;
    s.baskets[0] = { id: 99, patron: "Fern", wants: [{ kind: "stone", n: 2, have: 0 }], reward: { fruit: 4 } };
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    expect(r.deliveries).toHaveLength(0);
    expect(s.tiles.filter((t) => t.stone)).toHaveLength(obstaclesFor(rampOf(s)).stones);
    expect(r.sprouted.length).toBeGreaterThan(0);
  });

  it("saves task wants", () => {
    const s = newOrchard(4);
    s.baskets[0] = { id: 99, patron: "Fern", wants: [{ kind: "sun", n: 1, have: 0 }, { kind: "pear", n: 6, have: 2 }], reward: { herbs: 4 } };
    expect(parseOrchard(JSON.parse(JSON.stringify(s)), s.stage)!.baskets[0]).toEqual(s.baskets[0]);
  });
});

describe("orchard golden apple", () => {
  it("never matches, and a swap that only moves it is refused", () => {
    const s = setup({ "0,6": "a", "1,6": "a", "2,6": "g" });
    expect(findRuns(s.tiles)).toEqual([]);
    // Swapping it with the mint beside it makes no line anywhere.
    expect(trySwap(s, idx(2, 6), idx(3, 6))).toBeNull();
    // A sunbeam can't be swapped with it.
    const sun = setup({ "3,3": "g", "4,3": "a:sun" });
    expect(trySwap(sun, idx(3, 3), idx(4, 3))).toBeNull();
  });

  it("falls with the produce and is picked once nothing but obstacles lies below", () => {
    // Row 7: a a, and an apple above the chamomile at (2,7); the golden apple sits at (1,6).
    const s = setup({ "0,7": "a", "1,7": "a", "2,6": "a", "1,6": "g" });
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    expect(r).not.toBeNull();
    const picked = r.steps.flatMap((st) => st.picked);
    expect(picked).toHaveLength(1);
    expect(picked[0]!.i).toBe(idx(1, 7));
    expect(r.golden).toEqual(goldenPay(s));
    expect(s.golden).toBe(1);
    expect(s.tiles.some((t) => t.golden)).toBe(false);
    // The produce cleared is not counted as golden, and the basket doesn't get it.
    expect(r.steps[0]!.cleared.every((c) => !c.tile.golden)).toBe(true);
  });

  it("is down above a stone or bramble, not above produce", () => {
    const s = setup({ "4,5": "g", "4,6": "x", "4,7": "m:bramble" });
    expect(goldenDown(s.tiles, idx(4, 5))).toBe(true);
    s.tiles[idx(4, 7)] = { kind: "mint" };
    expect(goldenDown(s.tiles, idx(4, 5))).toBe(false);
  });

  it("bees pass over it", () => {
    const s = setup({ "0,6": "a:row", "1,6": "a", "2,7": "a", "4,6": "g" });
    const r = trySwap(s, idx(2, 7), idx(2, 6))!;
    expect(r.steps[0]!.cleared.map((c) => c.i)).not.toContain(idx(4, 6));
    expect(s.tiles.filter((t) => t.golden)).toHaveLength(1);
  });

  it("is shaken loose by deliveries from the second stage on, one at a time, and pays more later", () => {
    let picked = 0;
    for (let seed = 1; seed < 8; seed++) {
      const s = newOrchard(seed, seed % 2 ? 2 : 5);
      expect(rampOf(s)).toBeGreaterThanOrEqual(GOLDEN_AT);
      for (let m = 0; m < 300; m++) {
        const mv = findMove(s.tiles)!;
        const r = trySwap(s, mv[0], mv[1])!;
        expect(r).not.toBeNull();
        expect(s.tiles.filter((t) => t.golden).length + (s.goldenDue ? 1 : 0)).toBeLessThanOrEqual(1);
        // Every apple that is down has been picked before the move ends.
        expect(s.tiles.some((_, i) => goldenDown(s.tiles, i))).toBe(false);
        if (r.golden) picked++;
      }
    }
    expect(picked).toBeGreaterThan(0);
    // None at the first stage.
    const first = newOrchard(3, 1);
    for (let m = 0; m < 200; m++) {
      const mv = findMove(first.tiles)!;
      trySwap(first, mv[0], mv[1]);
      expect(first.goldenDue || first.tiles.some((t) => t.golden)).toBeFalsy();
    }
    expect(goldenPay(newOrchard(1, 5)).fruit!).toBeGreaterThan(goldenPay(newOrchard(1, 2)).fruit!);
  });

  it("drops in with the next produce when due, never straight to the bottom", () => {
    const s = setup({ "0,7": "a", "1,7": "a", "2,6": "a" });
    s.stage = 2;
    s.goldenDue = true;
    const r = trySwap(s, idx(2, 6), idx(2, 7))!;
    const fell = r.steps[0]!.falls.find((f) => f.tile.golden)!;
    expect(fell.from).toBeLessThan(0);
    expect(s.goldenDue).toBeUndefined();
    expect(s.tiles.filter((t) => t.golden)).toHaveLength(1);
  });

  it("saves and keeps only one", () => {
    const s = setup({ "3,2": "g", "5,5": "g" });
    s.goldenDue = true;
    s.golden = 4;
    const back = parseOrchard(JSON.parse(JSON.stringify(s)))!;
    expect(back.tiles.filter((t) => t.golden)).toHaveLength(1);
    expect(back.tiles[idx(3, 2)]!.golden).toBe(true);
    expect(back.goldenDue).toBe(true);
    expect(back.golden).toBe(4);
  });
});

describe("orchard saves", () => {
  it("round-trips through JSON", () => {
    const s = newOrchard(11);
    const mv = findMove(s.tiles)!;
    trySwap(s, mv[0], mv[1]);
    const back = parseOrchard(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back).toEqual(s);
    // Same RNG state: the same move gives the same result.
    const m2 = findMove(s.tiles)!;
    expect(trySwap(back, m2[0], m2[1])).toEqual(trySwap(s, m2[0], m2[1]));
  });

  it("rejects or repairs bad data", () => {
    expect(parseOrchard(null)).toBeNull();
    expect(parseOrchard("x")).toBeNull();
    expect(parseOrchard({ tiles: [], baskets: [] })).toBeNull();
    const s = newOrchard(3);
    const raw = JSON.parse(JSON.stringify(s));
    raw.tiles[4] = { kind: "durian" };
    expect(parseOrchard(raw)).toBeNull();

    const fix = JSON.parse(JSON.stringify(s));
    fix.tiles[0] = { kind: "apple", special: "laser" };
    fix.baskets = [{ id: 1, patron: "X", wants: [{ kind: "nope", n: 3 }], reward: {} }, { id: 2, patron: "Y", wants: [{ kind: "mint", n: 1e9 }], reward: {} },
      { id: 3, patron: "Z", wants: [{ kind: "mint", n: 5, have: 50 }], reward: { fruit: 3, gold: 9 } }, "junk"];
    fix.delivered = -4;
    fix.focus = 7;
    fix.tiles[1] = { kind: "pear", bramble: true };
    fix.tiles[2] = { kind: "plum", stone: 1 };
    fix.tiles[3] = { kind: "plum", stone: 9, bramble: "yes" };
    const p = parseOrchard(fix)!;
    expect(p.focus).toBe(0);
    expect(p.tiles.slice(1, 4)).toEqual([{ kind: "pear", bramble: true }, { kind: "plum", stone: 1 }, { kind: "plum" }]);
    expect(p.tiles[0]).toEqual({ kind: "apple" });
    expect(p.baskets).toHaveLength(BASKET_SLOTS);
    expect(p.baskets.every((b) => b.wants.every((w) => w.have < w.n))).toBe(true);
    expect(p.delivered).toBe(0);
  });

  it("reshuffles a saved board that is stuck or has lines", () => {
    const s = setup();
    const p = parseOrchard(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(findMove(p.tiles)).not.toBeNull();
    expect(findRuns(p.tiles)).toEqual([]);
  });
});

describe("orchard sprites", () => {
  it("has a 16x16 sprite for every kind and the sunbeam", () => {
    for (const k of KINDS) expect(getSprite(spriteFor({ kind: k }))).toMatchObject({ w: 16, h: 16 });
    expect(getSprite(spriteFor({ kind: "apple", special: "sun" }))).toMatchObject({ w: 16, h: 16 });
    expect(getSprite(spriteFor({ kind: "apple", golden: true }))).toMatchObject({ w: 16, h: 16 });
  });
});
