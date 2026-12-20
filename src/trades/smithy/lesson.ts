// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Greta, the smith, on a small plate (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, union } from "../lesson";
import type { SmithyState } from "./logic";
import type { SmithyScene } from "./scene";

/** Rivets: a 2 top left, a 3 top right, a 1 under it. */
const A = { x: 0, y: 0 };
const B = { x: 3, y: 0 };
const C = { x: 3, y: 2 };
/** The span from A to B (spansOf lists it first; B down to C comes next). */
const AB = 0;

/** Two links from the 2 to the 3, and one down from the 3 to the 1. */
function board(): SmithyState {
  return {
    rngState: 4, solved: 0, moves: [], links: [0, 0],
    puzzle: {
      rows: 3, cols: 4, rivets: [{ ...A, n: 2 }, { ...B, n: 3 }, { ...C, n: 1 }],
      tier: 0, who: "Bran the cooper", ask: "needs hoops for the barrels", reward: { iron: 6 },
    },
  };
}

export const LESSON = lesson<SmithyScene>({
  setup: (game) => {
    game.state.trades.smithy = board();
  },
  steps: [
    { say: msg("Greta. Smith. The storm broke half the cove's chains. Let's forge new ones.") },
    {
      say: msg("Each rivet's number says how many links it holds."),
      cue: (sc) => ({ look: union(sc.lessonCell(A.x, A.y), sc.lessonCell(C.x, C.y)) }),
    },
    {
      say: msg("Drag from this rivet towards its neighbour to add a link."),
      cue: (sc) => ({ drag: [sc.lessonCell(A.x, A.y), sc.lessonCell(B.x, B.y)] }),
      done: (sc) => sc.lessonState.links[AB] === 1,
      settle: 0.8,
    },
    {
      say: msg("A pair can hold two links side by side. Tap the gap between them for the second."),
      cue: (sc) => ({ tap: sc.lessonCell(1, 0) }),
      done: (sc) => sc.lessonState.links[AB] === 2,
      settle: 0.8,
    },
    {
      say: msg("The 3 wants one more. Drag it down to the 1."),
      cue: (sc) => ({ drag: [sc.lessonCell(B.x, B.y), sc.lessonCell(C.x, C.y)] }),
      done: (sc) => sc.lessonState.solved > 0,
      settle: 3,
    },
    { say: msg("Two links at most between a pair. Tap again and they come off. Chains run straight, and never cross.") },
    {
      say: msg("Every number right and all the rivets hung together as one piece: done. No guessing needed. Plates pay in ironwork."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]),
    },
    { say: msg("Later on, a plate may have a brass rivet on a square washer. Make the very last link you lay one on it, and the chain is sealed in brass.") },
    { say: msg("That pays extra. The plate is done without it too.") },
  ],
});
