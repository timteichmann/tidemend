// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Tideturn table: the layout of cards on the baize, the stock and the
 * discard pile. A tap plays a free card one rank up or down from the pile's.
 *
 * The rules live in logic.ts; what the table shares with Pyramid's is in
 * slotTable.ts.
 */
import { t, tn } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import type { PaletteKey } from "../../engine/palette";
import type { HouseState } from "./house";
import * as rules from "./logic";
import { DRAW, LAYOUTS, adjacent, board, clearedCount, coinState, isUncovered, play, playable, rankOf, topOf, type Board, type Card, type Deal, type TavernState } from "./logic";
import { FLY, SlotTableScene, type Flight } from "./slotTable";
import { CW, RANK_LABELS } from "./sprites";
import { loadHouse } from "./table";

/** The ranks that fit on `rank`, lowest first, for messages. */
const neighbours = (rank: number): string[] => RANK_LABELS.filter((_, k) => adjacent(k + 1, rank));

export class TavernScene extends SlotTableScene<TavernState, Deal, Board> {
  constructor(game: Game, house: HouseState = loadHouse(game)) {
    super(game, house, "tideturn", rules);
  }

  protected pileOf(b: Board): readonly Card[] {
    return b.pile;
  }

  protected tapCard(i: number): void {
    this.beginMove();
    const before = board(this.own);
    const { deal } = this.own;
    if (!play(this.own, i)) {
      // A soft "no", with the reason underneath.
      this.shakes.set(i, 0);
      audio.sfx("invalid");
      if (!isUncovered(LAYOUTS[deal.layout]!, before, i)) this.say(t("Clear the cards on top first"));
      else this.say(t("Needs {cards}", { cards: neighbours(rankOf(topOf(before))).join(t(" or ")) }));
      return;
    }
    this.flights.push({ card: deal.table[i]!, from: this.home(i), to: this.pilePos(), t: 0, dur: FLY, delay: 0, arc: 10, flip: 0, dest: { kind: "pile" } });
    if (i === deal.coin && coinState(deal, this.own.moves) === "won") audio.sfx("clang", 4);
    this.played();
  }

  protected turned(coin: ReturnType<typeof coinState>): void {
    if (coin === "open" && coinState(this.own.deal, this.own.moves) === "lost") this.say(t("The stock was turned: the coin is gone"));
  }

  protected undone(m: number, before: Board): void {
    const pile = this.pilePos();
    if (m !== DRAW) this.flights.push({ card: topOf(before), from: pile, to: this.home(m), t: 0, dur: FLY, delay: 0, arc: 10, flip: 0, dest: { kind: "slot", i: m } });
    this.fx.puff(pile.x + CW / 2, pile.y, ["6", "5"], 4);
  }

  /** The table, and then the first card turned onto the pile. */
  protected dealIn(delay: number): void {
    super.dealIn(delay);
    const { deal, moves } = this.own;
    if (moves.length > 0) return;
    this.flights.push({ card: deal.start, from: this.stockPos(deal.stock.length), to: this.pilePos(), t: 0, dur: 0.22, delay: delay + deal.table.length * 0.03 + 0.1, arc: 8, flip: 1, dest: { kind: "pile" } });
  }

  protected hintPlaces(m: number): readonly number[] {
    return [m];
  }

  protected glowing(): Set<number> {
    return this.own.solved < 3 && !this.party && !this.outShown ? new Set(playable(this.own)) : new Set();
  }

  protected coinShows(state: "won" | "lost" | "open", removed: boolean): boolean {
    return !removed || state === "won";
  }

  protected landFx(f: Flight): void {
    super.landFx(f);
    if (f.dest.kind === "pile" && this.chain() >= 3 && !f.flip) this.fx.burst(f.to.x + CW / 2, f.to.y + 4, 6, 30, { life: 0.4, twinkle: true, drag: 0.05 }, ["6", "g", "f"]);
  }

  protected burstFrom(): Point {
    const p = this.pilePos();
    return { x: p.x + CW / 2, y: p.y + 8 };
  }

  protected clearedText(): string {
    return t("Table cleared!");
  }

  protected statusText(deal: Deal, b: Board): string {
    const { moves, solved } = this.own;
    if (moves.length === 0 && solved < 2) return t("Tap a card one up or down");
    if (moves.length < 2 && coinState(deal, moves) === "open") return t("Lucky coin! Play its card before the stock");
    if (playable(this.own).length === 0 && b.drawn < deal.stock.length) return t("Nothing fits - turn the stock");
    return tn(deal.table.length - clearedCount(b), "{n} card left on the table", "{n} cards left on the table");
  }

  /** With the run of cards played, once there is one. */
  protected figures(): [string, PaletteKey][] {
    const run = this.party ? 0 : this.chain();
    const out = super.figures();
    if (run >= 2) out.push([t("Run {n}", { n: run }), run >= 6 ? "g" : "f"]);
    return out;
  }
}
