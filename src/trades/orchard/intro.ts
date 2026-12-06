// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Posy, the orchard keeper (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Hello hello! I'm Posy. The trees are so heavy this year, I can't pick it all on my own!"),
  msg("Swap two neighbours to line up three or more of a kind. They clear, and fresh fruit tumbles in from the top."),
  msg("Line up four for a bee: it clears its whole row or column. Five in a row, or an L or a T, makes a sunbeam. Swap it to clear all of one kind!"),
  msg("The baskets up top fill with what you clear. Tap one to fill it first. Full baskets pay in fruit and herbs. No moves left? I'll shuffle."),
  msg("Once the orchard is mended up a stage, a full basket now and then shakes a golden apple loose. It never matches, but bring it down to the bottom to pick it. It pays well!"),
];
