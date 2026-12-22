// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Wenna, the clam digger, on a little flat (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, union } from "../lesson";
import { open, type ClamState } from "./logic";
import type { ClamsScene } from "./scene";

const COLS = 5;
const at = (r: number, c: number) => r * COLS + c;

/** The clam the 1 under it proves. */
const CLAM = at(1, 1);
/** The 1 that proves it: the only sand beside it. */
const PROOF = at(2, 2);
/** The 1 on top whose clam that is: tapped, it digs the square left of it. */
const ROUND = at(0, 2);
/** The last empty square, dug with the spade. */
const LAST = at(1, 0);

/**
 * Two clams in the top left corner, the rest dug open from the far corner:
 *
 *   * # 1 . .
 *   # * 1 . .
 *   1 1 1 . .
 *   . . . . .
 */
function board(): ClamState {
  const puzzle = { cols: COLS, rows: 4, clams: [at(0, 0), CLAM], start: at(3, 4), tier: 0, who: "Widow Tansy", ask: "wants clams for a chowder", reward: { fish: 6 } };
  const dug = new Array<number>(COLS * 4).fill(0);
  open(puzzle, dug, puzzle.start);
  return { rngState: 3, solved: 0, puzzle, dug, marks: [], escaped: [] };
}

export const LESSON = lesson<ClamsScene>({
  setup: (game) => {
    game.state.trades.clams = board();
  },
  steps: [
    { say: msg("Ahoy! I'm Wenna. When the tide's out, the flats are full of clams, if you know where to dig.") },
    {
      say: msg("A dug hole shows how many clams hide in the eight squares around it. This 1 has just one sandy square beside it."),
      cue: (sc) => ({ look: [union(sc.lessonCell(PROOF - COLS - 1), sc.lessonCell(PROOF + COLS + 1)), sc.lessonCell(PROOF)] }),
    },
    {
      say: msg("So the clam is there. Pick the flag, to mark it."),
      cue: (sc) => {
        const r = sc.lessonToggle("mark");
        return r ? { tap: r } : null;
      },
      done: (sc) => sc.lessonMarking,
    },
    {
      say: msg("Now tap the square. (Holding a square does the other tool, too.)"),
      cue: (sc) => ({ tap: sc.lessonCell(CLAM) }),
      done: (sc) => sc.lessonState.marks.includes(CLAM),
      settle: 0.6,
    },
    {
      say: msg("This 1's clam is marked now. Tap a number whose clams are all marked to dig round it."),
      cue: (sc) => ({ tap: sc.lessonCell(ROUND) }),
      done: (sc) => sc.lessonState.dug[at(0, 1)] === 1,
      settle: 0.8,
    },
    {
      say: msg("One empty square left. Pick the spade again and dig it."),
      cue: (sc) => {
        const r = sc.lessonToggle("dig");
        return sc.lessonMarking ? (r ? { tap: r } : null) : { tap: sc.lessonCell(LAST) };
      },
      done: (sc) => sc.lessonState.solved > 0,
      settle: 3,
    },
    { say: msg("Dig every empty square to fill the order. Dig into a clam and it gets away, so the order pays a bit less.") },
    {
      say: msg("You never need to guess: Hint shows a square the numbers already prove. Clams pay in fish."),
      cue: (sc) => buttonsCue(sc, [t("Hint")]),
    },
    { say: msg("A pearl on the order? Let no clam get away and it's yours.") },
  ],
});
