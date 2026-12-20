// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Moorings screen: the order on a card on top, then the mooring field out
 * in the bay, seen from above, framed by a floating pontoon whose planks
 * carry the count of boats for each row (down the left) and column (along
 * the top). Undo / restart / hint below that, on the harbour's tarred deck.
 *
 * Tap open water to moor a boat there, tap it again for a water mark, and
 * once more to clear it. Drag across the field to mark water (or, starting
 * on a water mark, to clear them). Tap a count whose boats are all moored
 * to mark the rest of its line as water. Each boat turns its bow to its
 * buoy, a line between them. Boats that touch, lines with too many boats
 * and boats with no buoy are shown in red.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When every boat is moored, the boats bob and the
 * fruit glows, the card says thanks and the field slides away for the next.
 * Resource counters lag behind until the reward icons arrive.
 */
import { Critters, isTap } from "../../art/critters";
import type { Game } from "../../core/game";
import type { Bundle, ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { CalmClock, Particles, clamp01, easeInQuad, easeOutBack, easeOutQuad, pickOne, rand } from "../../engine/fx";
import { textWidth } from "../../engine/font";
import type { Gfx } from "../../engine/gfx";
import { msg, t } from "../../engine/i18n";
import { Layer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { hash2 } from "../../engine/rng";
import { boardShadow, falloff, footShadow, lightMap, type Wash } from "../backdrop";
import { cardAsk, cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, isTallCard, signY } from "../card";
import { drawInfo, drawSide, payFrom, type Rect } from "../frame";
import { recordFind } from "../finds";
import { fishBasket, ropeCoil } from "../props";
import { FindLabel } from "../rewards";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import {
  BOAT, EMPTY, WATER, bargeBoat, bargeFirst, bargeWaiting, boatsLeft, colBoats, fillLine, finishPuzzle, hint, isBuoy, isSolved,
  newMoorings, paint, parseMoorings, restart, rowBoats, sides, takeBarge, trouble, undo,
  type Hint, type Mark, type MooringsState, type Puzzle, type Reason,
} from "./logic";
import { CARGO, CELLS, boatName, buoyRadius, type CellSize } from "./sprites";

const TOP_RESOURCES: ResourceId[] = ["fruit"];
const CARD_Y = 22;
const CARD_H = 32;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.8;
/** The pontoon's band down the left (row counts) and along the top (column counts). */
const BAND = 13;
/** The pontoon's thinner band round the other two sides. */
const RIM = 5;
/** The tags the counts are painted on: tall enough for a digit and a pixel round it. */
const TAG_H = 11;
/** Dark tarred deck along the foot, under the status line and the buttons. */
const FOOT = 38;
/** On its side the deck is only a strip along the foot. */
const SIDE_FOOT = 12;

/** What the field shows: the live order, or the finished one while it celebrates. */
interface View {
  puzzle: Puzzle;
  marks: Mark[];
}

interface Celebration {
  t: number;
  view: View;
  who: string;
  burst: boolean;
}

interface Geo {
  S: CellSize;
  /** Top left of square 0. */
  x: number;
  y: number;
}

/** What a press landed on: a square, or a row's or column's count. */
type Target = { kind: "cell"; i: number } | { kind: "row" | "col"; k: number };

/** The way from square `from` to the square beside it, `to`: 0 up, 1 right, 2 down, 3 left. */
function dirTo(cols: number, from: number, to: number): number {
  if (to === from - cols) return 0;
  if (to === from + 1) return 1;
  if (to === from + cols) return 2;
  return 3;
}

/**
 * Which buoy each boat ties up to, for drawing: a pairing of boats with
 * buoys beside them, so two boats by one buoy point different ways where
 * they can. Boats with no buoy beside them are left out.
 */
function tieUps(p: Puzzle, marks: readonly Mark[]): Map<number, number> {
  const owner = new Map<number, number>();
  const boatOf = new Map<number, number>();
  const tryBoat = (k: number, seen: Set<number>): boolean => {
    for (const b of sides(p, k)) {
      if (!isBuoy(p, b) || seen.has(b)) continue;
      seen.add(b);
      const o = boatOf.get(b);
      if (o === undefined || tryBoat(o, seen)) {
        boatOf.set(b, k);
        owner.set(k, b);
        return true;
      }
    }
    return false;
  };
  marks.forEach((m, k) => m === BOAT && tryBoat(k, new Set()));
  // Boats left over (more than the buoys round them) still point at a buoy beside them.
  marks.forEach((m, k) => {
    if (m !== BOAT || owner.has(k)) return;
    const b = sides(p, k).find((j) => isBuoy(p, j));
    if (b !== undefined) owner.set(k, b);
  });
  return owner;
}

export class MooringsScene extends TradeScene<MooringsState> {
  private time = 0;
  private calm = new CalmClock();

  // ---- input ----
  private downAt: Point | null = null;
  private down: Target | null = null;
  /** A drag across the field: what it paints (WATER, or EMPTY to clear water marks) and the squares it has crossed. */
  private drag: { mark: Mark; cells: number[] } | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Fish and a dolphin in the bay, crabs on the pontoon (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  /** Squares just changed, or set by a hint, with time since. */
  private pops = new Map<number, number>();
  /** Buoys just tapped, bobbing, with time since. */
  private bobs = new Map<number, number>();
  private party: Celebration | null = null;
  private findLabel = new FindLabel();
  private enterT = 10;
  private cardT = 10;
  private note: { text: string; t: number; warn: boolean } | null = null;
  private shownHint: Hint | null = null;
  private roomLayer = new Layer();
  private fieldLayer = new Layer();

  constructor(game: Game) {
    super(game, "moorings", loadTrade(game, "moorings", parseMoorings, newMoorings), TOP_RESOURCES);
    // A field saved moored is handed in right away.
    if (isSolved(this.s)) {
      // Moored but not handed in (saved just then): pay it, and the barge, without the show.
      const { reward, barge } = this.collect();
      if (barge) this.game.grant(barge, false);
      this.handIn(reward);
    }
  }

  enter(): void {
    super.enter();
    this.enterT = 0;
    this.cardT = 0;
    this.bargeNote();
  }

  protected layout(): void {
    this.resetButtons();
    this.addPlayButtons(() => this.doUndo(), () => this.doRestart(), () => this.doHint());
  }

  /**
   * Zoomed where the field fits at its smallest squares, so they come out
   * bigger than its biggest unzoomed.
   */
  protected boardSize(): { w: number; h: number } {
    const p = this.view().puzzle;
    const S = CELLS[CELLS.length - 1]!;
    return { w: p.cols * S + BAND + RIM + 6, h: p.rows * S + BAND + RIM + 14 + SIDE_FOOT };
  }

  /** Top of the open water: under the card upright, under the top bar on its side. */
  private seaTop(): number {
    return this.frame.landscape ? this.board.top : CARD_Y + CARD_H + 6;
  }

  /** Top of the deck along the foot. */
  private floorY(): number {
    return this.board.h - (this.frame.landscape ? SIDE_FOOT : FOOT);
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party;
    if (p && p.t < THANKS + SLIDE_OUT) return p.view;
    return this.s;
  }

  private geo(v = this.view()): Geo {
    const { play } = this.board;
    const top = this.seaTop() + 2;
    const bottom = this.floorY() - 6;
    const { cols, rows } = v.puzzle;
    const S = CELLS.find((S) => cols * S + BAND + RIM <= play.w - 6 && rows * S + BAND + RIM <= bottom - top) ?? 16;
    const fw = cols * S + BAND + RIM;
    const fh = rows * S + BAND + RIM;
    const x = play.x + Math.floor((play.w - fw) / 2) + BAND;
    const y = top + Math.floor((bottom - top - fh) / 2) + BAND;
    return { S, x, y };
  }

  // ---- for the lesson (see lesson.ts) ----

  /** Square `i` on the screen. */
  lessonCell(i: number): Rect {
    const v = this.view();
    const g = this.geo(v);
    const { cols } = v.puzzle;
    return this.screenRect({ x: g.x + (i % cols) * g.S, y: g.y + Math.floor(i / cols) * g.S, w: g.S, h: g.S });
  }

  /** The number of row or column `k` on the pontoon, on the screen. */
  lessonCount(kind: "row" | "col", k: number): Rect {
    const g = this.geo();
    return this.screenRect(kind === "row" ? { x: g.x - BAND, y: g.y + k * g.S, w: BAND, h: g.S } : { x: g.x + k * g.S, y: g.y - BAND, w: g.S, h: BAND });
  }

  private targetAt(p: Point): Target | null {
    const v = this.view();
    const g = this.geo(v);
    const c = Math.floor((p.x - g.x) / g.S);
    const r = Math.floor((p.y - g.y) / g.S);
    const { cols, rows } = v.puzzle;
    if (c >= 0 && r >= 0 && c < cols && r < rows) return { kind: "cell", i: r * cols + c };
    if (r >= 0 && r < rows && p.x >= g.x - BAND && p.x < g.x) return { kind: "row", k: r };
    if (c >= 0 && c < cols && p.y >= g.y - BAND && p.y < g.y) return { kind: "col", k: c };
    return null;
  }

  private cellAt(p: Point): number | null {
    const t = this.targetAt(p);
    return t?.kind === "cell" ? t.i : null;
  }

  private centre(i: number, g = this.geo(), cols = this.view().puzzle.cols): Point {
    return { x: g.x + (i % cols) * g.S + g.S / 2, y: g.y + Math.floor(i / cols) * g.S + g.S / 2 };
  }

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    this.down = null;
    this.drag = null;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    this.down = this.targetAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    p = this.toBoard(p);
    const at = this.downAt;
    if (!at || this.busy()) return;
    if (!this.drag && this.down?.kind === "cell" && !isTap(at, p)) {
      // A drag marks water over open squares, or clears water marks if it started on one.
      const start = this.down.i;
      const mark = this.s.marks[start] === WATER ? EMPTY : WATER;
      this.drag = { mark, cells: [] };
      this.dragOver(start);
    }
    if (this.drag) {
      const i = this.cellAt(p);
      if (i !== null) this.dragOver(i);
    }
  }

  /** Add square `i` to the drag, if the drag changes it. */
  private dragOver(i: number): void {
    const d = this.drag!;
    if (d.cells.includes(i) || isBuoy(this.s.puzzle, i)) return;
    const m = this.s.marks[i];
    if (d.mark === WATER ? m !== EMPTY : m !== WATER) return;
    d.cells.push(i);
    audio.sfx("tick", 1);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const at = this.downAt;
    const down = this.down;
    const drag = this.drag;
    this.downAt = null;
    this.down = null;
    this.drag = null;
    if (drag) return this.commitDrag(drag);
    if (!at || !isTap(at, p)) return;
    const now = this.targetAt(p);
    if (down && now && down.kind === now.kind && (down.kind === "cell" ? down.i === (now as { i: number }).i : down.k === (now as { k: number }).k)) {
      if (down.kind === "cell") return this.tapCell(down.i);
      return this.tapCount(down.kind, down.k);
    }
    this.tapScenery(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
    this.down = null;
    this.drag = null;
  }

  private commitDrag(d: { mark: Mark; cells: number[] }): void {
    if (this.busy() || !d.cells.length) return;
    const changed = paint(this.s, d.cells, d.mark);
    if (!changed.length) return;
    for (const i of changed) this.pops.set(i, 0);
    audio.sfx(d.mark === WATER ? "drop" : "pick");
    this.note = null;
    this.afterMove();
  }

  /** Open water to a boat, a boat to a water mark, a water mark back to open water. */
  private tapCell(i: number): void {
    if (this.busy()) return;
    const s = this.s;
    if (isBuoy(s.puzzle, i)) {
      this.bobs.set(i, 0);
      audio.sfx("ping", 2);
      return;
    }
    const before = s.marks[i]!;
    const mark: Mark = before === EMPTY ? BOAT : before === BOAT ? WATER : EMPTY;
    const first = s.first;
    paint(s, [i], mark);
    this.pops.set(i, 0);
    audio.sfx(mark === BOAT ? "drop" : mark === WATER ? "tap" : "pick");
    this.note = null;
    if (mark === BOAT) this.complain(i);
    this.raced(first);
    this.afterMove();
  }

  /** Mark the rest of a line as water once its boats are all moored. */
  private tapCount(kind: "row" | "col", k: number): void {
    if (this.busy()) return;
    const s = this.s;
    const p = s.puzzle;
    const have = kind === "row" ? rowBoats(p, s.marks, k) : colBoats(p, s.marks, k);
    const need = kind === "row" ? p.rowCounts[k]! : p.colCounts[k]!;
    const filled = fillLine(s, kind, k);
    if (filled.length) {
      for (const i of filled) this.pops.set(i, 0);
      audio.sfx("slide");
      this.note = null;
      return this.afterMove();
    }
    if (have > need) return this.warn(kind === "row" ? t("Too many boats in that row") : t("Too many boats in that column"));
    if (have < need) {
      const n = need - have;
      return this.warn(kind === "row" ? t("That row needs {n} more", { n }) : t("That column needs {n} more", { n }));
    }
  }

  /** Say what a boat just moored breaks, if anything. */
  private complain(i: number): void {
    const tr = trouble(this.s);
    const r = Math.floor(i / this.s.puzzle.cols);
    const c = i % this.s.puzzle.cols;
    if (tr.touching.includes(i)) this.warn(t("Boats can't touch, not even at the corners"));
    else if (tr.adrift.includes(i)) this.warn(t("A boat needs a buoy right beside it"));
    else if (tr.rowsOver.includes(r)) this.warn(t("Too many boats in that row"));
    else if (tr.colsOver.includes(c)) this.warn(t("Too many boats in that column"));
  }

  /** After any move: hand in a moored field, drop a hint that's done, and save. */
  private afterMove(): void {
    const h = this.shownHint;
    if (h && (h.kind === "boat" ? this.s.marks[h.cell] === BOAT : this.s.marks[h.cell] !== BOAT)) this.shownHint = null;
    if (isSolved(this.s)) this.finish();
    this.persist();
  }

  /** The bay gets a fish or a dolphin, the pontoon a crab, the deck at the foot a crab too. */
  private tapScenery(p: Point): void {
    const { w, h, play } = this.board;
    const side = this.frame.landscape;
    if (p.x < play.x || p.y < (side ? this.seaTop() + 2 : CARD_Y + CARD_H + 2) || (!side && p.y > h - 22)) return;
    const v = this.view();
    const g = this.geo(v);
    const right = g.x + v.puzzle.cols * g.S + RIM;
    const bottom = g.y + v.puzzle.rows * g.S + RIM;
    if (p.x >= g.x - BAND && p.x < right && p.y >= g.y - BAND && p.y < bottom) return this.critters.play("crab", p.x, p.y);
    if (p.y > this.floorY()) return this.critters.play("crab", p.x, this.floorY() + 4);
    this.critters.play(p.x < play.x + 30 || p.x > w - 30 ? "dolphin" : "fish", p.x, p.y);
  }

  private warn(text: string): void {
    audio.sfx("invalid");
    this.note = { text, t: 0, warn: true };
  }

  private doUndo(): void {
    if (this.busy()) return;
    const before = [...this.s.marks];
    if (!undo(this.s)) return;
    this.s.marks.forEach((m, i) => m !== before[i] && this.pops.set(i, 0));
    audio.sfx("undo");
    this.note = null;
    this.shownHint = null;
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    if (!restart(this.s)) return;
    this.pops.clear();
    this.shownHint = null;
    audio.sfx("slide");
    this.note = { text: t("All cast off. Undo takes it back"), t: 0, warn: false };
    this.persist();
  }

  /** A hint sets one square right: a wrong mark first, then the next boat the field proves. */
  private doHint(): void {
    if (this.busy()) return;
    const s = this.s;
    const h = hint(s);
    if (!h) return;
    const first = s.first;
    if (h.kind === "wrong") {
      paint(s, [h.cell], s.marks[h.cell] === BOAT ? WATER : BOAT);
      this.note = { text: s.marks[h.cell] === BOAT ? t("A boat goes there, not water") : t("No boat goes there"), t: 0, warn: false };
    } else {
      paint(s, [h.cell], BOAT);
      this.note = { text: this.why(h.why), t: 0, warn: false };
    }
    this.shownHint = h;
    this.pops.set(h.cell, 0);
    audio.sfx("tick", 5);
    this.raced(first);
    this.afterMove();
  }

  private why(r: Reason): string {
    switch (r) {
      case "buoy": return t("Its buoy had one side free");
      case "row": return t("No other room in that row");
      case "col": return t("No other room in that column");
      default: return t("Anywhere else breaks a rule");
    }
  }

  /** Say so when a field with the barge's buoy comes up. */
  private bargeNote(): void {
    if (bargeWaiting(this.s)) this.note = { text: t("The fruit barge! Moor it first"), t: -0.6, warn: false };
  }

  /** After a move: say so when the first boat has just gone on a field with the barge's buoy. */
  private raced(before: number | undefined): void {
    const s = this.s;
    if (s.puzzle.barge === undefined || before !== undefined || s.first === undefined) return;
    if (bargeFirst(s)) {
      audio.sfx("ping", 4);
      this.note = { text: t("The barge is in first!"), t: 0, warn: false };
    } else this.note = { text: t("Another boat beat the barge in"), t: 0, warn: true };
  }

  private finish(): void {
    const s = this.s;
    const view: View = { puzzle: s.puzzle, marks: [...s.marks] };
    const who = s.puzzle.who;
    const at = bargeBoat(s.puzzle);
    const { reward, barge } = this.collect();
    this.party = { t: 0, view, who, burst: false };
    this.shownHint = null;
    // Pay now; the counters wait for the icons.
    const from = payFrom(this.frame, CARD_Y + 14);
    this.rewards.pay(reward, from.x, from.y, 0.5);
    if (barge && at !== null) {
      const g = this.geo(view);
      const c = this.centre(at, g, view.puzzle.cols);
      const mid = this.toScreen(c);
      const label = this.toScreen({ x: c.x, y: c.y - 10 });
      this.rewards.pay(barge, mid.x, mid.y, 0.75, false);
      this.findLabel.say(t("The barge unloads!"), label.x, label.y, 0.3);
    }
  }

  /**
   * Hand in the moored field and set out the next: its pay, and the
   * barge's (counted, not granted yet) if it came in first. Both ways of
   * handing in go through here, so neither forgets the barge.
   */
  private collect(): { reward: Bundle; barge: Bundle | null } {
    const barge = takeBarge(this.s);
    if (barge) recordFind(this.game, "barge");
    return { reward: finishPuzzle(this.s)!, barge };
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.enterT += dt;
    this.cardT += dt;
    if (this.note) this.note.t += dt;
    if (this.note && this.note.t > 2.6) this.note = null;
    for (const [k, v] of this.pops) (v + dt > 0.35 ? this.pops.delete(k) : this.pops.set(k, v + dt));
    for (const [k, v] of this.bobs) (v + dt > 0.6 ? this.bobs.delete(k) : this.bobs.set(k, v + dt));

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t > 0.15) {
        p.burst = true;
        this.celebrate(p);
      }
      if (before < THANKS + SLIDE_OUT && p.t >= THANKS + SLIDE_OUT) {
        // The next field slides in.
        this.enterT = 0;
        this.cardT = 0;
        this.pops.clear();
        // The next field may be another size, and zoom differently.
        this.relayout();
        this.bargeNote();
      }
      if (p.t >= THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    this.findLabel.update(dt);
    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.board.w;
    // Over the card: across the top upright, in the side column on its side.
    const card = this.board.card;
    const side = this.frame.landscape;
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: side ? rand(card.x + 16, card.x + card.w - 16) : rand(20, w - 20), y: (side ? card.y + 8 : 34) + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "i", "q", "h"]), size: 2 });
    }
    // A splash of spray round every boat as it settles.
    const g = this.geo(p.view);
    p.view.marks.forEach((m, i) => {
      if (m !== BOAT) return;
      const c = this.centre(i, g, p.view.puzzle.cols);
      for (let k = 0; k < 3; k++) this.fx.add({ x: c.x + rand(-4, 4), y: c.y + rand(-2, 2), vx: rand(-18, 18), vy: rand(-40, -18), g: 110, life: rand(0.3, 0.5), color: pickOne<PaletteKey>(["5", "6"]) });
    });
  }

  // ---- drawing ----

  /** Horizontal slide of the field: out to the left when done, in from the right when new. */
  private boardOff(): number {
    const p = this.party;
    // Far enough to leave the screen: 240 px upright, the screen's width on its side.
    const away = this.frame.landscape ? this.board.w : 240;
    if (p && p.t >= THANKS && p.t < THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - THANKS) / SLIDE_OUT)) * away);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * away);
    return 0;
  }

  draw(g: Gfx): void {
    const v = this.view();
    const geo = this.geo(v);
    const p = v.puzzle;
    const fx0 = geo.x - BAND;
    const fy0 = geo.y - BAND;
    const fw = p.cols * geo.S + BAND + RIM;
    const fh = p.rows * geo.S + BAND + RIM;
    this.zoomed(g, (bg) => {
      this.roomLayer.draw(bg, `bay|${fy0},${fy0 + fh}:${fx0},${this.seaTop()},${this.floorY()}`, (lg) => this.paintBay(lg, fy0, fy0 + fh));
      this.drawSwell(bg);
    });
    drawSide(g, this.frame);
    this.zoomed(g, (bg) => {
      this.critters.draw(bg);
      const off = this.boardOff();
      if (off) {
        bg.ctx.save();
        bg.ctx.translate(off, 0);
      }
      boardShadow(bg, fx0, fy0, fw, fh, 3, 0.3);
      this.fieldLayer.draw(bg, `${p.cols}x${p.rows}|${geo.x},${geo.y},${geo.S}`, (lg) => this.paintField(lg, p, geo));
      this.drawCounts(bg, v, geo);
      this.drawField(bg, v, geo);
      if (off) bg.ctx.restore();
      this.fx.draw(bg);
    });
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, msg("Moorings"), "g");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /**
   * The open bay: deep water with long swells, lighter where the sun lies
   * on it to the left, and the harbour's tarred deck along the foot with a
   * coil of rope and a basket. Where the field (`top` to `bottom`) leaves
   * room: a jetty with crates of fruit above it, and the fruit barge lying
   * alongside the deck below. Painted once per layout.
   */
  private paintBay(g: Gfx, top: number, bottom: number): void {
    const { w, h } = g;
    const foot = this.floorY();
    const side = this.frame.landscape;
    // The play area's left edge (the side column covers what is left of it, on its side).
    const px = this.board.play.x;
    g.clear("3");
    // Long low swells: short dashes of the next tone, in loose rows.
    for (let y = 18, row = 0; y < foot; y += 6, row++) {
      for (let x = (row * 13) % 23 - 23; x < w; x += 23) {
        const len = 5 + (hash2(x, row) % 7);
        g.rect(x, y + (hash2(row, x) % 3), len, 1, hash2(x, row * 3) % 4 === 0 ? "2" : "4");
      }
    }
    // Sun on the water to the upper left, the far side in shade.
    const sea = this.seaTop();
    // The sun's height and the light's top as upright (40 and 16 under a 60 px sea line).
    const sunY = sea - 20;
    lightMap(g, 0, sea - 44, w, foot - sea + 44, BAY_LIGHT, (x, y) => 2 + 1.6 * falloff(x, y, px + (w - px) * 0.2, sunY, Math.max(w - px, 160), 0.7) - 1.2 * clamp01((y - sunY) / Math.max(1, foot - sunY)) * 0.6);
    const above = top - sea;
    if (above >= 40 && !side) jetty(g, sea + Math.round(above * 0.45), w);
    if (foot - bottom >= 34) barge(g, Math.round((px + w) / 2) - 34, foot - 4);
    // The harbour deck along the foot: tarred planks, a lit edge where it meets the water.
    g.rect(0, foot, w, h - foot, "a");
    g.rect(0, foot, w, 1, "c");
    g.rect(0, foot + 1, w, 1, "b");
    for (let y = foot + 6; y < h; y += 6) g.rectA(0, y, w, 1, "0", 0.35);
    for (let k = 0; k < 10; k++) {
      const hsh = hash2(k, 71);
      g.rectA(hsh % w, foot + 3 + ((hsh >>> 8) % (h - foot - 6)), 2, 1, "0", 0.4);
    }
    // Bollards at the deck's edge, a coil of rope and a basket by them.
    for (const bx of [px + 10, w - 16]) bollard(g, bx, foot + 1);
    ropeCoil(g, px + 22, foot + 3);
    fishBasket(g, w - 34, foot + 4);
  }

  /** Glints coming and going on the swell, on the calm clock. */
  private drawSwell(g: Gfx): void {
    const foot = this.floorY();
    const top = this.seaTop() - 2;
    const px = this.board.play.x;
    const step = Math.floor(this.time * 2);
    for (let k = 0; k < 10; k++) {
      const hsh = hash2(k, step + k * 3);
      if (hsh % 3) continue;
      const x = px + (hsh % (g.w - px));
      const y = top + ((hsh >>> 9) % Math.max(1, foot - top - 4));
      g.rect(x, y, 2, 1, "5");
    }
  }

  /**
   * The pontoon round the field, of tarred planks lit along their tops, and
   * the water inside with its grid of cork float lines. Painted once per field.
   */
  private paintField(g: Gfx, p: Puzzle, geo: Geo): void {
    const { S, x, y } = geo;
    const fw = p.cols * S;
    const fh = p.rows * S;
    // Water inside the field, a shade calmer than the bay.
    g.rect(x, y, fw, fh, "3");
    for (let r = 0; r < p.rows; r++) {
      for (let c = 0; c < p.cols; c++) {
        const hsh = hash2(r * 31 + c, 17);
        const cx = x + c * S;
        const cy = y + r * S;
        g.rect(cx + 2 + (hsh % Math.max(1, S - 9)), cy + 3 + ((hsh >>> 5) % Math.max(1, S - 6)), 4, 1, "4");
        if (hsh % 3 === 0) g.rect(cx + 3 + ((hsh >>> 9) % Math.max(1, S - 9)), cy + 2 + ((hsh >>> 13) % Math.max(1, S - 5)), 3, 1, "2");
      }
    }
    // Float lines between the squares: a faint line with a cork at every crossing.
    for (let c = 1; c < p.cols; c++) for (let yy = y; yy < y + fh; yy += 2) g.pixel(x + c * S, yy, "4");
    for (let r = 1; r < p.rows; r++) for (let xx = x; xx < x + fw; xx += 2) g.pixel(xx, y + r * S, "4");
    for (let r = 1; r < p.rows; r++) {
      for (let c = 1; c < p.cols; c++) {
        g.rect(x + c * S - 1, y + r * S - 1, 2, 2, "d");
        g.pixel(x + c * S - 1, y + r * S - 1, "e");
      }
    }
    // Inner shade where the pontoon overhangs the water.
    g.rectA(x, y, fw, 2, "0", 0.25);
    g.rectA(x, y, 2, fh, "0", 0.2);
    // The pontoon: a wide band on the left and top for the counts, a narrow one right and bottom.
    const L = x - BAND;
    const T = y - BAND;
    const R = x + fw;
    const B = y + fh;
    const planks = (px: number, py: number, pw: number, ph: number, across: boolean) => {
      g.rect(px, py, pw, ph, "b");
      if (across) {
        // Planks laid across the band, each its own tone, with a dark gap between.
        for (let k = 0, xx = px; xx < px + pw; k++, xx += 5) {
          const tone: PaletteKey = hash2(xx, py) % 3 === 0 ? "c" : "b";
          g.rect(xx, py, Math.min(4, px + pw - xx), ph, tone);
          g.rect(xx, py, Math.min(4, px + pw - xx), 1, tone === "c" ? "d" : "c");
          g.rect(xx + 4, py, 1, ph, "a");
        }
      } else {
        for (let k = 0, yy = py; yy < py + ph; k++, yy += 5) {
          const tone: PaletteKey = hash2(px, yy) % 3 === 0 ? "c" : "b";
          g.rect(px, yy, pw, Math.min(4, py + ph - yy), tone);
          g.rect(px, yy, pw, 1, tone === "c" ? "d" : "c");
          g.rect(px, yy + 4, pw, 1, "a");
        }
      }
    };
    planks(L, T, R + RIM - L, BAND, true);
    planks(L, B, R + RIM - L, RIM, true);
    planks(L, y, BAND, fh, false);
    planks(R, y, RIM, fh, false);
    // An ink edge round the outside and the inside, lit along the top and left.
    g.frame(L - 1, T - 1, R + RIM - L + 2, B + RIM - T + 2, "0");
    g.frame(x - 1, y - 1, fw + 2, fh + 2, "0");
    g.rect(L, T, R + RIM - L, 1, "e");
    g.rect(L, T, 1, B + RIM - T, "d");
    // Iron cleats at the corners.
    for (const [cx, cy] of [[L + 1, T + 1], [R + 1, T + 1], [L + 1, B + 1], [R + 1, B + 1]] as const) {
      g.rect(cx, cy, 3, 2, "t");
      g.pixel(cx, cy, "u");
    }
  }

  /**
   * The counts on the pontoon, each painted on a little tarred tag: cream
   * while short, dimmed once met, rose when over (so they read by
   * brightness too, not by colour alone).
   */
  private drawCounts(g: Gfx, v: View, geo: Geo): void {
    const { S, x, y } = geo;
    const p = v.puzzle;
    const live = v === this.s;
    const ink = (have: number, need: number): PaletteKey => (!live ? "8" : have > need ? "k" : have === need ? "8" : "f");
    const tag = (cx: number, ty: number, n: number, k: PaletteKey) => {
      const label = String(n);
      const tw = Math.max(7, textWidth(label) + 4);
      const tx = Math.round(cx - tw / 2);
      g.rect(tx, ty, tw, TAG_H, "0");
      g.rect(tx + 1, ty + 1, tw - 2, TAG_H - 2, k === "8" ? "b" : "a");
      g.text(label, cx, ty + 2, k, { align: "center" });
    };
    for (let r = 0; r < p.rows; r++) {
      const need = p.rowCounts[r]!;
      tag(x - Math.ceil(BAND / 2) - 1, y + r * S + Math.floor((S - TAG_H) / 2), need, ink(rowBoats(p, v.marks, r), need));
    }
    for (let c = 0; c < p.cols; c++) {
      const need = p.colCounts[c]!;
      tag(x + c * S + Math.floor(S / 2), y - BAND + 1, need, ink(colBoats(p, v.marks, c), need));
    }
  }

  /** Buoys, boats and their lines, water marks, the drag, the hint and what breaks the rules. */
  private drawField(g: Gfx, v: View, geo: Geo): void {
    const { S, x, y } = geo;
    const p = v.puzzle;
    const live = v === this.s;
    const party = this.party && !live ? this.party : null;
    const ties = tieUps(p, v.marks);
    const tr = live ? trouble(this.s) : null;
    const bad = new Set(tr ? [...tr.touching, ...tr.adrift] : []);
    const r = buoyRadius(S);
    const drag = live && this.drag ? this.drag : null;
    // Water marks, and what a drag would do.
    for (let i = 0; i < v.marks.length; i++) {
      let m = v.marks[i];
      if (drag?.cells.includes(i)) m = drag.mark;
      if (m !== WATER || (party && party.t > 0.2)) continue;
      const cx = x + (i % p.cols) * S + Math.floor(S / 2);
      const cy = y + Math.floor(i / p.cols) * S + Math.floor(S / 2);
      waterMark(g, cx, cy, S, drag?.cells.includes(i) ?? false);
    }
    // Buoys, bobbing on the swell; the barge's flies its pennant.
    for (const b of p.buoys) {
      const c = this.centre(b, geo, p.cols);
      const bob = this.bobs.get(b);
      const lift = bob !== undefined ? Math.round(Math.sin((bob / 0.6) * Math.PI * 2) * 2 * (1 - bob / 0.6)) : Math.floor(this.time * 1.2 + hash2(b, 3) % 5) % 4 === 0 ? 1 : 0;
      g.ellipse(c.x, c.y + 1, r + 1, r, "4");
      g.ellipse(c.x + 1, c.y + 2, r, Math.max(1, r - 1), "0", 0.25);
      g.sprite(`mo_buoy_${S}`, c.x - r, c.y - r - lift);
      if (b === p.barge) pennant(g, c.x, c.y - r - lift, this.time, b);
    }
    // Boats, their bows to their buoys, a line out to it.
    for (let i = 0; i < v.marks.length; i++) {
      if (v.marks[i] !== BOAT) continue;
      const c = this.centre(i, geo, p.cols);
      const tie = ties.get(i);
      const dir = tie === undefined ? 0 : dirTo(p.cols, i, tie);
      const pop = this.pops.get(i);
      const k = pop === undefined || pop < 0 ? 1 : easeOutBack(clamp01(pop / 0.35));
      const bob = Math.floor(this.time * 1.5 + hash2(i, 7) % 9) % 5 === 0 ? 1 : 0;
      const lift = party ? Math.round(Math.abs(Math.sin(party.t * 5 + i)) * 2) : bob;
      const cargo = hash2(i, p.cols * 7 + p.rows) % CARGO.length;
      const name = boatName(S, dir, cargo);
      if (tie !== undefined) mooringLine(g, c, dir, S, r);
      g.sprite(name, c.x - S / 2 + 2, c.y - S / 2 + 2, { variant: "shadow", alpha: 0.25 });
      g.sprite(name, c.x, c.y - lift, { center: true, sx: k, sy: k });
      if (bad.has(i) && Math.floor(this.time * 4) % 2 === 0) g.frame(c.x - S / 2 + 1, c.y - S / 2 + 1, S - 1, S - 1, "k");
    }
    // A hint: a blinking frame round the square it set.
    const h = this.shownHint;
    if (live && h && !this.busy()) {
      const hx = x + (h.cell % p.cols) * S;
      const hy = y + Math.floor(h.cell / p.cols) * S;
      g.frame(hx - 1, hy - 1, S + 1, S + 1, Math.floor(this.time * 4) % 2 === 0 ? "6" : "g");
    }
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const { x, w, h } = this.frame.card;
    let y = this.frame.card.y;
    let puzzle = this.s.puzzle;
    let thanks = false;
    if (p && p.t < THANKS + SLIDE_OUT) {
      puzzle = p.view.puzzle;
      thanks = true;
      const k = p.t;
      y -= cardHop(k) + cardAway(k - THANKS, SLIDE_OUT);
    } else {
      y -= cardDrop(this.cardT);
    }
    cardPanel(g, x, y, w, h, thanks);
    if (thanks) {
      cardThanks(g, x, y + 5, t(p!.who), t("All tied up snug! Thank you!"), w, h);
      cardHeart(g, x + w - 14, y + 15, this.time);
      return;
    }
    g.sprite("mo_sign", x + 3, signY(y, h, 8));
    cardAsk(g, x, y, w, t(puzzle.who), t(puzzle.ask), h);
    // The barge's pennant on the card while the race is on: left of the pay, or in a tall card's corner.
    if (bargeWaiting(this.s)) pennant(g, isTallCard(h) ? x + w - 14 : x + w - 42, isTallCard(h) ? y + 6 : y + 14, this.time, 0);
    cardPay(g, x + w, y, h, puzzle.reward, (n, k) => (n === 1 ? 13 : 8 + k * 11), undefined, w);
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 9;
    const s = this.s;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party) text = t("Every boat tied up!");
    else if (this.note && this.note.t >= 0) {
      text = this.note.text;
      color = this.note.warn ? "k" : "f";
    } else if (s.solved < 1 && s.history.length === 0) text = t("Tap water beside a buoy to moor a boat");
    else text = t("Boats to moor {n}", { n: Math.max(0, boatsLeft(s)) });
    if (text) drawInfo(g, this.frame, text, y, 3, undefined, color);
  }
}

/** Sun on the bay: a little shade far from it, a pale sheen near it. */
const BAY_LIGHT: readonly Wash[] = [["0", 0.12], ["0", 0.05], ["0", 0], ["5", 0.06], ["5", 0.12]];

/** A water mark: two short ripples, lit on top; paler while a drag is painting it. */
function waterMark(g: Gfx, cx: number, cy: number, S: number, preview: boolean): void {
  const w = S >= 20 ? 6 : 4;
  const c: PaletteKey = preview ? "4" : "5";
  for (const [dx, dy] of [[-2, -2], [0, 1]] as const) {
    const x0 = cx - Math.floor(w / 2) + dx;
    g.rect(x0, cy + dy, 2, 1, c);
    g.rect(x0 + 2, cy + dy - 1, 2, 1, c);
    if (w > 4) g.rect(x0 + 4, cy + dy, 2, 1, c);
  }
}

/** A mooring line from a boat's bow to its buoy: a few pixels of rope sagging on the water. */
function mooringLine(g: Gfx, boat: Point, dir: number, S: number, r: number): void {
  const dx = [0, 1, 0, -1][dir]!;
  const dy = [-1, 0, 1, 0][dir]!;
  const from = S / 2 - 1;
  const to = S - r - 1;
  for (let d = Math.ceil(from); d <= to; d++) {
    const px = Math.round(boat.x + dx * d - (dx ? 0 : 0.5));
    const py = Math.round(boat.y + dy * d - (dy ? 0 : 0.5));
    g.pixel(px, py, d % 2 ? "s" : "r");
  }
}

/** The fruit barge's pennant on a short pole, rising from (x, y), streaming in the wind. */
function pennant(g: Gfx, x: number, y: number, time: number, seed: number): void {
  g.rect(x, y - 8, 1, 8, "0");
  const flap = Math.floor(time * 3 + (seed % 5)) % 2;
  g.rect(x + 1, y - 8, 4, 1, "h");
  g.rect(x + 1, y - 7, 3 + flap, 1, "g");
  g.rect(x + 1, y - 6, 2, 1, "h");
  g.pixel(x + 4 + flap, y - 7, "h");
}

/** An iron bollard on the deck's edge, its cap lit. */
function bollard(g: Gfx, x: number, base: number): void {
  footShadow(g, x + 3, base + 6, 4, 0.3);
  g.rect(x, base, 6, 6, "0");
  g.rect(x + 1, base + 1, 4, 4, "t");
  g.rect(x + 1, base + 1, 2, 1, "v");
  g.rect(x + 1, base + 2, 1, 2, "u");
}

/** A jetty out from the left edge on posts, with crates of fruit and a gull on a post at its end. */
function jetty(g: Gfx, y: number, w: number): void {
  const len = Math.min(110, Math.round(w * 0.55));
  g.rectA(0, y + 5, len + 2, 3, "0", 0.25);
  for (let x = 4; x < len; x += 12) {
    g.rect(x, y + 4, 2, 9, "a");
    g.pixel(x, y + 4, "b");
    g.rect(x - 1, y + 12, 4, 1, "5");
  }
  g.rect(0, y - 1, len, 1, "0");
  for (let x = 0; x < len; x++) {
    g.pixel(x, y, x % 5 === 4 ? "c" : "e");
    g.rect(x, y + 1, 1, 2, Math.floor(x / 5) % 2 ? "c" : "d");
  }
  g.rect(0, y + 3, len, 1, "0");
  g.rect(len, y - 1, 1, 5, "0");
  // Crates of apples and pears stacked on the boards.
  for (const [cx, fruit, shine] of [[12, "i", "k"], [19, "p", "q"], [16, "h", "g"]] as const) {
    const cy = cx === 16 ? y - 9 : y - 5;
    g.rect(cx, cy, 7, 5, "0");
    g.rect(cx + 1, cy + 1, 5, 3, "d");
    g.rect(cx + 1, cy + 2, 5, 1, "c");
    g.rect(cx + 1, cy, 5, 1, fruit);
    g.pixel(cx + 1, cy, shine);
    g.pixel(cx + 3, cy - 1, fruit);
  }
  // A post at the end, a gull on it.
  g.rect(len - 3, y - 6, 3, 6, "0");
  g.rect(len - 2, y - 5, 1, 5, "c");
  g.rect(len - 4, y - 9, 5, 3, "6");
  g.rect(len - 4, y - 7, 5, 1, "7");
  g.pixel(len - 4, y - 9, "0");
  g.pixel(len + 1, y - 9, "h");
}

/** The fruit barge, broad and low, lying alongside the deck with its hold heaped with fruit. */
function barge(g: Gfx, x: number, base: number): void {
  const len = 68;
  g.rectA(x + 3, base - 1, len, 3, "0", 0.25);
  g.rect(x, base - 12, len, 11, "0");
  g.rect(x + 1, base - 11, len - 2, 2, "d");
  g.rect(x + 1, base - 9, len - 2, 6, "c");
  g.rect(x + 1, base - 4, len - 2, 2, "b");
  g.rect(x + 1, base - 11, len - 2, 1, "e");
  // A painted strake along her side.
  g.rect(x + 1, base - 7, len - 2, 1, "4");
  // The hold heaped with fruit above the gunwale.
  const tones: readonly PaletteKey[] = ["i", "p", "h", "l", "q", "k"];
  for (let k = 0; k < 15; k++) {
    const fx = x + 6 + k * 4;
    const fy = base - 14 - (k % 3 === 1 ? 1 : 0);
    const c = tones[hash2(k, 9) % tones.length]!;
    g.rect(fx, fy, 3, 2, c);
    g.pixel(fx, fy, "6");
  }
  // A stubby mast with a furled sail, and a foam line at the waterline.
  g.rect(x + len - 14, base - 30, 2, 18, "a");
  g.rect(x + len - 18, base - 17, 10, 2, "s");
  g.rect(x + len - 18, base - 16, 10, 1, "r");
  for (let k = 0; k < len; k += 3) g.pixel(x + k, base - 1, "5");
}
