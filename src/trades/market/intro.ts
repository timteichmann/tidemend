// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Dot, the stallholder (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Ooh, a customer! No? A helper! Even better. I'm Dot, and these crates won't stock the stall by themselves."),
  msg("Tap a free tile, one with nothing on top and an open side, and it goes down to the tray. Three alike in the tray clear away."),
  msg("The tray holds five. Fill it without making three and the round is lost, but you can try the same heap again. No harm done."),
  msg("Clear the whole heap to fill the order. You get a few UNDOs and SHUFFLEs per order, so look ahead. Orders pay in goods."),
  msg("Later on, some ask for a tidy stall: never more than three tiles in the tray at once. Manage it and they tip half the order again."),
];
