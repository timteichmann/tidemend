// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, told by Greta, the smith (see menu/guide.ts). */
import { msg } from "../../engine/i18n";
export const INTRO = [
  msg("Greta. Smith. The storm broke half the cove's chains. Let's forge new ones."),
  msg("Each rivet's number says how many links it holds. Drag from a rivet towards a neighbour, or tap the gap between, to add a link."),
  msg("Two links at most between a pair. Tap again and they come off. Chains run straight, and never cross."),
  msg("Every number right and all the rivets hung together as one piece: done. No guessing needed. Plates pay in ironwork."),
  msg("Later on, a plate may have a brass rivet on a square washer. Make the very last link you lay one on it, and the chain is sealed in brass: that pays extra. The plate is done without it too."),
];
