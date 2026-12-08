// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import {  } from "../../core/economy";
import {
  COIN_STAGE, coinPay, coinState, takeCoin, COLS, DECK, DRAW, LAYOUTS, adjacent, board, canPlay, cardOf, clearedCount, collectRound, draw, finishDeal, hint, isCleared, isOut, makeDeal, newTavern, parseTavern, partialReward,
  play, playable, rankOf, replay, restart, solveFrom, suitOf, undo, type Deal, type TavernState,
} from "./logic";

/**
 * A hand-made deal on the "Three Mugs" table (slots: 0-2 top row, 3-8 middle,
 * 9-11 bottom; each bottom card covers the two middle cards above it, which
 * each cover the top card).
 */
function withDeal(table: number[], stock: number[], start: number, solution: number[] = []): TavernState {
  const s = newTavern(1);
  const d: Deal = { ...s.deal, layout: 0, tier: 0, table, stock, start, solution, reward: { tincture: 3 }, bonus: 2 };
  s.deal = d;
  s.moves = [];
  return s;
}

/** Ranks to cards, giving each repeated rank the next suit so cards stay unique. */
function cards(ranks: number[]): number[] {
  const seen = new Map<number, number>();
  return ranks.map((r) => {
    const n = seen.get(r) ?? 0;
    seen.set(r, n + 1);
    return cardOf(n, r);
  });
}

describe("tavern cards and table", () => {
  it("encodes 52 distinct cards and counts neighbouring ranks with King and Ace wrapping", () => {
    const all = new Set<string>();
    for (let c = 0; c < DECK; c++) {
      expect(cardOf(suitOf(c), rankOf(c))).toBe(c);
      all.add(`${suitOf(c)}:${rankOf(c)}`);
    }
    expect(all.size).toBe(52);
    // Neighbouring ranks, with King and Ace wrapping.
    expect(adjacent(5, 6)).toBe(true);
    expect(adjacent(6, 5)).toBe(true);
    expect(adjacent(13, 1)).toBe(true);
    expect(adjacent(1, 13)).toBe(true);
    expect(adjacent(5, 5)).toBe(false);
    expect(adjacent(5, 7)).toBe(false);
  });

  it("layouts fit on screen, never overlap side by side, and each card can be uncovered", () => {
    for (const l of LAYOUTS) {
      expect(l.slots.length, l.name).toBeLessThanOrEqual(30);
      for (const [i, a] of l.slots.entries()) {
        expect(a.col + 2, l.name).toBeLessThanOrEqual(COLS);
        for (const [j, b] of l.slots.entries()) if (i !== j && a.row === b.row) expect(Math.abs(a.col - b.col), l.name).toBeGreaterThanOrEqual(2);
        for (const j of l.coveredBy[i]!) expect(l.slots[j]!.row).toBe(a.row + 1);
      }
    }
    // Sizes grow along the list, so the tiers ramp up.
    const sizes = LAYOUTS.map((l) => l.slots.length);
    expect(sizes[0]).toBe(12);
    expect(Math.max(...sizes)).toBeGreaterThanOrEqual(26);
  });
});

describe("tavern moves", () => {
  // Mugs: top 0-2, middle 3-8, bottom 9-11. Start on a 5.
  const table = cards([1, 1, 1, 2, 2, 2, 2, 2, 2, 6, 4, 9]);
  const start = cardOf(3, 5);

  it("plays only uncovered cards one rank away", () => {
    const s = withDeal(table, cards([8, 10]).map((c) => c + 13 * 2), start);
    expect(playable(s)).toEqual([9, 10]);
    expect(canPlay(s, 0)).toBe(false); // covered
    expect(canPlay(s, 11)).toBe(false); // a 9 on a 5
    expect(play(s, 11)).toBe(false);
    expect(s.moves).toEqual([]);
    expect(play(s, 9)).toBe(true);
    expect(rankOf(board(s).pile.at(-1)!)).toBe(6);
    expect(clearedCount(board(s))).toBe(1);
    // The 6 uncovered the two 2s above it, but they do not fit on a 6.
    expect(canPlay(s, 3)).toBe(false);
  });

  it("turns the stock, undoes moves one by one and restarts", () => {
    const stock = [cardOf(2, 8), cardOf(2, 10)];
    const s = withDeal(table, stock, start);
    expect(play(s, 10)).toBe(true);
    expect(draw(s)).toBe(true);
    expect(board(s).drawn).toBe(1);
    expect(canPlay(s, 11)).toBe(true); // 9 on the 8
    expect(play(s, 11)).toBe(true);
    expect(draw(s)).toBe(true);
    expect(draw(s)).toBe(false);
    expect(undo(s)).toBe(DRAW);
    expect(undo(s)).toBe(11);
    expect(board(s).removed[11]).toBe(false);
    restart(s);
    expect(s.moves).toEqual([]);
    expect(undo(s)).toBeNull();
    expect(board(s).pile).toEqual([start]);
  });

  it("ends the round when the stock is empty and nothing fits, paying for cleared cards", () => {
    const s = withDeal(table, [cardOf(2, 12)], start);
    s.deal.reward = { tincture: 6, herbs: 1 };
    s.deal.bonus = 3;
    play(s, 10);
    expect(isOut(s)).toBe(false);
    draw(s);
    expect(isOut(s)).toBe(true);
    expect(finishDeal(s)).toBeNull();
    // 1 of 12 cards: floor(3 * 1 / 12) = 0.
    expect(partialReward(s.deal, 1)).toEqual({});
    expect(partialReward(s.deal, 12)).toEqual({ tincture: 3 });
    expect(partialReward(s.deal, 8)).toEqual({ tincture: 2 });
    const solved = s.solved;
    expect(collectRound(s)).toEqual({});
    expect(s.solved).toBe(solved);
    expect(s.rounds).toBe(1);
    expect(s.moves).toEqual([]);
  });

  it("pays the full reward for a cleared table and moves up", () => {
    const s = newTavern(9);
    const reward = s.deal.reward;
    for (const m of s.deal.solution) expect(m === DRAW ? draw(s) : play(s, m)).toBe(true);
    expect(isCleared(board(s))).toBe(true);
    expect(isOut(s)).toBe(false);
    expect(collectRound(s)).toBeNull();
    expect(finishDeal(s)).toEqual(reward);
    expect(s.solved).toBe(1);
    expect(s.moves).toEqual([]);
  });
});

describe("tavern generation", () => {
  it("deals unique cards, and every deal's solution clears it", () => {
    for (let seed = 1; seed <= 60; seed++) {
      for (let stage = 1; stage <= 5; stage++) {
        const s = newTavern(seed * 97);
        s.stage = stage;
        const t0 = performance.now();
        makeDeal(s);
        warnIfSlow("dealing", performance.now() - t0, 50);
        const d = s.deal;
        const all = [...d.table, ...d.stock, d.start];
        expect(new Set(all).size).toBe(all.length);
        expect(d.table).toHaveLength(LAYOUTS[d.layout]!.slots.length);
        const b = replay(d, d.solution);
        expect(b && isCleared(b), `seed ${seed} stage ${stage}`).toBe(true);
      }
    }
  });
});

describe("tavern hints", () => {
  it("follows the stored solution, and finds a new way after a detour", () => {
    const s = newTavern(77);
    s.stage = 4;
    makeDeal(s);
    expect(hint(s)).toBe(s.deal.solution[0]);
    // Wander off the solution with any legal moves, then ask again.
    for (let k = 0; k < 4; k++) {
      const p = playable(s);
      if (p.length) play(s, p[p.length - 1]!);
      else draw(s);
    }
    const h = hint(s);
    if (h !== null) {
      expect(h === DRAW ? draw(s) : play(s, h)).toBe(true);
      expect(solveFrom(s.deal, board(s))).not.toBeNull();
    } else {
      expect(solveFrom(s.deal, board(s), 2_000_000)).toBeNull();
    }
  });

  it("answers quickly from many mid-game positions", () => {
    for (let seed = 1; seed <= 30; seed++) {
      const s = newTavern(seed * 3);
      s.stage = 5;
      makeDeal(s);
      for (let k = 0; k < 12; k++) {
        const p = playable(s);
        if (p.length) play(s, p[(seed + k) % p.length]!);
        else if (!draw(s)) break;
      }
      const t0 = performance.now();
      hint(s);
      warnIfSlow("hint", performance.now() - t0, 200);
    }
  });
});

describe("tavern lucky coin", () => {
  /** The first Tideturn deal with a coin, from the second stage on. */
  const coined = (): TavernState => {
    for (let seed = 1; ; seed++) {
      const s = newTavern(seed, COIN_STAGE + (seed % 3));
      if (s.deal.coin !== undefined) return s;
    }
  };

  it("is won by playing its card with no stock turned since it was uncovered, as the deal's solution does", () => {
    const s = coined();
    expect(coinState(s.deal, [])).toBe("open");
    s.moves = [...s.deal.solution];
    expect(takeCoin(s)).toEqual(coinPay(s.deal.tier));
  });

  it("is lost once the stock is turned while its card lies free", () => {
    // Follow a deal's solution up to the coin card, then turn the stock instead of playing it.
    for (let seed = 1; ; seed++) {
      const s = newTavern(seed, COIN_STAGE);
      if (s.deal.coin === undefined) continue;
      const moves = [...s.deal.solution.slice(0, s.deal.solution.indexOf(s.deal.coin)), DRAW];
      if (!replay(s.deal, moves)) continue;
      expect(coinState(s.deal, moves)).toBe("lost");
      return;
    }
  });

  it("turns up on some deals from the second stage on, and is kept in saves", () => {
    let seen = 0;
    for (let seed = 1; seed < 25; seed++) {
      expect(newTavern(seed, 1).deal.coin).toBeUndefined();
      const s = newTavern(seed, COIN_STAGE + (seed % 4));
      if (s.deal.coin === undefined) continue;
      seen++;
      expect(parseTavern(JSON.parse(JSON.stringify(s)))!.deal.coin).toBe(s.deal.coin);
    }
    expect(seen).toBeGreaterThan(2);
  });
});

describe("tavern saves", () => {
  it("round-trips through JSON exactly, mid-deal", () => {
    const s = newTavern(42);
    s.solved = 5;
    makeDeal(s);
    play(s, s.deal.solution[0]!) || draw(s);
    const back = parseTavern(JSON.parse(JSON.stringify(s)));
    expect(back).toEqual(s);
    // And the next deal comes out the same as it would have.
    makeDeal(s);
    makeDeal(back!);
    expect(back).toEqual(s);
  });

  it("rejects junk and repairs damaged deals and moves", () => {
    expect(parseTavern(null)).toBeNull();
    expect(parseTavern("x")).toBeNull();
    expect(parseTavern({})).toBeNull();
    const s = newTavern(3);
    s.solved = 4;
    const raw = JSON.parse(JSON.stringify(s));

    // Illegal moves are dropped, the deal is kept.
    const p1 = parseTavern({ ...raw, moves: [99, 3, "x"] })!;
    expect(p1.deal).toEqual(s.deal);
    expect(p1.moves).toEqual([]);
    const p1b = parseTavern({ ...raw, moves: [DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW, DRAW] })!;
    expect(p1b.moves).toEqual([]);

    // Duplicate cards, a wrong table size or a solution that does not clear: a fresh deal, progress kept.
    const dup = { ...raw.deal, table: raw.deal.table.map(() => raw.deal.start) };
    const short = { ...raw.deal, table: raw.deal.table.slice(1) };
    const lying = { ...raw.deal, solution: raw.deal.solution.slice(0, -1) };
    for (const deal of [dup, short, lying, null, { layout: 99 }]) {
      const p = parseTavern({ ...raw, deal, solved: 4 })!;
      expect(p).not.toBeNull();
      expect(p.solved).toBe(4);
      expect(isCleared(replay(p.deal, p.deal.solution)!)).toBe(true);
    }

    // Odd counters and rewards are tidied.
    const p2 = parseTavern({ ...raw, solved: -3, rounds: "lots", deal: { ...raw.deal, reward: { tincture: 1e9, junk: 4, fish: -1 } } })!;
    expect(p2.solved).toBe(0);
    expect(p2.rounds).toBe(0);
    expect(p2.deal.reward).toEqual({ tincture: 300 });
  });
});
