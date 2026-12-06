// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Quenby, the apothecary (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Welcome, welcome. Quenby, apothecary. Mind the shelves: every bottle is a muddle of colours."),
  msg("Tap a bottle, then another, to pour. Only the top colour moves, and only onto the same colour or into an empty bottle."),
  msg("A brew is done when each bottle holds one colour, or nothing at all. Every brew can be finished. I check them myself."),
  msg("Poured yourself into a corner? Undo and Restart are free, and Hint suggests a good pour. Brews pay in tinctures."),
  msg("Later on, a drop of moonwater may glimmer at the bottom of a bottle. Empty that bottle at any point and I'll bottle the drop: a rare tincture. The brew is done without it too."),
];
