// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import type { PaletteKey } from "../../engine/palette";
import {
  MAX_SIZE, MIN_SIZE, UNDOS, colorCounts, enlarge, currentPlay, cutSpools, finishPuzzle, fitsFewerSlots, groundAt, isDone, isFree,
  isStuck, knit, makeBasket, makePicture, makePuzzle, newCroft, nextInput, parseCroft, prepareNext, randomDeal, replay, restart, solve, stageFor, rampFor, twoTone,
  startPlay, take, tapColumn, trapRate, undo, type CroftState, type Ground, type Puzzle, type Spool,
} from "./logic";

/** A cream square with a red stitch in the middle. */
const DOT = ["fff", "fif", "fff"];

function puzzle(rows: string[], columns: Spool[][], slots: number): Puzzle {
  return { motif: "test", name: "a test", patron: "Tove", garment: "SCARF", rows, columns, slots, solution: [], reward: { cloth: 3 } };
}

describe("croft pictures", () => {
  it("knits a motif onto whatever goes around it", () => {
    const rows = knit(["i.", ".i"], 2, (r, c, size) => (Math.min(r, c, size - 1 - r, size - 1 - c) === 0 ? "3" : "f"));
    expect(rows).toEqual([
      "333333",
      "3ffff3",
      "3fiff3",
      "3ffif3",
      "3ffff3",
      "333333",
    ]);
  });

  it("weaves two wools into the ground in stripes, checks, halves and dots", () => {
    const show = (g: Ground, v: number) => knit([], 2, (r, c, size) => groundAt(g, ["f", "i"], v, r, c, size));
    expect(show("rows", 0)).toEqual(["ffff", "iiii", "ffff", "iiii"]);
    expect(show("cols", 1)).toEqual(["ffii", "ffii", "ffii", "ffii"]);
    expect(show("check", 0)).toEqual(["fifi", "ifif", "fifi", "ifif"]);
    expect(show("diag", 1)).toEqual(["ffii", "fiif", "iiff", "iffi"]);
    expect(show("halves", 0)).toEqual(["ffii", "ffii", "ffii", "ffii"]);
    expect(show("halves", 1)).toEqual(["fffi", "ffii", "fiii", "iiii"]);
    expect(show("dots", 0)).toEqual(["ffff", "fifi", "ffff", "fifi"]);
  });

  it("weaves three or four wools: stripes and bands cycle, checks and dots take turns", () => {
    const show = (g: Ground, v: number, w: PaletteKey[] = ["f", "i", "n"]) => knit([], 3, (r, c, size) => groundAt(g, w, v, r, c, size));
    expect(show("rows", 0)).toEqual(["ffffff", "iiiiii", "nnnnnn", "ffffff", "iiiiii", "nnnnnn"]);
    expect(show("diag", 0, ["f", "i", "n", "l"])).toEqual(["finlfi", "inlfin", "nlfinl", "lfinlf", "finlfi", "inlfin"]);
    expect(show("halves", 0)).toEqual(["ffiinn", "ffiinn", "ffiinn", "ffiinn", "ffiinn", "ffiinn"]);
    expect(show("check", 0)).toEqual(["fififi", "nfnfnf", "fififi", "nfnfnf", "fififi", "nfnfnf"]);
    expect(show("dots", 0)).toEqual(["ffffff", "fifnfi", "ffffff", "fnfifn", "ffffff", "fifnfi"]);
  });

  it("weaves more wools into the ground as the player gets on", () => {
    expect(stageFor(0).weave).toBe(2);
    expect(stageFor(20).weave).toBeGreaterThan(3);
    const s = newCroft(9);
    const st = { ...stageFor(20), grounds: ["rows"] as const, borders: ["none"] as const, split: 0, outline: 0 };
    for (let k = 0; k < 5; k++) {
      const { rows, motif } = makePicture(s, st);
      const inMotif = new Set(motif.rows.join(""));
      expect([...colorCounts(rows).keys()].filter((c) => !inMotif.has(c))).toHaveLength(st.weave);
    }
  });

  it("starts on plain grounds, then patterned grounds and borders in more wools", () => {
    const s = newCroft(5);
    /** Wools used around the motif, not in it. */
    const aroundWools = (solved: number): number => {
      const { rows, motif } = makePicture(s, stageFor(solved));
      const inMotif = new Set(motif.rows.join(""));
      return [...colorCounts(rows).keys()].filter((c) => !inMotif.has(c)).length;
    };
    for (let k = 0; k < 5; k++) expect(aroundWools(0)).toBe(1);
    let wools = 0;
    for (let k = 0; k < 20; k++) {
      const n = aroundWools(20);
      expect(n).toBeGreaterThan(1);
      wools += n;
    }
    expect(wools / 20).toBeGreaterThan(2.5);
  });

  it("knits the biggest motif colours two-tone, in a free shade of them where there is one", () => {
    const used = new Set(["i", "f"]);
    const rows = twoTone(newCroft(1), ["iiii", "iiii", "iiii", "iiii", ".ff."], 2, used);
    const counts = colorCounts(rows.map((r) => r.replaceAll(".", "")));
    expect(counts.get("i")).toBe(8);
    const shade = [...counts.keys()].find((c) => c !== "i" && c !== "f")!;
    expect(["k", "j"]).toContain(shade);
    expect(counts.get(shade)).toBe(8);
    expect(used.has(shade)).toBe(true);
    // Too few stitches of cream to split.
    expect(counts.get("f")).toBe(2);
  });

  it("outlines and two-tones later motifs in more wools", () => {
    /** Average wools of the motif (and its outline) at stage 20, with or without the extras. */
    const motifWools = (extras: boolean) => {
      const s = newCroft(4);
      const st = { ...stageFor(20), grounds: ["plain"] as const, borders: ["none"] as const, ...(extras ? {} : { split: 0, outline: 0 }) };
      let n = 0;
      for (let k = 0; k < 12; k++) n += colorCounts(makePicture(s, st).rows).size - 1;
      return n / 12;
    };
    expect(stageFor(0).split).toBe(0);
    expect(stageFor(0).outline).toBe(0);
    expect(motifWools(true)).toBeGreaterThan(motifWools(false) + 1.5);
  });

  it("cuts each colour into even spools that hold exactly its stitches", () => {
    const rows = knit(["iii", "iii", "iii"], 1, () => "f");
    const spools = cutSpools(rows, 4);
    expect(spools.filter((s) => s.c === "f").map((s) => s.n)).toEqual([4, 4, 4, 4]);
    expect(spools.filter((s) => s.c === "i").map((s) => s.n)).toEqual([4, 5]);
  });
});

describe("croft winding", () => {
  it("frees only stitches on the edge or next to a wound one", () => {
    const play = startPlay(puzzle(DOT, [[]], 1));
    expect(isFree(play, 0)).toBe(true);
    expect(isFree(play, 4)).toBe(false);
    play.grid[1] = null;
    expect(isFree(play, 4)).toBe(true);
  });

  it("unravels from the outside in, and a full spool leaves the winder", () => {
    const p = puzzle(DOT, [[{ c: "f", n: 8 }], [{ c: "i", n: 1 }]], 1);
    const play = startPlay(p);
    const r = take(p, play, 0)!;
    expect(r.slot).toBe(0);
    expect(r.steps.filter((s) => !s.full)).toHaveLength(8);
    expect(r.steps.at(-1)).toMatchObject({ slot: 0, full: true });
    expect(play.slots[0]).toBeNull();
    expect(isFree(play, 4)).toBe(true);
    take(p, play, 1);
    expect(isDone(play)).toBe(true);
  });

  it("puts the next spool in the slot that has been empty longest, not the one just emptied", () => {
    const p = puzzle(DOT, [[{ c: "f", n: 4 }, { c: "f", n: 4 }], [{ c: "i", n: 1 }]], 3);
    const play = startPlay(p);
    expect(take(p, play, 0)!.slot).toBe(0);
    expect(play.slots[0]).toBeNull();
    // Slot 0 has just been emptied; 1 and 2 never held a spool.
    expect(take(p, play, 0)!.slot).toBe(1);
    expect(take(p, play, 1)!.slot).toBe(2);
    expect(isDone(play)).toBe(true);
  });

  it("a spool whose colour is buried waits, and winds once it comes free", () => {
    const p = puzzle(DOT, [[{ c: "i", n: 1 }], [{ c: "f", n: 8 }]], 2);
    const play = startPlay(p);
    expect(take(p, play, 0)!.steps).toEqual([]);
    expect(play.slots[0]).toMatchObject({ c: "i", got: 0 });
    const r = take(p, play, 1)!;
    // The red stitch is pulled in the same go, as soon as the cream around it is gone.
    expect(r.steps.some((s) => s.slot === 0 && s.cell === 4)).toBe(true);
    expect(isDone(play)).toBe(true);
  });

  it("is stuck when every slot holds a spool that cannot wind", () => {
    const p = puzzle(DOT, [[{ c: "i", n: 1 }], [{ c: "f", n: 8 }]], 1);
    const play = startPlay(p);
    take(p, play, 0);
    expect(isStuck(play)).toBe(true);
    expect(take(p, play, 1)).toBeNull();
  });

  it("shares stitches between two spools of one colour", () => {
    const p = puzzle(DOT, [[{ c: "f", n: 4 }, { c: "i", n: 1 }], [{ c: "f", n: 4 }]], 2);
    const play = startPlay(p);
    take(p, play, 0);
    expect(play.left).toBe(5);
    take(p, play, 1);
    expect(play.left).toBe(1);
    take(p, play, 0);
    expect(isDone(play)).toBe(true);
  });

  it("will not take from an empty column", () => {
    const p = puzzle(DOT, [[{ c: "f", n: 8 }, { c: "i", n: 1 }], []], 2);
    expect(take(p, startPlay(p), 1)).toBeNull();
  });
});

describe("croft solver", () => {
  it("finds the order that works, and knows when there is none", () => {
    const p = puzzle(DOT, [[{ c: "i", n: 1 }], [{ c: "f", n: 8 }]], 1);
    expect(solve(p)).toEqual([1, 0]);
    const q = puzzle(DOT, [[{ c: "i", n: 1 }, { c: "f", n: 8 }]], 1);
    expect(solve(q)).toBeNull();
  });
});

describe("croft moves, undo and restart", () => {
  function tiny(): CroftState {
    const s = newCroft(4);
    s.puzzle = puzzle(DOT, [[{ c: "i", n: 1 }], [{ c: "f", n: 4 }, { c: "f", n: 4 }]], 2);
    s.puzzle.solution = [1, 1, 0];
    s.moves = [];
    return s;
  }

  it("records taps and rebuilds the same play from them", () => {
    const s = tiny();
    const play = currentPlay(s);
    tapColumn(s, play, 1);
    tapColumn(s, play, 0);
    expect(s.moves).toEqual([1, 0]);
    expect(currentPlay(s)).toEqual(play);
  });

  it("undoes a limited number of times per picture; restarting refills them", () => {
    const s = tiny();
    const play = currentPlay(s);
    for (let k = 0; k < UNDOS + 1; k++) tapColumn(s, play, k % 2);
    let undone = 0;
    while (undo(s)) undone++;
    expect(undone).toBe(UNDOS);
    expect(s.undosLeft).toBe(0);
    expect(restart(s).left).toBe(9);
    expect(s.moves).toEqual([]);
    expect(s.undosLeft).toBe(UNDOS);
  });

  it("pays for a finished picture and sets out the next", () => {
    const s = tiny();
    expect(finishPuzzle(s)).toBeNull();
    s.moves = [...s.puzzle.solution];
    expect(finishPuzzle(s)).toEqual({ cloth: 3 });
    expect(s.solved).toBe(1);
    expect(s.moves).toEqual([]);
  });

  it("sets out the same next picture whether it was made ahead or not", () => {
    for (let stage = 1; stage <= 5; stage++) {
      const a = newCroft(30 + stage, stage);
      a.solved = 2;
      a.moves = [...a.puzzle.solution];
      a.undosLeft = 1;
      const b = structuredClone(a);
      const ready = prepareNext(nextInput(b));
      expect(finishPuzzle(b, ready)).toEqual(finishPuzzle(a));
      expect(b).toEqual(a);
    }
  });

  it("ignores a picture made ahead from another state", () => {
    const a = newCroft(7, 3);
    a.moves = [...a.puzzle.solution];
    const ready = prepareNext({ ...nextInput(a), rngState: a.rngState + 1 });
    const b = structuredClone(a);
    finishPuzzle(a, ready);
    finishPuzzle(b);
    expect(a).toEqual(b);
  });
});

describe("croft generation", () => {
  it("makes solvable pictures with fitting baskets at every stage", () => {
    const s = newCroft(11);
    for (let k = 0; k < 20; k++) {
      s.stage = 1 + Math.floor(k / 4);
      s.solved = k;
      const t0 = performance.now();
      makePuzzle(s);
      warnIfSlow(`croft puzzle at stage ${s.stage}`, performance.now() - t0, 400);
      const p = s.puzzle;
      const st = stageFor(rampFor(s));
      expect(p.rows.length).toBeGreaterThanOrEqual(MIN_SIZE);
      expect(p.rows.length).toBeLessThanOrEqual(MAX_SIZE);
      expect(p.columns).toHaveLength(st.columns);
      expect(p.slots).toBe(st.slots);
      // The spools hold exactly the picture, colour by colour.
      const held = new Map<string, number>();
      for (const sp of p.columns.flat()) held.set(sp.c, (held.get(sp.c) ?? 0) + sp.n);
      expect(held).toEqual(colorCounts(p.rows));
      const r = replay(p, p.solution);
      expect(r.valid).toBe(p.solution.length);
      expect(isDone(r.play)).toBe(true);
    }
  });

  it("starts gentle and grows: bigger pictures, more columns, fewer slots, harder deals", () => {
    const first = stageFor(0);
    const late = stageFor(20);
    expect(late.motif).toBeGreaterThan(first.motif);
    expect(late.columns).toBeGreaterThan(first.columns);
    expect(late.slots).toBeLessThan(first.slots);
    expect(late.target).toBeGreaterThan(0.6);
    // Never easier further up the ramp.
    for (let k = 1; k < 30; k++) expect(stageFor(k).target, `point ${k}`).toBeGreaterThanOrEqual(stageFor(k - 1).target);
    // Each building stage plays further up; every fourth picture is a breather from the stage below.
    const at = (stage: number, solved: number) => stageFor(rampFor({ stage, solved } as CroftState));
    for (let stage = 2; stage <= 5; stage++) expect(at(stage, 0).target).toBeGreaterThan(at(stage - 1, 0).target);
    expect(at(4, 3)).toEqual(at(3, 0));
    expect(at(4, 30)).toEqual(at(4, 0));
  });

  it("knits bigger pictures at each stage, the motif at double size from the middle stage on", () => {
    expect(enlarge(["ab", "c."], 2)).toEqual(["aabb", "aabb", "cc..", "cc.."]);
    const s = newCroft(31);
    let last = 0;
    for (let stage = 1; stage <= 5; stage++) {
      s.stage = stage;
      s.solved = 0;
      const st = stageFor(rampFor(s));
      const { rows } = makePicture(s, st);
      expect(rows.length, `stage ${stage}`).toBe(st.motif * st.scale + 2 * st.pad);
      expect(rows.length, `stage ${stage}`).toBeGreaterThan(last);
      last = rows.length;
    }
    expect(last).toBe(MAX_SIZE);
  });

  it("a tight basket needs every slot, and traps a player who thinks two spools ahead", () => {
    const s = newCroft(21);
    const st = stageFor(14);
    let traps = 0;
    for (let k = 0; k < 4; k++) {
      const { rows } = makePicture(s, st);
      const b = makeBasket(s, rows, st, true)!;
      const p = puzzle(rows, b.columns, st.slots);
      expect(isDone(replay(p, b.solution).play)).toBe(true);
      if (!fitsFewerSlots(p)) traps += trapRate(s, p, 20);
    }
    expect(traps / 4).toBeGreaterThan(0.15);
  });

  it("random deals keep every spool", () => {
    const spools = cutSpools(knit(["iii", "iii", "iii"], 2, (r, c, size) => (Math.min(r, c, size - 1 - r, size - 1 - c) === 0 ? "3" : "f")), 5);
    const cols = randomDeal({ rngState: 3 }, spools, 3);
    expect(cols.flat()).toHaveLength(spools.length);
    expect(Math.max(...cols.map((c) => c.length)) - Math.min(...cols.map((c) => c.length))).toBeLessThanOrEqual(1);
  });
});

describe("croft saves", () => {
  it("round-trips through JSON, moves and all", () => {
    const s = newCroft(7);
    const play = currentPlay(s);
    tapColumn(s, play, s.puzzle.solution[0]!);
    const back = parseCroft(JSON.parse(JSON.stringify(s)));
    expect(back).toEqual(s);
  });

  it("drops moves from the first one that cannot be made", () => {
    const s = newCroft(7);
    const raw = JSON.parse(JSON.stringify(s));
    raw.moves = [s.puzzle.solution[0], 99, s.puzzle.solution[1]];
    // 99 is not a column, so only the first move survives (out-of-range ones are filtered first).
    expect(parseCroft(raw)!.moves).toEqual(s.puzzle.solution.slice(0, 2));
  });

  it("replaces a damaged puzzle but keeps the progress", () => {
    const s = newCroft(7);
    s.solved = 5;
    const raw = JSON.parse(JSON.stringify(s));
    raw.puzzle.columns[0].push({ c: "i", n: 3 });
    const back = parseCroft(raw)!;
    expect(back.solved).toBe(5);
    expect(isDone(replay(back.puzzle, back.puzzle.solution).play)).toBe(true);
    expect(parseCroft(null)).toBeNull();
    expect(parseCroft({ rngState: "x" })).toBeNull();
  });
});
