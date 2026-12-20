// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Dot, the stallholder, on a little heap (see trades/lesson.ts). */
import { msg } from "../../engine/i18n";
import { lesson } from "../lesson";
import { SHUFFLES, UNDOS, type MarketState, type Tile } from "./logic";
import type { MarketScene } from "./scene";

const JAM = 0;
const CHEESE = 1;

/**
 * Six tiles in two rows, every one free but the jam under a cheese:
 * jam (0), the jam underneath (1), jam (2), the cheese on top (3) and two more cheeses (4, 5).
 */
const SPOTS: readonly [x: number, y: number, z: number, kind: number][] = [
  [2, 4, 0, JAM], [6, 4, 0, JAM], [10, 8, 0, JAM],
  [6, 5, 1, CHEESE], [10, 4, 0, CHEESE], [2, 8, 0, CHEESE],
];

function board(): MarketState {
  const tiles: Tile[] = SPOTS.map(([x, y, z, kind]) => ({ x, y, z, kind, at: "heap" }));
  return {
    rngState: 3, stocked: 0, roundId: 1, patron: "Bram", occasion: "market day", reward: { goods: 10 },
    tiles, crates: [], startKinds: tiles.map((t) => t.kind), tray: [], undo: [], lost: false,
    undosLeft: UNDOS, shufflesLeft: SHUFFLES,
  };
}

/** Tap tile `i`, done once it has left the heap. */
function take(say: string, i: number, settle = 0.5) {
  return {
    say,
    cue: (sc: MarketScene) => ({ tap: sc.lessonTile(i) }),
    done: (sc: MarketScene) => sc.lessonState.tiles[i]!.at !== "heap" || sc.lessonState.stocked > 0,
    settle,
  };
}

export const LESSON = lesson<MarketScene>({
  setup: (game) => {
    game.state.trades.market = board();
  },
  steps: [
    { say: msg("Ooh, a customer! No? A helper! Even better. I'm Dot, and these crates won't stock the stall by themselves.") },
    take(msg("Tap a free tile and it goes down to the tray."), 0),
    take(msg("A tile needs nothing on top and an open side. This cheese sits on a jar of jam: tap it first."), 3),
    take(msg("Now the jam underneath is free. Tap it."), 1),
    take(msg("Three alike in the tray clear away. Tap the last jam!"), 2, 1),
    take(msg("Clear the whole heap to fill the order. Two cheeses to go."), 4),
    take(msg("And the last one!"), 5, 2.5),
    {
      say: msg("The tray holds five. Fill it without making three and the round is lost, but you can try the same heap again. No harm done."),
      cue: (sc) => ({ look: sc.lessonTray() }),
    },
    { say: msg("You get a few UNDOs and SHUFFLEs per order, so look ahead. Orders pay in goods.") },
    { say: msg("Later on, some ask for a tidy stall: never more than three tiles in the tray at once. Manage it and they tip half the order again.") },
  ],
});
