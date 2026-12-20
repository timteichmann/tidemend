// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Petra, the gardener, on a little plot (see trades/lesson.ts). */
import { msg } from "../../engine/i18n";
import { lesson } from "../lesson";
import type { GardenState } from "./logic";
import type { GardenScene } from "./scene";

const SOLUTION = [1, 2, 3, 4, 3, 4, 1, 2, 2, 1, 4, 3, 4, 3, 2, 1];
/** The patches left bare: one in a row missing only it, one in a bed, one in a column. */
const BARE = [3, 4, 14] as const;

function board(): GardenState {
  const givens = SOLUTION.map((v, i) => ((BARE as readonly number[]).includes(i) ? 0 : v));
  return {
    rngState: 6, solved: 0, numbers: false, history: [],
    puzzle: { size: 4, tier: 0, givens, solution: SOLUTION, patron: "Bram", dish: "a herb loaf", reward: { herbs: 8 } },
    cells: [...givens],
    notes: new Array<number>(16).fill(0),
  };
}

/** Pick patch `i`, then plant its herb from the seed tray: two taps, two steps. */
function plantSteps(pick: string, sow: string, i: number, last = false) {
  const v = SOLUTION[i]!;
  return [
    {
      say: pick,
      cue: (sc: GardenScene) => ({ tap: sc.lessonPatch(i) }),
      done: (sc: GardenScene) => sc.lessonSelected === i,
      settle: 0.2,
    },
    {
      say: sow,
      cue: (sc: GardenScene) => ({ tap: sc.lessonPacket(v) }),
      done: (sc: GardenScene) => sc.lessonState.cells[i] === v || sc.lessonState.solved > 0,
      settle: last ? 3 : 0.6,
    },
  ];
}

export const LESSON = lesson<GardenScene>({
  setup: (game) => {
    game.state.trades.garden = board();
  },
  steps: [
    { say: msg("Hi! Petra. The beds are dug, now we plant. There's one rule in my garden: no herb twice in a line.") },
    {
      say: msg("Every row, every column and every bed, the patches inside the thick edges, holds each herb exactly once."),
      cue: (sc) => ({ look: sc.lessonPlot() }),
    },
    ...plantSteps(
      msg("The top row has three herbs already, so only one can go in its bare patch. Tap it."),
      msg("Now tap the seed packet of the herb that's missing from the row."),
      BARE[0],
    ),
    ...plantSteps(
      msg("This bed lacks just one herb too. Tap its bare patch."),
      msg("Plant the herb the bed is missing."),
      BARE[1],
    ),
    ...plantSteps(
      msg("And the last patch, by its column."),
      msg("Plant it, and the plot is done!"),
      BARE[2], true,
    ),
    { say: msg("In marking mode, seeds leave little markers, notes of what could grow there. Plots start small and grow.") },
    { say: msg("You never need to guess, and Hint points at a patch you can work out. Plots pay in herbs.") },
    { say: msg("Later on, a bee skep may stand by one bed. Finish that bed before any row, column or other bed and the bees bring honey: that pays extra. Undo takes it back.") },
  ],
});
