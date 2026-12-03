// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import {
  MAX_TIER, TIERS, blockers, crossings, finishPuzzle, generatePlate, held, hint, ironFor, isDone, isSolved, newSmithy,
  parseSmithy, pieces, reason, restart, solveAll, spansOf, undo, work, type Plate, type Puzzle, type SmithyState,
} from "./logic";
import { smithy } from "./index";

/** A plate from a picture: one row per string, digits are rivets. */
function plate(rows: string[]): Plate {
  const rivets = [];
  for (let y = 0; y < rows.length; y++) {
    for (let x = 0; x < rows[y]!.length; x++) {
      const ch = rows[y]![x]!;
      if (ch >= "1" && ch <= "8") rivets.push({ x, y, n: Number(ch) });
    }
  }
  return { rows: rows.length, cols: rows[0]!.length, rivets };
}

function withPlate(p: Plate): SmithyState {
  const s = newSmithy(1);
  s.puzzle = { ...p, tier: 0, who: "Old Pim", ask: "needs mooring chain", reward: { iron: 15 } } satisfies Puzzle;
  s.links = spansOf(p).map(() => 0);
  s.moves = [];
  return s;
}

/** The span between the rivets at two points. */
function spanBetween(p: Plate, ax: number, ay: number, bx: number, by: number): number {
  const ia = p.rivets.findIndex((r) => r.x === ax && r.y === ay);
  const ib = p.rivets.findIndex((r) => r.x === bx && r.y === by);
  const i = spansOf(p).findIndex((s) => (s.a === ia && s.b === ib) || (s.a === ib && s.b === ia));
  if (i < 0) throw new Error("no span");
  return i;
}

describe("smithy spans", () => {
  it("links each rivet to the next one right of it and below it", () => {
    const p = plate(["1.2.1", ".....", "..1.."]);
    const spans = spansOf(p);
    expect(spans).toHaveLength(3);
    expect(spans.filter((s) => s.horiz)).toHaveLength(2);
    expect(spans.find((s) => !s.horiz)).toMatchObject({ a: 1, b: 3 });
  });

  it("stops at the first rivet: nothing jumps over one", () => {
    const p = plate(["1.2.1"]);
    expect(spansOf(p)).toHaveLength(2);
  });

  it("finds chains that would cross", () => {
    const p = plate([".1.", "1.1", ".1."]);
    const spans = spansOf(p);
    const cross = crossings(p, spans);
    const h = spans.findIndex((s) => s.horiz);
    const v = spans.findIndex((s) => !s.horiz);
    expect(cross[h]).toEqual([v]);
    expect(cross[v]).toEqual([h]);
  });
});

describe("smithy play", () => {
  it("adds a link, then a second, then takes both off", () => {
    const s = withPlate(plate(["2.2"]));
    expect(work(s, 0)).toBe(true);
    expect(s.links).toEqual([1]);
    work(s, 0);
    expect(s.links).toEqual([2]);
    work(s, 0);
    expect(s.links).toEqual([0]);
  });

  it("refuses a chain that would cross one already there, and names it", () => {
    const p = plate([".1.", "1.1", ".1."]);
    const s = withPlate(p);
    const h = spanBetween(p, 0, 1, 2, 1);
    const v = spanBetween(p, 1, 0, 1, 2);
    expect(work(s, h)).toBe(true);
    expect(blockers(s, v)).toEqual([h]);
    expect(work(s, v)).toBe(false);
    expect(s.links[v]).toBe(0);
    expect(s.moves).toEqual([h]);
  });

  it("undoes step by step and restarts", () => {
    const s = withPlate(plate(["2.2"]));
    work(s, 0);
    work(s, 0);
    expect(undo(s)).toBe(0);
    expect(s.links).toEqual([1]);
    expect(undo(s)).toBe(0);
    expect(undo(s)).toBeNull();
    work(s, 0);
    restart(s);
    expect(s.links).toEqual([0]);
    expect(s.moves).toEqual([]);
  });

  it("is done when every rivet holds its number and all hang together", () => {
    const p = plate(["2.2.1", ".....", "1...."]);
    const s = withPlate(p);
    const top = spanBetween(p, 0, 0, 2, 0);
    const right = spanBetween(p, 2, 0, 4, 0);
    const down = spanBetween(p, 0, 0, 0, 2);
    work(s, top);
    work(s, top);
    expect(isSolved(s)).toBe(false);
    undo(s);
    work(s, down);
    expect(isSolved(s)).toBe(false);
    work(s, right);
    expect(held(p, spansOf(p), s.links)).toEqual([2, 2, 1, 1]);
    expect(isSolved(s)).toBe(true);
  });

  it("does not count two separate pieces as done", () => {
    // Each pair is full on its own, but the plate is in two pieces.
    const p = plate(["1.1", "...", "1.1"]);
    const spans = spansOf(p);
    const links = spans.map((s) => (s.horiz ? 1 : 0));
    expect(held(p, spans, links)).toEqual([1, 1, 1, 1]);
    expect(new Set(pieces(p, spans, links)).size).toBe(2);
    expect(isDone(p, spans, links)).toBe(false);
  });
});

describe("smithy solver", () => {
  it("works out a small plate by counting alone", () => {
    const p = plate(["3.2", "...", "1.."]);
    const r = reason(p);
    expect(r.links).not.toBeNull();
    expect(isDone(p, spansOf(p), r.links!)).toBe(true);
    expect(r.probes).toBe(0);
  });

  it("agrees with a full search on generated plates, which have exactly one answer", () => {
    for (let tier = 0; tier <= MAX_TIER; tier += 3) {
      for (let seed = 1; seed <= 6; seed++) {
        const p = generatePlate({ rngState: seed * 7919 + tier }, tier);
        const r = reason(p);
        const all = solveAll(p, 2, 200_000);
        expect(all.complete).toBe(true);
        expect(all.list).toHaveLength(1);
        expect(r.links).toEqual(all.list[0]);
      }
    }
  });

  it("gives up rather than guess on a plate with two answers", () => {
    // A square of threes can be chained two ways round.
    const p = plate(["3.3", "...", "3.3"]);
    expect(solveAll(p, 3).list.length).toBeGreaterThan(1);
    expect(reason(p).links).toBeNull();
  });

  it("finds no answer where there is none", () => {
    const p = plate(["3.1"]);
    expect(solveAll(p).list).toHaveLength(0);
    expect(reason(p).links).toBeNull();
  });
});

describe("smithy hints", () => {
  it("points at a wrong chain first, to take off", () => {
    const p = plate(["2.2.1", ".....", "1...."]);
    const s = withPlate(p);
    const top = spanBetween(p, 0, 0, 2, 0);
    work(s, top);
    work(s, top);
    expect(hint(s)).toEqual({ span: top, remove: true });
  });

  it("points at a link that follows from the plate, until it is done", () => {
    const s = withPlate(generatePlate({ rngState: 99 }, 4));
    for (let k = 0; k < 200 && !isSolved(s); k++) {
      const h = hint(s);
      expect(h).not.toBeNull();
      expect(h!.remove).toBe(false);
      expect(work(s, h!.span)).toBe(true);
    }
    expect(isSolved(s)).toBe(true);
    expect(hint(s)).toBeNull();
  });
});

describe("smithy generator", () => {
  it("makes plates of the tier's size that reasoning solves", () => {
    for (let tier = 0; tier <= MAX_TIER; tier++) {
      const t = TIERS[tier]!;
      const start = performance.now();
      for (let seed = 1; seed <= 5; seed++) {
        const p = generatePlate({ rngState: seed * 104729 + tier }, tier);
        expect(p.rows).toBe(t.rows);
        expect(p.cols).toBe(t.cols);
        expect(p.rivets.length).toBe(t.rivets);
        const r = reason(p);
        expect(r.links).not.toBeNull();
        if (!t.probing) expect(r.probes).toBe(0);
        // No two rivets side by side.
        for (const a of p.rivets) for (const b of p.rivets) expect(Math.abs(a.x - b.x) + Math.abs(a.y - b.y)).not.toBe(1);
      }
      warnIfSlow(`smithy tier ${tier} (5 plates)`, performance.now() - start, 1500);
    }
  });

  it("is deterministic from the seed", () => {
    expect(generatePlate({ rngState: 5 }, 6)).toEqual(generatePlate({ rngState: 5 }, 6));
  });

  it("pays more iron for harder orders", () => {
    expect(ironFor(0)).toBe(15);
    expect(ironFor(MAX_TIER)).toBe(40);
    const s = newSmithy(3);
    expect(s.puzzle.reward.iron).toBe(ironFor(s.puzzle.tier));
  });

  it("hands in a finished order and sets out the next at the same stage", () => {
    const s = newSmithy(11);
    expect(finishPuzzle(s)).toBeNull();
    s.links = reason(s.puzzle).links!;
    const before = s.puzzle;
    const reward = finishPuzzle(s);
    expect(reward).toEqual(before.reward);
    expect(s.solved).toBe(1);
    expect(s.puzzle.tier).toBe(0);
    expect(s.links.every((l) => l === 0)).toBe(true);
  });
});

describe("smithy saves", () => {
  it("round-trips through JSON, moves and all", () => {
    const s = newSmithy(21);
    const r = reason(s.puzzle).links!;
    const span = r.findIndex((l) => l > 0);
    work(s, span);
    const back = parseSmithy(JSON.parse(JSON.stringify(s)), s.stage)!;
    expect(back.puzzle).toEqual(s.puzzle);
    expect(back.links).toEqual(s.links);
    expect(back.moves).toEqual(s.moves);
  });

  it("clears a plate whose history does not match its links", () => {
    const s = newSmithy(22);
    work(s, 0);
    const raw = JSON.parse(JSON.stringify(s));
    raw.links[0] = 2;
    const back = parseSmithy(raw)!;
    expect(back.links.every((l) => l === 0)).toBe(true);
    expect(back.moves).toEqual([]);
  });

  it("replaces a broken plate but keeps the progress", () => {
    const s = newSmithy(23);
    s.solved = 7;
    const raw = JSON.parse(JSON.stringify(s));
    raw.puzzle.rivets = [{ x: 0, y: 0, n: 3 }, { x: 2, y: 0, n: 1 }];
    const back = parseSmithy(raw)!;
    expect(back.solved).toBe(7);
    expect(reason(back.puzzle).links).not.toBeNull();
    expect(parseSmithy(null)).toBeNull();
    expect(parseSmithy({ solved: 2 })).toBeNull();
  });
});

describe("smithy trade", () => {
  it("mainly produces iron", () => {
    expect(smithy.produces).toEqual(["iron"]);
    expect(smithy.createScene).toBeDefined();
  });
});
