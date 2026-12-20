// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Posy, the orchard keeper, on a calm orchard (see trades/lesson.ts). */
import { msg } from "../../engine/i18n";
import { lesson, union } from "../lesson";
import { COLS, ROWS, idx, type Kind, type OrchardState, type Tile } from "./logic";
import type { OrchardScene } from "./scene";

const FOUR: readonly Kind[] = ["mint", "plum", "chamomile", "pear"];

/** Three apples, one a row out of line: swap it down. */
const APPLE: readonly [number, number] = [idx(2, 1), idx(2, 2)];
/** Four pears along the bottom, one a row up: swap it down for a bee. */
const PEAR: readonly [number, number] = [idx(5, 6), idx(5, 7)];

/** A board of no lines at all, but for the two set up to be made. */
function board(): OrchardState {
  const tiles: Tile[] = Array.from({ length: COLS * ROWS }, (_, i) => ({ kind: FOUR[(i % COLS + 2 * Math.floor(i / COLS)) % 4]! }));
  for (const i of [idx(0, 2), idx(1, 2), APPLE[0]]) tiles[i] = { kind: "apple" };
  for (const i of [idx(3, 7), idx(4, 7), idx(6, 7), PEAR[0]]) tiles[i] = { kind: "pear" };
  tiles[PEAR[1]] = { kind: "apple" };
  return {
    rngState: 11, tiles, nextBasketId: 4, delivered: 0, focus: 0,
    baskets: [
      { id: 1, patron: "Hazel", wants: [{ kind: "apple", n: 6, have: 0 }], reward: { fruit: 10 } },
      { id: 2, patron: "Fern", wants: [{ kind: "pear", n: 9, have: 0 }], reward: { fruit: 12 } },
      { id: 3, patron: "Basil", wants: [{ kind: "mint", n: 9, have: 0 }], reward: { herbs: 12 } },
    ],
  };
}

export const LESSON = lesson<OrchardScene>({
  setup: (game) => {
    game.state.trades.orchard = board();
  },
  steps: [
    { say: msg("Hello hello! I'm Posy. The trees are so heavy this year, I can't pick it all on my own!") },
    {
      say: msg("Swap two neighbours to line up three or more of a kind. Slide this apple down into the row."),
      cue: (sc) => ({ drag: [sc.lessonCell(APPLE[0]), sc.lessonCell(APPLE[1])] }),
      moves: true,
      settle: 2,
    },
    {
      say: msg("They clear, and fresh fruit tumbles in from the top. What you clear fills the baskets up here. Tap one to fill it first."),
      cue: (sc) => ({ look: union(sc.lessonCard(0), sc.lessonCard(2)) }),
    },
    {
      say: msg("Line up four for a bee: it clears its whole row or column. Slide the pear down and see!"),
      cue: (sc) => ({ drag: [sc.lessonCell(PEAR[0]), sc.lessonCell(PEAR[1])] }),
      moves: true,
      settle: 2.2,
    },
    { say: msg("Five in a row, or an L or a T, makes a sunbeam. Swap it to clear all of one kind!") },
    { say: msg("Full baskets pay in fruit and herbs. No moves left? I'll shuffle.") },
    { say: msg("Once the orchard is mended up a stage, a full basket now and then shakes a golden apple loose. It never matches, but bring it down to the bottom to pick it. It pays well!") },
  ],
});
