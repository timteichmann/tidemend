// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Quenby, the apothecary, on a little shelf (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson } from "../lesson";
import type { ApothecaryState } from "./logic";
import type { ApothecaryScene } from "./scene";

/** Three colours, one of them done already, and a spare bottle: three pours from finished. */
function board(): ApothecaryState {
  const start = [[0, 0, 0, 1], [1, 1, 1, 0], [2, 2, 2, 2], []];
  return {
    rngState: 5, brewed: 0, moves: [],
    brew: { patron: "Nell", remedy: "a calming draught", colors: 3, reward: { tincture: 12 }, start },
    bottles: start.map((b) => [...b]),
  };
}

/** Lift bottle `from`, then pour it into `to`: two taps, two steps. */
function pourSteps(lift: string, into: string, from: number, to: number, done: (s: ApothecaryState) => boolean, settle = 0.8) {
  return [
    {
      say: lift,
      cue: (sc: ApothecaryScene) => ({ tap: sc.lessonBottle(from) }),
      done: (sc: ApothecaryScene) => sc.lessonSelected === from,
      settle: 0.2,
    },
    {
      say: into,
      cue: (sc: ApothecaryScene) => ({ tap: sc.lessonBottle(to) }),
      done: (sc: ApothecaryScene) => done(sc.lessonState),
      settle,
    },
  ];
}

export const LESSON = lesson<ApothecaryScene>({
  setup: (game) => {
    game.state.trades.apothecary = board();
  },
  steps: [
    { say: msg("Welcome, welcome. Quenby, apothecary. Mind the shelves: every bottle is a muddle of colours.") },
    { say: msg("A brew is done when each bottle holds one colour, or nothing at all. This one's nearly there.") },
    ...pourSteps(
      msg("Tap a bottle to lift it. This one has the wrong colour on top."),
      msg("Now tap the empty bottle to pour into it."),
      0, 3, (s) => s.bottles[3]!.length === 1,
    ),
    ...pourSteps(
      msg("Only the top colour moves, and only onto the same colour or into an empty bottle. Lift this one."),
      msg("And pour it onto its own colour."),
      1, 0, (s) => s.bottles[0]!.length === 4,
    ),
    ...pourSteps(
      msg("One more pour and the brew is done. Lift the spare bottle."),
      msg("And pour it home."),
      3, 1, (s) => s.brewed > 0, 2.5,
    ),
    {
      say: msg("Poured yourself into a corner? Undo and Restart are free, and Hint suggests a good pour. Brews pay in tinctures."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]),
    },
    { say: msg("Later on, a drop of moonwater may glimmer at the bottom of a bottle. Empty that bottle at any point and I'll bottle the drop: a rare tincture.") },
  ],
});
