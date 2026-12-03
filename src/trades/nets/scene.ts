// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Net Mender screen: the fisher's request card on top, the torn net on its
 * mending frame in the middle, undo / restart / hint below.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. While a line is being dragged it is shown laid down
 * over the saved twine (cut lines included) and only committed on release.
 * A hinted line is drawn out over a moment, and when a net is mended the
 * finished one is kept as a snapshot until it has slid away. Resource
 * counters lag behind until the reward icons arrive.
 */
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import { MAX_H, type Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, clamp01, easeInOut, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, sway, wobble } from "../../engine/fx";
import { bake, type Baked } from "../../engine/bake";
import type { Gfx } from "../../engine/gfx";
import { PALETTE, type PaletteKey } from "../../engine/palette";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Layer } from "../../engine/layer";
import { Button, ButtonGroup } from "../../engine/ui";
import {
  applyStroke, beginStroke, commitStroke, covered, extendStroke, finishNet, isJoined, isSolved, newNets, parseNets,
  restart, undo, useHint, type Net, type NetsState, type Path, type Stroke,
} from "./logic";
import { LOOKS, floatSprite } from "./sprites";
import { tradeStage } from "../stage";
import * as topBar from "../topbar";

const TOP_RESOURCES: ResourceId[] = ["fish"];
/** Mending frame thickness around the net. */
const FRAME = 5;
const MAX_CELL = 30;
/** Cells at least this big get big floats and thick twine. */
const BIG_CELL = 26;
const BOARD_TOP = 60;

export interface Geo {
  n: number;
  cell: number;
  /** Top-left of cell 0. */
  x: number;
  y: number;
}

// ---- animation records ----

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

/** A mended net on its way out. `t` counts from the moment of mending. */
interface Celebration {
  t: number;
  net: Net;
  paths: Path[];
  reward: Bundle;
  burst: boolean;
}

/** A hinted line being drawn out. */
interface HintAnim {
  pair: number;
  t: number;
}

const SHINE = 0.6;
const THANKS = 1.5;
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const HINT_TIME = 0.45;

/** Cheap stable hash for per-edge decoration, so tears stay put between frames. */
function hash(a: number, b: number): number {
  let h = Math.imul(a * 374761393 + b * 668265263, 1274126177);
  h ^= h >>> 13;
  h = Math.imul(h, 1103515245);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function loadNets(game: Game): NetsState {
  const stage = tradeStage(game, "nets");
  const s = parseNets(game.state.trades.nets, stage) ?? newNets(freshSeed(), stage);
  s.stage = stage;
  game.state.trades.nets = s;
  return s;
}

export class NetsScene implements Scene {
  private s: NetsState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();
  private stroke: Stroke | null = null;
  /** Pairs joined in what is shown, to notice new joins while dragging. */
  private joined = new Set<number>();

  // ---- visual-only state ----
  private fx = new Particles();
  /** Fish in the cove, crabs on the boardwalk, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private downAt: Point | null = null;
  private pops = new Map<number, number>();
  private floaters: Floater[] = [];
  private flyers: Flyer[] = [];
  private pending = new Map<ResourceId, number>();
  private bumps = new Map<ResourceId, number>();
  private party: Celebration | null = null;
  private hintAnim: HintAnim | null = null;
  private enterT = 10;
  private cardT = 10;
  private shake = 0;
  private gapToast = false;
  /** A per-net number that shuffles where the tears are. */
  private tearSeed = 0;
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.s = loadNets(game);
    // A net saved in its mended state is handed in right away.
    if (isSolved(this.s.net, this.s.paths)) {
      const r = finishNet(this.s);
      if (r) this.game.grant(r);
      this.persist();
    }
    this.tearSeed = this.s.mended;
    this.syncJoined();
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.enterT = 0;
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    this.ui.clear();
    topBar.addButtons(this.ui, this.game);
    const by = h - 19;
    const bw = 52;
    const gap = Math.floor((w - 3 * bw) / 4);
    this.ui.add(new Button(gap, by, bw, 14, "UNDO", () => this.doUndo(), { icon: (g, x, y) => this.arrowIcon(g, x, y) }));
    this.ui.add(new Button(gap * 2 + bw, by, bw, 14, "RESTART", () => this.doRestart()));
    this.ui.add(new Button(gap * 3 + bw * 2, by, bw, 14, "HINT", () => this.doHint(), { style: "primary" }));
  }

  private arrowIcon(g: Gfx, x: number, y: number): void {
    g.rect(x + 1, y + 2, 1, 3, "a");
    g.rect(x + 2, y + 1, 1, 5, "a");
    g.rect(x + 3, y + 3, 3, 1, "a");
    g.rect(x + 5, y + 4, 1, 2, "a");
  }

  private persist(): void {
    this.game.state.trades.nets = this.s;
    this.game.save();
  }

  // ---- geometry ----

  /** The net being shown: the mended one while it is still celebrating, otherwise the live one. */
  private viewNet(): Net {
    return this.showingParty() ? this.party!.net : this.s.net;
  }

  private showingParty(): boolean {
    const p = this.party;
    return !!p && p.t < SHINE + THANKS + SLIDE_OUT;
  }

  /** Twine as shown: the snapshot while celebrating, the line being dragged laid over the rest, a hint drawing out. */
  private viewPaths(): Path[] {
    if (this.showingParty()) return this.party!.paths;
    const paths = this.stroke ? applyStroke(this.s.paths, this.stroke) : this.s.paths;
    const h = this.hintAnim;
    if (!h) return paths;
    const out = [...paths];
    const p = out[h.pair] ?? [];
    out[h.pair] = p.slice(0, Math.max(1, Math.ceil(p.length * easeOutQuad(clamp01(h.t / HINT_TIME)))));
    return out;
  }

  geo(n = this.viewNet().size): Geo {
    const { w, h } = this.game.display;
    const bottom = h - 38;
    const room = bottom - BOARD_TOP - 2 * FRAME - 4;
    const cell = Math.min(MAX_CELL, Math.floor((w - 2 * FRAME - 8) / n), Math.floor(room / n));
    const size = cell * n;
    // A little above centre on tall screens: the sea above and the props below then share the room.
    return { n, cell, x: Math.floor((w - size) / 2), y: BOARD_TOP + FRAME + 2 + Math.floor((room - size) * 0.42) };
  }

  /** Centre of a cell in pixels. */
  centre(c: number, geo = this.geo()): Point {
    const half = Math.floor(geo.cell / 2);
    return { x: geo.x + (c % geo.n) * geo.cell + half, y: geo.y + Math.floor(c / geo.n) * geo.cell + half };
  }

  /** The cell under `p`, or (when `clamp` is set) the nearest one. Null off the net. */
  private cellAt(p: Point, clamp = false): number | null {
    const geo = this.geo();
    let cx = Math.floor((p.x - geo.x) / geo.cell);
    let cy = Math.floor((p.y - geo.y) / geo.cell);
    if (clamp) {
      cx = Math.max(0, Math.min(geo.n - 1, cx));
      cy = Math.max(0, Math.min(geo.n - 1, cy));
    } else if (cx < 0 || cy < 0 || cx >= geo.n || cy >= geo.n) {
      return null;
    }
    return cy * geo.n + cx;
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

  private busy(): boolean {
    return this.party !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
    if (this.busy()) return;
    const c = this.cellAt(p);
    if (c === null) return;
    this.finishHint();
    this.stroke = beginStroke(this.s.net, this.s.paths, c);
    if (this.stroke) {
      this.pops.set(this.stroke.pair, 0.15);
      audio.sfx("pick");
    }
    this.syncJoined(true);
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    const st = this.stroke;
    if (!st) return;
    const target = this.cellAt(p, true)!;
    const n = this.s.net.size;
    const len = st.path.length;
    // A quick finger skips cells: walk the head there one step at a time.
    for (let guard = 0; guard < n * 2; guard++) {
      const head = st.path[st.path.length - 1]!;
      if (head === target) break;
      const dx = (target % n) - (head % n);
      const dy = Math.floor(target / n) - Math.floor(head / n);
      const stepX = head + Math.sign(dx);
      const stepY = head + Math.sign(dy) * n;
      const first = Math.abs(dx) >= Math.abs(dy) ? stepX : stepY;
      const second = first === stepX ? stepY : stepX;
      if (!((first !== head && extendStroke(this.s.net, st, first)) || (second !== head && extendStroke(this.s.net, st, second)))) break;
    }
    // A soft tick as the twine grows, climbing with its length.
    if (st.path.length > len) audio.sfx("tick", Math.min(6, Math.floor(st.path.length / 2)));
    this.syncJoined(true);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const st = this.stroke;
    this.stroke = null;
    if (!st && isTap(this.downAt, p)) return this.tapBackdrop(p);
    if (!st || this.busy()) return;
    if (!commitStroke(this.s, st)) return;
    this.syncJoined(true);
    // Joining already chimed; an unfinished line is just set down.
    if (!this.joined.has(st.pair)) audio.sfx("drop");
    if (isSolved(this.s.net, this.s.paths)) this.solved();
    else this.checkGaps();
    this.persist();
  }

  /** The cove above the net or the bare boardwalk around it. */
  private tapBackdrop(p: Point): void {
    const geo = this.geo();
    const size = geo.n * geo.cell;
    const m = FRAME + 3;
    if (p.y < 62 || p.y > this.game.display.h - 22) return;
    if (p.x >= geo.x - m && p.x < geo.x + size + m && p.y >= geo.y - m && p.y < geo.y + size + m) return;
    const edge = geo.y - FRAME - 14;
    if (edge >= 76 && p.y < edge - 2) return this.critters.play("fish", p.x, p.y);
    if (edge >= 76 && p.y < edge + 8) return;
    this.critters.play("crab", p.x, p.y);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.stroke = null;
    this.syncJoined();
  }

  /** Track which pairs are joined in what is shown; new joins pop (when `pop` is set). */
  private syncJoined(pop = false): void {
    const net = this.s.net;
    const paths = this.viewPaths();
    const now = new Set<number>();
    net.ends.forEach((_, i) => (isJoined(net, paths, i) ? now.add(i) : 0));
    if (pop) for (const i of now) if (!this.joined.has(i)) this.joinFx(i);
    this.joined = now;
  }

  /** Every pair joined, but holes left: say so once per net. */
  private checkGaps(): void {
    const net = this.s.net;
    if (this.gapToast || !net.ends.every((_, i) => isJoined(net, this.s.paths, i))) return;
    this.gapToast = true;
    this.game.toasts.show("EVERY HOLE NEEDS TWINE");
    audio.sfx("invalid");
  }

  private solved(): void {
    const net = this.s.net;
    const paths = this.s.paths.map((p) => [...p]);
    const reward = finishNet(this.s)!;
    this.party = { t: 0, net, paths, reward, burst: false };
    // Pay now; the counters wait for the icons.
    this.reward(reward, this.game.display.w - 30, 40, SHINE + 0.35);
  }

  private doUndo(): void {
    if (this.busy()) return;
    this.finishHint();
    if (!undo(this.s)) {
      this.game.toasts.show("NOTHING TO UNDO");
      audio.sfx("invalid");
      return;
    }
    audio.sfx("undo");
    this.syncJoined();
    this.persist();
  }

  private doRestart(): void {
    if (this.busy()) return;
    this.finishHint();
    const before = this.s.paths;
    if (!restart(this.s)) return;
    audio.sfx("slide");
    // The twine springs off in little bits.
    const geo = this.geo();
    before.forEach((p, i) => p.forEach((c, k) => {
      if (k % 2) return;
      const at = this.centre(c, geo);
      const l = LOOKS[i]!;
      this.fx.add({ x: at.x, y: at.y, vx: rand(-20, 20), vy: rand(-40, -15), g: 120, life: rand(0.3, 0.5), color: pickOne([l.hi, l.base]) });
    }));
    this.syncJoined();
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    this.finishHint();
    const p = useHint(this.s);
    if (p < 0) return;
    audio.sfx("ping", 2);
    this.hintAnim = { pair: p, t: 0 };
    this.persist();
  }

  /** Skip the rest of a hint's drawing-out (when the player is quicker). */
  private finishHint(): void {
    if (!this.hintAnim) return;
    this.hintAnim = null;
    this.syncJoined(true);
  }

  // ---- effects ----

  private joinFx(pair: number): void {
    const net = this.s.net;
    const l = LOOKS[pair]!;
    const geo = this.geo();
    for (const c of net.ends[pair]!) {
      const at = this.centre(c, geo);
      this.fx.burst(at.x, at.y, 8, 34, { life: 0.4, twinkle: true, drag: 0.05 }, ["6", l.hi, l.base]);
    }
    this.pops.set(pair, 0);
    audio.sfx("match", Math.min(6, this.joined.size));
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

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.game.display.w;
    const geo = this.geo(p.net.size);
    p.net.ends.forEach((e, i) => {
      const l = LOOKS[i]!;
      for (const c of e) {
        const at = this.centre(c, geo);
        this.fx.burst(at.x, at.y, 6, 45, { g: 40, life: 0.6, drag: 0.1 }, ["6", l.hi, l.base]);
      }
    });
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(20, w - 20), y: 30 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
    }
    this.shake = 0.06;
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.enterT += dt;
    this.cardT += dt;
    this.shake = Math.max(0, this.shake - dt);
    for (const [k, v] of this.pops) (v + dt > 0.6 ? this.pops.delete(k) : this.pops.set(k, v + dt));
    for (const [k, v] of this.bumps) (v - dt <= 0 ? this.bumps.delete(k) : this.bumps.set(k, v - dt));
    const h = this.hintAnim;
    if (h) {
      h.t += dt;
      if (h.t >= HINT_TIME) this.finishHint();
    }

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t >= SHINE) {
        p.burst = true;
        this.celebrate(p);
      }
      const out = SHINE + THANKS + SLIDE_OUT;
      if (before < out && p.t >= out) {
        // The next net slides in.
        this.enterT = 0;
        this.cardT = 0;
        this.gapToast = false;
        this.tearSeed = this.s.mended;
        this.syncJoined();
      }
      if (p.t >= out + SLIDE_IN) this.party = null;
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
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    const sh = this.shake > 0 ? Math.round(rand(-1, 1) * this.shake * 8) : 0;
    if (sh) {
      g.ctx.save();
      g.ctx.translate(sh, 0);
    }
    this.drawBackdrop(g);
    this.drawCard(g);
    this.drawBoard(g);
    this.critters.draw(g);
    this.fx.draw(g);
    for (const f of this.flyers) this.drawFlyer(g, f);
    if (sh) g.ctx.restore();
    this.drawTopBar(g);
    this.drawInfo(g);
    for (const f of this.floaters) {
      if (f.t < 0) continue;
      const k = easeOutQuad(clamp01(f.t / 1.2));
      const y = Math.round(f.y - k * 14);
      if (f.t > 0.9 && Math.floor(f.t * 20) % 2 === 0) continue;
      if (f.icon) g.sprite(f.icon, f.x - 9, y - 1);
      g.text(f.text, f.x, y, f.color, { shadow: "0" });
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

  /** Boardwalk planks running across, with staggered joints and nail heads. */
  /** Planks, painted once (see engine/layer.ts). */
  private backLayer = new Layer();

  private drawBackdrop(g: Gfx): void {
    this.backLayer.draw(g, "", (lg) => this.paintPlanks(lg));
    this.drawProps(g);
  }

  private paintPlanks(g: Gfx): void {
    g.clear("c");
    const PL = 9;
    for (let y = 18, row = 0; y < g.h; y += PL, row++) {
      g.rect(0, y, g.w, 1, "d");
      g.rect(0, y + PL - 1, g.w, 1, "a");
      g.rect(0, y + PL - 2, g.w, 1, "b");
      // Grain: a few darker streaks that differ per plank.
      for (let k = 0; k < 4; k++) {
        const gx = Math.floor(hash(row, k) * g.w);
        g.rect(gx, y + 2 + (k % 3) * 2, 6 + Math.floor(hash(k, row) * 14), 1, "b");
      }
      const off = Math.floor(hash(row, 99) * 50);
      for (let jx = off - 50; jx < g.w; jx += 62) {
        g.rect(jx, y + 1, 1, PL - 2, "a");
        g.pixel(jx + 1, y + 1, "e");
        g.pixel(jx - 3, y + 3, "9");
        g.pixel(jx + 3, y + 3, "9");
      }
    }
  }

  /** Rope, a basket of the day's catch and mooring posts, where tall screens leave room around the net. */
  private drawProps(g: Gfx): void {
    const geo = this.geo(this.viewNet().size);
    const bottom = geo.y + geo.n * geo.cell + FRAME + 2;
    const free = g.h - 40 - bottom;
    if (free >= 16) {
      const y = bottom + Math.min(Math.floor((free - 11) / 2) + 2, Math.floor(free * 0.25));
      g.ellipse(22, y + 10, 9, 2, "0", 0.25);
      g.sprite("nt_rope", 14, y);
      g.ellipse(g.w - 22, y + 10, 9, 2, "0", 0.25);
      g.sprite("nt_basket", g.w - 31, y);
      // A gull keeps an eye on the basket, hopping round now and then.
      if (free >= 48) {
        const gy = y + 6;
        const hop = Math.sin(this.time * 0.9) > 0.97 ? 1 : 0;
        const face = Math.sin(this.time * 0.23 + 1) > 0;
        g.ellipse(g.w - 54, gy + 10, 5, 1, "0", 0.25);
        g.sprite("nt_gull", g.w - 60, gy - hop, { flipX: face });
      }
    }
    // Where the net leaves room above it, the boardwalk ends and the cove opens up.
    const edge = geo.y - FRAME - 14;
    if (edge >= 76) this.drawSea(g, edge);
  }

  /** Sea from under the card down to the boardwalk's edge at `edge`, with a dinghy tied to a bollard. */
  private drawSea(g: Gfx, edge: number): void {
    g.rect(0, 18, g.w, edge - 18, "3");
    // Swell: rows of short wave dashes drifting with the wind, foam on the crests now and then.
    for (let y = 60, row = 0; y < edge - 4; y += 7, row++) {
      for (let k = 0; k < 5; k++) {
        const ph = hash(row, k) * 200;
        const x = Math.round((ph + this.time * (1.8 + (row % 3) * 0.6)) % (g.w + 20)) - 10 + sway(this.time, ph, 1);
        g.rect(x, y, 5 + (k % 3), 1, "4");
        if (Math.sin(this.time * 0.9 + ph) > 0.8) g.rect(x + 1, y - 1, 3, 1, "5");
      }
    }
    g.rect(0, 18, g.w, 2, "2");
    // The dinghy rides the swell; its line runs to a bollard on the edge.
    const bx = 112;
    const bob = Math.round(Math.sin(this.time * 0.8));
    const by = edge - 16 + bob;
    g.ellipse(bx + 12, by + 8, 14, 2, "2", 0.6);
    g.sprite("nt_boat", bx, by);
    const post = { x: 40, y: edge - 6 };
    // Rope sags between the bow and the bollard.
    for (let k = 0; k <= 20; k++) {
      const t = k / 20;
      const x = Math.round(lerp(bx + 1, post.x + 4, t));
      const y = Math.round(lerp(by + 3, post.y + 1, t) + Math.sin(t * Math.PI) * 3);
      g.pixel(x, y, "e");
      g.pixel(x, y + 1, "b");
    }
    // The boardwalk's edge beam.
    g.rect(0, edge, g.w, 1, "0");
    g.rect(0, edge + 1, g.w, 1, "e");
    g.rect(0, edge + 2, g.w, 3, "d");
    g.rect(0, edge + 5, g.w, 1, "b");
    g.rect(0, edge + 6, g.w, 1, "0");
    for (let x = 8; x < g.w; x += 34) {
      g.pixel(x, edge + 3, "9");
    }
    g.ellipse(post.x + 4, post.y + 8, 5, 1, "0", 0.3);
    g.sprite("nt_bollard", post.x, post.y);
  }

  private drawTopBar(g: Gfx): void {
    topBar.draw(g, "NET MENDER", "5", this.counters());
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const x = 4;
    const w = g.w - 8;
    const h = 32;
    let y = 22;
    let net = this.s.net;
    let thanks = false;
    if (p && this.showingParty()) {
      net = p.net;
      if (p.t >= SHINE) {
        thanks = true;
        const k = p.t - SHINE;
        // A small happy hop, then up and away.
        y -= k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
        if (k > THANKS) y -= Math.round(easeInQuad(clamp01((k - THANKS) / SLIDE_OUT)) * 70);
      }
    } else if (this.cardT < 0.5) {
      y -= Math.round((1 - easeOutBack(clamp01(this.cardT / 0.5))) * 60);
    }
    g.rectA(x + 2, y + h + 1, w - 4, 2, "0", 0.35);
    g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
    if (thanks) {
      g.text(`${net.fisher}:`, x + 8, y + 7, "n");
      g.text("GOOD AS NEW, THANK YOU!", x + 8, y + 16, "n");
      g.sprite("ui_heart", x + w - 12, y + 13 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    // The fisher's request on the left, the payment on the right.
    g.sprite("nt_sign", x + 3, y + 8);
    const tx = x + 22;
    g.text(net.fisher, tx, y + 5, "a");
    const lines = wrapText(`needs ${net.job} mended`, w - 22 - 34);
    lines.slice(0, 2).forEach((l, k) => g.text(l, tx, y + 13 + k * 7, "c"));
    g.rect(x + w - 34, y + 4, 1, h - 8, "e");
    const items = entries(net.reward);
    items.forEach(([id, n], k) => {
      const ry = y + (items.length === 1 ? 12 : 6 + k * 11);
      g.sprite(RESOURCES[id].icon, x + w - 28, ry);
      g.text(String(n), x + w - 18, ry + 1, "a");
    });
  }

  /** Horizontal slide of the board: out to the left after mending, in from the right for a new net. */
  private boardOffset(): number {
    const p = this.party;
    if (p && p.t >= SHINE + THANKS) {
      if (p.t < SHINE + THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - SHINE - THANKS) / SLIDE_OUT)) * 200);
    }
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * 200);
    return 0;
  }

  private drawBoard(g: Gfx): void {
    const net = this.viewNet();
    const base = this.geo(net.size);
    const geo: Geo = { ...base, x: base.x + this.boardOffset() };
    const paths = this.viewPaths();
    const size = geo.n * geo.cell;
    const owner = new Int8Array(geo.n * geo.n).fill(-1);
    paths.forEach((p, i) => p.forEach((c) => (owner[c] = i)));

    this.drawFrame(g, geo.x - FRAME, geo.y - FRAME, size + 2 * FRAME);
    // Sea under the net, with slow glints in the holes.
    g.rect(geo.x, geo.y, size, size, "2");
    for (let c = 0; c < geo.n * geo.n; c++) {
      const cx = geo.x + (c % geo.n) * geo.cell;
      const cy = geo.y + Math.floor(c / geo.n) * geo.cell;
      const o = owner[c]!;
      if (o >= 0) {
        g.rectA(cx, cy, geo.cell, geo.cell, LOOKS[o]!.base, 0.28);
        continue;
      }
      const ph = hash(c, 7) * 10;
      const k = (this.time * 0.3 + ph) % 4;
      if (k < 2.5) {
        const gx = cx + 3 + Math.floor(hash(c, 3) * (geo.cell - 9)) + Math.round(Math.sin(this.time * 0.6 + ph) * 1.5);
        const gy = cy + 4 + Math.floor(hash(c, 5) * (geo.cell - 8));
        g.rect(gx, gy, k < 1.2 ? 3 : 2, 1, "3");
      }
    }
    this.drawCords(g, geo, owner);
    this.drawTwine(g, geo, paths);
    this.drawFloats(g, geo, net);
    this.drawHead(g, geo);
  }

  private drawFrame(g: Gfx, x: number, y: number, s: number): void {
    g.rectA(x + 2, y + s, s - 2, 3, "0", 0.3);
    g.rect(x, y, s, s, "0");
    g.rect(x + 1, y + 1, s - 2, s - 2, "d");
    g.rect(x + 1, y + 1, s - 2, 1, "e");
    g.rect(x + 1, y + 1, 1, s - 2, "e");
    g.rect(x + 1, y + s - 2, s - 2, 1, "c");
    g.rect(x + s - 2, y + 1, 1, s - 2, "c");
    g.rect(x + FRAME - 1, y + FRAME - 1, s - 2 * FRAME + 2, s - 2 * FRAME + 2, "0");
    // Brass corner pins.
    for (const [px, py] of [[x + 1, y + 1], [x + s - 4, y + 1], [x + 1, y + s - 4], [x + s - 4, y + s - 4]] as const) {
      g.rect(px, py, 3, 3, "h");
      g.pixel(px, py, "f");
      g.pixel(px + 1, py + 1, "g");
    }
  }

  /**
   * Net cords on the cell borders, knotted where they cross. A border is
   * torn (with frayed ends that flick in the wind) unless twine fills both
   * cells beside it, so the net visibly mends as lines are laid.
   */
  private drawCords(g: Gfx, geo: Geo, owner: Int8Array): void {
    const n = geo.n;
    const L = geo.cell;
    const filled = (cx: number, cy: number) => cx < 0 || cy < 0 || cx >= n || cy >= n || owner[cy * n + cx]! >= 0;
    const seed = this.tearSeed * 131;
    const cord = (x: number, y: number, horiz: boolean, mended: boolean, id: number) => {
      const torn = !mended && hash(id, seed) < 0.8;
      const len = L;
      const gapA = 2 + Math.floor(len * hash(id, seed + 1) * 0.3);
      const gapB = Math.min(len - 3, gapA + Math.floor(len * (0.35 + hash(id, seed + 2) * 0.2)));
      // Old weathered cord where torn, fresh hemp where mended.
      const c: PaletteKey = mended ? "e" : "c";
      // Straight runs as single rects: 1..len-1, or 1..gapA and gapB..len-1 around a tear.
      const run = (from: number, to: number) => {
        if (to < from) return;
        if (horiz) g.rect(x + from, y, to - from + 1, 1, c);
        else g.rect(x, y + from, 1, to - from + 1, c);
      };
      if (torn && gapB > gapA + 1) {
        run(1, gapA);
        run(gapB, len - 1);
      } else run(1, len - 1);
      if (!torn) return;
      // Loose ends droop into the hole and stir in the wind.
      const s = sway(this.time, x + y * 0.7, 1);
      const droop = 2 + Math.floor(hash(id, seed + 3) * 2);
      for (let k = 1; k <= droop; k++) {
        if (horiz) {
          g.pixel(x + gapA + Math.min(k, 2) + (k === droop ? s : 0), y + k, "c");
          if (k < droop) g.pixel(x + gapB - Math.min(k, 1), y + k, "b");
        } else {
          g.pixel(x + k, y + gapA + 1 + (k === droop ? s + 1 : 0), "c");
          if (k < droop) g.pixel(x - k, y + gapB - 1, "b");
        }
      }
    };
    for (let cy = 0; cy < n; cy++) {
      for (let cx = 0; cx <= n; cx++) {
        // Vertical border left of cell (cx, cy).
        const x = geo.x + cx * L;
        if (cx > 0 && cx < n) cord(x, geo.y + cy * L, false, filled(cx - 1, cy) && filled(cx, cy), (cy * 11 + cx) * 2);
      }
    }
    for (let cy = 1; cy < n; cy++) {
      for (let cx = 0; cx < n; cx++) {
        cord(geo.x + cx * L, geo.y + cy * L, true, filled(cx, cy - 1) && filled(cx, cy), (cy * 11 + cx) * 2 + 1);
      }
    }
    // Knots.
    for (let ky = 1; ky < n; ky++) {
      for (let kx = 1; kx < n; kx++) {
        const x = geo.x + kx * L;
        const y = geo.y + ky * L;
        const fresh = filled(kx - 1, ky - 1) && filled(kx, ky - 1) && filled(kx - 1, ky) && filled(kx, ky);
        g.rect(x - 1, y - 1, 3, 3, fresh ? "c" : "b");
        g.rect(x - 1, y - 1, 2, 2, fresh ? "e" : "c");
        g.pixel(x - 1, y - 1, fresh ? "f" : "d");
      }
    }
  }

  private drawTwine(g: Gfx, geo: Geo, paths: Path[]): void {
    const p = this.party;
    // While a mended net shines, a white glint runs along every line.
    const shine = p && this.showingParty() && p.t < SHINE ? p.t / SHINE : -1;
    // Thicker twine on roomy nets.
    const half = geo.cell >= BIG_CELL ? 2 : 1;
    const o = half + 1;
    // Ink first under every line, so corners stay clean.
    for (const path of paths) {
      if (path.length < 2) continue;
      for (let k = 0; k < path.length; k++) {
        const a = this.centre(path[k]!, geo);
        g.rect(a.x - o, a.y - o, o * 2 + 1, o * 2 + 1, "0");
        if (k === 0) continue;
        const b = this.centre(path[k - 1]!, geo);
        g.rect(Math.min(a.x, b.x) - o, Math.min(a.y, b.y) - o, Math.abs(a.x - b.x) + o * 2 + 1, Math.abs(a.y - b.y) + o * 2 + 1, "0");
      }
    }
    paths.forEach((path, i) => {
      if (path.length < 2) return;
      const l = LOOKS[i]!;
      const glint = shine >= 0 ? Math.floor(shine * (path.length + 3)) : -9;
      for (let k = 0; k < path.length; k++) {
        const a = this.centre(path[k]!, geo);
        g.rect(a.x - half, a.y - half, half * 2 + 1, half * 2 + 1, l.base);
        g.pixel(a.x - half, a.y - half, l.hi);
        if (k === 0) continue;
        const b = this.centre(path[k - 1]!, geo);
        const horiz = a.y === b.y;
        const x0 = Math.min(a.x, b.x);
        const y0 = Math.min(a.y, b.y);
        const len = horiz ? Math.abs(a.x - b.x) : Math.abs(a.y - b.y);
        const across = half * 2 + 1;
        if (Math.abs(glint - k) <= 1) {
          if (horiz) g.rect(x0, a.y - half, len + 1, across, "6");
          else g.rect(a.x - half, y0, across, len + 1, "6");
        } else if (horiz) {
          g.ctx.drawImage(twineStrip(i, half, true), x0, 0, len + 1, across, x0, a.y - half, len + 1, across);
        } else {
          g.ctx.drawImage(twineStrip(i, half, false), 0, y0, across, len + 1, a.x - half, y0, across, len + 1);
        }
      }
    });
  }

  private drawFloats(g: Gfx, geo: Geo, net: Net): void {
    const stroke = this.showingParty() ? null : this.stroke;
    net.ends.forEach((e, i) => {
      for (let k = 0; k < 2; k++) {
        const c = e[k]!;
        const at = this.centre(c, geo);
        // Floats bob on the swell, each at its own phase; a gust ripples across together.
        const bob = Math.sin(this.time * 1.1 + hash(c, 11) * 6.3) > 0.7 ? -1 : 0;
        const tilt = sway(this.time, at.x + at.y * 0.5, 1) > 0 && hash(c, 13) < 0.5 ? 1 : 0;
        let sx = 1;
        let sy = 1;
        const pop = this.pops.get(i);
        if (pop !== undefined) [sx, sy] = wobble(clamp01(pop / 0.5), 0.25);
        let lift = 0;
        // The twin of the line being drawn bounces gently, to show where to go.
        if (stroke && stroke.pair === i) {
          const first = stroke.path[0];
          if (c !== first && !this.joined.has(i)) lift = Math.round(Math.abs(Math.sin(this.time * 4.5)) * 2);
          else if (c === first) lift = 1;
        }
        const big = geo.cell >= BIG_CELL;
        g.ellipse(at.x + 1, at.y + (big ? 7 : 5), big ? 6 : 4, 1.5, "0", 0.3);
        g.sprite(floatSprite(i, big), at.x + tilt, at.y + bob - lift, { center: true, sx, sy });
      }
    });
  }

  /** A soft ring round the cell under the finger. */
  private drawHead(g: Gfx, geo: Geo): void {
    const st = this.stroke;
    if (!st || this.showingParty()) return;
    const head = st.path[st.path.length - 1]!;
    const at = this.centre(head, geo);
    const l = LOOKS[st.pair]!;
    const r = Math.floor(geo.cell / 2) + 2;
    const pulse = 0.35 + Math.sin(this.time * 5) * 0.1;
    g.rectA(at.x - r, at.y - r, r * 2 + 1, r * 2 + 1, l.hi, pulse * 0.5);
    g.rectA(at.x - r + 1, at.y - r - 1, r * 2 - 1, r * 2 + 3, l.hi, pulse * 0.5);
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - 32;
    const net = this.s.net;
    const pct = Math.floor((covered(this.viewPaths()) / (net.size * net.size)) * 100);
    const allJoined = net.ends.every((_, i) => isJoined(net, this.s.paths, i));
    let text: string;
    if (this.party && this.party.t >= SHINE) text = "MENDED, GOOD AS NEW!";
    else if (this.party) text = "";
    else if (this.s.mended < 2 && !this.stroke && this.s.paths.every((p) => p.length === 0)) text = "DRAG A FLOAT TO ITS TWIN";
    else if (allJoined && !this.stroke) text = "FILL EVERY HOLE IN THE NET";
    else text = `NET ${this.s.mended + 1}   MENDED ${pct}%`;
    g.text(text, g.w / 2, y, "f", { align: "center", shadow: "0" });
  }
}

/** Longest stretch of twine a strip covers: any coordinate on the screen. */
const STRIP_SPAN = MAX_H + 4;
const strips = new Map<string, Baked>();

/**
 * A strip of twine in look `look`, `half * 2 + 1` pixels across and running
 * the full screen along, painted once: lit edge, body, shaded edge, with
 * strands winding round every third pixel. The pattern follows the screen
 * coordinate, so a segment is just the part of the strip under it.
 */
function twineStrip(look: number, half: number, horiz: boolean): Baked {
  const key = `${look}:${half}:${horiz ? "h" : "v"}`;
  let c = strips.get(key);
  if (c) return c;
  const l = LOOKS[look]!;
  const across = half * 2 + 1;
  c = bake(horiz ? STRIP_SPAN : across, horiz ? across : STRIP_SPAN, (ctx) => {
    for (let along = 0; along < STRIP_SPAN; along++) {
      for (let j = -half; j <= half; j++) {
        let col: PaletteKey = j === -half ? l.hi : j === half ? l.shadow : l.base;
        if (j > -half && j < half && (along + j) % 3 === 0) col = l.shadow;
        if (j === -half && along % 3 === 1) col = "6";
        ctx.fillStyle = PALETTE[col];
        if (horiz) ctx.fillRect(along, j + half, 1, 1);
        else ctx.fillRect(j + half, along, 1, 1);
      }
    }
  });
  strips.set(key, c);
  return c;
}
