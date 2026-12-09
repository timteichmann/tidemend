// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Rowan, the mooring master (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Hello there! I'm Rowan. The fruit boats come up the coast every day, and each one needs a berth."),
  msg("Every buoy gets one boat, moored right beside it: above, below, left or right. Boats never touch, not even at the corners."),
  msg("The numbers on the pontoon say how many boats lie in each row and column. Tap water to moor a boat. Tap again to mark it as open water."),
  msg("Drag across the field to mark water. Tap a number whose boats are all in to mark the rest of its line. Undo and restart are free."),
  msg("You never need to guess: Hint moors a boat the numbers prove. Fruit boats pay in fruit. A pennant on a buoy? That's the barge: moor it first for a bonus."),
];
