// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Jory, the cider maker (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Well met! I'm Jory. Every crate of apples in this cellar wants to go on a bed of the press."),
  msg("Thistle, my hedgehog, does the pushing. Tap the floor and she trots there. Tap a crate beside her, or swipe, to push it one square."),
  msg("Crates only ever go forward: you can't pull them back out of a corner. Undo takes back a move, as often as you like."),
  msg("Restart puts everything back. Hint shows the next push of a shortest way. Pressed apples pay in fruit."),
  msg("Later on, there may be a crate of russets with a tag on it. They have no bed: push them down the hatch for extra fruit, before the last crate goes onto its bed. Or leave them be."),
];
