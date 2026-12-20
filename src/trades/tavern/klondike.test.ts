// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { warnIfSlow } from "../../slow";
import { cardOf, DECK } from "./logic";
import {
  DRAW, RECYCLE, WASTE, autoMove, board, cardMoves, coinState, collectRound, dealt, finishDeal, finishingMoves, hint, home, isOut, isWarm,
  isWon, move, moveCode, newKlondike, parseKlondike, partialReward, replay, restart, solveFrom, turnStock, undo, type KlondikeState,
} from "./klondike";

const SHELLS = 0;
const ANCHORS = 1;
const FISH = 2;
const LANTERNS = 3;

/** A state on a hand-made deck: `cols` cards for the columns (column by column), then the stock; the rest of the deck fills up the stock. */
function withDeck(first: number[], tier = 0): KlondikeState {
  const s = newKlondike(1);
  const rest = Array.from({ length: DECK }, (_, c) => c).filter((c) => !first.includes(c));
  s.deal = { ...s.deal, tier, deck: [...first, ...rest], solution: [], coin: undefined };
  s.moves = [];
  return s;
}

describe("klondike deal", () => {
  it("deals one to seven cards to the columns, the top ones face up, and the rest to the stock", () => {
    const s = newKlondike(7);
    const b = board(s);
    expect(b.cols.map((c) => c.length)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(b.down).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(b.talon).toHaveLength(24);
    expect(new Set(s.deal.deck).size).toBe(DECK);
  });

  it("deals only deals its stored solution wins, at every stage", () => {
    const t0 = performance.now();
    for (let stage = 1; stage <= 5; stage++) {
      for (let seed = 1; seed <= 4; seed++) {
        const s = newKlondike(seed * 31 + stage, stage);
        expect(s.deal.tier).toBe(stage - 1);
        expect(isWon(replay(s.deal, s.deal.solution)!)).toBe(true);
        if (s.deal.coin !== undefined) expect(coinState(s.deal, s.deal.solution)).toBe("won");
      }
    }
    warnIfSlow("20 klondike deals", performance.now() - t0, 2000);
  });

  it("finds a win again from the start, and hints the solution's first move", () => {
    const s = newKlondike(5, 3);
    expect(solveFrom(s.deal, dealt(s.deal), 200_000)).not.toBeNull();
    expect(hint(s)).toBe(s.deal.solution[0]);
  });
});

describe("klondike moves", () => {
  it("lays a card on one a rank higher of the other warmth, and only a King in an empty column", () => {
    // Columns: [7 Shells], [x, 8 Anchors], [x, x, 6 Lanterns], [x x x, K Fish] ...
    const deck = [
      cardOf(SHELLS, 7),
      cardOf(SHELLS, 1), cardOf(ANCHORS, 8),
      cardOf(SHELLS, 2), cardOf(SHELLS, 3), cardOf(LANTERNS, 6),
      cardOf(SHELLS, 4), cardOf(SHELLS, 5), cardOf(SHELLS, 6), cardOf(FISH, 13),
    ];
    const s = withDeck(deck);
    expect(isWarm(cardOf(SHELLS, 1))).toBe(true);
    expect(isWarm(cardOf(FISH, 1))).toBe(false);
    // 7 of Shells onto the 8 of Anchors: warm on cool, one lower. Column 0 is empty then.
    expect(move(s, moveCode(0, 1))).toBe(true);
    // 6 of Lanterns onto the 7 of Shells: both warm.
    expect(move(s, moveCode(2, 1))).toBe(false);
    // Only a King goes into the empty column; the one under it turns up.
    expect(move(s, moveCode(2, 0))).toBe(false);
    expect(move(s, moveCode(3, 0))).toBe(true);
    const b = board(s);
    expect(b.cols[0]).toEqual([cardOf(FISH, 13)]);
    expect(b.down[3]).toBe(2);
    // A run moves with the card it starts on.
    expect(move(s, moveCode(1, 3, 2))).toBe(false);
  });

  it("builds each suit home from the Ace, and the waste's top plays too", () => {
    const s = withDeck([cardOf(FISH, 1), cardOf(SHELLS, 9), cardOf(FISH, 2)]);
    expect(move(s, moveCode(0, home(ANCHORS)))).toBe(false);
    expect(move(s, moveCode(1, home(FISH)))).toBe(false);
    expect(move(s, moveCode(0, home(FISH)))).toBe(true);
    expect(move(s, moveCode(1, home(FISH)))).toBe(true);
    expect(board(s).found[FISH]).toBe(2);
    expect(board(s).down[1]).toBe(0);
    // The stock: the first card on top of what is left of the deck.
    expect(turnStock(s)).toBe(DRAW);
    const top = board(s).talon[0]!;
    expect(board(s).pos).toBe(1);
    const m = autoMove(board(s), WASTE, 1);
    if (m !== null) {
      expect(move(s, m)).toBe(true);
      expect(board(s).talon).not.toContain(top);
    }
  });

  it("turns the waste over as often as the tier allows", () => {
    const s = withDeck([], 4); // two passes: one turn over
    for (let k = 0; k < 24; k++) expect(turnStock(s)).toBe(DRAW);
    expect(turnStock(s)).toBe(RECYCLE);
    expect(board(s).pos).toBe(0);
    for (let k = 0; k < 24; k++) expect(turnStock(s)).toBe(DRAW);
    expect(turnStock(s)).toBeNull();
    const free = withDeck([], 0);
    for (let pass = 0; pass < 5; pass++) {
      for (let k = 0; k < 24; k++) turnStock(free);
      expect(turnStock(free)).toBe(RECYCLE);
    }
  });

  it("undoes and restarts", () => {
    const s = newKlondike(3);
    turnStock(s);
    expect(undo(s)).toBe(DRAW);
    expect(undo(s)).toBeNull();
    turnStock(s);
    restart(s);
    expect(s.moves).toEqual([]);
  });

  it("sends a tapped card home first, else onto a column", () => {
    const s = withDeck([cardOf(FISH, 1), cardOf(SHELLS, 9), cardOf(ANCHORS, 10)]);
    const b = board(s);
    expect(autoMove(b, 0, 1)).toBe(moveCode(0, home(FISH)));
    // The 10 of Anchors: no warm Jack on top anywhere, and it's no King.
    expect(autoMove(b, 1, 1)).toBeNull();
    expect(cardMoves(b)).toContain(moveCode(0, home(FISH)));
  });

  it("finishes by itself once every card is face up and the stock is used up", () => {
    const s = newKlondike(11);
    const sol = s.deal.solution;
    const at = sol.findIndex((_, k) => finishingMoves(replay(s.deal, sol.slice(0, k))!) !== null);
    expect(at).toBeGreaterThan(0);
    const rest = finishingMoves(replay(s.deal, sol.slice(0, at))!)!;
    expect(isWon(replay(s.deal, [...sol.slice(0, at), ...rest])!)).toBe(true);
    expect(finishingMoves(dealt(s.deal))).toBeNull();
  });
});

describe("klondike rounds", () => {
  it("pays the reward for a win and deals the next", () => {
    const s = newKlondike(9);
    const reward = s.deal.reward;
    s.moves = [...s.deal.solution];
    expect(finishDeal(s)).toEqual(reward);
    expect(s.solved).toBe(1);
    expect(s.moves).toEqual([]);
  });

  it("isn't out at the start, and pays a share of the cards home when it is", () => {
    const s = newKlondike(13);
    expect(isOut(s)).toBe(false);
    expect(collectRound(s)).toBeNull();
    const d = s.deal;
    expect(partialReward(d, 52).tincture).toBe((d.reward.tincture ?? 0) - d.bonus);
    expect(partialReward(d, 0)).toEqual({});
  });

  it("restores a saved table, replacing a damaged deal and dropping illegal moves", () => {
    const s = newKlondike(21, 2);
    turnStock(s);
    const back = parseKlondike(JSON.parse(JSON.stringify(s)), 2)!;
    expect(back.deal.deck).toEqual(s.deal.deck);
    expect(back.moves).toEqual(s.moves);
    const lying = JSON.parse(JSON.stringify(s));
    lying.deal.solution = lying.deal.solution.slice(0, 10);
    const fixed = parseKlondike(lying, 2)!;
    expect(fixed.deal.deck).not.toEqual(s.deal.deck);
    const bad = JSON.parse(JSON.stringify(s));
    bad.moves = [moveCode(0, 0)];
    expect(parseKlondike(bad, 2)!.moves).toEqual([]);
    expect(parseKlondike(null)).toBeNull();
  });
});
