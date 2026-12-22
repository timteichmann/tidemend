// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Bryn, the dockhand, on a nearly full frame (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, type Cue } from "../lesson";
import { COLS, EMPTY, ROWS, SHAPES, type CargoState, type Crate } from "./logic";
import type { CargoScene } from "./scene";

/** The shape covering exactly these [col, row] bays. */
const shape = (...bays: [number, number][]) =>
  SHAPES.findIndex((s) => s.length === bays.length && bays.every(([x, y]) => s.some(([a, b]) => a === x && b === y)));

/** Where each crate goes: the pair across into the bottom row's gap, the upright pair into the column's. */
const ACROSS = { slot: 0, at: (ROWS - 1) * COLS };
const UP = { slot: 1, at: (ROWS - 2) * COLS + 3 };

/**
 * The bottom row full but for its first two bays, and the fourth column full
 * down to the second last row: the bottom row goes first, which leaves the
 * column two short.
 */
function board(): CargoState {
  const grid = new Array<number>(COLS * ROWS).fill(EMPTY);
  for (let c = 2; c < COLS; c++) grid[(ROWS - 1) * COLS + c] = 1 + (c % 3);
  for (let r = 0; r < ROWS - 2; r++) grid[r * COLS + 3] = 1 + (r % 3);
  const cart: Crate[] = [
    { shape: shape([0, 0], [1, 0]), look: 2 },
    { shape: shape([0, 0], [0, 1]), look: 3 },
    { shape: shape([0, 0]), look: 1 },
  ];
  return {
    rngState: 12, solved: 0, grid, cart: cart.map((c) => ({ ...c })), loads: 0, deals: 0, sealedSet: false, history: [],
    puzzle: { need: 2, tier: 0, who: "Bran the cooper", ask: "wants timber for a boathouse", reward: { timber: 6 }, start: [...grid], startCart: cart, startRng: 12 },
  };
}

/** Drag the crate in `slot` so it lands at bay `at`: the crate and its bays lit, though the finger lets go a little lower. */
function load(sc: CargoScene, m: { slot: number; at: number }): Cue | null {
  const from = sc.lessonSlot(m.slot);
  return from ? { drag: [from, sc.lessonDrop(m.slot, m.at)!], show: [from, sc.lessonBays(m.slot, m.at)!] } : null;
}

export const LESSON = lesson<CargoScene>({
  setup: (game) => {
    game.state.trades.cargo = board();
  },
  steps: [
    { say: msg("Mind your toes, these are heavy. I'm Bryn. Every crate that leaves this cove goes through my loading frame first.") },
    {
      say: msg("Drag a crate from the cart into the frame. Crates go in as they are: no turning them. This pair finishes the bottom row."),
      cue: (sc) => load(sc, ACROSS),
      done: (sc) => sc.lessonState.loads === 1,
      settle: 2,
    },
    { say: msg("Fill a row or a column from end to end and that's a sling load. The crane swings it aboard and the bays are free again.") },
    {
      say: msg("Now the upright pair, to finish that column."),
      cue: (sc) => load(sc, UP),
      done: (sc) => sc.lessonState.solved > 0,
      settle: 3,
    },
    { say: msg("Set all three and the cart brings more. If none of them fits, I'll swap them for ones that do. Nothing's ever wasted here.") },
    {
      say: msg("Load what the order asks and the ship sails, and timber comes back on the tide. Hint shows a good spot."),
      cue: (sc) => buttonsCue(sc, [t("Hint")]),
    },
    { say: msg("A sealed crate? Load it in a sling for a bonus.") },
  ],
});
