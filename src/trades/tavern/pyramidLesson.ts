// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play Pyramid, taught by Barnaby, on the smallest pyramid (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, type Cue } from "../lesson";
import type { HouseState } from "./house";
import { cardOf } from "./logic";
import { DRAW, WASTE, board, takeMove, type PyramidState } from "./pyramid";
import type { PyramidScene } from "./pyramidScene";

/**
 * "Cairn", four rows: slot 0 on top, 1-2, 3-5, and 6-9 along the front.
 * A King in front comes off alone, a 6 and 7 beside it pair up, the 5 at
 * the end pairs with the 8 the stock turns, and the rest pair off: Queen
 * and Ace, a King, Jack and 2, and the King on top.
 */
const CARDS: [suit: number, rank: number][] = [
  [2, 13], [1, 11], [3, 2], [0, 12], [2, 1], [1, 13], [0, 13], [1, 6], [2, 7], [3, 5],
];
const KING = [6];
const PAIR = [7, 8];
const WITH_STOCK = [WASTE, 9];
const REST = [[3, 4], [5], [1, 2], [0]];

function deal(): PyramidState {
  const table = CARDS.map(([s, r]) => cardOf(s, r));
  const solution = [takeMove(6), takeMove(7, 8), DRAW, takeMove(WASTE, 9), ...REST.map(([a, b]) => takeMove(a!, b))];
  return {
    rngState: 4, solved: 0, rounds: 0, moves: [],
    deal: { layout: 0, tier: 0, table, stock: [cardOf(0, 8), cardOf(3, 3)], solution, patron: "Wynn", order: "a pot of nettle beer", reward: { tincture: 6 }, bonus: 0 },
  };
}

const pb = (s: HouseState) => board(s.pyramid!);
const taken = (s: HouseState, at: number) => (at === WASTE ? pb(s).gone.length > 0 && pb(s).waste.length === 0 : !!pb(s).removed[at]);

/** Tap the cards of the first of `takes` still to do: the second once the first is picked up. */
function next(sc: PyramidScene, takes: readonly (readonly number[])[]): Cue | null {
  const s = sc.lessonState;
  const todo = takes.find((parts) => !parts.every((at) => taken(s, at)));
  if (!todo) return null;
  const at = todo.length === 2 && sc.lessonSelected === todo[0] ? todo[1]! : todo[0]!;
  return { tap: sc.lessonPlace(at) };
}

export const LESSON = lesson<PyramidScene>({
  setup: (game) => {
    game.state.trades.tavern = { table: "pyramid", pyramid: deal() };
  },
  steps: [
    { say: msg("Pyramid, is it? Same deck, but here the cards go in pairs.") },
    {
      say: msg("A King is 13 on his own: one tap."),
      cue: (sc) => next(sc, [KING]),
      done: (sc) => taken(sc.lessonState, KING[0]!),
      settle: 0.8,
    },
    {
      say: msg("Tap two uncovered cards that add up to 13 and both come off: this 6 and 7."),
      cue: (sc) => next(sc, [PAIR]),
      done: (sc) => PAIR.every((at) => taken(sc.lessonState, at)),
      patience: 60,
      settle: 0.8,
    },
    {
      say: msg("Tap the stock to turn a card."),
      cue: (sc) => ({ tap: sc.lessonStock(), show: [sc.lessonStockLit()] }),
      done: (sc) => pb(sc.lessonState).drawn > 0,
      settle: 0.6,
    },
    {
      say: msg("The top turned card pairs with the table too: the 8 with the 5."),
      cue: (sc) => next(sc, [WITH_STOCK]),
      done: (sc) => taken(sc.lessonState, 9),
      patience: 60,
      settle: 0.8,
    },
    {
      say: msg("Jacks count 11, Queens 12. Pair off the rest!"),
      cue: (sc) => next(sc, REST),
      done: (sc) => sc.lessonState.pyramid!.solved > 0,
      patience: 60,
      settle: 3,
    },
    {
      say: msg("Clear the pyramid to win the deal. Out of cards, what you cleared still pays a little. Undo, Restart and Hint are free."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]),
    },
    { say: msg("A lucky coin on a card? Pair that card with a turned card from the stock and the coin is yours.") },
  ],
});
