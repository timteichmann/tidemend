// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** How to play Klondike, taught by Barnaby, the innkeeper, on a kind deal (see trades/lesson.ts). */
import { msg, t } from "../../engine/i18n";
import { buttonsCue, lesson, union } from "../lesson";
import type { HouseState } from "./house";
import { board, type KlondikeState } from "./klondike";
import type { KlondikeScene } from "./klondikeScene";

/**
 * A deal (as buildKlondike shuffles it from seed 9) that opens kindly: an
 * Ace alone in the first column, a warm 2 on top of the third that goes on
 * the cool 3 of the second. Its solution, to check it, as the save keeps it.
 */
const DECK = [13,12,15,37,17,40,20,41,14,22,6,38,35,2,23,4,9,5,10,11,1,18,16,32,47,49,51,19,33,42,44,21,7,27,31,26,36,24,48,3,46,0,39,43,29,50,30,28,45,8,25,34];
const SOLUTION = [145,977,849,-1,-1,-1,1441,-1,-1,-1,1409,-1,-1,1361,353,929,-1,-1,-1,1425,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-2,-1,-1,-1,1425,-1,1425,1234,1153,673,721,-1,-1,-1,1345,1154,1153,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-2,-1,1345,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1425,-1,-1,-1,-1,-1,-2,-1,1425,274,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,-1,1345,-1,-1,-1,-2,-1,1345,-1,-1,-1,-1,-1,-1,1345,1521,561,753,1473,1089,897,1105,-1,-1,-1,-1,-1,-1,-2,-1,-1,1377,-1,-1,1345,-1,-1,1377,545,161,513,1137,1121,465,-1,1409,177,161,1313,1297,1105,1137,49,161,-1,-1,1505,753,-2,-1,-1,1521,177,769,929,1030,993,1025,852,1505,945,1029,1089,897,1297,913,854,897,721,1089,129,1105,145,177,1089,513,545,1105,145,1089,321,-1,1425,1137,177,1121,-1,1345,145];

const kb = (s: HouseState) => board(s.klondike!);

function deal(): KlondikeState {
  return {
    rngState: 9, solved: 0, rounds: 0, moves: [],
    deal: { tier: 0, deck: [...DECK], solution: [...SOLUTION], patron: "Nell", order: "a quiet hand", reward: { tincture: 9 }, bonus: 0 },
  };
}

export const LESSON = lesson<KlondikeScene>({
  setup: (game) => {
    game.state.trades.tavern = { table: "klondike", klondike: deal() };
  },
  steps: [
    { say: msg("Pull up a chair! Barnaby's the name. Fancy a hand of Klondike? The patience everyone knows.") },
    {
      say: msg("Bring every suit home, Ace to King, to win the deal. Tap a card to send it where it fits: this Ace goes home."),
      cue: (sc) => ({ tap: sc.lessonColumn(0) }),
      done: (sc) => kb(sc.lessonState).found.some((r) => r > 0),
      settle: 0.8,
    },
    {
      say: msg("Build the columns down, one rank lower each time, warm on cool and cool on warm: shells and lanterns are warm, anchors and fish cool."),
      cue: (sc) => ({ look: union(sc.lessonColumn(1), sc.lessonColumn(2)) }),
    },
    {
      say: msg("So this warm 2 goes on the cool 3. Tap it, or drag it."),
      cue: (sc) => ({ tap: sc.lessonColumn(2) }),
      done: (sc) => kb(sc.lessonState).cols[1]!.length === 3,
      settle: 0.8,
    },
    {
      say: msg("A run moves with the card it starts on, and only a King goes in an empty column."),
      cue: (sc) => ({ look: sc.lessonColumn(0) }),
    },
    {
      say: msg("Stuck? Tap the stock to turn a card."),
      cue: (sc) => ({ tap: sc.lessonStock(), show: [sc.lessonStockLit()] }),
      done: (sc) => kb(sc.lessonState).pos > 0,
      settle: 0.6,
    },
    {
      say: msg("Undo, Restart and Hint are free. A lucky coin on a card? Get it home before the stock turns over."),
      cue: (sc) => buttonsCue(sc, [t("Undo"), t("Restart"), t("Hint")]),
    },
    {
      say: msg("Three more tables, Tideturn, Pyramid and Poker Squares: tap their signs under the order to sit down."),
      cue: (sc) => {
        const r = sc.lessonSigns();
        return r ? { look: r } : null;
      },
    },
    { say: msg("Every table keeps its own deal, and I'll show you each one the first time you sit down.") },
  ],
});
