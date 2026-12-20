// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Oswin, the lamp keeper, on a small dark bay (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, union } from "../lesson";
import type { LighthouseState } from "./logic";
import type { LighthouseScene } from "./scene";

const COLS = 5;
const at = (r: number, c: number) => r * COLS + c;

/** The raft mirror by the lamp, sending the beam off the bay. */
const FIRST = at(4, 2);
/** The raft mirror the glass sends a copy to, pointing it at a rock. */
const SECOND = at(2, 4);

/**
 * The lamp low on the left; a mirror to turn the beam up past fixed glass
 * to the first boat, the glass's copy running right to a second mirror
 * that has to turn it down to the last boat, not up into the rock.
 */
function board(): LighthouseState {
  const cells = [
    "..o.#",
    ".....",
    "..S.m",
    ".....",
    "L.m.o",
  ].join("");
  const start = Array.from({ length: cells.length }, (_, i) => (i === FIRST ? 1 : 0));
  return {
    rngState: 5, solved: 0, moves: [], orient: [...start],
    puzzle: { rows: 5, cols: COLS, cells, lampDir: 1, start, tier: 0, vessel: "the Tern", ask: "is coming home at dusk", reward: { iron: 6 } },
  };
}

export const LESSON = lesson<LighthouseScene>({
  setup: (game) => {
    game.state.trades.lighthouse = board();
  },
  steps: [
    { say: msg("Evening. Oswin, lamp keeper. Boats are out in the dark bay, and the light must reach every one of them.") },
    {
      say: msg("The beam runs straight from the lamp. Mirrors turn it a quarter. This one sends it off into the night."),
      cue: (sc) => ({ look: union(sc.lessonCell(at(4, 0)), sc.lessonCell(FIRST)) }),
    },
    {
      say: msg("Tap the mirror on its raft to flip it."),
      cue: (sc) => ({ tap: sc.lessonCell(FIRST) }),
      done: (sc) => sc.lessonState.orient[FIRST] === 0,
      settle: 1,
    },
    {
      say: msg("Glass lets the beam through and sends a copy sideways. Rocks stop it. Boats let it pass and light their lanterns."),
      cue: (sc) => ({ look: union(sc.lessonCell(at(0, 2)), sc.lessonCell(SECOND)) }),
    },
    {
      say: msg("Ones set in stone stay put, but this one floats. Flip it to light the last boat."),
      cue: (sc) => ({ tap: sc.lessonCell(SECOND) }),
      done: (sc) => sc.lessonState.solved > 0,
      settle: 3,
    },
    {
      say: msg("Light every boat at once and they all come home. Undo, Restart and Hint are free. Nights pay in ironwork."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]),
    },
    { say: msg("Later on, a bell buoy may bob in the bay. Light it along with every boat and it rings: that pays extra. The night is done without it too.") },
  ],
});
