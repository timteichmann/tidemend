// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { COIN_STAGE, cardOf } from "./logic";
import {
  coinScores, takeCoin, CELLS, HANDS, LINES, bestCell, current, finishGrid, grid, handOf, hint, isFull, isStraight, lineScore, linePotential, newSquares, parseSquares, partialReward, place,
  reachedTarget, score, sensibleScore, totalScore, tryAgain, type SquaresState,
} from "./squares";

/** "AS" style: rank (A, 2-9, T, J, Q, K) and suit (S shells, A anchors, F fish, L lanterns). */
const c = (s: string): number => cardOf("SAFL".indexOf(s[1]!), "A23456789TJQK".indexOf(s[0]!) + 1);
const hand = (s: string) => handOf(s.split(" ").map(c));

describe("poker hands", () => {
  it("names every hand, full lines or not", () => {
    expect(hand("TS JS QS KS AS")).toBe(HANDS.royal);
    expect(hand("9F TF JF QF KF")).toBe(HANDS.straightFlush);
    expect(hand("AL 2L 3L 4L 5L")).toBe(HANDS.straightFlush);
    expect(hand("7S 7A 7F 7L 2S")).toBe(HANDS.four);
    expect(hand("7S 7A 7F 2L 2S")).toBe(HANDS.fullHouse);
    expect(hand("2A 5A 9A JA KA")).toBe(HANDS.flush);
    expect(hand("TS JA QF KL AS")).toBe(HANDS.straight);
    expect(hand("AS 2A 3F 4L 5S")).toBe(HANDS.straight);
    expect(hand("7S 7A 7F 2L 3S")).toBe(HANDS.three);
    expect(hand("7S 7A 2F 2L 3S")).toBe(HANDS.twoPair);
    expect(hand("7S 7A 2F 4L 3S")).toBe(HANDS.pair);
    expect(hand("7S 9A 2F 4L 3S")).toBeNull();
    // A straight never wraps round the King.
    expect(isStraight([12, 13, 1, 2, 3])).toBe(false);
    expect(isStraight([10, 11, 12, 13, 1])).toBe(true);
    expect(isStraight([1, 2, 3, 4, 5])).toBe(true);
    expect(isStraight([2, 3, 4, 5, 5])).toBe(false);
    // Pairs score in a line before it is full, flushes and straights don't.
    expect(hand("7S 7A")).toBe(HANDS.pair);
    expect(hand("7S 7A 7F")).toBe(HANDS.three);
    expect(hand("2A 5A 9A JA")).toBeNull();
    expect(hand("TS JA QF KL")).toBeNull();
  });

  it("has ten lines covering every square twice, and adds them up", () => {
    expect(LINES.length).toBe(10);
    const seen = new Array<number>(CELLS).fill(0);
    for (const l of LINES) for (const i of l) seen[i]!++;
    expect(seen.every((n) => n === 2)).toBe(true);
    const g = new Array<number>(CELLS).fill(-1);
    // A royal flush along the top row, and a pair down the first column.
    ["TS", "JS", "QS", "KS", "AS"].forEach((s, i) => (g[i] = c(s)));
    g[5] = c("TA");
    expect(lineScore(g, 0)).toBe(100);
    expect(lineScore(g, 5)).toBe(2);
    expect(totalScore(g)).toBe(102);
  });
});

describe("poker squares play", () => {
  it("places each card once, in empty squares, until the grid is full", () => {
    const s = newSquares(3);
    const first = current(s)!;
    expect(place(s, 12)).toBe(true);
    expect(grid(s)[12]).toBe(first);
    expect(place(s, 12)).toBe(false);
    expect(place(s, 25)).toBe(false);
    expect(place(s, -1)).toBe(false);
    for (let i = 0; i < CELLS; i++) place(s, i);
    expect(isFull(s)).toBe(true);
    expect(current(s)).toBeNull();
    expect(place(s, 0)).toBe(false);
    expect(new Set(grid(s)).size).toBe(CELLS);
  });

  it("pays in full at the target, a share below it, and deals on", () => {
    const s = newSquares(11, 1);
    for (let i = 0; i < CELLS; i++) place(s, i);
    const pts = score(s);
    const target = s.deal.target;
    const full = s.deal.reward;
    const share = partialReward(s.deal, pts);
    const r = finishGrid(s)!;
    expect(r.points).toBe(pts);
    expect(r.reached).toBe(pts >= target);
    expect(r.reward).toEqual(pts >= target ? full : share);
    expect(s.rounds).toBe(1);
    expect(s.best).toBe(pts);
    expect(s.moves).toEqual([]);
    expect(finishGrid(s)).toBeNull();
    // The share grows with the score and stops short of the full reward.
    const d = newSquares(5, 3).deal;
    expect(partialReward(d, 0)).toEqual({});
    expect(partialReward(d, d.target / 2).tincture).toBeLessThan(partialReward(d, d.target - 1).tincture!);
    expect(partialReward(d, d.target * 3).tincture).toBe(d.reward.tincture! - d.bonus);
  });

  it("plays the same cards again", () => {
    const s = newSquares(13, 2);
    const deck = [...s.deal.deck];
    for (let i = 0; i < CELLS; i++) place(s, i);
    tryAgain(s);
    expect(s.moves).toEqual([]);
    expect(s.tries).toBe(1);
    expect(s.deal.deck).toEqual(deck);
  });

  it("hints the sensible player's game, quickly", () => {
    const t0 = performance.now();
    for (let seed = 1; seed <= 20; seed++) {
      const t = newSquares(seed * 101, 1);
      expect(reachedTarget(t)).toBe(false);
      while (!isFull(t)) place(t, hint(t)!);
      expect(score(t)).toBe(sensibleScore(t.deal.deck));
      expect(reachedTarget(t)).toBe(score(t) >= t.deal.target);
    }
    warnIfSlow("20 Poker Squares games along the hint", performance.now() - t0, 800);
  });
});

describe("the sensible player", () => {
  it("keeps a flush going and builds on pairs", () => {
    expect(linePotential([c("2A"), c("9A"), c("JA")])).toBeGreaterThan(linePotential([c("2A"), c("9F"), c("JA")]));
    expect(linePotential([c("7A"), c("7F")])).toBeGreaterThan(linePotential([c("7A"), c("8F")]));
    const g = new Array<number>(CELLS).fill(-1);
    g[0] = c("7A");
    g[1] = c("7F");
    g[24] = c("2S");
    // A third seven goes beside the pair.
    expect([2, 3, 4, 5, 10, 15, 20, 6]).toContain(bestCell(g, c("7S")));
  });
});

describe("poker squares lucky coin", () => {
  it("is won once its card scores in both its row and its column", () => {
    const s = newSquares(1, 2);
    // The coin rides on the first card, a five; two more fives go beside it and below it.
    s.deal.deck = [cardOf(0, 5), cardOf(1, 5), cardOf(2, 5), ...s.deal.deck.filter((c) => c % 13 !== 4).slice(0, CELLS - 3)];
    s.deal.coin = 0;
    place(s, 0);
    place(s, 1);
    expect(coinScores(s)).toBe(false); // a pair in its row only
    place(s, 5);
    expect(coinScores(s)).toBe(true);
    expect(takeCoin(s)).toBeNull(); // not until the grid is full
    for (let i = 0; i < CELLS && !isFull(s); i++) place(s, i);
    expect(takeCoin(s)).not.toBeNull();
  });

  it("rides on some deals from the second stage on, never on the first few cards, and is kept in saves", () => {
    let seen = 0;
    for (let seed = 1; seed < 25; seed++) {
      expect(newSquares(seed, 1).deal.coin).toBeUndefined();
      const s = newSquares(seed, COIN_STAGE + (seed % 3));
      if (s.deal.coin === undefined) continue;
      seen++;
      expect(s.deal.coin).toBeGreaterThanOrEqual(3);
      expect(parseSquares(JSON.parse(JSON.stringify(s)))!.deal.coin).toBe(s.deal.coin);
    }
    expect(seen).toBeGreaterThan(2);
  });
});

describe("poker squares saves", () => {
  it("round-trip through JSON", () => {
    const s = newSquares(21, 4);
    place(s, 3);
    place(s, 9);
    s.best = 88;
    const back = parseSquares(JSON.parse(JSON.stringify(s)), 4)!;
    expect(back.deal).toEqual(s.deal);
    expect(back.moves).toEqual([3, 9]);
    expect(back.best).toBe(88);
  });

  it("replace damaged data", () => {
    const s: SquaresState = newSquares(22, 2);
    const raw = JSON.parse(JSON.stringify(s));
    raw.moves = [1, 1];
    expect(parseSquares(raw)!.moves).toEqual([]);
    raw.deal.deck[0] = raw.deal.deck[1];
    raw.solved = 3;
    const fixed = parseSquares(raw)!;
    expect(fixed.solved).toBe(3);
    expect(new Set(fixed.deal.deck).size).toBe(CELLS);
    expect(parseSquares(null)).toBeNull();
    expect(parseSquares({ rngState: "x" })).toBeNull();
  });
});
