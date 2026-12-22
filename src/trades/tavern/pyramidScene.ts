// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The Pyramid table: the pyramid of cards on the baize, the stock and the
 * waste along the bottom.
 *
 * A tap picks a card up (it lifts and glows); a second tap on a card that
 * makes 13 with it takes both off: they fly together and vanish in a puff.
 * A King goes on its own at the first tap. The rules live in pyramid.ts;
 * what the table shares with Tideturn's is in slotTable.ts.
 */
import { t, tn } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { clamp01 } from "../../engine/fx";
import type { HouseState } from "./house";
import { rankOf, type Card } from "./logic";
import * as rules from "./pyramid";
import { DRAW, SUM, WASTE, board, clearedCount, coinState, openCard, partsOf, take, takes, wasteTop, type PyramidBoard, type PyramidDeal, type PyramidState } from "./pyramid";
import { FLY, SlotTableScene, type Flight } from "./slotTable";
import { CH, CW, RANK_LABELS } from "./sprites";
import { loadHouse } from "./table";

const label = (c: Card): string => RANK_LABELS[rankOf(c) - 1]!;

export class PyramidScene extends SlotTableScene<PyramidState, PyramidDeal, PyramidBoard> {
  /** The card picked up, waiting for its partner: a slot or WASTE. */
  private selected: number | null = null;

  constructor(game: Game, house: HouseState = loadHouse(game)) {
    super(game, house, "pyramid", rules);
  }

  /** The card picked up, for the lesson (see pyramidLesson.ts). */
  get lessonSelected(): number | null {
    return this.selected;
  }

  protected pileOf(b: PyramidBoard): readonly Card[] {
    return b.waste;
  }

  protected onPile(p: Point): boolean {
    const w = this.pilePos();
    return wasteTop(this.view().board) !== null && p.x >= w.x - 3 && p.x < w.x + CW + 3 && p.y >= w.y - 4 && p.y < w.y + CH + 4;
  }

  protected letGo(): void {
    this.selected = null;
  }

  protected isPicked(at: number): boolean {
    return this.selected === at && !this.party;
  }

  /** Where the cards of a take meet and vanish: between the two, or just above a King. */
  private meetPos(parts: readonly number[]): Point {
    const ps = parts.map((at) => this.placePos(at));
    if (ps.length === 1) return { x: ps[0]!.x, y: ps[0]!.y - 12 };
    return { x: Math.round((ps[0]!.x + ps[1]!.x) / 2), y: Math.round((ps[0]!.y + ps[1]!.y) / 2) - 8 };
  }

  private refuseCard(at: number, text: string): void {
    this.shakes.set(at, 0);
    audio.sfx("invalid");
    this.say(text);
  }

  protected tapCard(at: number): void {
    this.beginMove();
    const before = board(this.own);
    const card = openCard(this.own.deal, before, at);
    if (card === null) return this.refuseCard(at, t("Clear the cards on top first"));
    if (rankOf(card) === SUM) {
      take(this.own, at);
      this.selected = null;
      return this.took([at], [card]);
    }
    const sel = this.selected;
    if (sel === null || sel === at) {
      // Pick a card up, or put it back down.
      this.selected = sel === at ? null : at;
      audio.sfx(sel === at ? "drop" : "pick");
      return;
    }
    const other = openCard(this.own.deal, before, sel)!;
    if (!take(this.own, sel, at)) {
      const sum = rankOf(other) + rankOf(card);
      this.shakes.set(sel, 0);
      this.selected = at;
      return this.refuseCard(at, t("{a} and {b} make {sum}, not 13", { a: label(other), b: label(card), sum }));
    }
    this.selected = null;
    this.took([sel, at], [other, card]);
  }

  /** Cards taken off: they fly together and vanish, and the deal may be won. */
  private took(parts: number[], cards: Card[]): void {
    const meet = this.meetPos(parts);
    const { deal, moves } = this.own;
    const coin = deal.coin !== undefined && parts.includes(deal.coin) ? coinState(deal, moves) : null;
    if (coin === "won") audio.sfx("clang", 4);
    parts.forEach((at, k) => {
      this.flights.push({ card: cards[k]!, from: this.placePos(at), to: meet, t: 0, dur: FLY, delay: 0, arc: 6, flip: 0, dest: { kind: "gone" } });
    });
    this.played();
    // After played(), which clears the line for the move.
    if (coin === "lost") this.say(t("Paired on the table: the coin is gone"));
  }

  protected turned(): void {
    if (this.selected === WASTE) this.selected = null;
  }

  protected undone(m: number, before: PyramidBoard): void {
    if (m === DRAW) return;
    // The cards come back out of the puff they went into.
    const parts = partsOf(m);
    const meet = this.meetPos(parts);
    const cards = before.gone.slice(-parts.length);
    parts.forEach((at, k) => {
      this.flights.push({ card: cards[k]!, from: meet, to: this.placePos(at), t: 0, dur: FLY, delay: 0, arc: 6, flip: 0, dest: at === WASTE ? { kind: "pile" } : { kind: "slot", i: at } });
    });
    this.fx.puff(meet.x + CW / 2, meet.y + CH / 2, ["6", "5"], 4);
  }

  protected hintPlaces(m: number): readonly number[] {
    return partsOf(m);
  }

  /** Places that are part of some take right now (with a card picked up: its partners). */
  protected glowing(): Set<number> {
    if (this.own.solved >= 3 || this.party || this.outShown) return new Set();
    const ms = takes(this.own.deal, board(this.own)).map(partsOf);
    const sel = this.selected;
    if (sel !== null) return new Set(ms.filter((ps) => ps.includes(sel) && ps.length === 2).flatMap((ps) => ps.filter((at) => at !== sel)));
    return new Set(ms.flat());
  }

  protected coinShows(state: "won" | "lost" | "open"): boolean {
    return state !== "lost";
  }

  /** Taken cards shrink into their puff. */
  protected flightScale(f: Flight): number {
    return f.dest.kind === "gone" ? 1.08 - clamp01(f.t) * 0.5 : 1.08;
  }

  protected landFx(f: Flight): void {
    super.landFx(f);
    if (f.dest.kind !== "gone") return;
    const x = f.to.x + CW / 2;
    const y = f.to.y + CH / 2;
    this.fx.burst(x, y, 8, 34, { life: 0.4, twinkle: true, drag: 0.06 }, ["6", "g", "f"]);
    this.fx.puff(x, y, ["6", "7"], 4);
  }

  protected burstFrom(): Point {
    return { x: this.board.cx, y: this.tabBox(this.party?.deal).y + 8 };
  }

  protected clearedText(): string {
    return t("Pyramid cleared!");
  }

  protected statusText(deal: PyramidDeal, b: PyramidBoard): string {
    const { moves, solved } = this.own;
    if (this.selected !== null) {
      const card = openCard(deal, b, this.selected);
      return card === null ? "" : t("{a} needs a {b}", { a: label(card), b: RANK_LABELS[SUM - rankOf(card) - 1]! });
    }
    if (moves.length === 0 && solved < 2) return t("Tap two cards that make 13");
    if (moves.length < 2 && coinState(deal, moves) === "open") return t("Lucky coin! Pair its card with the stock");
    if (takes(deal, b).length === 0 && b.drawn < deal.stock.length) return t("Nothing pairs - turn the stock");
    return tn(deal.table.length - clearedCount(b), "{n} card left on the table", "{n} cards left on the table");
  }
}
