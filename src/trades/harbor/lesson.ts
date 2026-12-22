// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Auntie Marrow, the harbor keeper, in a quiet basin (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson } from "../lesson";
import type { HarborState } from "./logic";
import type { HarborScene } from "./scene";

const BARGE = 0;
const FISHING = 1;
const DINGHY = 2;

/**
 * The barge (0) down in the exit's column, a fishing boat (1) across its way
 * with a rock behind it, and a dinghy (2) moored where the fishing boat
 * would go: three slides out.
 */
function board(): HarborState {
  const start = [4, 2, 0];
  return {
    rngState: 8, solved: 0, moves: [], pos: [...start],
    charter: {
      skipper: "Wren", ship: "the Oak Queen", optimal: 3, reward: { timber: 10, fish: 2 }, bonus: 2,
      boats: [
        { len: 2, v: true, line: 3, look: 0, kind: 0 },
        { len: 2, v: false, line: 1, look: 2, kind: 1 },
        { len: 2, v: true, line: 4, look: 4, kind: 0 },
      ],
      rocks: [[1, 1, 0]],
      start,
    },
  };
}

export const LESSON = lesson<HarborScene>({
  setup: (game) => {
    game.state.trades.harbor = board();
  },
  steps: [
    { say: msg("Well done, love, the office is dry again. Now, the basin's a muddle. Boats moored every which way.") },
    {
      say: msg("Get the gold timber barge out through the harbor mouth at the top. Boats only move along their length, and the rocks never move at all."),
      cue: (sc) => ({ look: sc.lessonBoat(BARGE) }),
    },
    {
      say: msg("The fishing boat's in the way, and the rock stops it going left. First drag the dinghy down, out of its road."),
      cue: (sc) => ({ drag: [sc.lessonBoat(DINGHY), sc.lessonBoat(DINGHY, 2)] }),
      done: (sc) => sc.lessonState.pos[DINGHY]! >= 2,
      patience: 60,
    },
    {
      say: msg("Now slide the fishing boat right, clear of the barge's way."),
      cue: (sc) => ({ drag: [sc.lessonBoat(FISHING), sc.lessonBoat(FISHING, 4)] }),
      done: (sc) => sc.lessonState.pos[FISHING]! >= 4,
      patience: 60,
    },
    {
      say: msg("And off goes the barge! Drag it up through the mouth."),
      cue: (sc) => ({ drag: [sc.lessonBoat(BARGE), sc.lessonBoat(BARGE, 0)] }),
      done: (sc) => sc.lessonState.solved > 0,
      patience: 60,
      settle: 3,
    },
    {
      say: msg("The fewer moves, the finer the seamanship. Undo, Restart and Hint are free. Every charter pays in timber."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]),
    },
    { say: msg("Later on, a log raft may lie in the basin. Have it against its slipway when the barge gets out and the logs are landed: that pays extra.") },
    { say: msg("Landing the logs takes a few moves more than the best route, so choose, love.") },
  ],
});
