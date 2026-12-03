// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tavern screen: the patron's order on top, the back wall with lanterns and
 * the house rules on a chalkboard, then the card table: the layout of cards,
 * the stock and the discard pile, and undo / restart / hint along the edge.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. Cards in flight hide the spot they are heading for
 * until they land, and when a table is cleared the old deal is kept as a
 * snapshot until the thanks are over. Resource counters lag behind until the
 * reward icons arrive.
 */
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import type { Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInOut, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, wobble } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Layer } from "../../engine/layer";
import { Button, ButtonGroup } from "../../engine/ui";
import {
  DRAW, LAYOUTS, adjacent, board, clearedCount, collectRound, draw, finishDeal, hint, isCleared, isOut, isUncovered,
  newTavern, parseTavern, partialReward, play, playable, rankOf, restart, topOf, undo,
  type Board, type Card, type Deal, type TavernState,
} from "./logic";
import { CH, CW, RANK_LABELS, cardSprite } from "./sprites";
import { tradeStage } from "../stage";
import * as topBar from "../topbar";

// ---- table geometry ----

/** Horizontal step per half card and vertical step per row. */
const STEP_X = 9;
const STEP_Y = 12;
/** Height of the tallest layout (seven rows). */
const MAX_TAB_H = 6 * STEP_Y + CH;
/** Where the back wall starts, under the order card. */
const WALL_TOP = 58;
const STOCK_X = 26;
const PILE_X = 66;
const TOP_RESOURCES: ResourceId[] = ["tincture"];

// ---- animation records ----

type Dest = { kind: "pile" } | { kind: "slot"; i: number } | { kind: "stock" };

/** A card moving between table, stock and pile. `flip` turns it over on the way. */
interface Flight {
  card: Card;
  from: Point;
  to: Point;
  t: number;
  dur: number;
  delay: number;
  arc: number;
  /** +1 turns face up on the way, -1 face down, 0 stays face up. */
  flip: number;
  dest: Dest;
}

interface Floater {
  text: string;
  icon?: string;
  x: number;
  y: number;
  t: number;
  color: PaletteKey;
}

interface Flyer {
  sprite: string;
  from: Point;
  to: Point;
  t: number;
  dur: number;
  arc: number;
  delay: number;
  land?: () => void;
}

/** A cleared table on its way out. `t` counts from the last card played. */
interface Celebration {
  t: number;
  deal: Deal;
  board: Board;
  burst: boolean;
}

const FLY = 0.24;
const AT = 0.4;
const THANKS = 1.5;
const SLIDE_OUT = 0.35;

/** The ranks that fit on `rank`, lowest first, for messages. */
const neighbours = (rank: number): string[] => RANK_LABELS.filter((_, k) => adjacent(k + 1, rank));

export function loadTavern(game: Game): TavernState {
  const stage = tradeStage(game, "tavern");
  const s = parseTavern(game.state.trades.tavern, stage) ?? newTavern(freshSeed(), stage);
  s.stage = stage;
  game.state.trades.tavern = s;
  return s;
}

export class TavernScene implements Scene {
  private tv: TavernState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();
  private down: number | "stock" | null = null;
  private deckY = 0;
  private feltTop = 0;
  private outShown = false;

  // ---- visual-only state ----
  private fx = new Particles();
  /** A spider on the wall, a coin flipped on the baize, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private downAt: Point | null = null;
  private flights: Flight[] = [];
  private shakes = new Map<number, number>();
  private landT = new Map<number | "pile", number>();
  private stockHop = 10;
  private floaters: Floater[] = [];
  private flyers: Flyer[] = [];
  private pending = new Map<ResourceId, number>();
  private bumps = new Map<ResourceId, number>();
  private party: Celebration | null = null;
  private cardT = 10;
  private hintMove: number | null = null;
  private note = "";
  private noteT = 10;
  private shake = 0;
  private flame = 0;
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.tv = loadTavern(game);
    // A table saved already cleared is handed in right away.
    const r = finishDeal(this.tv);
    if (r) this.game.grant(r);
    this.persist();
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.dealIn(0.15);
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private persist(): void {
    this.game.state.trades.tavern = this.tv;
    this.game.save();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    this.deckY = h - 54;
    // On tall screens the table grows upward rather than leaving a bare wall.
    this.feltTop = Math.min(this.deckY - 16 - MAX_TAB_H - 8, WALL_TOP + 140);
    this.outShown = !this.party && isOut(this.tv);
    this.ui.clear();
    topBar.addButtons(this.ui, this.game);
    const by = h - 19;
    const bw = 52;
    const gap = Math.floor((w - 3 * bw) / 4);
    this.ui.add(new Button(gap, by, bw, 14, "UNDO", () => this.doUndo(), { icon: (g, x, y) => this.arrowIcon(g, x, y) }));
    this.ui.add(new Button(gap * 2 + bw, by, bw, 14, "RESTART", () => this.doRestart()));
    this.ui.add(new Button(gap * 3 + bw * 2, by, bw, 14, "HINT", () => this.doHint(), { style: "primary", enabled: !this.outShown }));
    if (this.outShown) {
      const p = this.outPanel();
      const cleared = clearedCount(board(this.tv));
      const pay = partialReward(this.tv.deal, cleared).tincture ?? 0;
      this.ui.add(new Button(p.x + 8, p.y + p.h - 20, 62, 14, "TRY AGAIN", () => this.doRestart()));
      this.ui.add(new Button(p.x + p.w - 70, p.y + p.h - 20, 62, 14, pay > 0 ? "COLLECT" : "NEXT DEAL", () => this.doCollect(), { style: "primary" }));
    }
  }

  private arrowIcon(g: Gfx, x: number, y: number): void {
    g.rect(x + 1, y + 2, 1, 3, "a");
    g.rect(x + 2, y + 1, 1, 5, "a");
    g.rect(x + 3, y + 3, 3, 1, "a");
    g.rect(x + 5, y + 4, 1, 2, "a");
  }

  // ---- geometry ----

  /** The deal and board being shown: the cleared one while it is still celebrating, otherwise the live one. */
  private view(): { deal: Deal; board: Board } {
    const p = this.party;
    if (p && p.t < AT + THANKS + SLIDE_OUT) return { deal: p.deal, board: p.board };
    return { deal: this.tv.deal, board: board(this.tv) };
  }

  private tabBox(deal: Deal = this.view().deal): { x: number; y: number } {
    const l = LAYOUTS[deal.layout]!;
    const cols = Math.max(...l.slots.map((s) => s.col)) + 2;
    const rows = Math.max(...l.slots.map((s) => s.row)) + 1;
    const tabH = (rows - 1) * STEP_Y + CH;
    const area = this.tabArea();
    return {
      x: Math.round((this.game.display.w - (cols * STEP_X - 1)) / 2),
      y: area.y + Math.floor((area.h - tabH) / 2),
    };
  }

  /** The part of the cloth above the stock where the layout is centred. */
  private tabArea(): { y: number; h: number } {
    const y = this.feltTop + 8;
    return { y, h: this.deckY - 16 - y };
  }

  /** Top-left of the card in table slot `i`. */
  private home(i: number, deal: Deal = this.view().deal): Point {
    const s = LAYOUTS[deal.layout]!.slots[i]!;
    const b = this.tabBox(deal);
    return { x: b.x + s.col * STEP_X, y: b.y + s.row * STEP_Y };
  }

  private stockPos(left: number): Point {
    // The pile of backs grows a pixel taller every four cards.
    return { x: STOCK_X, y: this.deckY - Math.min(3, Math.floor(left / 4)) };
  }

  private pilePos(): Point {
    return { x: PILE_X, y: this.deckY };
  }

  private outPanel() {
    const w = 150;
    const h = 62;
    const area = this.tabArea();
    return { x: Math.round((this.game.display.w - w) / 2), y: area.y + Math.floor((area.h - h) / 2), w, h };
  }

  private slotAt(p: Point): number | null {
    const { deal, board: b } = this.view();
    for (let i = deal.table.length - 1; i >= 0; i--) {
      if (b.removed[i] || this.slotHidden(i)) continue;
      const h = this.home(i);
      if (p.x >= h.x - 1 && p.x < h.x + CW + 1 && p.y >= h.y - 1 && p.y < h.y + CH) return i;
    }
    return null;
  }

  private onStock(p: Point): boolean {
    const s = this.stockPos(0);
    return p.x >= s.x - 4 && p.x < s.x + CW + 4 && p.y >= s.y - 6 && p.y < s.y + CH + 4;
  }

  private counterPos(id: ResourceId): Point {
    return topBar.counterPos(this.game.display.w, this.counters(), id);
  }

  private counters(): topBar.Counter[] {
    return TOP_RESOURCES.map((id) => ({ id, amount: this.shownAmount(id), bump: this.bumps.has(id) }));
  }

  private shownAmount(id: ResourceId): number {
    return this.game.state.resources[id] - (this.pending.get(id) ?? 0);
  }

  private slotHidden(i: number): boolean {
    return this.flights.some((f) => f.dest.kind === "slot" && f.dest.i === i);
  }

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
    if (this.busy() || this.outShown) {
      this.down = null;
      return;
    }
    this.down = this.onStock(p) ? "stock" : this.slotAt(p);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const d = this.down;
    this.down = null;
    if (d === null && !this.outShown && isTap(this.downAt, p) && this.slotAt(p) === null && !this.onStock(p)) return this.tapBackdrop(p);
    if (d === null || this.busy() || this.outShown) return;
    if (d === "stock" && this.onStock(p)) this.tapStock();
    else if (typeof d === "number" && this.slotAt(p) === d) this.tapCard(d);
  }

  /** The bare wall or the baize away from the cards. */
  private tapBackdrop(p: Point): void {
    // The order card ends at y 58; the shelf sits just above the table.
    if (p.y > 62 && p.y < this.feltTop - 12) {
      return this.critters.play("spider", p.x, p.y, { top: Math.max(59, p.y - 34) });
    }
    if (p.y > this.feltTop + 8 && p.y < this.deckY - 6 && p.x > 6 && p.x < this.game.display.w - 6) this.critters.play("coin", p.x, p.y);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.down = null;
  }

  private tapCard(i: number): void {
    this.landAll();
    this.hintMove = null;
    const before = board(this.tv);
    const l = LAYOUTS[this.tv.deal.layout]!;
    if (!play(this.tv, i)) {
      // A soft "no", with the reason underneath.
      this.shakes.set(i, 0);
      audio.sfx("invalid");
      if (!isUncovered(l, before, i)) this.say("CLEAR THE CARDS ON TOP FIRST");
      else {
        this.say(`NEEDS ${neighbours(rankOf(topOf(before))).join(" OR ")}`);
      }
      return;
    }
    const card = this.tv.deal.table[i]!;
    this.flights.push({ card, from: this.home(i), to: this.pilePos(), t: 0, dur: FLY, delay: 0, arc: 10, flip: 0, dest: { kind: "pile" } });
    // Each card in a run chimes a step higher.
    audio.sfx("match", Math.min(6, this.chain() - 1));
    this.note = "";
    const b = board(this.tv);
    if (isCleared(b)) this.cleared(b);
    else this.afterMove();
    this.persist();
  }

  private tapStock(): void {
    this.landAll();
    this.hintMove = null;
    const left = this.tv.deal.stock.length - board(this.tv).drawn;
    if (!draw(this.tv)) {
      this.stockHop = 0;
      audio.sfx("invalid");
      return;
    }
    audio.sfx("card");
    const b = board(this.tv);
    this.flights.push({ card: topOf(b), from: this.stockPos(left), to: this.pilePos(), t: 0, dur: FLY + 0.04, delay: 0, arc: 8, flip: 1, dest: { kind: "pile" } });
    this.note = "";
    this.afterMove();
    this.persist();
  }

  /** Cards played since the stock was last turned (visual only: the "run" shown as you go). */
  private chain(): number {
    let n = 0;
    for (let k = this.tv.moves.length - 1; k >= 0 && this.tv.moves[k] !== DRAW; k--) n++;
    return n;
  }

  private afterMove(): void {
    if (isOut(this.tv) !== this.outShown) this.layout();
  }

  private say(text: string): void {
    this.note = text;
    this.noteT = 0;
  }

  /** Land every card in flight at once (when the player is quicker than the animation). */
  private landAll(): void {
    if (this.party) return;
    for (const f of this.flights) this.land(f);
    this.flights = [];
  }

  private land(f: Flight): void {
    if (f.dest.kind === "slot") this.landT.set(f.dest.i, 0);
    if (f.dest.kind === "pile") this.landT.set("pile", 0);
  }

  private cleared(b: Board): void {
    const deal = this.tv.deal;
    const reward = finishDeal(this.tv)!;
    this.party = { t: 0, deal, board: b, burst: false };
    this.outShown = false;
    // Pay now; the counters wait for the icons.
    this.reward(reward, this.game.display.w - 30, 40, AT + 0.35);
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.landAll();
    this.hintMove = null;
    const before = board(this.tv);
    const m = undo(this.tv);
    if (m === null) {
      this.game.toasts.show("NOTHING TO UNDO");
      audio.sfx("invalid");
      return;
    }
    audio.sfx("undo");
    const card = topOf(before);
    const after = board(this.tv);
    if (m === DRAW) {
      const left = this.tv.deal.stock.length - after.drawn;
      this.flights.push({ card, from: this.pilePos(), to: this.stockPos(left), t: 0, dur: FLY, delay: 0, arc: 8, flip: -1, dest: { kind: "stock" } });
    } else {
      this.flights.push({ card, from: this.pilePos(), to: this.home(m), t: 0, dur: FLY, delay: 0, arc: 10, flip: 0, dest: { kind: "slot", i: m } });
    }
    this.note = "";
    this.puff(this.pilePos().x + CW / 2, this.pilePos().y, ["6", "5"], 4);
    this.afterMove();
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.hintMove = null;
    if (this.tv.moves.length === 0) return;
    restart(this.tv);
    this.flights = [];
    this.note = "";
    this.layout();
    this.dealIn(0);
    this.persist();
  }

  private doHint(): void {
    if (this.busy() || this.outShown) return;
    this.landAll();
    const m = hint(this.tv);
    if (m === null) {
      this.game.toasts.show("NO CLEAR FROM HERE - TRY UNDO");
      audio.sfx("invalid");
      return;
    }
    audio.sfx("ping", 2);
    this.hintMove = m;
  }

  private doCollect(): void {
    if (this.busy()) return;
    const p = this.outPanel();
    const r = collectRound(this.tv);
    if (!r) return;
    this.flights = [];
    this.note = "";
    this.layout();
    if (entries(r).length) {
      audio.sfx("reward");
      this.reward(r, p.x + p.w / 2, p.y + 20, 0);
    }
    this.cardT = 0;
    this.dealIn(0.2);
    this.persist();
  }

  /** Deal the live table out from the stock, card by card, and turn the first card onto the pile. */
  private dealIn(delay: number): void {
    const s = this.tv;
    const b = board(s);
    const from = this.stockPos(s.deal.stock.length);
    audio.sfx("card");
    s.deal.table.forEach((card, i) => {
      if (b.removed[i]) return;
      this.flights.push({ card, from, to: this.home(i, s.deal), t: 0, dur: 0.22, delay: delay + i * 0.03, arc: 6, flip: 1, dest: { kind: "slot", i } });
    });
    if (s.moves.length === 0) {
      this.flights.push({ card: s.deal.start, from, to: this.pilePos(), t: 0, dur: 0.22, delay: delay + s.deal.table.length * 0.03 + 0.1, arc: 8, flip: 1, dest: { kind: "pile" } });
    }
  }

  // ---- effects ----

  private puff(x: number, y: number, colors: PaletteKey[], n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-4, 4), y: y + rand(-2, 2), vx: rand(-15, 15), vy: rand(-25, -8), drag: 0.05, life: rand(0.3, 0.5), color: pickOne(colors) });
  }

  private reward(b: Bundle, x: number, y: number, delay = 0): void {
    b = this.game.grant(b);
    entries(b).forEach(([id, n], k) => {
      const icon = RESOURCES[id].icon;
      const shown = Math.min(n, 6);
      const per = n / shown;
      for (let m = 0; m < shown; m++) {
        const amount = Math.round(per * (m + 1)) - Math.round(per * m);
        this.pending.set(id, (this.pending.get(id) ?? 0) + amount);
        this.flyers.push({
          sprite: icon, from: { x: x + rand(-8, 8), y: y + rand(-4, 4) }, to: this.counterPos(id), t: 0, dur: 0.5 + m * 0.02,
          arc: rand(10, 22), delay: delay + 0.12 + k * 0.12 + m * 0.07,
          land: () => {
            this.pending.set(id, (this.pending.get(id) ?? 0) - amount);
            this.bumps.set(id, 0.2);
          },
        });
      }
      this.floaters.push({ text: `+${n}`, icon, x: x - 8, y: y + 26 + k * 9, t: -delay, color: "f" });
    });
  }

  private landFx(f: Flight): void {
    const x = f.to.x + CW / 2;
    const y = f.to.y + CH;
    if (f.dest.kind === "pile") {
      this.fx.add({ x: x - 9, y: y - 1, vx: -18, vy: -6, drag: 0.02, life: 0.25, color: "o" });
      this.fx.add({ x: x + 9, y: y - 1, vx: 18, vy: -6, drag: 0.02, life: 0.25, color: "o" });
      if (this.chain() >= 3 && !f.flip) this.fx.burst(x, f.to.y + 4, 6, 30, { life: 0.4, twinkle: true, drag: 0.05 }, ["6", "g", "f"]);
    }
  }

  private celebrate(): void {
    audio.sfx("win");
    const w = this.game.display.w;
    const pp = this.pilePos();
    this.fx.burst(pp.x + CW / 2, pp.y + 8, 14, 50, { g: 40, life: 0.7, drag: 0.1 }, ["6", "g", "k", "5"]);
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(20, w - 20), y: 30 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
    }
    this.shake = 0.06;
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    const calmStep = this.calm.tick(dt);
    this.time = this.calm.t;
    this.cardT += dt;
    this.noteT += dt;
    this.stockHop += dt;
    this.shake = Math.max(0, this.shake - dt);
    for (const [k, v] of this.shakes) (v + dt > 0.3 ? this.shakes.delete(k) : this.shakes.set(k, v + dt));
    for (const [k, v] of this.landT) (v + dt > 0.4 ? this.landT.delete(k) : this.landT.set(k, v + dt));
    for (const [k, v] of this.bumps) (v - dt <= 0 ? this.bumps.delete(k) : this.bumps.set(k, v - dt));

    const done: Flight[] = [];
    for (const f of this.flights) {
      if (f.delay > 0) f.delay -= dt;
      else f.t += dt / f.dur;
      if (f.t >= 1) done.push(f);
    }
    this.flights = this.flights.filter((f) => f.t < 1);
    for (const f of done) {
      this.land(f);
      this.landFx(f);
    }

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t >= AT) {
        p.burst = true;
        this.celebrate();
      }
      if (before < AT + THANKS + SLIDE_OUT && p.t >= AT + THANKS + SLIDE_OUT) {
        // The next patron sits down and the next table is dealt.
        this.party = null;
        this.cardT = 0;
        this.layout();
        this.dealIn(0.2);
      }
    }

    for (const f of this.floaters) f.t += dt;
    this.floaters = this.floaters.filter((f) => f.t < 1.2);
    const landed: Flyer[] = [];
    for (const f of this.flyers) {
      if (f.delay > 0) f.delay -= dt;
      else f.t += dt / f.dur;
      if (f.t >= 1) landed.push(f);
    }
    this.flyers = this.flyers.filter((f) => f.t < 1);
    for (const f of landed) f.land?.();
    this.fx.update(dt, this.time);
    this.critters.update(dt);
    if (calmStep > 0 && chance(calmStep * 4)) this.flame = Math.floor(rand(0, 4));
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    const sh = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 8) : 0;
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.drawWall(g);
    this.drawTable(g);
    this.critters.draw(g);
    this.drawCards(g);
    this.drawDeck(g);
    for (const f of this.flights) this.drawFlight(g, f);
    if (this.hintMove !== null && this.flights.length === 0) this.drawHint(g, this.hintMove);
    this.fx.draw(g);
    for (const f of this.flyers) this.drawFlyer(g, f);
    if (sh) g.ctx.restore();
    this.drawOrder(g);
    this.drawTopBar(g);
    this.drawInfo(g);
    if (this.outShown) this.drawOut(g);
    for (const f of this.floaters) {
      if (f.t < 0) continue;
      const k = easeOutQuad(clamp01(f.t / 1.2));
      const y = Math.round(f.y - k * 14);
      if (f.t > 0.9 && Math.floor(f.t * 20) % 2 === 0) continue;
      if (f.icon) {
        g.sprite(f.icon, f.x - 9, y - 1);
        g.text(f.text, f.x, y, f.color, { shadow: "0" });
      } else {
        g.text(f.text, f.x, y, f.color, { shadow: "0", align: "center" });
      }
    }
    this.ui.draw(g);
  }

  private drawFlyer(g: Gfx, f: Flyer): void {
    if (f.delay > 0) return;
    const t = clamp01(f.t);
    const x = lerp(f.from.x, f.to.x, easeInOut(t));
    const y = lerp(f.from.y, f.to.y, t) - Math.sin(t * Math.PI) * f.arc;
    g.sprite(f.sprite, x, y, { center: true });
  }

  /** Back wall: panelling, lanterns, the chalkboard with the house rules and shelves of the tavern's stock. */
  private drawWall(g: Gfx): void {
    g.clear("b");
    for (let x = 0; x < g.w; x += 15) {
      g.rect(x, 18, 1, this.feltTop, "a");
      g.rect(x + 1, 18, 1, this.feltTop, "c");
    }
    const top = WALL_TOP;
    const room = this.feltTop - 10 - top;
    // The house rules on a chalkboard, a window on the harbour if there is room, and a shelf of stock.
    if (room >= 70) this.drawChalkboard(g, Math.round(g.w / 2) - 36, top + 4);
    if (room >= 125) this.drawWindow(g, Math.round(g.w / 2) - 30, top + 40);
    this.drawShelf(g, this.feltTop - 8, 0);
    // Lanterns hang on either side; their light pools on the wall.
    for (const [k, x] of [14, g.w - 15].entries()) this.drawLantern(g, x, top - 4, k);
  }

  /** A night view of the cove: moon, stars, the lighthouse blinking across moving water. */
  private drawWindow(g: Gfx, x: number, y: number): void {
    const w = 60;
    const h = 40;
    g.rectA(x + 2, y + h, w - 2, 2, "0", 0.3);
    g.rect(x, y, w, h, "0");
    g.rect(x + 1, y + 1, w - 2, h - 2, "d");
    g.rect(x + 1, y + 1, w - 2, 1, "e");
    g.rect(x + 3, y + 3, w - 6, h - 6, "0");
    const ix = x + 4;
    const iy = y + 4;
    const iw = w - 8;
    const ih = h - 8;
    const sea = iy + 19;
    g.rect(ix, iy, iw, sea - iy, "1");
    g.rect(ix, iy + 9, iw, sea - iy - 9, "2");
    for (const [sx, sy, ph] of [[5, 3, 0], [17, 6, 2], [38, 2, 4], [46, 8, 1], [27, 1, 3]] as const) {
      if (Math.sin(this.time * 1 + ph * 1.9) > -0.3) g.pixel(ix + sx, iy + sy, ph % 2 ? "5" : "6");
    }
    // Moon.
    g.rect(ix + 31, iy + 3, 4, 4, "f");
    g.rect(ix + 32, iy + 2, 2, 6, "f");
    g.rect(ix + 30, iy + 4, 6, 2, "f");
    g.pixel(ix + 34, iy + 4, "e");
    // Far headland and lighthouse.
    g.rect(ix + 38, sea - 3, 14, 3, "0");
    g.rect(ix + 41, sea - 4, 9, 1, "0");
    g.rect(ix + 44, sea - 10, 3, 6, "6");
    g.rect(ix + 44, sea - 8, 3, 1, "i");
    g.rect(ix + 44, sea - 11, 3, 1, "0");
    const beam = Math.floor(this.time * 0.7) % 3 === 0;
    g.pixel(ix + 45, sea - 10, beam ? "g" : "f");
    if (beam) g.rectA(ix + 30, sea - 10, 14, 1, "g", 0.35);
    // Water with moonlight rippling on it.
    g.rect(ix, sea, iw, iy + ih - sea, "3");
    g.rect(ix, sea + 5, iw, iy + ih - sea - 5, "2");
    for (let k = 0; k < 7; k++) {
      const wx = ix + ((k * 13 + Math.floor(this.time * 1.5) + k * k) % (iw - 3));
      const wy = sea + 1 + ((k * 5) % 9);
      g.rect(wx, wy, 3, 1, wy > sea + 5 ? "3" : "4");
    }
    const glint = Math.round(Math.sin(this.time * 1.2) * 1);
    g.rect(ix + 31 + glint, sea + 1, 4, 1, "f");
    g.rect(ix + 32 - glint, sea + 3, 3, 1, "e");
    g.rect(ix + 32 + glint, sea + 6, 2, 1, "4");
    // Mullions and a sill.
    g.rect(ix + iw / 2, iy, 1, ih, "c");
    g.rect(ix, iy + 13, iw, 1, "c");
    g.rect(x - 2, y + h - 2, w + 4, 3, "0");
    g.rect(x - 1, y + h - 2, w + 2, 1, "e");
    g.rect(x - 1, y + h - 1, w + 2, 1, "c");
  }

  private drawLantern(g: Gfx, x: number, y: number, k: number): void {
    const flick = (this.flame + k) % 2;
    for (const [r, al] of [[24, 0.05], [13, 0.06]] as const) g.ellipse(x, y + 14, r + flick, r * 0.8 + flick, "g", al);
    g.rect(x, y, 1, 6, "t");
    g.sprite("tv_lantern", x - 3, y + 6);
    const fl = (this.flame + k * 2) % 4;
    g.rect(x - 2, y + 10, 3, 3, fl === 1 ? "f" : "g");
    g.pixel(x - 2, y + 10, "6");
    g.rect(x - 2, y + 13, 3, 1, "h");
    if (fl === 2) g.pixel(x - 1, y + 9, "g");
  }

  private drawChalkboard(g: Gfx, x: number, y: number): void {
    const w = 72;
    const h = 30;
    g.rectA(x + 2, y + h, w - 2, 2, "0", 0.3);
    g.rect(x, y, w, h, "0");
    g.rect(x + 1, y + 1, w - 2, h - 2, "d");
    g.rect(x + 1, y + 1, w - 2, 1, "e");
    g.rect(x + 3, y + 3, w - 6, h - 6, "0");
    g.rect(x + 4, y + 4, w - 8, h - 8, "2");
    g.rect(x + 4, y + 4, w - 8, 1, "9");
    g.text("TIDETURN", x + w / 2, y + 6, "f", { align: "center" });
    g.text("ONE UP OR DOWN", x + w / 2, y + 13, "7", { align: "center" });
    g.text("K AND A MEET", x + w / 2, y + 20, "7", { align: "center" });
    // A stub of chalk on the ledge.
    g.rect(x + w - 14, y + h - 2, 4, 1, "6");
  }

  private drawShelf(g: Gfx, y: number, k: number): void {
    const props: [string, number, number][] = [
      ["tv_mug", 8, 9], ["tv_bottle", 9, 7], ["tv_mug", 8, 9], ["tv_keg", 8, 10], ["tv_bottle", 9, 7], ["tv_mug", 8, 9],
      ["tv_bottle", 9, 7], ["tv_keg", 8, 10],
    ];
    g.rectA(4, y + 4, g.w - 8, 3, "0", 0.3);
    g.rect(3, y, g.w - 6, 4, "0");
    g.rect(4, y + 1, g.w - 8, 1, "e");
    g.rect(4, y + 2, g.w - 8, 1, "d");
    g.rect(4, y + 3, g.w - 8, 1, "c");
    for (const bx of [22, g.w - 26]) {
      g.rect(bx, y + 4, 4, 4, "0");
      g.rect(bx + 1, y + 4, 2, 3, "c");
    }
    let x = 32 + (k % 2) * 6;
    for (let n = 0; x < g.w - 38; n++) {
      const [name, h, w] = props[(n + k * 3) % props.length]!;
      g.ellipse(x + w / 2, y, w / 2, 1, "0", 0.2);
      g.sprite(name, x, y - h);
      x += w + 6 + ((n * 7 + k) % 3) * 2;
    }
  }

  /** The card table: a wooden rim round green baize, with the edge the buttons sit on. */
  /** The table and its cloth, painted once (see engine/layer.ts). */
  private tableLayer = new Layer();

  private drawTable(g: Gfx): void {
    // The shadow falls on the wall, so it is drawn live; the rest is opaque (the lamplight lands on the cloth).
    g.rectA(0, this.feltTop - 3, g.w, 3, "0", 0.3);
    this.tableLayer.draw(g, `${this.feltTop}`, (lg) => this.paintTable(lg));
  }

  private paintTable(g: Gfx): void {
    const top = this.feltTop;
    const bottom = g.h - 25;
    g.rect(0, top, g.w, g.h - top, "0");
    g.rect(0, top + 1, g.w, 2, "d");
    g.rect(0, top + 1, g.w, 1, "e");
    g.rect(0, top + 3, g.w, 1, "c");
    g.rect(3, top + 4, g.w - 6, bottom - top - 4, "a");
    g.rect(4, top + 5, g.w - 8, bottom - top - 6, "n");
    g.rect(4, top + 5, g.w - 8, 1, "o");
    g.rect(4, top + 5, 1, bottom - top - 6, "o");
    // A soft weave in the baize.
    for (let y = top + 9; y < bottom - 2; y += 4) for (let x = 8 + ((y >> 2) % 2) * 4; x < g.w - 6; x += 8) g.pixel(x, y, "o");
    // Lamplight falls on the cloth.
    g.ellipse(g.w / 2, top + 30, 80, 26, "g", 0.04);
    g.rect(0, bottom, g.w, g.h - bottom, "0");
    g.rect(0, bottom + 1, g.w, g.h - bottom - 1, "c");
    g.rect(0, bottom + 1, g.w, 1, "d");
    for (let x = 30; x < g.w; x += 44) g.rect(x, bottom + 2, 1, g.h - bottom - 2, "b");
  }

  private drawCard(g: Gfx, card: Card, x: number, y: number, o: { sx?: number; sy?: number; back?: boolean; white?: boolean } = {}): void {
    g.sprite(o.back ? "tv_back" : cardSprite(card), x + CW / 2, y + CH / 2, { center: true, sx: o.sx, sy: o.sy, variant: o.white ? "white" : "normal" });
  }

  private drawCards(g: Gfx): void {
    const { deal, board: b } = this.view();
    const l = LAYOUTS[deal.layout]!;
    const glow = this.tv.solved < 3 && !this.party && !this.outShown ? new Set(playable(this.tv)) : new Set<number>();
    deal.table.forEach((card, i) => {
      if (b.removed[i] || this.slotHidden(i)) return;
      const h = this.home(i);
      let x = h.x;
      const shake = this.shakes.get(i);
      if (shake !== undefined) x += Math.round(Math.sin(shake * 45) * 1.5 * (1 - shake / 0.3));
      const land = this.landT.get(i);
      const [sx, sy] = land !== undefined ? wobble(land / 0.4, 0.12) : [1, 1];
      g.rectA(x + 1, h.y + CH, CW - 2, 1, "0", 0.35);
      if (glow.has(i)) {
        const pulse = 0.35 + Math.sin(this.time * 3) * 0.15;
        g.rectA(x - 1, h.y - 1, CW + 2, CH + 2, "g", pulse);
      }
      this.drawCard(g, card, x, h.y, { sx, sy });
      // Covered cards sit in the shade of the ones on top.
      if (!isUncovered(l, b, i)) g.rectA(x, h.y, CW, CH, "0", 0.22);
    });
  }

  private drawDeck(g: Gfx): void {
    const { deal, board: b } = this.view();
    // Stock: a pile of backs, or an empty outline once it is used up.
    const toStock = this.flights.filter((f) => f.dest.kind === "stock").length;
    const dealing = this.flights.some((f) => f.flip === 1 && f.dest.kind !== "pile" && f.delay > 0);
    const left = deal.stock.length - b.drawn - toStock;
    const s = this.stockPos(left);
    const hop = this.stockHop < 0.3 ? Math.round(Math.sin((this.stockHop / 0.3) * Math.PI * 3) * 1.5) : 0;
    if (left > 0 || dealing) {
      g.ellipse(s.x + CW / 2, this.deckY + CH, CW / 2 + 1, 2, "0", 0.25);
      for (let k = Math.min(3, Math.floor(left / 4)); k > 0; k--) g.sprite("tv_back", s.x, s.y + k);
      this.drawCard(g, 0, s.x + hop, s.y, { back: true });
    } else {
      g.frame(s.x + 1, this.deckY + 1, CW - 2, CH - 2, "o");
      g.text("0", s.x + CW / 2, this.deckY + 9, "o", { align: "center" });
    }
    if (left > 0) {
      // How many are left, on a brass tag.
      const t = String(left);
      const tw = t.length * 4 + 3;
      g.panel(s.x + CW / 2 - tw / 2, this.deckY + CH - 3, tw, 9, "g", "a", "f");
      g.text(t, s.x + CW / 2 + 1, this.deckY + CH - 1, "a", { align: "center" });
    }
    // Discard pile: the top card and the edges of the two before it.
    const hidden = this.flights.filter((f) => f.dest.kind === "pile").length;
    const pile = b.pile.slice(0, b.pile.length - hidden);
    const p = this.pilePos();
    g.frame(p.x + 1, p.y + 1, CW - 2, CH - 2, "o");
    const shown = pile.slice(-3);
    shown.forEach((c, k) => {
      const off = (shown.length - 1 - k) * 3;
      const top = k === shown.length - 1;
      const land = top ? this.landT.get("pile") : undefined;
      const [sx, sy] = land !== undefined ? wobble(land / 0.4, 0.15) : [1, 1];
      if (top) g.rectA(p.x + 1, p.y + CH, CW - 2, 1, "0", 0.35);
      this.drawCard(g, c, p.x - off, p.y, { sx, sy, white: land !== undefined && land < 0.035 });
    });
  }

  private drawFlight(g: Gfx, f: Flight): void {
    if (f.delay > 0) return;
    const t = clamp01(f.t);
    const k = easeOutQuad(t);
    const x = lerp(f.from.x, f.to.x, k);
    const y = lerp(f.from.y, f.to.y, k) - Math.sin(t * Math.PI) * f.arc;
    g.ellipse(x + CW / 2, lerp(f.from.y, f.to.y, k) + CH + 2, CW / 2 - 2, 1.5, "0", 0.2);
    if (f.flip === 0) {
      this.drawCard(g, f.card, x, y, { sx: 1.08, sy: 1.08 });
      return;
    }
    // Turn over halfway: squeeze to an edge, then open up showing the other side.
    const faceUp = f.flip > 0 ? t >= 0.5 : t < 0.5;
    const sx = Math.max(0.08, Math.abs(1 - t * 2));
    this.drawCard(g, f.card, x, y, { sx, back: !faceUp });
  }

  private drawHint(g: Gfx, m: number): void {
    const bob = Math.round(Math.sin(this.time * 3));
    const p = m === DRAW ? this.stockPos(this.tv.deal.stock.length - board(this.tv).drawn) : this.home(m);
    this.drawArrow(g, p.x + CW / 2, p.y - 8 + bob, m === DRAW ? "6" : "g");
  }

  private drawArrow(g: Gfx, x: number, y: number, c: PaletteKey): void {
    g.rect(x - 3, y - 1, 7, 1, "0");
    g.rect(x - 4, y, 9, 1, "0");
    g.rect(x - 3, y, 7, 1, c);
    g.rect(x - 3, y + 1, 7, 1, "0");
    g.rect(x - 2, y + 1, 5, 1, c);
    g.rect(x - 2, y + 2, 5, 1, "0");
    g.rect(x - 1, y + 2, 3, 1, c);
    g.rect(x - 1, y + 3, 3, 1, "0");
    g.pixel(x, y + 3, c);
    g.pixel(x, y + 4, "0");
  }

  private drawTopBar(g: Gfx): void {
    topBar.draw(g, "TAVERN", "g", this.counters());
  }

  private drawOrder(g: Gfx): void {
    const p = this.party;
    const x = 4;
    const w = g.w - 8;
    const h = 32;
    let y = 22;
    let deal = this.tv.deal;
    let thanks = false;
    if (p) {
      deal = p.deal;
      if (p.t >= AT) {
        thanks = true;
        const k = p.t - AT;
        y -= k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
        if (k > THANKS) y -= Math.round(easeInQuad(clamp01((k - THANKS) / SLIDE_OUT)) * 70);
      }
    } else if (this.cardT < 0.5) {
      y -= Math.round((1 - easeOutBack(clamp01(this.cardT / 0.5))) * 60);
    }
    g.rectA(x + 2, y + h + 1, w - 4, 2, "0", 0.35);
    g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
    if (thanks) {
      g.text(`${deal.patron}:`, x + 8, y + 7, "n");
      g.text("CHEERS, THAT HITS THE SPOT!", x + 8, y + 16, "n");
      g.sprite("ui_heart", x + w - 12, y + 22 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    g.sprite("tv_sign", x + 3, y + 8);
    const tx = x + 22;
    g.text(deal.patron, tx, y + 5, "a");
    const lines = wrapText(`would like ${deal.order}`, w - 22 - 34);
    lines.slice(0, 2).forEach((l, k) => g.text(l, tx, y + 13 + k * 7, "c"));
    g.rect(x + w - 34, y + 4, 1, h - 8, "e");
    const items = entries(deal.reward);
    items.forEach(([id, n], k) => {
      const ry = y + (items.length === 1 ? 12 : 6 + k * 11);
      g.sprite(RESOURCES[id].icon, x + w - 28, ry);
      g.text(String(n), x + w - 18, ry + 1, "a");
    });
  }

  private drawInfo(g: Gfx): void {
    const y = this.deckY - 11;
    const { deal, board: b } = this.view();
    let text: string;
    let c: PaletteKey = "f";
    if (this.party) text = this.party.t >= AT ? "TABLE CLEARED!" : "";
    else if (this.outShown) text = "";
    else if (this.note && this.noteT < 2.2) {
      text = this.note;
      c = "e";
    } else if (this.flights.some((f) => f.delay > 0)) text = "";
    else if (this.tv.moves.length === 0 && this.tv.solved < 2) text = "TAP A CARD ONE UP OR DOWN";
    else if (playable(this.tv).length === 0 && b.drawn < deal.stock.length) text = "NOTHING FITS - TURN THE STOCK";
    else text = `${deal.table.length - clearedCount(b)} CARDS LEFT ON THE TABLE`;
    if (text) g.text(text, g.w / 2, y, c, { align: "center", shadow: "0" });
    // Numbers beside the pile.
    const ix = PILE_X + CW + 12;
    g.text(LAYOUTS[deal.layout]!.name.toUpperCase(), ix, this.deckY + 3, "e", { shadow: "0" });
    g.text(`DEAL ${this.tv.rounds + (this.party ? 0 : 1)}`, ix, this.deckY + 12, "p", { shadow: "0" });
    const run = this.party ? 0 : this.chain();
    if (run >= 2) g.text(`RUN ${run}`, ix, this.deckY + 20, run >= 6 ? "g" : "f", { shadow: "0" });
  }

  private drawOut(g: Gfx): void {
    const p = this.outPanel();
    g.dim(0.25);
    g.rectA(p.x + 2, p.y + p.h + 1, p.w - 4, 2, "0", 0.35);
    g.panel(p.x, p.y, p.w, p.h, "f", "a");
    const b = board(this.tv);
    const cleared = clearedCount(b);
    const pay = partialReward(this.tv.deal, cleared).tincture ?? 0;
    g.text("OUT OF CARDS", p.x + p.w / 2, p.y + 6, "a", { align: "center" });
    g.text(`CLEARED ${cleared} OF ${b.removed.length}`, p.x + p.w / 2, p.y + 15, "c", { align: "center" });
    if (pay > 0) {
      const t = `PAYS ${pay}`;
      const tw = t.length * 4 + 9;
      g.text(t, p.x + p.w / 2 - tw / 2, p.y + 25, "c");
      g.sprite(RESOURCES.tincture.icon, p.x + p.w / 2 + tw / 2 - 7, p.y + 24);
    } else {
      g.text("UNDO OR TRY AGAIN?", p.x + p.w / 2, p.y + 25, "c", { align: "center" });
    }
  }
}

