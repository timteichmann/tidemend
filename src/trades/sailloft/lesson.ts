// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Merryn, the sailmaker, on a little sail (see trades/lesson.ts). */
import { msg } from "../../engine/i18n";
import { lesson, union } from "../lesson";
import { BLANK, CROSS, FILL, type SailloftState } from "./logic";
import type { SailloftScene } from "./scene";

/** A little fir tree, five squares across. */
const ROWS = ["..o..", ".ooo.", "ooooo", "..b..", "..b.."];
const N = ROWS.length;

function board(): SailloftState {
  return {
    rngState: 9, solved: 0, history: [], recent: [],
    puzzle: { motif: "lesson", name: "an emblem", patron: "Nell", boat: "the Little Wren", rows: ROWS, reward: { cloth: 8 } },
    cells: new Array<number>(N * N).fill(BLANK),
  };
}

const filled = (s: SailloftState, cells: readonly [number, number][]) => cells.every(([r, c]) => s.cells[r * N + c] === FILL);
const line = (r0: number, c0: number, r1: number, c1: number): [number, number][] =>
  Array.from({ length: Math.max(r1 - r0, c1 - c0) + 1 }, (_, k) => [r0 + (r1 > r0 ? k : 0), c0 + (c1 > c0 ? k : 0)]);

export const LESSON = lesson<SailloftScene>({
  setup: (game) => {
    game.state.trades.sailloft = board();
  },
  steps: [
    { say: msg("Ahoy! Merryn, sailmaker. Every sailor wants an emblem on their sail!") },
    {
      say: msg("The numbers by each row and column are the runs of stitches in that line, in order. 3 1 means three stitched, a gap, then one more."),
      cue: (sc) => ({ look: sc.lessonClues() }),
    },
    {
      say: msg("This row says 5, and it is five squares wide: every square is stitched. Drag across it."),
      cue: (sc) => ({ drag: [sc.lessonCell(2, 0), sc.lessonCell(2, N - 1)], show: [sc.lessonClue("row", 2, true)] }),
      done: (sc) => filled(sc.lessonState, line(2, 0, 2, N - 1)),
    },
    {
      say: msg("The middle column says 5 too. Drag down it."),
      cue: (sc) => ({ drag: [sc.lessonCell(0, 2), sc.lessonCell(N - 1, 2)], show: [sc.lessonClue("col", 2, true)] }),
      done: (sc) => filled(sc.lessonState, line(0, 2, N - 1, 2)),
    },
    {
      say: msg("The top row's one stitch is in already, so its other squares stay plain. Switch to marking to put an X there."),
      cue: (sc) => {
        const r = sc.lessonToggle("mark");
        return r ? { tap: r } : null;
      },
      done: (sc) => sc.lessonMarking,
      settle: 0.2,
    },
    {
      say: msg("Tap a square to mark it. Marks only help you think."),
      cue: (sc) => ({ tap: sc.lessonCell(0, 0) }),
      done: (sc) => sc.lessonState.cells[0] === CROSS,
    },
    {
      say: msg("Back to stitching."),
      cue: (sc) => {
        const r = sc.lessonToggle("stitch");
        return r ? { tap: r } : null;
      },
      done: (sc) => !sc.lessonMarking,
      settle: 0.2,
    },
    {
      say: msg("This row wants three, around the middle one. Stitch them and the sail is done!"),
      cue: (sc) => ({
        drag: [sc.lessonCell(1, 1), sc.lessonCell(1, 3)],
        show: [sc.lessonClue("row", 1), union(sc.lessonCell(1, 1), sc.lessonCell(1, 3))],
      }),
      done: (sc) => sc.lessonState.solved > 0,
      settle: 3,
    },
    { say: msg("You never need to guess: one line at a time always tells you more. Hint explains the next step. Sails pay in canvas.") },
    { say: msg("Later on, now and then an old guild emblem of the cove comes in to stitch. Each one pays extra, and goes into the logbook on the notice board.") },
  ],
});
