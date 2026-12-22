// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Jory, the cider maker, in a small cellar (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson } from "../lesson";
import type { CiderState } from "./logic";
import type { CiderScene } from "./scene";

const COLS = 7;
const at = (r: number, c: number) => r * COLS + c;

/** Where Thistle walks to, beside the crate. */
const BESIDE = at(2, 2);
const CRATE = at(2, 3);
const BED = at(2, 5);

/** One crate in the middle of a bare cellar, its bed two squares on, Thistle by the wall. */
function board(): CiderState {
  const map = [
    "#######",
    "#.....#",
    "#.....#",
    "#.....#",
    "#######",
  ].join("");
  const worker = at(2, 1);
  return {
    rngState: 9, solved: 0, worker, crates: [CRATE], history: [], pushes: 0,
    puzzle: { cols: COLS, rows: 5, map, goals: [BED], crates: [CRATE], worker, pushes: 2, tier: 0, who: "Old Pim", ask: "wants a cask for the harvest supper", reward: { fruit: 6 } },
  };
}

export const LESSON = lesson<CiderScene>({
  setup: (game) => {
    game.state.trades.cider = board();
  },
  steps: [
    {
      say: msg("Well met! I'm Jory. Every crate of apples in this cellar wants to go on a bed of the press."),
      cue: (sc) => ({ look: sc.lessonCells(CRATE, BED) }),
    },
    {
      say: msg("Thistle, my hedgehog, does the pushing. Tap the floor and she trots there."),
      cue: (sc) => ({ tap: sc.lessonCells(BESIDE, BESIDE) }),
      done: (sc) => sc.lessonState.worker === BESIDE,
      settle: 0.6,
    },
    {
      say: msg("Tap a crate beside her to push it one square."),
      cue: (sc) => ({ tap: sc.lessonCells(CRATE, CRATE) }),
      done: (sc) => sc.lessonState.crates[0] === CRATE + 1,
      settle: 0.6,
    },
    {
      say: msg("Or swipe the way she should push. Onto the bed with it!"),
      cue: (sc) => ({ drag: [sc.lessonCells(CRATE, CRATE), sc.lessonCells(BED, BED)], show: [sc.lessonCells(CRATE, BED)] }),
      done: (sc) => sc.lessonState.solved > 0,
      settle: 3,
    },
    {
      say: msg("Crates only ever go forward: you can't pull them back out of a corner. Undo takes back a move, as often as you like."),
      cue: (sc) => buttonsCue(sc, [t("Undo")]),
    },
    {
      say: msg("Restart puts everything back. Hint shows the next push of a shortest way. Pressed apples pay in fruit."),
      cue: (sc) => buttonsCue(sc, [t("Restart"), t("Hint")]),
    },
    { say: msg("Later on, there may be a crate of russets with a tag on it. They have no bed: push them down the hatch for extra fruit.") },
    { say: msg("Only before the last crate goes onto its bed, mind. Or leave them be.") },
  ],
});
