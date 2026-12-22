// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Granny Fenn, the knitter, on a little square of knitting (see trades/lesson.ts). */
import { msg } from "../../engine/i18n";
import { lesson } from "../lesson";
import type { CroftState } from "./logic";
import type { CroftScene } from "./scene";

/** A blue square in a red border, seven stitches across. */
const ROWS = ["iiiiiii", "i44444i", "i44444i", "i44444i", "i44444i", "i44444i", "iiiiiii"];

function board(): CroftState {
  return {
    rngState: 4, solved: 0, moves: [], undosLeft: 3, recent: [],
    puzzle: {
      motif: "lesson", name: "a pattern", patron: "Tove", garment: "cushion", rows: ROWS,
      columns: [[{ c: "i", n: 12 }, { c: "4", n: 13 }], [{ c: "i", n: 12 }, { c: "4", n: 12 }]],
      slots: 3, solution: [0, 1, 0, 1], reward: { cloth: 8 },
    },
  };
}

/** Tap column `col`: done once the `n`th spool is taken and has wound what it can. */
function spool(say: string, col: number, n: number, settle = 0.3) {
  return {
    say,
    // Nothing to tap while it winds: a second tap would take the next spool too soon, and leave a later step without one.
    cue: (sc: CroftScene) => (sc.lessonState.moves.length >= n ? null : { tap: sc.lessonColumn(col) }),
    done: (sc: CroftScene) => (sc.lessonState.moves.length >= n || sc.lessonState.solved > 0) && sc.lessonSettled,
    patience: 20,
    settle,
  };
}

export const LESSON = lesson<CroftScene>({
  setup: (game) => {
    game.state.trades.croft = board();
  },
  steps: [
    { say: msg("Come in, dear, sit by the fire. I'm Granny Fenn. These old knits need unpicking, so the wool can go to the loom.") },
    spool(msg("Tap a spool at the front of the basket to put it on the winder. It winds up its colour a stitch at a time."), 0, 1),
    {
      say: msg("Stitches only come free from the edge, or next to a hole. The red border is all on the edge."),
      cue: (sc) => ({ look: sc.lessonPicture() }),
    },
    spool(msg("A full spool leaves. Take the other red one for the rest of the border."), 1, 2),
    spool(msg("Now the blue is free at last. Take a blue spool."), 0, 3),
    spool(msg("And the last one, dear."), 1, 4, 3),
    { say: msg("A spool with nothing free waits. If every slot holds one that can't wind, you're stuck: use an Undo, or Start again. Think a spool ahead, dear. Pictures pay in canvas.") },
    { say: msg("Later on, an old guild pattern of the cove turns up now and then. Each one pays extra, dear, and goes into the logbook on the notice board.") },
  ],
});
