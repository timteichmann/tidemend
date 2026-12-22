// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Linnet, the bell ringer, on a short peal (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, type Cue } from "../lesson";
import type { BellState } from "./logic";
import type { BellTowerScene } from "./scene";

/** The hidden peal: bells 1, 3, 2 (numbered from 0 here). */
const PEAL = [0, 2, 1];
/** The first try, in order: 1, 2, 3, so one gold and two white. */
const FIRST = [0, 1, 2];

/** Three places, four bells, each bell once. */
function board(): BellState {
  return {
    rngState: 6, solved: 0, tries: [], draft: [-1, -1, -1], known: [-1, -1, -1], ruled: [],
    puzzle: { slots: 3, bells: 4, repeats: false, peal: [...PEAL], tier: 0, who: "Young Tam", ask: "wants the wedding peal", reward: { goods: 6 } },
  };
}

/** The next bell of `want` to tap, into the first empty place. */
function fill(sc: BellTowerScene, want: readonly number[]): Cue | null {
  const i = sc.lessonState.draft.indexOf(-1);
  return i < 0 ? null : { tap: sc.lessonBell(want[i]!) };
}

const drafted = (s: BellState, want: readonly number[]) => s.draft.every((b, i) => b === want[i]);

function ringCue(sc: BellTowerScene): Cue | null {
  const r = sc.buttonRect(t("Ring"));
  return r ? { tap: r } : null;
}

export const LESSON = lesson<BellTowerScene>({
  setup: (game) => {
    game.state.trades.belltower = board();
  },
  steps: [
    { say: msg("Oh, hello! I'm Linnet. Nobody remembers how the old peal went. Will you help me find it?") },
    {
      say: msg("Tap bells to fill the places: the 1, the 2, then the 3."),
      cue: (sc) => fill(sc, FIRST),
      done: (sc) => drafted(sc.lessonState, FIRST),
      patience: 60,
    },
    {
      say: msg("Now Ring, to try your peal."),
      cue: ringCue,
      done: (sc) => sc.lessonState.tries.length === 1,
      settle: 2.5,
    },
    {
      say: msg("Each try gets an answer: gold for a right bell in the right place, white for a right bell in the wrong place."),
      cue: (sc) => ({ look: [sc.lessonTry(), sc.lessonKey()] }),
    },
    {
      say: msg("So the 1 is right, and the 2 and 3 want swapping. Tap a place to empty it again."),
      cue: (sc) => {
        const k = [1, 2].find((i) => sc.lessonState.draft[i]! >= 0);
        return k === undefined ? null : { tap: sc.lessonSocket(k), look: sc.lessonTry() };
      },
      done: (sc) => sc.lessonState.draft[1] === -1 && sc.lessonState.draft[2] === -1,
      patience: 60,
    },
    {
      say: msg("The 3 first this time, then the 2."),
      cue: (sc) => fill(sc, PEAL),
      done: (sc) => drafted(sc.lessonState, PEAL),
      patience: 60,
    },
    {
      say: msg("And ring it!"),
      cue: ringCue,
      done: (sc) => sc.lessonState.solved > 0,
      settle: 3.5,
    },
    {
      say: msg("Let the answers narrow it down. Tries are unlimited, and Hint only tells what the answers already prove. Peals pay in goods."),
      cue: (sc) => buttonsCue(sc, [t("Hint")]),
    },
    { say: msg("Later on, find the peal in no more rings than the count at the bottom allows, without a hint, and it's a clean peal: that pays extra.") },
  ],
});
