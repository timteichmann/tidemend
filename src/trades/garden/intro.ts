// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Petra, the gardener (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Hi! Petra. The beds are dug, now we plant. There's one rule in my garden: no herb twice in a line."),
  msg("Every row, every column and every bed, the patches inside the thick edges, holds each herb exactly once."),
  msg("Tap a patch, then a seed packet to plant it. In marking mode, seeds leave little markers, notes of what could grow there."),
  msg("Plots start small and grow. You never need to guess, and Hint points at a patch you can work out. Plots pay in herbs."),
  msg("Later on, a bee skep may stand by one bed. Finish that bed before any row, column or other bed and the bees bring honey: that pays extra. Undo takes it back."),
];
