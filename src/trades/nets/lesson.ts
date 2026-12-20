// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Lowen, the net mender, on a small net (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, union } from "../lesson";
import { isJoined, type NetsState, type Path } from "./logic";
import type { NetsScene } from "./scene";

const N = 5;
const row = (r: number): Path => Array.from({ length: N }, (_, c) => r * N + c);

/**
 * Five by five: a pair across the top row and one across the next, both to
 * draw, and a third already winding back and forth through the rest.
 */
function board(): NetsState {
  const snake = [...row(2), ...row(3).reverse(), ...row(4)];
  const solution = [row(0), row(1), snake];
  return {
    rngState: 4, mended: 0, history: [],
    paths: [[], [], [...snake]],
    net: { size: N, ends: solution.map((p) => [p[0]!, p[p.length - 1]!] as [number, number]), solution, fisher: "Morwenna", job: "the herring net", reward: { fish: 6 } },
  };
}

export const LESSON = lesson<NetsScene>({
  setup: (game) => {
    game.state.trades.nets = board();
  },
  steps: [
    { say: msg("Lowen. I mend the nets. Every storm leaves holes, and the fish slip right through them.") },
    {
      say: msg("Drag from a float to its twin to run twine between them."),
      cue: (sc) => ({ drag: [sc.lessonCell(0), sc.lessonCell(N - 1)] }),
      done: (sc) => isJoined(sc.lessonState.net, sc.lessonState.paths, 0),
      settle: 0.8,
    },
    {
      say: msg("Lines go up, down and sideways, never through each other. This one winds all through the bottom of the net."),
      cue: (sc) => ({ look: union(sc.lessonCell(2 * N), sc.lessonCell(N * N - 1)) }),
    },
    {
      say: msg("A net is mended when every pair is joined and every hole holds twine. Join the last pair."),
      cue: (sc) => ({ drag: [sc.lessonCell(N), sc.lessonCell(2 * N - 1)] }),
      done: (sc) => sc.lessonState.mended > 0,
      settle: 3,
    },
    {
      say: msg("Draw across a line and it gets cut back. Undo, restart and hints cost nothing. Mended nets bring fish."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]),
    },
    { say: msg("Later on, a mended net now and then brings up something to keep: a mackerel, a plaice, once in a while a sea horse.") },
    { say: msg("They all go in the catch log, on the notice board.") },
  ],
});
