// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { COLS, cardOf, rankOf } from "./logic";
import {
  DRAW, LAYOUTS, STAGE_AT, TIERS, WASTE, board, buildPyramid, clearedCount, collectRound, draw, finishDeal, hint, isCleared,
  isOut, luckShare, makeDeal, newPyramid, parsePyramid, partialReward, partsOf, replay, restart, solveFrom, take, takeMove,
  takes, undo, wasteTop, type PyramidDeal, type PyramidState,
} from "./pyramid";

/** Ranks to cards, giving each repeated rank the next suit so cards stay unique. */
function cards(ranks: number[], seen = new Map<number, number>()): number[] {
  return ranks.map((r) => {
    const n = seen.get(r) ?? 0;
    seen.set(r, n + 1);
    return cardOf(n, r);
  });
}

/** A hand-made deal on the Cairn (slots: 0 top, 1-2, 3-5, 6-9 bottom). */
function withDeal(tableRanks: number[], stockRanks: number[]): PyramidState {
  const s = newPyramid(1);
  const seen = new Map<number, number>();
  const d: PyramidDeal = { ...s.deal, layout: 0, tier: 0, table: cards(tableRanks, seen), stock: cards(stockRanks, seen), solution: [], reward: { tincture: 15 }, bonus: 10 };
  s.deal = d;
  s.moves = [];
  return s;
}

describe("pyramid table", () => {
  it("layouts fit on screen and stack like pyramids", () => {
    for (const l of LAYOUTS) {
      expect(l.slots.length, l.name).toBeLessThanOrEqual(28);
      for (const [i, a] of l.slots.entries()) {
        expect(a.col + 2, l.name).toBeLessThanOrEqual(COLS);
        expect(Math.max(...l.slots.map((s) => s.row)), l.name).toBeLessThanOrEqual(6);
        for (const j of l.coveredBy[i]!) expect(l.slots[j]!.row).toBe(a.row + 1);
      }
    }
    const cairn = LAYOUTS[0]!;
    expect(cairn.slots.length).toBe(10);
    expect(cairn.coveredBy[0]).toEqual([1, 2]);
    expect(cairn.coveredBy[6]).toEqual([]);
  });

  it("encodes take moves both ways round", () => {
    expect(takeMove(3, 7)).toBe(takeMove(7, 3));
    expect(partsOf(takeMove(7, 3))).toEqual([3, 7]);
    expect(partsOf(takeMove(5))).toEqual([5]);
    expect(partsOf(takeMove(2, WASTE))).toEqual([2, WASTE]);
  });
});

describe("pyramid rules", () => {
  // Cairn:          K
  //               Q   2
  //             J   3   4
  //           5   8   K   9      stock: 10 4 2 9 J A
  const s0 = () => withDeal([13, 12, 2, 11, 3, 4, 5, 8, 13, 9], [10, 4, 2, 9, 11, 1]);

  it("takes two uncovered cards adding up to 13, and a King alone", () => {
    const s = s0();
    expect(take(s, 6, 7)).toBe(true); // 5 + 8
    expect(take(s, 8)).toBe(true); // K
    expect(take(s, 9, 6)).toBe(false); // gone already
    expect(clearedCount(board(s))).toBe(3);
  });

  it("refuses covered cards and pairs that don't add up", () => {
    const s = s0();
    expect(take(s, 3, 1)).toBe(false); // J covered, Q covered
    expect(take(s, 6, 9)).toBe(false); // 5 + 9
    expect(take(s, 6)).toBe(false); // not a King
    expect(s.moves).toEqual([]);
  });

  it("pairs the waste's top with the table, and uncovers what was under it", () => {
    const s = s0();
    expect(take(s, 9, WASTE)).toBe(false); // empty waste
    expect(draw(s)).toBe(true); // 10
    expect(take(s, 9, WASTE)).toBe(false); // 9 + 10
    expect(draw(s)).toBe(true); // 4
    expect(wasteTop(board(s))).toBe(s.deal.stock[1]);
    expect(take(s, 9, WASTE)).toBe(true); // 9 + 4
    expect(wasteTop(board(s))).toBe(s.deal.stock[0]);
    expect(take(s, 4, WASTE)).toBe(false); // the 3 is still covered
    // Only the waste's top counts: 10 under a 2 doesn't pair with the 3.
    s.moves = [takeMove(6, 7), DRAW, DRAW, DRAW];
    expect(takes(s.deal, board(s))).toEqual([takeMove(3, WASTE), takeMove(8)]);
  });

  it("wins by clearing the table, and runs out when nothing is left", () => {
    const s = s0();
    const sol = solveFrom(s.deal, board(s));
    expect(sol).not.toBeNull();
    for (const m of sol!) {
      if (m === DRAW) expect(draw(s)).toBe(true);
      else expect(take(s, ...(partsOf(m) as [number, number]))).toBe(true);
    }
    expect(isCleared(board(s))).toBe(true);
    expect(finishDeal(s)).toEqual({ tincture: 15 });
    expect(s.solved).toBe(1);

    const t = withDeal([1, 12, 2, 11, 3, 4, 5, 8, 13, 9], []);
    take(t, 6, 7);
    expect(isOut(t)).toBe(false);
    take(t, 8);
    // J, 3 and 9 are uncovered, and none of them pair.
    expect(isOut(t)).toBe(true);
  });

  it("pays a share for the cards cleared when the round runs out", () => {
    const s = withDeal([1, 12, 2, 11, 3, 4, 5, 6, 13, 9], []);
    take(s, 8);
    expect(isOut(s)).toBe(true);
    // 5 of the 15 tinctures pay for cards cleared: none for one card of ten, 3 for seven.
    expect(partialReward(s.deal, 1)).toEqual({});
    expect(partialReward(s.deal, 7)).toEqual({ tincture: 3 });
  });

  it("undoes and restarts", () => {
    const s = s0();
    take(s, 6, 7);
    draw(s);
    expect(undo(s)).toBe(DRAW);
    expect(board(s).drawn).toBe(0);
    restart(s);
    expect(clearedCount(board(s))).toBe(0);
    expect(undo(s)).toBeNull();
  });
});

describe("pyramid deals", () => {
  it("can always be cleared by their own solution, use each card once, and the hint follows it", () => {
    const t0 = performance.now();
    for (let stage = 1; stage <= 5; stage++) {
      for (let seed = 1; seed <= 12; seed++) {
        const s = newPyramid(seed * 7919 + stage, stage);
        const d = s.deal;
        expect(d.tier).toBe(STAGE_AT[stage - 1]);
        expect(TIERS[d.tier]!.layouts).toContain(d.layout);
        const all = [...d.table, ...d.stock];
        expect(new Set(all).size, `stage ${stage} seed ${seed}`).toBe(all.length);
        expect(d.table.every((c) => c >= 0 && c < 52)).toBe(true);
        const b = replay(d, d.solution);
        expect(b && isCleared(b), `stage ${stage} seed ${seed}`).toBe(true);
        expect(hint(s)).toBe(d.solution[0]);
      }
    }
    warnIfSlow("60 pyramid deals", performance.now() - t0, 3000);
  });

  it("builds pairs that add up and spare cards at the end of the stock", () => {
    const rng = { rngState: 99 };
    for (let k = 0; k < 40; k++) {
      const b = buildPyramid(rng, 6, 3, 0.4);
      if (!b) continue;
      const d = { layout: 6, table: b.table, stock: b.stock, solution: b.solution } as PyramidDeal;
      const fin = replay(d, b.solution)!;
      expect(isCleared(fin)).toBe(true);
      const used = b.solution.filter((m) => m === DRAW).length;
      expect(b.stock.length - used).toBeLessThanOrEqual(3);
      expect(b.table.map(rankOf).every((r) => r >= 1 && r <= 13)).toBe(true);
    }
  });

  it("gets harder with the stage: bigger tables and less left to luck", () => {
    const luck = (stage: number) => {
      let sum = 0;
      for (let seed = 1; seed <= 8; seed++) sum += luckShare(newPyramid(seed * 31 + 5, stage).deal, 40, { rngState: seed });
      return sum / 8;
    };
    const size = (stage: number) => newPyramid(3, stage).deal.table.length;
    expect(size(5)).toBeGreaterThan(size(1));
    expect(luck(5)).toBeLessThan(luck(1));
  });

  it("hints from anywhere the table can still be cleared", () => {
    const s = newPyramid(42, 3);
    // Step off the stored solution: turn the stock first.
    draw(s);
    const m = hint(s);
    if (m !== null) {
      const b = board(s);
      const rest = solveFrom(s.deal, b)!;
      expect(rest[0]).toBe(m);
    }
  });

  it("collects a round that ran out and deals on", () => {
    const s = newPyramid(5, 2);
    while (draw(s));
    for (;;) {
      const ms = takes(s.deal, board(s));
      if (!ms.length) break;
      s.moves.push(ms[0]!);
    }
    if (isCleared(board(s))) return;
    const before = s.deal;
    expect(collectRound(s)).not.toBeNull();
    expect(s.rounds).toBe(1);
    expect(s.deal).not.toBe(before);
  });
});

describe("pyramid saves", () => {
  it("round-trip through JSON", () => {
    const s = newPyramid(77, 4);
    take(s, ...(partsOf(s.deal.solution.find((m) => m !== DRAW)!) as [number, number]));
    draw(s);
    const back = parsePyramid(JSON.parse(JSON.stringify(s)), 4)!;
    expect(back.deal).toEqual(s.deal);
    expect(back.moves.length).toBeLessThanOrEqual(s.moves.length);
    expect(replay(back.deal, back.moves)).not.toBeNull();
  });

  it("replace a damaged deal and drop illegal moves", () => {
    const s = newPyramid(78, 2);
    const raw = JSON.parse(JSON.stringify(s));
    raw.moves = [takeMove(0)];
    expect(parsePyramid(raw)!.moves).toEqual([]);
    raw.deal.table[0] = raw.deal.table[1];
    raw.solved = 4;
    const fixed = parsePyramid(raw)!;
    expect(fixed.solved).toBe(4);
    expect(isCleared(replay(fixed.deal, fixed.deal.solution)!)).toBe(true);
    expect(parsePyramid(null)).toBeNull();
    expect(parsePyramid({ rngState: "x" })).toBeNull();
  });

  it("deal again after finishing", () => {
    const s = newPyramid(9, 1);
    s.moves = [...s.deal.solution];
    const r = finishDeal(s)!;
    expect(r.tincture).toBeGreaterThan(0);
    expect(s.moves).toEqual([]);
    makeDeal(s);
    expect(isCleared(board(s))).toBe(false);
  });
});
