// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Rowan, the mooring master, on a small field (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, union } from "../lesson";
import { BOAT, EMPTY, WATER, type MooringsState } from "./logic";
import type { MooringsScene } from "./scene";

/** Buoys in two corners; the boats above and below the middle, the middle row empty. */
const BUOYS = [0, 8];
const BOATS = [1, 7];

function board(): MooringsState {
  return {
    rngState: 2, solved: 0, marks: new Array(9).fill(EMPTY), history: [],
    puzzle: { cols: 3, rows: 3, buoys: [...BUOYS], boats: [...BOATS], rowCounts: [1, 0, 1], colCounts: [0, 2, 0], tier: 0, who: "Nell Baker", ask: "wants the fruit boats in for market", reward: { fruit: 6 } },
  };
}

export const LESSON = lesson<MooringsScene>({
  setup: (game) => {
    game.state.trades.moorings = board();
  },
  steps: [
    { say: msg("Hello there! I'm Rowan. The fruit boats come up the coast every day, and each one needs a berth.") },
    {
      say: msg("Every buoy gets one boat, moored right beside it: above, below, left or right. Boats never touch, not even at the corners."),
      cue: (sc) => ({ look: union(sc.lessonCell(BUOYS[0]!), sc.lessonCell(BUOYS[1]!)) }),
    },
    {
      say: msg("The numbers on the pontoon say how many boats lie in each row and column."),
      cue: (sc) => ({ look: [union(sc.lessonCount("row", 0), sc.lessonCount("row", 2)), union(sc.lessonCount("col", 0), sc.lessonCount("col", 2))] }),
    },
    {
      say: msg("No boats in the middle row. Tap a number whose boats are all in to mark the rest of its line as open water."),
      cue: (sc) => ({ tap: sc.lessonCount("row", 1) }),
      done: (sc) => [3, 4, 5].every((i) => sc.lessonState.marks[i] === WATER),
      settle: 0.8,
    },
    {
      say: msg("So the top buoy's boat goes right of it. Tap water to moor a boat."),
      cue: (sc) => ({ tap: sc.lessonCell(BOATS[0]!) }),
      done: (sc) => sc.lessonState.marks[BOATS[0]!] === BOAT,
      settle: 0.6,
    },
    {
      say: msg("And the bottom one's left of its buoy."),
      cue: (sc) => ({ tap: sc.lessonCell(BOATS[1]!) }),
      done: (sc) => sc.lessonState.solved > 0,
      settle: 3,
    },
    {
      say: msg("Tap a boat again to mark open water. Drag across the field to mark water. Undo and restart are free."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart")]),
    },
    {
      say: msg("You never need to guess: Hint moors a boat the numbers prove. Fruit boats pay in fruit."),
      cue: (sc) => buttonsCue(sc, [t("Hint")]),
    },
    { say: msg("A pennant on a buoy? That's the barge: moor it first for a bonus.") },
  ],
});
