// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Harbor screen: the skipper's charter card on top, the crowded basin in the
 * middle (open sea and the waiting ship above its mouth, the quay below),
 * undo / restart / hint at the bottom.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. Each boat has a shown position that glides after the
 * real one, so drags, undo, restart and hints all slide the same way. When the
 * barge gets out, the finished basin is kept as a snapshot while the barge
 * sails off, and the next basin's boats drift in afterwards. Resource counters
 * lag behind until the reward icons arrive.
 *
 * While a charter is played, the next one is worked out a few milliseconds per
 * frame (logic.planCharter), so finishing never stalls on generating a hard
 * basin.
 */
import { tone } from "../../engine/palette";
import { water, toneMap, ramp } from "../../engine/shade";
import { t } from "../../engine/i18n";
import { msg } from "../../engine/i18n";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import type { Point } from "../../engine/display";
import { textWidth } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, clamp01, easeInQuad, easeOutBack, easeOutQuad, pickOne, rand, sway, wobble, shakeOffset } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import type { PaletteKey } from "../../engine/palette";
import { Layer, Stamps } from "../../engine/layer";
import { falloff, lightMap, type Wash } from "../backdrop";
import { fishBasket, leafBall, lobsterPots, netRack, ropeCoil } from "../props";
import { hash2 } from "../../engine/rng";
import {
  EXIT_COL, SIZE, finishCharter, hint, isBest, isSolved, newHarbor, occupancy, parseHarbor, planCharter, raftLanded, restart, slide,
  slideRange, takeRaft, undo, type Boat, type Charter, type HarborState, type Move, type Plan,
} from "./logic";
import { BOAT_W, CELL, ROCK_SPRITES, boatLen, boatSprite, raftSprite } from "./sprites";
import { FindLabel } from "../rewards";
import { recordFind } from "../finds";
import { loadTrade } from "../stage";
import { TradeScene } from "../tradeScene";
import { cardAway, cardDrop, cardHeart, cardHop, cardPanel, cardPay, cardThanks, cardAsk, signY } from "../card";
import { MIN_PLAY, drawInfo, drawSide, payFrom, sideTop } from "../frame";

const TOP_RESOURCES: ResourceId[] = ["timber"];
const BOARD = SIZE * CELL;
/** Height of the stone breakwater above the basin and of the quay below it. */
const WALL = 6;
const QUAY = 12;
/** The least of the quay shown in landscape. */
const QUAY_EDGE = 6;
/** In landscape the breakwater's side walls are this thick, with open water beyond them. */
const SIDE_WALL = 13;
/** Seconds: the barge sailing out, the skipper's thanks, the old boats fading, the new ones arriving. */
const SAIL = 1.1;
const THANKS = 1.5;
const FADE_OUT = 0.35;
const ARRIVE = 0.7;
/** Milliseconds per frame spent planning the next charter. */
const PLAN_BUDGET = 4;

interface Drag {
  boat: number;
  start: Point;
  from: number;
  lo: number;
  hi: number;
  /** Offset along the boat's line, in pixels (already limited to the free water, plus a little give). */
  off: number;
  moved: boolean;
}

/** A finished basin on its way out. `t` counts from the moment the barge got free. */
interface Celebration {
  t: number;
  charter: Charter;
  pos: number[];
  reward: Bundle;
  best: boolean;
  burst: boolean;
}

interface Wave {
  x: number;
  y: number;
  ph: number;
  len: number;
}

export class HarborScene extends TradeScene<HarborState> {
  private time = 0;
  private calm = new CalmClock();
  /** Top-left of cell (0, 0). */
  private bx = Math.floor((180 - BOARD) / 2);
  private by = 100;
  /** Top of the open sea above the breakwater. */
  private seaTop = 62;
  private drag: Drag | null = null;
  private plan: Generator<void, Plan> | null = null;
  private planned: Plan | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Fish, dolphins, gulls, hares and crabs, when the bay is tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: this.board.play.x, right: this.board.w }));
  private downAt: Point | null = null;
  /** Shown position of every boat, in cells; glides after the real one. */
  private shown: number[] = [];
  /** Per boat: time since it landed (squash), since it was tapped (nudge), since it arrived. */
  private lands = new Map<number, number>();
  private nudges = new Map<number, number>();
  private arriveT = 10;
  private party: Celebration | null = null;
  private cardT = 10;
  private hintMove: Move | null = null;
  private shake = 0;
  private waves: Wave[] = [];
  private gulls: { x: number; y: number; v: number; ph: number }[] = [];
  private phases: number[] = [];
  private findLabel = new FindLabel();

  constructor(game: Game) {
    super(game, "harbor", loadTrade(game, "harbor", parseHarbor, newHarbor), TOP_RESOURCES);
    // A basin saved with the barge already out is handed in right away.
    if (isSolved(this.s.pos)) {
      // Freed but not handed in (saved just then): pay it, and landed logs, without the show.
      const { reward, raft } = this.collect();
      if (raft) this.game.grant(raft, false);
      this.handIn(reward);
    }
    this.snapShown();
  }

  enter(): void {
    super.enter();
    this.arriveT = 0;
    this.cardT = 0;
    this.startPlan();
  }

  /**
   * Zoomed where the basin fits with its breakwater (the barge's way out) and
   * the quay's edge: on the smallest screens the breakwater tucks under the top bar.
   */
  protected boardSize(): { w: number; h: number } {
    return { w: MIN_PLAY.w, h: WALL + BOARD + QUAY_EDGE };
  }

  protected layout(): void {
    const { w, h } = this.board;
    const F = this.board;
    if (F.landscape) {
      // Beside the side column, in open water. On the shortest screens the breakwater tucks
      // under the top bar and the quay shows only its edge; spare height goes to the sea above.
      const spare = h - F.top - (WALL + BOARD + QUAY);
      this.seaTop = F.top;
      // Short of that, the breakwater shows first as long as the quay keeps its edge.
      this.by = spare >= 0 ? F.top + WALL + Math.floor(spare * 0.6) : Math.max(Math.min(F.top + WALL, h - BOARD - QUAY_EDGE), h - BOARD - QUAY);
      this.bx = F.play.x + Math.floor((F.play.w - BOARD) / 2);
    } else {
      // Sea above the breakwater, then wall, basin and quay; spare height mostly goes to the sea.
      const top = 62;
      const bottom = h - 38;
      const spare = bottom - top - (WALL + BOARD + QUAY);
      const sea = 22 + Math.max(0, Math.floor((spare - 22) * 0.6));
      this.seaTop = top;
      this.by = top + sea + WALL;
      this.bx = Math.floor((w - BOARD) / 2);
    }
    this.resetButtons();
    this.addPlayButtons(() => this.doUndo(), () => this.doRestart(), () => this.doHint());
    this.waves = Array.from({ length: Math.round((h - 80) / 9) }, () => ({ x: rand(0, w), y: rand(this.seaTop, this.by + BOARD), ph: rand(0, 10), len: pickOne([2, 3, 3, 4]) }));
    this.gulls = Array.from({ length: h > 400 ? 2 : 1 }, () => ({ x: rand(0, w), y: rand(this.seaTop + 4, this.by - 16), v: rand(5, 9), ph: rand(0, 10) }));
  }

  /** Start working out the charter after this one (see logic.planCharter). */
  private startPlan(): void {
    this.plan = planCharter(this.s);
    this.planned = null;
  }

  private snapShown(): void {
    this.shown = [...this.s.pos];
    this.phases = this.s.charter.boats.map(() => rand(0, 10));
  }

  // ---- geometry ----

  /** The basin being shown: the finished one while it is still on screen, otherwise the live one. */
  private view(): { charter: Charter; pos: number[]; old: boolean } {
    const p = this.party;
    if (p && p.t < SAIL + THANKS + FADE_OUT) return { charter: p.charter, pos: p.pos, old: true };
    return { charter: this.s.charter, pos: this.s.pos, old: false };
  }

  /** Top-left pixel of boat `b` at position `q` (in cells, may be fractional). */
  private boatXY(b: Boat, q: number): Point {
    const along = q * CELL + 2;
    const across = b.line * CELL + 2;
    return b.v ? { x: this.bx + across, y: this.by + along } : { x: this.bx + along, y: this.by + across };
  }

  /** Boat `i` on the screen, where it lies or with its first cell at `q`, for the lesson (see lesson.ts). */
  lessonBoat(i: number, q = this.s.pos[i]!): { x: number; y: number; w: number; h: number } {
    const b = this.s.charter.boats[i]!;
    const long = b.len * CELL;
    return this.screenRect(b.v
      ? { x: this.bx + b.line * CELL, y: this.by + q * CELL, w: CELL, h: long }
      : { x: this.bx + q * CELL, y: this.by + b.line * CELL, w: long, h: CELL });
  }

  private boatAt(p: Point): number | null {
    const v = this.view();
    if (v.old) return null;
    const boats = v.charter.boats;
    // Exact cell first, then a little slack around the hulls for fingers.
    for (const slack of [0, 3]) {
      for (let i = boats.length - 1; i >= 0; i--) {
        const b = boats[i]!;
        const at = this.boatXY(b, this.shown[i] ?? v.pos[i]!);
        const w = b.v ? BOAT_W : boatLen(b.len);
        const h = b.v ? boatLen(b.len) : BOAT_W;
        if (p.x >= at.x - 2 - slack && p.x < at.x + w + 2 + slack && p.y >= at.y - 2 - slack && p.y < at.y + h + 2 + slack) return i;
      }
    }
    return null;
  }

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    p = this.toBoard(p);
    this.downAt = p;
    if (this.busy()) return;
    const i = this.boatAt(p);
    if (i === null) return;
    const c = this.s.charter;
    const [lo, hi] = slideRange(c.boats, occupancy(c.boats, c.rocks, this.s.pos), this.s.pos, i);
    this.shown[i] = this.s.pos[i]!;
    this.drag = { boat: i, start: p, from: this.s.pos[i]!, lo, hi, off: 0, moved: false };
    audio.sfx("pick");
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    p = this.toBoard(p);
    const d = this.drag;
    if (!d) return;
    const b = this.s.charter.boats[d.boat]!;
    const raw = b.v ? p.y - d.start.y : p.x - d.start.x;
    if (Math.abs(raw) > 3) d.moved = true;
    const min = (d.lo - d.from) * CELL;
    const max = (d.hi - d.from) * CELL;
    // Free water follows the finger; past it the boat only gives a little, like nudging a fender.
    const give = (over: number) => Math.min(4, over * 0.25);
    d.off = raw < min ? min - give(min - raw) : raw > max ? max + give(raw - max) : raw;
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    p = this.toBoard(p);
    const d = this.drag;
    this.drag = null;
    if (!d && isTap(this.downAt, p)) return this.tapBackdrop(p);
    if (!d || this.busy()) return;
    const i = d.boat;
    this.shown[i] = d.from + d.off / CELL;
    if (!d.moved) {
      this.nudges.set(i, 0);
      audio.sfx("tick");
      return;
    }
    const to = Math.max(d.lo, Math.min(d.hi, Math.round(d.off / CELL) + d.from));
    if (to === d.from) return;
    this.hintMove = null;
    slide(this.s, i, to);
    audio.sfx("slide");
    if (isSolved(this.s.pos)) this.solved();
    this.persist();
  }

  /** The open bay, the far shore or the quay; not the basin. */
  private tapBackdrop(p: Point): void {
    const { h } = this.board;
    const F = this.board;
    if (p.x < F.play.x || p.y < this.seaTop || p.y > (F.landscape ? h : h - 22)) return;
    const wall = this.by - WALL;
    // In landscape there is open water beside the breakwater too.
    const beside = F.landscape && (p.x < this.bx - SIDE_WALL - 2 || p.x >= this.bx + BOARD + SIDE_WALL + 2) && p.y < this.by + BOARD;
    if (beside) return this.critters.play("fish", p.x, p.y);
    if (p.y >= wall - 1 && p.y < this.by + BOARD + 2) return;
    if (p.y >= this.by + BOARD + 2) return this.critters.play("crab", p.x, p.y);
    const shore = this.shoreY();
    if (shore !== null && p.y < shore + 3) {
      if (p.y < shore - 14) return this.critters.play("gull", p.x, p.y);
      return this.critters.play("hare", p.x, Math.min(p.y, shore - 1));
    }
    const water = (shore ?? this.seaTop);
    if (p.y < water + 4) return;
    this.critters.play(wall - water > 50 && p.y < wall - 10 ? "dolphin" : "fish", p.x, p.y);
  }

  pointerCancel(): void {
    this.ui.cancel();
    if (this.drag) this.shown[this.drag.boat] = this.drag.from + this.drag.off / CELL;
    this.drag = null;
  }

  private solved(): void {
    const charter = this.s.charter;
    const pos = [...this.s.pos];
    const best = isBest(this.s);
    const { reward, raft } = this.collect();
    this.party = { t: 0, charter, pos, reward, best, burst: false };
    this.plan = null;
    this.planned = null;
    // Pay now; the counters wait for the icons.
    const from = payFrom(this.frame, 40);
    this.rewards.pay(reward, from.x, from.y, SAIL + 0.3);
    if (raft) {
      const at = this.toScreen(this.slipway(charter)!);
      this.rewards.pay(raft, at.x, at.y, SAIL + 0.5, false);
      this.findLabel.say(t("The logs are landed!"), at.x, at.y - 10, SAIL);
    }
  }

  /**
   * Hand in the freed barge and set out the next charter: its pay, and the
   * raft's (counted, not granted yet) if the raft is against its slipway. Both
   * ways of handing in go through here, so neither forgets the raft. Uses the
   * plan if it is ready; otherwise this generates the next charter itself.
   */
  private collect(): { reward: Bundle; raft: Bundle | null } {
    const raft = takeRaft(this.s);
    if (raft) recordFind(this.game, "raft");
    return { reward: finishCharter(this.s, this.planned)!, raft };
  }

  /** The middle of the raft's slipway, or null if the charter has no raft. */
  private slipway(c: Charter): Point | null {
    const r = c.raft;
    if (!r) return null;
    const b = c.boats[r.boat]!;
    if (b.v) return { x: this.bx + b.line * CELL + CELL / 2, y: this.by + BOARD + QUAY / 2 };
    const x = r.berth === 0 ? this.bx - 5 : this.bx + BOARD + 5;
    return { x, y: this.by + b.line * CELL + CELL / 2 };
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.hintMove = null;
    const m = undo(this.s);
    if (!m) return this.refuse(t("Nothing to undo"));
    audio.sfx("undo");
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.hintMove = null;
    if (this.s.moves.length === 0) return;
    restart(this.s);
    audio.sfx("slide");
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    this.hintMove = hint(this.s);
    if (this.hintMove) audio.sfx("ping", 2);
  }

  // ---- effects ----

  /** Little splashes where a boat's end meets the water. */
  private ripple(x: number, y: number, n: number): void {
    for (let k = 0; k < n; k++) this.fx.add({ x: x + rand(-3, 3), y: y + rand(-2, 2), vx: rand(-14, 14), vy: rand(-14, 14), drag: 0.02, life: rand(0.3, 0.55), color: pickOne(["5", "6", "4"]) });
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const card = this.board.card;
    const mx = this.bx + EXIT_COL * CELL + CELL / 2;
    this.fx.burst(mx, this.by - WALL, 12, 50, { g: 40, life: 0.6, drag: 0.1 }, ["6", "5", "g"]);
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(card.x + 16, card.x + card.w - 16), y: card.y + 8 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
    }
    // A slightly bigger moment for the best route.
    this.shake = p.best ? 0.08 : 0.05;
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    const calmStep = this.calm.tick(dt);
    this.time = this.calm.t;
    this.cardT += dt;
    this.arriveT += dt;
    this.shake = Math.max(0, this.shake - dt);
    this.pumpPlan();

    const v = this.view();
    // Boats glide to where the rules put them; a soft squash when they get there.
    v.pos.forEach((p, i) => {
      if (this.drag?.boat === i) return;
      const s = this.shown[i] ?? p;
      if (s === p) return;
      const step = dt * 9 * Math.max(0.6, Math.abs(p - s));
      const next = Math.abs(p - s) <= step ? p : s + Math.sign(p - s) * step;
      this.shown[i] = next;
      if (next === p) this.landed(i, v.charter.boats[i]!, Math.sign(p - s));
    });
    for (const m of [this.lands, this.nudges]) for (const [k, t] of m) (t + dt > 0.4 ? m.delete(k) : m.set(k, t + dt));

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (Math.floor(p.t * 20) !== Math.floor(before * 20) && p.t < SAIL) this.wake(p);
      if (!p.burst && p.t >= SAIL) {
        p.burst = true;
        this.celebrate(p);
      }
      const swap = SAIL + THANKS + FADE_OUT;
      if (before < swap && p.t >= swap) {
        // The next basin's boats drift in.
        this.snapShown();
        this.arriveT = 0;
        this.cardT = 0;
        this.lands.clear();
        this.startPlan();
      }
      if (p.t >= swap + ARRIVE) this.party = null;
    }

    this.findLabel.update(dt);
    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
    for (const gl of this.gulls) {
      gl.x += gl.v * calmStep;
      if (gl.x > this.board.w + 10) {
        gl.x = -10;
        gl.y = rand(this.seaTop + 4, Math.max(this.seaTop + 6, this.by - 16));
      }
    }
  }

  /** Spend a few milliseconds on the next charter. */
  private pumpPlan(): void {
    if (!this.plan || this.party) return;
    const until = performance.now() + PLAN_BUDGET;
    do {
      const r = this.plan.next();
      if (r.done) {
        this.planned = r.value;
        this.plan = null;
        return;
      }
    } while (performance.now() < until);
  }

  private landed(i: number, b: Boat, dir: number): void {
    this.lands.set(i, 0);
    const v = this.view();
    if (!v.old && v.charter.raft?.boat === i && raftLanded(v.charter, v.pos)) {
      // The raft bumps against its slipway: a glad little ping and a spray of sawdust.
      audio.sfx("ping", 4);
      const at = this.slipway(v.charter)!;
      this.fx.burst(at.x, at.y, 8, 30, { g: 60, life: 0.5, drag: 0.1 }, ["e", "f", "g"]);
    }
    const len = boatLen(b.len);
    const at = this.boatXY(b, this.shown[i]!);
    // Splash at the leading end.
    const lead = dir > 0 ? len : 0;
    if (b.v) this.ripple(at.x + BOAT_W / 2, at.y + lead, 4);
    else this.ripple(at.x + lead, at.y + BOAT_W / 2, 4);
  }

  /** Foam trailing the barge as it sails out. */
  private wake(p: Celebration): void {
    const at = this.boatXY(p.charter.boats[0]!, this.bargeSail(p));
    this.fx.add({ x: at.x + rand(2, BOAT_W - 2), y: at.y + boatLen(2) + rand(0, 2), vx: rand(-8, 8), vy: rand(4, 10), drag: 0.1, life: rand(0.5, 0.9), color: pickOne(["5", "6"]) });
  }

  /** The barge's position (in cells) while it sails out: past row 0, up through the mouth and away. */
  private bargeSail(p: Celebration): number {
    const k = easeInQuad(clamp01(p.t / SAIL));
    // Out to where the open water ends (the far shore or the card); it fades on the way.
    const away = (this.by - (this.shoreY() ?? this.seaTop) + 6) / CELL;
    return -k * away;
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    const sh = shakeOffset(this.shake, 8);
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.zoomed(g, (bg) => {
      this.drawSea(bg);
      this.drawShip(bg);
      this.drawBasin(bg);
      this.drawWalls(bg);
      this.drawQuay(bg);
      this.drawSlipway(bg);
      this.critters.draw(bg);
      this.fx.draw(bg);
    });
    if (sh) g.ctx.restore();
    drawSide(g, this.frame);
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.drawTopBar(g);
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.findLabel.draw(g, this.frame.play.x + 2, g.w - 2);
    this.ui.draw(g);
  }

  /**
   * The raft's slipway: a short ramp of planks let into the side wall (or the
   * quay), with a pale glow along it while the raft is still to come and a
   * lit edge once the raft rests against it.
   */
  private drawSlipway(g: Gfx): void {
    const v = this.view();
    const r = v.charter.raft;
    if (!r) return;
    const b = v.charter.boats[r.boat]!;
    const landed = raftLanded(v.charter, v.pos);
    // Across the ramp: [x, y, w, h], the planks running across the raft's way in.
    const across = b.v;
    const [x, y, w, h] = b.v
      ? [this.bx + b.line * CELL + 1, this.by + BOARD, CELL - 2, QUAY]
      : [r.berth === 0 ? this.bx - 10 : this.bx + BOARD, this.by + b.line * CELL + 1, 10, CELL - 2];
    g.rect(x, y, w, h, "0");
    g.rect(x + 1, y + 1, w - 2, h - 2, "e");
    // Planks: a lit edge on each, seams in shadow.
    if (across) for (let yy = y + 1; yy < y + h - 1; yy += 3) { g.rect(x + 1, yy, w - 2, 1, "f"); g.rect(x + 1, yy + 2, w - 2, 1, "c"); }
    else for (let xx = x + 1; xx < x + w - 1; xx += 3) { g.rect(xx, y + 1, 1, h - 2, "f"); g.rect(xx + 2, y + 1, 1, h - 2, "c"); }
    // Two rollers for the logs to come up on.
    if (across) for (const xx of [x + 4, x + w - 6]) g.rect(xx, y + 1, 2, h - 2, "b");
    else for (const yy of [y + 4, y + h - 6]) g.rect(x + 1, yy, w - 2, 2, "b");
    if (!v.old && !landed) {
      // Water lapping up the ramp, pulsing slowly, to show where the raft goes.
      const k = 0.18 + 0.12 * Math.sin(this.time * 2.5);
      g.rectA(x + 1, y + 1, w - 2, h - 2, "5", k);
    }
    // Once landed, the ramp's seaward edge catches the light where the raft rests on it.
    if (landed) {
      if (b.v) g.rect(x + 1, y, w - 2, 1, "g");
      else g.rect(r.berth === 0 ? x + w - 1 : x, y + 1, 1, h - 2, "g");
    }
  }

  /** Open water everywhere, with glints that drift with the wind. */
  private drawSea(g: Gfx): void {
    this.seaLayer.draw(g, `${this.by}`, (lg) => this.paintSea(lg));
    for (const wv of this.waves) {
      const x = Math.round(wv.x + Math.sin(this.time * 0.4 + wv.ph) * 3 + ((this.time * 1.2) % g.w));
      const y = Math.round(wv.y);
      const xx = ((x % (g.w + 10)) + g.w + 10) % (g.w + 10) - 5;
      const on = Math.sin(this.time * 0.7 + wv.ph);
      if (on < -0.2) continue;
      g.rect(xx, y, wv.len, 1, on > 0.75 ? "5" : "4");
    }
    // On tall screens the far shore of the bay shows above the open water.
    const shore = this.shoreY();
    if (shore !== null) this.drawShore(g, shore);
    const open = this.by - WALL - (shore ?? this.seaTop);
    if (open > 60) {
      const sx = Math.round(((this.time * 1.5 + 40) % (g.w + 30)) - 15);
      const sy = (shore ?? this.seaTop) + 10;
      g.rect(sx, sy + 8, 7, 1, "4");
      g.sprite("hb_sail", sx, sy + Math.round(Math.sin(this.time * 0.6)));
    }
    // Gulls glide over the outer water.
    for (const gl of this.gulls) {
      const flap = Math.floor(this.time * 2.5 + gl.ph) % 3 === 0;
      const y = Math.round(gl.y + Math.sin(this.time * 0.7 + gl.ph) * 2);
      g.ellipse(Math.round(gl.x) + 3, y + 9, 2, 1, "0", 0.2);
      g.sprite(flap ? "hb_gull2" : "hb_gull", gl.x, y);
    }
  }

  private seaLayer = new Layer();
  /** The far shore's sky and land (see drawShore). */
  private shoreStamps = new Stamps(8);

  /**
   * The water under everything: long low swells, each a dark trough with a
   * lit crest, and the basin a shade deeper and calmer inside its walls.
   */
  private paintSea(g: Gfx): void {
    const bottom = this.by + BOARD + 2;
    const { bx, by } = this;
    // Sun on the open water: a glitter of light up towards the far shore,
    // the sea deepening as it comes in under the breakwater; the basin deeper still.
    const sea = this.shoreY() ?? this.seaTop;
    water(g, 0, 18, g.w, bottom - 18, (x, y) => y >= by - WALL
      ? 12.5 - 2.5 * falloff(x, y, bx + BOARD * 0.3, by, BOARD)
      : 12 - 7 * falloff(x, y, g.w * 0.62, sea + 8, Math.max(60, (by - sea) * 0.9), 0.6), 0);
    const inBasin = (x: number, y: number) => x >= bx && x < bx + BOARD && y >= by && y < by + BOARD;
    for (let y = 22, row = 0; y < bottom; y += 8, row++) {
      for (let x = (row * 17) % 41 - 41; x < g.w; x += 41) {
        const hsh = hash2(x + 40, row);
        const len = 7 + (hsh % 9);
        for (let k = 0; k < len; k++) {
          const px = x + k;
          const yy = y + Math.round(Math.sin(px / 5 + row) * 0.8);
          const calm = inBasin(px, yy);
          // In the basin only the troughs show; the crests are left to the moving glints.
          g.pixel(px, yy + 1, "2");
          if (!calm && k > 1 && k < len - 2) g.pixel(px, yy, "4");
        }
      }
    }
    // The basin water is deeper and a little darker towards its walls.
    g.rectA(bx, by, BOARD, 6, "1", 0.15);
    g.rectA(bx, by, 6, BOARD, "1", 0.15);
  }

  /** Where the far shore of the bay meets the water, or null when the screen is too short to show it. */
  private shoreY(): number | null {
    const sea = this.by - WALL - this.seaTop;
    if (sea < 70) return null;
    // Keep the open water between the shore and the breakwater to a calm strip; sky takes the rest.
    return Math.max(this.seaTop + 18, this.by - WALL - 96);
  }

  /** A far shore under the sky: drifting clouds, green hills, a beach, the lighthouse on its point. */
  private drawShore(g: Gfx, y: number): void {
    // The sky and the land only change with the screen: each painted once, with the drifting
    // clouds between them and the lighthouse's lamp blinking over them.
    const w = g.w;
    this.shoreStamps.draw(g, `sky${w}:${y}`, 0, 18, w, y - 18, (g, l, t) => paintShoreSky(g, l, t - 18, w, y));
    for (let k = 0; k < 3; k++) {
      const cy = 64 + ((k * 37) % Math.max(1, y - 100));
      if (cy > y - 26) continue;
      const cx = ((this.time * (1 + k * 0.3) + k * 71) % (g.w + 60)) - 30;
      g.ellipse(cx, cy + 1, 14 - k * 2, 4, "4", 0.35);
      g.ellipse(cx, cy, 14 - k * 2, 4, "6");
      g.ellipse(cx - 5, cy - 3, 7, 4, "6");
      g.ellipse(cx + 4, cy - 2, 6, 3, "6");
    }
    this.shoreStamps.draw(g, `land${w}:${y}`, 0, y - SHORE_RISE, w, SHORE_RISE + 3, (g, l, t) => paintShoreLand(g, l, t - (y - SHORE_RISE), w, y));
    // The lighthouse's lamp, blinking slowly.
    g.rect(150, y - 17, 5, 1, Math.sin(this.time * 0.9) > 0 ? "g" : "f");
  }

  /** The timber ship waiting just outside the mouth, rocking at anchor. */
  private drawShip(g: Gfx): void {
    const x = this.bx + (EXIT_COL + 1) * CELL + 14;
    const y = this.by - WALL - 26 + Math.round(Math.sin(this.time * 0.6) * 1);
    // Out of sight where a short landscape screen leaves no sea above the breakwater.
    if (y < this.seaTop - 8) return;
    g.ellipse(x + 52, y + 13, 50, 9, "0", 0.2);
    g.sprite("hb_ship", x, y);
    // Its pennant streams out with the wind.
    const fx = x + 30;
    const fy = y + 6;
    const s = sway(this.time, fx, 1);
    g.rect(fx, fy - 3, 1, 4, "0");
    g.rect(fx - 6, fy - 3 + s, 6, 1, "0");
    g.rect(fx - 5, fy - 2 + s, 5, 1, "i");
    g.rect(fx - 4, fy - 1 + s, 4, 1, "0");
  }

  private drawBasin(g: Gfx): void {
    const v = this.view();
    const { bx, by } = this;
    // Mooring marks where cells meet, so the grid reads without drawing lines over the water.
    for (let r = 1; r < SIZE; r++) {
      for (let c = 1; c < SIZE; c++) g.pixel(bx + c * CELL, by + r * CELL, "2");
    }
    // The way out: chevrons in the mouth, gently pulsing upward.
    const mx = bx + EXIT_COL * CELL + CELL / 2;
    for (let k = 0; k < 3; k++) {
      const yy = by - 4 - k * 6 - Math.floor((this.time * 3) % 6);
      if (yy < this.seaTop + 2) continue;
      g.rect(mx - 3, yy, 2, 1, "4");
      g.rect(mx + 1, yy, 2, 1, "4");
      g.pixel(mx - 1, yy - 1, "4");
      g.pixel(mx, yy - 1, "4");
    }
    // The track of the boat being dragged.
    const d = this.drag;
    if (d) {
      const b = v.charter.boats[d.boat]!;
      const a = this.boatXY(b, d.lo);
      const len = (d.hi - d.lo) * CELL + boatLen(b.len);
      if (b.v) g.rectA(a.x, a.y, BOAT_W, len, "5", 0.16);
      else g.rectA(a.x, a.y, len, BOAT_W, "5", 0.16);
    }
    // Rocks and buoys, foam lapping around them.
    for (const [r, c, look] of v.charter.rocks) {
      const x = bx + c * CELL;
      const y = by + r * CELL;
      const lap = Math.sin(this.time * 1.2 + r + c * 2) > 0 ? 1 : 0;
      g.ellipse(x + 13, y + 15, 12 + lap, 9 + lap, "4", 0.5);
      g.ellipse(x + 14, y + 16, 10, 7, "0", 0.25);
      const name = ROCK_SPRITES[look] ?? ROCK_SPRITES[0];
      if (name === "hb_buoy") {
        const bob = Math.round(Math.sin(this.time * 1 + c) * 0.6);
        g.sprite(name, x + 4, y + 4 + bob);
      } else {
        g.sprite(name, x + 2, y + 2);
      }
    }
    // Boats: the grabbed one last, so it sits on top.
    const order = [...v.charter.boats.keys()].filter((i) => i !== d?.boat);
    if (d) order.push(d.boat);
    for (const i of order) this.drawBoat(g, v.charter, v.pos, i, v.old);
    if (this.hintMove && !v.old && !d) this.drawHint(g, this.hintMove);
  }

  private drawBoat(g: Gfx, c: Charter, pos: number[], i: number, old: boolean): void {
    const b = c.boats[i]!;
    const p = this.party;
    let q = this.shown[i] ?? pos[i]!;
    const d = this.drag;
    if (d && d.boat === i) q = d.from + d.off / CELL;
    let alpha: number | undefined;
    if (old && p) {
      if (i === 0) {
        q = this.bargeSail(p);
        alpha = 1 - clamp01((p.t / SAIL - 0.55) / 0.45);
      } else if (p.t > SAIL + THANKS) alpha = 1 - clamp01((p.t - SAIL - THANKS) / FADE_OUT);
      if (alpha !== undefined && alpha <= 0.05) return;
      if (alpha !== undefined) alpha = Math.ceil(alpha * 4) / 4;
    }
    let at = this.boatXY(b, q);
    // A gentle bob on the swell, each boat in its own time.
    const bob = Math.sin(this.time * 0.8 + (this.phases[i] ?? 0)) > 0.7 ? 1 : 0;
    const nudge = this.nudges.get(i);
    const shift = nudge !== undefined ? Math.round(Math.sin(nudge * 30) * 2 * (1 - nudge / 0.4)) : 0;
    at = b.v ? { x: at.x, y: at.y + shift } : { x: at.x + shift, y: at.y };
    const len = boatLen(b.len);
    const w = b.v ? BOAT_W : len;
    const h = b.v ? len : BOAT_W;
    // The barge out past the breakwater is drawn clipped to the sea.
    // New boats drift in from below with a little bounce.
    let arrive = 1;
    if (!old && this.arriveT < ARRIVE + 0.4) arrive = clamp01((this.arriveT - i * 0.035) / ARRIVE);
    if (arrive <= 0) return;
    if (arrive < 1) {
      alpha = Math.ceil(easeOutQuad(arrive) * 4) / 4;
      at = { x: at.x, y: at.y + Math.round((1 - easeOutBack(arrive)) * 10) };
    }
    const lifted = d && d.boat === i;
    // Shadow on the water: further off when the boat is picked up.
    const so = lifted ? 3 : 2;
    const name = c.raft?.boat === i ? raftSprite(b.v) : boatSprite(b.len, b.v, b.look, b.kind);
    g.sprite(name, at.x + so, at.y + so, { variant: "shadow", alpha: 0.24 * (alpha ?? 1) });
    // Foam where the hull meets the water.
    if (!old || i !== 0) {
      const glint = Math.floor(this.time * 1.5 + (this.phases[i] ?? 0) * 2) % 4;
      if (b.v) g.rect(at.x + 3 + glint * 4, at.y + h, 3, 1, "4");
      else g.rect(at.x + w, at.y + 3 + glint * 4, 1, 3, "4");
    }
    let [sx, sy] = [1, 1];
    const land = this.lands.get(i);
    if (land !== undefined) {
      const [a, bb] = wobble(land / 0.4, 0.12);
      // Squash along the boat's own length.
      [sx, sy] = b.v ? [bb, a] : [a, bb];
    }
    const y = at.y - (lifted ? 1 : bob);
    if (sx !== 1 || sy !== 1) g.sprite(name, at.x + w / 2, y + h / 2, { center: true, sx, sy, alpha });
    else g.sprite(name, at.x, y, { alpha });
    if (i === 0) this.drawPennant(g, b, at.x, y);
  }

  /** The barge's pennant at the masthead, streaming with the wind (the mast is near the bow). */
  private drawPennant(g: Gfx, b: Boat, x: number, y: number): void {
    if (!b.v) return;
    const mx = x + BOAT_W / 2 - 1;
    const my = y + 11;
    const s = sway(this.time, mx, 1);
    g.rect(mx + 1, my - 1, 7, 3, "0");
    g.rect(mx + 2, my, 5 + s, 1, "i");
    g.pixel(mx + 7 + s, my, "0");
    g.rect(mx + 2, my - 1 + (s > 0 ? 0 : 0), 1, 1, "k");
  }

  private drawHint(g: Gfx, m: Move): void {
    const [i, from, to] = m;
    const b = this.s.charter.boats[i]!;
    const target = this.boatXY(b, to);
    const len = boatLen(b.len);
    const w = b.v ? BOAT_W : len;
    const h = b.v ? len : BOAT_W;
    // A dashed outline where the boat should go.
    const on = (k: number) => Math.floor(k / 2 + this.time * 3) % 2 === 0;
    for (let k = 0; k < w; k++) {
      if (on(k)) g.pixel(target.x + k, target.y, "6");
      if (on(k + 1)) g.pixel(target.x + k, target.y + h - 1, "6");
    }
    for (let k = 0; k < h; k++) {
      if (on(k)) g.pixel(target.x, target.y + k, "6");
      if (on(k + 1)) g.pixel(target.x + w - 1, target.y + k, "6");
    }
    // An arrow on the boat pointing the way.
    const at = this.boatXY(b, this.shown[i] ?? from);
    const dir = Math.sign(to - from);
    const bob = Math.round(Math.sin(this.time * 3)) * dir;
    const cx = at.x + w / 2;
    const cy = at.y + h / 2;
    this.drawArrow(g, b.v ? cx : cx + bob, b.v ? cy + bob : cy, b.v ? (dir < 0 ? "up" : "down") : dir < 0 ? "left" : "right");
  }

  private drawArrow(g: Gfx, x: number, y: number, way: "up" | "down" | "left" | "right"): void {
    // Rows of the arrow pointing down, from the tail: [half-width] per row.
    const rows = [1, 1, 4, 3, 2, 1, 0];
    rows.forEach((hw, k) => {
      const yy = k - 3;
      for (let dx = -hw - 1; dx <= hw + 1; dx++) {
        const c: PaletteKey = Math.abs(dx) === hw + 1 ? "0" : "g";
        const [px, py] = way === "down" ? [dx, yy] : way === "up" ? [dx, -yy] : way === "right" ? [yy, dx] : [-yy, dx];
        g.pixel(x + px, y + py, c);
      }
    });
  }

  /** Stone walls and the quay with its paving, painted once (see engine/layer.ts). */
  private wallLayer = new Layer();
  private quayLayer = new Layer();

  /** Stone breakwaters round the basin, with the harbor lights on the pier heads. */
  private drawWalls(g: Gfx): void {
    this.wallLayer.draw(g, `${this.bx},${this.by}`, (lg) => this.paintWalls(lg));
    const { bx, by } = this;
    const top = by - WALL;
    const mouthL = bx + EXIT_COL * CELL;
    const mouthR = mouthL + CELL;
    // Inner edges throw a shadow onto the basin water.
    g.rectA(bx - 1, by, 3, BOARD, "0", 0.3);
    g.rectA(bx + 2, by, 2, BOARD, "0", 0.15);
    // The top wall's shadow stops at the mouth: there is no wall there, and the barge sails out through it.
    g.rectA(bx - 1, by, mouthL - bx + 1, 3, "0", 0.3);
    g.rectA(mouthR, by, bx + BOARD + 1 - mouthR, 3, "0", 0.3);
    g.rectA(bx + 2, by + 3, mouthL - bx - 2, 1, "0", 0.15);
    g.rectA(mouthR, by + 3, bx + BOARD + 1 - mouthR, 1, "0", 0.15);
    // Pier-head lights: red to port, green to starboard, softly glowing.
    const pulse = Math.sin(this.time * 1.3) > -0.3;
    for (const [x, c, glow] of [[mouthL - 5, "i", "k"], [mouthR + 1, "o", "p"]] as const) {
      const y = top - 5;
      if (pulse) g.ellipse(x + 2, y + 2, 5, 4, glow, 0.25);
      g.rect(x, y, 5, 6, "0");
      g.rect(x + 1, y + 1, 3, 3, pulse ? glow : c);
      g.pixel(x + 1, y + 1, "6");
      g.rect(x + 1, y + 4, 3, 1, "t");
    }
  }

  /** Breakwater blocks around the basin. */
  private paintWalls(g: Gfx): void {
    const { bx, by } = this;
    const top = by - WALL;
    const bottom = by + BOARD;
    const mouthL = bx + EXIT_COL * CELL;
    const mouthR = mouthL + CELL;
    let n = 0;
    const block = (x: number, y: number, w: number, h: number) => {
      const hsh = hash2(n++, 13);
      g.rect(x, y, w, h, "0");
      g.rect(x + 1, y + 1, w - 2, h - 2, "8");
      if (hsh % 5 === 0) g.rectA(x + 1, y + 1, w - 2, h - 2, "9", 0.5);
      g.rect(x + 1, y + 1, w - 2, 1, "7");
      g.rect(x + 1, y + 1, 1, h - 2, "7");
      g.rect(x + w - 2, y + 2, 1, h - 3, "9");
      g.rect(x + 2, y + h - 2, w - 3, 1, "9");
      // Rounded corners, a chip, and weed or a barnacle where the spray reaches.
      g.pixel(x + 1, y + 1, "8");
      if (w > 6 && h > 5) {
        if (hsh % 3 === 0) g.pixel(x + 3 + ((hsh >>> 4) % (w - 6)), y + 3, "9");
        if (hsh % 4 === 1) g.rect(x + 2 + ((hsh >>> 6) % (w - 5)), y + h - 3, 2, 1, "o");
        if (hsh % 7 === 2) g.pixel(x + 2 + ((hsh >>> 8) % (w - 4)), y + h - 3, "6");
      }
    };
    // Side walls: stacked blocks, staggered. In landscape only a wall's thickness, open water beyond.
    const outL = this.board.landscape ? bx - SIDE_WALL : 0;
    const outR = this.board.landscape ? bx + BOARD + SIDE_WALL : g.w;
    for (const [x0, x1] of [[outL, bx - 1], [bx + BOARD + 1, outR]] as const) {
      for (let y = top, row = 0; y < bottom; y += 8, row++) {
        const off = row % 2 ? 0 : -6;
        for (let x = x0 + off; x < x1; x += 12) block(Math.max(x0, x), y, Math.min(12, x1 - Math.max(x0, x)), Math.min(8, bottom - y));
      }
    }
    // Top breakwater either side of the mouth.
    for (const [x0, x1] of [[outL, mouthL - 1], [mouthR + 1, outR]] as const) {
      for (let x = x0; x < x1; x += 12) block(x, top, Math.min(12, x1 - x), WALL);
    }
  }

  /** The quay below the basin, and on tall screens the timber yard behind it. */
  private drawQuay(g: Gfx): void {
    const y = this.by + BOARD;
    this.quayLayer.draw(g, `${this.by}`, (lg) => this.paintQuay(lg));
    // In landscape they stand along the basin's edge as upright, wherever the basin is.
    const ox = this.board.landscape ? this.bx - 12 : 0;
    for (const x of [24 + ox, 66 + ox, 112 + ox, 152 + ox]) {
      g.ellipse(x + 3, y + 8, 3, 1, "0", 0.25);
      g.sprite("hb_bollard", x, y + 3);
    }
    const land = y + QUAY + 1;
    const end = this.board.h - (this.board.landscape ? 0 : 36);
    const room = end - land;
    if (room < 18 || this.board.landscape) return;
    // The yard: timber stacked by the quay, crates and barrels, a lamp.
    const prop = (name: string, x: number, base: number, h: number, w: number) => {
      g.ellipse(x + w / 2, base, w / 2 + 1, 2, "0", 0.22);
      g.sprite(name, x, base - h);
    };
    const row1 = land + 14;
    prop("hb_stack", 8, row1, 7, 15);
    g.sprite("hb_stack", 10, row1 - 12);
    prop("hb_crate", 30, row1, 10, 10);
    prop("hb_barrel", g.w - 46, row1, 8, 8);
    prop("hb_stack", g.w - 34, row1, 7, 15);
    g.sprite("hb_stack", g.w - 32, row1 - 12);
    if (room > 30) prop("hb_lamp", 88, row1 + 2, 12, 5);
    if (room > 90) {
      const row3 = land + Math.min(room - 6, 80);
      prop("hb_barrel", 18, row3, 8, 8);
      prop("hb_crate", 100, row3, 10, 10);
      prop("hb_stack", 128, row3, 7, 15);
      g.sprite("hb_stack", 130, row3 - 12);
      prop("hb_lamp", 160, row3 + 2, 12, 5);
    }
    if (room > 50) {
      const row2 = land + Math.min(room - 6, 44);
      prop("hb_crate", 52, row2, 10, 10);
      g.sprite("hb_crate", 54, row2 - 19);
      prop("hb_crate", 63, row2, 10, 10);
      prop("hb_barrel", 120, row2, 8, 8);
      prop("hb_barrel", 129, row2 - 3, 8, 8);
      prop("hb_stack", 146, row2, 7, 15);
    }
  }

  /** Quay boards, then sandy paving with the odd flagstone down to the bottom bar (bollards and props go on top). */
  private paintQuay(g: Gfx): void {
    const y = this.by + BOARD;
    g.rect(0, y, g.w, 1, "0");
    g.rect(0, y + 1, g.w, QUAY - 1, "d");
    for (let x = 4, k = 0; x < g.w; x += 9, k++) {
      // Boards of slightly different tones, a seam lit on its left, nails at both ends.
      if (hash2(k, 5) % 3 === 0) g.rect(x + 1, y + 2, 8, QUAY - 3, "e");
      g.rect(x, y + 1, 1, QUAY - 1, "c");
      g.rect(x + 1, y + 1, 1, QUAY - 1, "e");
      g.pixel(x + 4, y + 3, "b");
      g.pixel(x + 4, y + QUAY - 3, "b");
    }
    g.rect(0, y + 1, g.w, 1, "e");
    g.rect(0, y + QUAY - 1, g.w, 1, "c");
    g.rect(0, y + QUAY, g.w, 1, "b");
    g.rectA(0, y + QUAY + 1, g.w, 2, "0", 0.2);
    // Sandy paving down to the bottom bar, with the odd flagstone.
    const land = y + QUAY + 1;
    const end = this.board.h - (this.board.landscape ? 0 : 36);
    g.rect(0, land, g.w, Math.max(0, end - land), "e");
    for (let yy = land + 3, row = 0; yy < end - 3; yy += 7, row++) {
      for (let x = ((row * 13) % 17) - 6; x < g.w; x += 17 + (row % 3) * 4) {
        g.rect(x, yy, 9, 4, "d");
        g.rect(x, yy, 9, 1, "f");
        g.rect(x, yy + 3, 9, 1, "c");
      }
    }
    // Fishing gear about the yard where there is room: rope, lobster pots,
    // a net drying on its rack and a basket of fish.
    const room = end - land;
    if (room >= 18 && !this.board.landscape) {
      ropeCoil(g, 52, land + 14);
      lobsterPots(g, 100, land + 14);
    }
    if (room > 50 && !this.board.landscape) {
      netRack(g, 10, land + Math.min(room - 6, 44));
      fishBasket(g, 86, land + Math.min(room - 6, 44));
    }
    if (room > 90 && !this.board.landscape) {
      lobsterPots(g, 40, land + Math.min(room - 6, 80));
      ropeCoil(g, 76, land + Math.min(room - 6, 80));
    }
    // Sun on the paving: shade under the quay's edge and in the corners.
    if (room > 0) {
      lightMap(g, 0, land, g.w, room, YARD_LIGHT, (x, yy) =>
        2.6 - 1.4 * Math.max(0, 1 - (yy - land) / 10) - 1.2 * Math.max(0, 1 - Math.min(x, g.w - x) / 30) + 0.6 * falloff(x, yy, g.w * 0.4, land + room * 0.4, room, 0.7));
    }
    // A low wall of dark timbers along the foot, for the status line and the buttons.
    if (this.board.landscape) return;
    const foot = Math.max(land, end);
    g.rectA(0, foot - 3, g.w, 3, "0", 0.25);
    g.rect(0, foot, g.w, g.h - foot, "a");
    g.rect(0, foot, g.w, 1, "0");
    g.rect(0, foot + 1, g.w, 1, "c");
    g.rect(0, foot + 2, g.w, 1, "b");
    for (let yy = foot + 9; yy < g.h; yy += 7) g.rect(0, yy, g.w, 1, "0");
    for (let row = 0, yy = foot + 3; yy < g.h; row++, yy += 7) {
      // The top timber stays whole behind the status line.
      if (row === 0) continue;
      for (let x = (row * 17) % 37; x < g.w; x += 37) g.rect(x, yy, 1, 6, "0");
      for (let x = (row * 13) % 23 + 5; x < g.w; x += 23) g.rect(x, yy + 3, 3, 1, "b");
    }
  }

  private drawTopBar(g: Gfx): void {
    this.rewards.drawTopBar(g, msg("Harbor"), "g");
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const { x, w } = this.frame.card;
    const h = this.frame.landscape ? this.frame.card.h : 36;
    let y = this.frame.card.y;
    let c = this.s.charter;
    let thanks = false;
    if (p && p.t < SAIL + THANKS + FADE_OUT) {
      c = p.charter;
      if (p.t >= SAIL) {
        thanks = true;
        const k = p.t - SAIL;
        // A small happy hop, then up and away.
        y -= cardHop(k) + cardAway(k - THANKS, FADE_OUT);
      }
    } else {
      y -= cardDrop(this.cardT);
    }
    cardPanel(g, x, y, w, h, thanks);
    if (thanks) {
      cardThanks(g, x, y + 6, c.skipper, p?.best ? t("Finest seamanship!") : t("Fair winds, thank you!"), w, h);
      cardHeart(g, x + w - 14, y + 13, this.time);
      return;
    }
    // The skipper's request on the left, the payment on the right.
    g.sprite("hb_anchor", x + 3, signY(y, h, 10));
    cardAsk(g, x, y, w, c.skipper, t("My barge must reach {ship}", { ship: t(c.ship) }), h, 40);
    cardPay(g, x + w, y, h, c.reward, (n, k) => (n === 1 ? 14 : n === 2 ? 8 + k * 12 : 4 + k * 10), undefined, w);
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - 32;
    const p = this.party;
    const c = this.s.charter;
    const moves = this.s.moves.length;
    const F = this.frame;
    if (p) {
      const text = p.t < SAIL ? "" : p.best ? t("Best route! +{n} bonus", { n: p.charter.bonus }) : t("Safe passage!");
      drawInfo(g, F, text, y);
      return;
    }
    if (moves === 0 && this.s.solved < 2) {
      drawInfo(g, F, t("Drag boats to free the gold barge"), y);
      return;
    }
    if (moves < 2 && c.raft && !raftLanded(c, this.s.pos)) {
      drawInfo(g, F, t("A log raft! Float it to the slipway"), y);
      return;
    }
    // Moves on the left, the soft goal on the right.
    // The bonus fades once it is out of reach, but there is never a penalty.
    const over = moves > c.optimal;
    const left = t("Moves {n}", { n: moves });
    const right = t("Best {n}  +{bonus}", { n: c.optimal, bonus: c.bonus });
    if (F.side) {
      // Landscape: the moves over the goal, in the side column.
      const s = F.side;
      const cx = s.x + Math.floor(s.w / 2);
      const top = F.card.y + F.card.h + 4;
      const mid = Math.round((top + sideTop(F)) / 2);
      g.text(left, cx, mid - 11, "f", { align: "center", shadow: "0" });
      const rx = cx - Math.round((textWidth(right) + 10) / 2);
      g.text(right, rx, mid, over ? "8" : "g", { shadow: "0" });
      g.sprite(RESOURCES.timber.icon, rx + textWidth(right) + 2, mid - 1, { alpha: over ? 0.5 : 1 });
      return;
    }
    const total = textWidth(`${left}   ${right}`) + 9;
    const x0 = Math.round((g.w - total) / 2);
    g.text(left, x0, y, "f", { shadow: "0" });
    const rx = x0 + (left.length + 3) * 4;
    g.text(right, rx, y, over ? "8" : "g", { shadow: "0" });
    g.sprite(RESOURCES.timber.icon, rx + textWidth(right) + 2, y - 1, { alpha: over ? 0.5 : 1 });
  }
}

/** Sun on the quay's paving: shade along its edges, warm in the open. */
const YARD_LIGHT: readonly Wash[] = [["0", 0.24], ["0", 0.12], ["0", 0], ["f", 0.14]];

/** The far shore's sky, from overhead down to the haze on the hills. */
const SHORE_SKY = ramp(["4", "5", "6"], 5);
/** How far above the shoreline the far shore's land reaches, at most (hills, trees, lighthouse). */
const SHORE_RISE = 48;

/**
 * The sky over the far shore, from y = 18 down to the shoreline `y`: bands
 * deepening upwards and a haze over the hills. Drawn shifted by (dx, dy).
 */
function paintShoreSky(g: Gfx, dx: number, dy: number, w: number, y: number): void {
  // Palest low over the hills, where the sun is.
  toneMap(g, dx, 18 + dy, w, y - 18, SHORE_SKY, (px, py) => {
    const t = (py - dy - 18) / Math.max(1, y - 18);
    return t * 7 + 2.5 * falloff(px - dx, py - dy, w * 0.62, y - 8, 70);
  }, 0.8);
}

/**
 * The far shore's land along the shoreline `y`: a far range hazed blue, the
 * green back row, the front row lit on its crest with hedgerows and a few
 * trees, the beach, the lighthouse (its lamp is drawn live) and a cottage.
 * Drawn shifted by (dx, dy).
 */
function paintShoreLand(g: Gfx, dx: number, dy: number, w: number, y0: number): void {
  const y = y0 + dy;
  const tall = Math.min(1.8, Math.max(1, (y0 - 18) / 120));
  for (let x = 0; x < w; x++) {
    const far = Math.round((14 + Math.sin(x * 0.03 + 2) * 6 + Math.sin(x * 0.09) * 2) * tall);
    const back = Math.round((9 + Math.sin(x * 0.045 + 1) * 5 + Math.sin(x * 0.13) * 2) * tall);
    const front = Math.round((5 + Math.sin(x * 0.07 + 3) * 3) * tall);
    const px = x + dx;
    g.fill(px, y - far, 1, far, tone("4", "5", 0.35));
    g.pixel(px, y - far, "5");
    // Each row of hills paler with distance, sunlit along its crest and rolling into shade below.
    g.fill(px, y - back, 1, back, tone("n", "4", 0.2));
    g.fill(px, y - back, 1, 2, tone("o", "5", 0.2));
    g.fill(px, y - back + 2, 1, 2, tone("n", "o", 0.5));
    g.rect(px, y - front, 1, front, "o");
    g.pixel(px, y - front, "p");
    g.fill(px, y - front + 1, 1, 2, tone("o", "p", 0.4));
    if (Math.sin(x * 0.11 + 1) > 0.2) g.fill(px, y - Math.max(1, front - 4), 1, Math.max(1, front - 4), tone("o", "n", 0.3));
    // Hedgerows dividing the fields on the back hills.
    if (x % 37 === 11) g.rect(px, y - back + 2, 1, back - front - 2, "n");
  }
  for (const tx of [44, 70, 118]) {
    const front = Math.round((5 + Math.sin(tx * 0.07 + 3) * 3) * tall);
    g.rect(tx + dx, y - front - 3, 1, 3, "b");
    leafBall(g, tx + dx, y - front - 6, 3, 3, tx);
  }
  g.rect(dx, y, w, 2, "e");
  g.rect(dx, y + 2, w, 1, "6");
  // The lighthouse: striped, lit down its left side and turning into shade on its right.
  const lx = 150 + dx;
  g.rect(lx, y - 16, 5, 14, "0");
  g.rect(lx + 1, y - 15, 2, 12, "6");
  g.rect(lx + 3, y - 15, 1, 12, "7");
  for (const sy of [y - 11, y - 6]) {
    g.rect(lx + 1, sy, 2, 2, "i");
    g.pixel(lx + 1, sy, "k");
    g.rect(lx + 3, sy, 1, 2, "j");
  }
  g.rect(lx - 1, y - 18, 7, 3, "0");
  g.rect(lx, y - 17, 3, 1, "8");
  // A cottage on the shore, a little town house: a gable lit on its left slope,
  // white walls with their side running back in shade, a door and a window.
  const cx = 28 + dx;
  g.rect(cx + 8, y - 7, 3, 7, "0");
  g.rect(cx + 8, y - 6, 2, 6, "7");
  g.rect(cx + 8, y - 6, 2, 1, "8");
  g.rect(cx, y - 6, 8, 6, "0");
  g.rect(cx + 1, y - 5, 6, 5, "6");
  g.rect(cx + 5, y - 5, 2, 5, "7");
  g.rect(cx + 1, y - 5, 6, 1, "7");
  for (let r = 0; r < 4; r++) {
    const x0 = cx + 3 - r;
    const rw = 2 + r * 2;
    g.rect(x0, y - 10 + r, rw, 1, r === 0 ? "0" : "i");
    g.pixel(x0, y - 10 + r, "0");
    g.pixel(x0 + rw - 1, y - 10 + r, "0");
    if (r > 0) g.pixel(x0 + 1, y - 10 + r, "k");
    // The roof's far slope, running back over the side wall.
    g.rect(x0 + rw, y - 10 + r, 3, 1, r === 3 ? "0" : "j");
  }
  g.rect(cx - 1, y - 7, 13, 1, "0");
  g.pixel(cx + 2, y - 4, "4");
  g.rect(cx + 5, y - 3, 1, 3, "b");
}
