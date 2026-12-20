// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play, taught by Old Hobb, the carpenter, on a clean bench (see trades/lesson.ts). */
import { msg } from "../../engine/i18n";
import { lesson } from "../lesson";
import { COLS, ROWS, genSpot, idx, newWorkshop, type WorkshopState } from "./logic";
import type { WorkshopScene } from "./scene";

/** Where the twig waits for its twin, under a row of dust sheets. */
const TWIG = idx(2, 4);

/** The bench with its piles, a twig, dust sheets above it and Nell asking for driftwood. */
function board(): WorkshopState {
  // (Its first spawn is a plain twig.)
  const s = newWorkshop(2);
  s.cells = s.cells.map((c) => (c?.kind === "gen" ? c : null));
  s.dust = Array.from({ length: COLS * ROWS }, (_, i) => Math.floor(i / COLS) <= 3);
  s.cells[TWIG] = { kind: "item", chain: "wood", level: 1 };
  s.orders = [
    { id: 1, patron: "Nell", wants: [{ chain: "wood", level: 2 }], reward: { timber: 4 } },
    { id: 2, patron: "Bram", wants: [{ chain: "iron", level: 3 }], reward: { iron: 6 } },
    { id: 3, patron: "Ada", wants: [{ chain: "cloth", level: 3 }], reward: { cloth: 6 } },
  ];
  s.nextOrderId = 4;
  s.rngState = 2;
  return s;
}

const twigs = (s: WorkshopState) => s.cells.flatMap((c, i) => (c?.kind === "item" && c.chain === "wood" && c.level === 1 ? [i] : []));

export const LESSON = lesson<WorkshopScene>({
  setup: (game) => {
    game.state.trades.workshop = board();
  },
  steps: [
    { say: msg("Ah, a fresh pair of hands! I'm Old Hobb. This bench has seen better days, but there's plenty of mending left in it.") },
    {
      say: msg("Tap the woodpile and out comes a twig."),
      cue: (sc) => ({ tap: sc.lessonCell(genSpot("wood")) }),
      done: (sc) => twigs(sc.lessonState).length === 2,
      settle: 0.6,
    },
    {
      say: msg("Two the same make something finer. Drag the new twig onto the other one."),
      cue: (sc) => {
        const other = twigs(sc.lessonState).find((i) => i !== TWIG);
        return other === undefined ? null : { drag: [sc.lessonCell(other), sc.lessonCell(TWIG)] };
      },
      done: (sc) => sc.lessonState.cells.some((c) => c?.kind === "item" && c.chain === "wood" && c.level === 2),
      settle: 0.8,
    },
    {
      say: msg("See the dust sheet lift? Merge beside a sheet and it comes off, and the bench grows."),
      cue: (sc) => ({ look: sc.lessonCell(TWIG - COLS) }),
    },
    {
      say: msg("Nell wished for driftwood, and now you've made some. Tap her card to give it."),
      cue: (sc) => ({ tap: sc.lessonOrder(0) }),
      done: (sc) => sc.lessonState.delivered > 0,
      settle: 1.6,
    },
    {
      say: msg("Board filling up? Drag odds and ends into the crate. They pay a little too."),
      cue: (sc) => ({ look: sc.lessonCrate() }),
    },
    { say: msg("Wishes pay in timber, ironwork and canvas, to mend the town with. And there's never a rush.") },
  ],
});
