// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Linnet, the bell ringer (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Oh, hello! I'm Linnet. Nobody remembers how the old peal went. Will you help me find it?"),
  msg("Tap bells to fill the places, then Ring to try your peal. Tap a place to empty it again."),
  msg("Each try gets an answer: gold for a right bell in the right place, white for a right bell in the wrong place."),
  msg("Let the answers narrow it down. Tries are unlimited, and Hint only tells what the answers already prove. Peals pay in goods."),
  msg("Later on, find the peal in no more rings than the count at the bottom allows, without a hint, and it's a clean peal: that pays extra."),
];
