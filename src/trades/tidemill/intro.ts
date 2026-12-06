// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Ansel, the sawyer (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Mind the step, it's slippery. I'm Ansel. The flood tide fills my pond, and at the ebb it turns the wheels that drive the saws."),
  msg("Tap a flume to turn it a quarter round. The water runs from the sluice along every flume whose ends meet."),
  msg("Get it to every flume and every wheel, with no end left open to spill. Hold a flume to pin it so it can't turn."),
  msg("Iron-nailed flumes are already right. Undo and Restart are free, and Hint sets one flume right. Sawn boards pay in timber."),
  msg("Later on, one wheel may carry a grindstone. Get the water to that wheel before any other and the saws are sharpened: that pays extra. Undo or Restart to try again. The mill runs without it too."),
];
