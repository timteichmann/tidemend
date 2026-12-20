// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Ansel, the sawyer, on a little mill floor (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson } from "../lesson";
import { E, N, S, W, type TideMillState } from "./logic";
import type { TideMillScene } from "./scene";

/** The bends either side of the nailed tee under the sluice, and the right-hand wheel. */
const LEFT = 0;
const RIGHT = 2;
const WHEEL = 5;

/**
 * Two rows of three, rock in the middle of the lower one: the water comes
 * in at the top middle, a nailed tee sends it both ways, and a bend each
 * side takes it down to a wheel. The bends and the right wheel lie wrong,
 * each a quarter turn short.
 */
function board(): TideMillState {
  const solution = [E | S, N | E | W, S | W, N, 0, N];
  const start = [N | E, N | E | W, E | S, N, 0, W];
  return {
    rngState: 7, solved: 0, tiles: [...start], pins: [], history: [], turns: 0,
    puzzle: { cols: 3, rows: 2, rocks: [4], sluice: 1, solution, nailed: [1], start, tier: 0, who: "Captain Hale", ask: "wants planks for a jetty", reward: { timber: 6 } },
  };
}

export const LESSON = lesson<TideMillScene>({
  setup: (game) => {
    game.state.trades.tidemill = board();
  },
  steps: [
    { say: msg("Mind the step, it's slippery. I'm Ansel. The flood tide fills my pond, and at the ebb it turns the wheels that drive the saws.") },
    {
      say: msg("The water runs from the sluice along every flume whose ends meet. This one's nailed with iron: it's already right."),
      cue: (sc) => ({ look: sc.lessonCell(1) }),
    },
    {
      say: msg("Tap a flume to turn it a quarter round."),
      cue: (sc) => ({ tap: sc.lessonCell(LEFT) }),
      done: (sc) => sc.lessonState.tiles[LEFT] === (E | S),
      settle: 1,
    },
    {
      say: msg("And the other bend, to send the water right."),
      cue: (sc) => ({ tap: sc.lessonCell(RIGHT) }),
      done: (sc) => sc.lessonState.tiles[RIGHT] === (S | W),
      settle: 1,
    },
    {
      say: msg("That wheel faces away. Turn it to catch the water."),
      cue: (sc) => ({ tap: sc.lessonCell(WHEEL) }),
      done: (sc) => sc.lessonState.solved > 0,
      settle: 3,
    },
    { say: msg("Get it to every flume and every wheel, with no end left open to spill. Hold a flume to pin it so it can't turn.") },
    {
      say: msg("Undo and Restart are free, and Hint sets one flume right. Sawn boards pay in timber."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]),
    },
    { say: msg("Later on, one wheel may carry a grindstone. Get the water to that wheel before any other and the saws are sharpened: that pays extra.") },
    { say: msg("Undo or Restart to try again. The mill runs without it too.") },
  ],
});
