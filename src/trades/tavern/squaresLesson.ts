// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play Poker Squares, taught by Barnaby, on a grid three cards short (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, type Cue } from "../lesson";
import { cardOf } from "./logic";
import { type SquaresState } from "./squares";
import type { SquaresScene } from "./squaresScene";

/**
 * The grid, row by row, with the three squares still to fill (null): a
 * flush across the top, a full house, a straight through the middle and
 * two pairs below.
 */
const GRID: ([suit: number, rank: number] | null)[] = [
  [0, 2], [0, 5], [0, 8], [0, 11], null,
  [1, 3], [2, 3], [3, 3], [1, 9], [2, 9],
  [1, 4], [2, 5], null, [1, 7], [2, 8],
  [3, 10], [1, 10], [2, 11], [3, 12], [1, 12],
  [2, 2], [3, 2], [1, 13], [3, 4], null,
];
/** The last three cards, and where each goes: the King of shells finishes the flush. */
const LAST: [suit: number, rank: number, cell: number][] = [[0, 13, 4], [3, 6, 12], [2, 13, 24]];

function deal(): SquaresState {
  const placed = GRID.flatMap((c, cell) => (c ? [{ card: cardOf(...c), cell }] : []));
  const deck = [...placed.map((p) => p.card), ...LAST.map(([s, r]) => cardOf(s, r))];
  return {
    rngState: 5, solved: 0, rounds: 0, tries: 0, best: 0, moves: placed.map((p) => p.cell),
    deal: { tier: 0, deck, target: 60, preview: 2, patron: "Ruth", order: "a blackberry shrub", reward: { tincture: 6 }, bonus: 0 },
  };
}

/** Put the next card where it goes, up to the `upTo`th of the last ones. */
function next(sc: SquaresScene, upTo: number): Cue | null {
  const k = sc.lessonState.squares!.moves.length - (25 - LAST.length);
  const last = k < upTo ? LAST[k] : undefined;
  return last ? { tap: sc.lessonCell(last[2]) } : null;
}

export const LESSON = lesson<SquaresScene>({
  setup: (game) => {
    game.state.trades.tavern = { table: "squares", squares: deal() };
  },
  steps: [
    { say: msg("Poker Squares! The old pub game: twenty-five cards and a five by five grid.") },
    {
      say: msg("Cards come one at a time. Tap an empty square to put the card there. This King makes the top row all shells."),
      cue: (sc) => next(sc, 1),
      done: (sc) => sc.lessonState.squares!.moves.length === 23,
      settle: 0.8,
    },
    {
      say: msg("Every row and every column is a poker hand. A pair scores 2, a straight 15, a flush 20, a full house 25. Hands lists them all."),
      cue: (sc) => buttonsCue(sc, [t("Hands")]),
    },
    {
      say: msg("A card stays put, so think where it fits best. These two finish the grid."),
      cue: (sc) => next(sc, LAST.length),
      done: (sc) => sc.lessonState.squares!.solved > 0,
      patience: 60,
      settle: 3,
    },
    { say: msg("Reach the patron's target score and they pay in full. Fall short and a share is yours, or try the same cards again.") },
    { say: msg("A lucky coin on a card? Get that card scoring twice, in its row and in its column, and the coin is yours.") },
  ],
});
