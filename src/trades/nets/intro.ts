// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Lowen, the net mender (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Lowen. I mend the nets. Every storm leaves holes, and the fish slip right through them."),
  msg("Drag from a float to its twin to run twine between them. Lines go up, down and sideways, never through each other."),
  msg("A net is mended when every pair is joined and every hole holds twine. Draw across a line and it gets cut back."),
  msg("Undo, restart and hints cost nothing. Mended nets bring fish."),
  msg("Later on, a mended net now and then brings up something to keep: a mackerel, a plaice, once in a while a sea horse. They all go in the catch log, on the notice board."),
];
