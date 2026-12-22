// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play Tideturn, taught by Barnaby, on a small table (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, type Cue } from "../lesson";
import type { HouseState } from "./house";
import { DRAW, board, cardOf, type TavernState } from "./logic";
import type { TavernScene } from "./scene";

/**
 * "Three Mugs": three cards on top (slots 0-2), six under them (3-8), three
 * in front (9-11). From the 5 on the pile the front row runs 6, 7, 8; the
 * stock turns a 10, and the middle row runs Jack, Queen, King, Ace, 2, 3;
 * the top row 4, 5, 6.
 */
const RANKS: Record<number, [suit: number, rank: number]> = {
  9: [1, 6], 10: [2, 7], 11: [3, 8],
  3: [1, 11], 4: [2, 12], 5: [3, 13], 6: [0, 1], 7: [1, 2], 8: [2, 3],
  0: [3, 4], 1: [1, 5], 2: [2, 6],
};
const FRONT = [9, 10, 11];
const MIDDLE = [3, 4, 5, 6];
const REST = [7, 8, 0, 1, 2];

function deal(): TavernState {
  const table = Array.from({ length: 12 }, (_, i) => cardOf(...RANKS[i]!));
  return {
    rngState: 3, solved: 0, rounds: 0, moves: [],
    deal: {
      layout: 0, tier: 0, table, stock: [cardOf(0, 10), cardOf(2, 2), cardOf(3, 9)], start: cardOf(0, 5),
      solution: [...FRONT, DRAW, ...MIDDLE, ...REST], patron: "Pip", order: "a warm spiced punch", reward: { tincture: 6 }, bonus: 0,
    },
  };
}

const tb = (s: HouseState) => board(s.tideturn!);

/** Tap these slots in turn: the next one still on the table. */
function next(sc: TavernScene, slots: readonly number[]): Cue | null {
  const b = tb(sc.lessonState);
  const i = slots.find((k) => !b.removed[k]);
  return i === undefined ? null : { tap: sc.lessonPlace(i) };
}

const gone = (s: HouseState, slots: readonly number[]) => slots.every((k) => tb(s).removed[k]);

export const LESSON = lesson<TavernScene>({
  setup: (game) => {
    game.state.trades.tavern = { table: "tideturn", tideturn: deal() };
  },
  steps: [
    { say: msg("Tideturn, is it? The house's own game, nice and easy.") },
    {
      say: msg("Tap a card one higher or one lower than the top of the pile below. The 6 goes on the 5, then the 7, then the 8."),
      cue: (sc) => next(sc, FRONT),
      done: (sc) => gone(sc.lessonState, FRONT),
      patience: 60,
      settle: 0.6,
    },
    {
      say: msg("Only cards with nothing on top can be taken. Nothing fits? Tap the stock to turn a new card."),
      cue: (sc) => ({ tap: sc.lessonStock(), show: [sc.lessonStockLit()] }),
      done: (sc) => tb(sc.lessonState).drawn > 0,
      settle: 0.6,
    },
    {
      say: msg("Jack, Queen, King, and on to the Ace: King and Ace count as neighbours too."),
      cue: (sc) => next(sc, MIDDLE),
      done: (sc) => gone(sc.lessonState, MIDDLE),
      patience: 60,
      settle: 0.6,
    },
    {
      say: msg("And on to the end of the table."),
      cue: (sc) => next(sc, REST),
      done: (sc) => sc.lessonState.tideturn!.solved > 0,
      patience: 60,
      settle: 3,
    },
    {
      say: msg("Clear the table to win the deal. Out of stock, what you cleared still pays a little. Undo, Restart and Hint are free."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]),
    },
    { say: msg("A lucky coin on a card? Play it before the stock, once it's free.") },
  ],
});
