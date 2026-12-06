// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Merryn, the sailmaker (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Ahoy! Merryn, sailmaker. Every sailor wants an emblem on their sail, and I've more orders than needles."),
  msg("The numbers by each row and column are the runs of stitches in that line, in order. 3 1 means three stitched, a gap, then one more."),
  msg("Drag to stitch squares. Switch to marking to put an X where the canvas stays plain. Marks only help you think."),
  msg("You never need to guess: one line at a time always tells you more. Hint explains the next step. Sails pay in canvas."),
  msg("Later on, now and then an old guild emblem of the cove comes in to stitch. Each one pays extra, and goes into the logbook on the notice board."),
];
