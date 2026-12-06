// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Wenna, the clam digger (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Ahoy! I'm Wenna. When the tide's out, the flats are full of clams, if you know where to dig."),
  msg("Tap sand to dig it. A dug hole shows how many clams hide in the eight squares around it."),
  msg("Mark a clam with the flag, or hold a square. Tap a number whose clams are all marked to dig round it."),
  msg("Dig every empty square to fill the order. Dig into a clam and it gets away, so the order pays a bit less."),
  msg("You never need to guess: Hint shows a square the numbers already prove. Clams pay in fish. A pearl on the order? Let no clam get away and it's yours."),
];
