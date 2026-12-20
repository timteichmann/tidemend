// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Tilly, the baker, on a little tray (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson } from "../lesson";
import { ORDERS, onTray, type BakeryState } from "./logic";
import type { BakeryScene } from "./scene";

/** A 3 x 2 tray with its bottom-right square burnt: a bar lying crosswise, and an L. */
function board(): BakeryState {
  return {
    rngState: 7,
    baked: 0,
    moves: [],
    batch: {
      patron: "Mara", order: ORDERS[6], tier: 0, cols: 3, rows: 2, blocked: [5],
      pieces: [{ cells: [[0, 0], [0, 1]], kind: 1 }, { cells: [[0, 0], [1, 0], [0, 1]], kind: 2 }],
      reward: { goods: 15 },
      startRot: [1, 0],
    },
    spots: [[1, -1, -1], [0, -1, -1]],
  };
}

export const LESSON = lesson<BakeryScene>({
  setup: (game) => {
    game.state.trades.bakery = board();
  },
  steps: [
    { say: msg("Morning! I'm Tilly. The oven's hot, so let's fill a tray together.") },
    {
      say: msg("This one lies crosswise. Tap it to turn it a quarter."),
      cue: (sc) => ({ tap: sc.lessonPiece(0) }),
      done: (sc) => sc.lessonState.spots[0]![0] % 2 === 0,
      settle: 0.3,
    },
    {
      say: msg("Now drag it onto the tray, down the left side. It goes where it glows."),
      cue: (sc) => ({ drag: [sc.lessonPiece(0), sc.lessonTray(0, 0, 1, 2)] }),
      done: (sc) => onTray(sc.lessonState.spots[0]!),
    },
    {
      say: msg("That dark square is burnt. Leave it be: nothing goes there."),
      cue: (sc) => ({ look: sc.lessonTray(2, 1, 1, 1) }),
    },
    {
      say: msg("Drag the last pastry into the gap. Every square filled but the burnt one, and the tray is done!"),
      cue: (sc) => ({ drag: [sc.lessonPiece(1), sc.lessonTray(1, 0, 2, 2)] }),
      done: (sc) => sc.lessonState.baked > 0,
      settle: 2.5,
    },
    { say: msg("Full trays pay in goods. Undo, Restart and Hint are all free, and any way that fits counts, not only mine."), cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]) },
    { say: msg("Later on, a cherry tart may come with a warm spot on the tray. Fill the tray with the tart over it and it bakes golden: that pays extra.") },
  ],
});
