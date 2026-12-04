// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Clam Flats screen: the order on a card at the top, against the edge of the
 * sea, then the flat of sand squares, with the dig / mark switch and HINT
 * below.
 *
 * Tap sand to dig (or, with the flag picked, to mark a clam); hold a square to
 * do the other one. Tapping a number whose clams are all marked digs the rest
 * around it. Holes open in a ripple out from the tap. A clam dug by mistake
 * squirts and is gone, leaving its empty shell.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When an order is done its clams pop out of the sand,
 * then the tide washes in over the flat and draws back from a fresh one.
 * Resource counters lag behind until the reward icons arrive.
 */
import { Critters, isTap } from "../../art/critters";
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { RESOURCES, type ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { wrapText } from "../../engine/font";
import { CalmClock, Particles, clamp01, easeInOut, easeInQuad, easeOutBack, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { hash2 } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup } from "../../engine/ui";
import {
  clamsLeft, counts, dig, digAround, finishPuzzle, hint, isSolved, newClams, parseClams, payFor, toggleMark,
  type ClamState, type DigResult, type Hint, type Puzzle,
} from "./logic";
import { NUMBER_INK, STAKE_H, STAKE_POLE, STAKE_S_H } from "./sprites";
import { loadTrade } from "../stage";
import * as topBar from "../topbar";
import { Rewards } from "../rewards";

const TOP_RESOURCES: ResourceId[] = ["fish"];
const CARD_Y = 22;
const CARD_H = 32;
/** Clams popping out of the sand and the thank-you on the card. */
const THANKS = 1.7;
/** The tide washing in over a finished flat, then drawing back from the next. */
const TIDE_IN = 0.7;
const TIDE_OUT = 0.8;
/** Holding a square this long does the other tool's job. */
const HOLD = 0.4;
/** Between rings of holes opening out from a dig. */
const RIPPLE = 0.035;
/** Dry sand along the foot, under the status line and the buttons. */
const FOOT = 38;
/** Room round the flat for the rope and its posts. */
const ROPE = 5;

type Tool = "dig" | "mark";

/** What the flat shows: the live order, or the finished one while it celebrates. */
interface View {
  puzzle: Puzzle;
  dug: number[];
  marks: number[];
  escaped: number[];
}

/** A finished flat on its way out. `t` counts from the last hole opening. */
interface Celebration {
  t: number;
  view: View;
  who: string;
  burst: boolean;
  /** The tide has turned: the next flat shows under the water. */
  turned: boolean;
}

interface Geo {
  x0: number;
  y0: number;
  cs: number;
  cols: number;
  rows: number;
}

export class ClamsScene implements Scene {
  private cf: ClamState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();
  private tool: Tool = "dig";

  // ---- input ----
  private downAt: Point | null = null;
  private downCell: number | null = null;
  private heldT = 0;
  /** The hold already did its job; the release does nothing more. */
  private held = false;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Crabs on the sand and fish in the sea, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  /** Holes still to open on screen, with the time until they do (negative = waiting). */
  private reveals = new Map<number, number>();
  /** Marks just set or taken off, and clams just got away, with time since. */
  private pops = new Map<number, number>();
  private party: Celebration | null = null;
  /** The finished view waiting for its holes to open before the party starts. */
  private pendingParty: Celebration | null = null;
  /** Time since the tide turned, while it draws back off a fresh flat. */
  private ebbT = 10;
  private rewards: Rewards;
  private cardT = 10;
  private note: { text: string; t: number; warn: boolean } | null = null;
  private shownHint: Hint | null = null;
  private sandLayer = new Layer();
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.rewards = new Rewards(game, "clams", TOP_RESOURCES);
    this.cf = loadTrade(game, "clams", parseClams, newClams);
    // A flat saved in its finished state is handed in right away.
    if (isSolved(this.cf)) {
      const r = finishPuzzle(this.cf);
      if (r) this.game.grant(r);
      this.persist();
    }
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.ebbT = 0;
    this.cardT = 0;
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    this.ui.clear();
    topBar.addButtons(this.ui, this.game, "clams");
    const by = h - 19;
    const tb = this.ui.add(new Button(Math.round(w / 2) - 64, by, 68, 14, "", () => this.toggleTool()));
    tb.icon = (g) => this.drawToggle(g, tb);
    this.ui.add(new Button(Math.round(w / 2) + 14, by, 50, 14, "HINT", () => this.doHint(), { style: "primary" }));
  }

  private persist(): void {
    this.game.state.trades.clams = this.cf;
    this.game.save();
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party ?? this.pendingParty;
    if (p && !p.turned) return p.view;
    return this.cf;
  }

  private geo(v = this.view()): Geo {
    const { w, h } = this.game.display;
    const { cols, rows } = v.puzzle;
    const top = CARD_Y + CARD_H + 8 + ROPE;
    const bottom = h - FOOT - 4 - ROPE;
    const cs = Math.max(10, Math.min(30, Math.floor((w - 6 - 2 * ROPE) / cols), Math.floor((bottom - top) / rows)));
    const x0 = Math.floor((w - cs * cols) / 2);
    const y0 = top + Math.max(0, Math.floor((bottom - top - cs * rows) / 2));
    return { x0, y0, cs, cols, rows };
  }

  private cellAt(p: Point): number | null {
    const g = this.geo();
    const c = Math.floor((p.x - g.x0) / g.cs);
    const r = Math.floor((p.y - g.y0) / g.cs);
    if (c < 0 || r < 0 || c >= g.cols || r >= g.rows) return null;
    return r * g.cols + c;
  }

  private cellCentre(i: number, g = this.geo()): Point {
    return { x: g.x0 + (i % g.cols) * g.cs + g.cs / 2, y: g.y0 + Math.floor(i / g.cols) * g.cs + g.cs / 2 };
  }

  private busy(): boolean {
    return this.party !== null || this.pendingParty !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    this.downCell = null;
    this.held = false;
    if (this.ui.down(p)) return;
    this.downAt = p;
    this.downCell = this.cellAt(p);
    this.heldT = 0;
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    if (this.downAt && !isTap(this.downAt, p)) this.downCell = null;
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const at = this.downAt;
    const cell = this.downCell;
    this.downAt = null;
    this.downCell = null;
    if (this.held || !at || !isTap(at, p)) return;
    if (cell !== null && this.cellAt(p) === cell) return this.tapCell(cell, this.tool);
    this.tapScenery(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
    this.downCell = null;
  }

  private toggleTool(): void {
    this.tool = this.tool === "dig" ? "mark" : "dig";
    audio.sfx("tap");
    this.note = { text: this.tool === "dig" ? "TAP SAND TO DIG" : "TAP SAND TO MARK A CLAM", t: 0, warn: false };
  }

  /** Dig or mark a covered square; on an open number, dig round it. */
  private tapCell(i: number, tool: Tool): void {
    if (this.busy()) return;
    const s = this.cf;
    if (s.dug[i]) return this.chord(i);
    if (s.escaped.includes(i)) return;
    if (tool === "mark") {
      if (!toggleMark(s, i)) return;
      this.shownHint = null;
      this.pops.set(i, 0);
      audio.sfx(s.marks.includes(i) ? "pick" : "drop");
      this.persist();
      return;
    }
    if (s.marks.includes(i)) return this.warn("TAKE THE MARK OFF FIRST");
    this.applyDigs([dig(s, i)], i);
  }

  /** Dig round an open number whose clams are all marked. */
  private chord(i: number): void {
    const s = this.cf;
    const n = counts(s.puzzle)[i]!;
    if (n === 0) return;
    const results = digAround(s, i);
    if (results.length === 0) return;
    this.applyDigs(results, i);
  }

  private applyDigs(results: DigResult[], from: number): void {
    const s = this.cf;
    let opened = 0;
    for (const r of results) {
      if (r.kind === "opened") {
        opened += r.cells.length;
        this.queueReveals(r.cells, from);
      } else if (r.kind === "escaped") {
        this.escape(r.cell);
      }
    }
    if (!opened && !results.some((r) => r.kind === "escaped")) return;
    if (this.shownHint && (s.dug[this.shownHint.cell] || s.escaped.includes(this.shownHint.cell))) this.shownHint = null;
    if (opened) {
      audio.sfx("slide");
      this.note = null;
    }
    if (isSolved(s)) this.finish();
    this.persist();
  }

  /** Newly dug holes open in rings out from where the digging started. */
  private queueReveals(cells: number[], from: number): void {
    const cols = this.cf.puzzle.cols;
    const fr = Math.floor(from / cols);
    const fc = from % cols;
    for (const k of cells) {
      const d = Math.max(Math.abs(Math.floor(k / cols) - fr), Math.abs((k % cols) - fc));
      this.reveals.set(k, -Math.min(d, 12) * RIPPLE);
    }
  }

  /** A clam dug into: it squirts and burrows away, and the order pays a little less. */
  private escape(i: number): void {
    this.pops.set(i, 0);
    audio.sfx("splash");
    const { x, y } = this.cellCentre(i);
    for (let k = 0; k < 7; k++) {
      this.fx.add({ x, y: y - 2, vx: rand(-12, 12), vy: rand(-70, -40), g: 160, life: rand(0.5, 0.8), color: pickOne<PaletteKey>(["5", "6", "4"]) });
    }
    this.note = { text: "A CLAM GOT AWAY!", t: 0, warn: true };
  }

  /** Bare sand gets a crab, the sea a fish. */
  private tapScenery(p: Point): void {
    const { w, h } = this.game.display;
    if (p.y < CARD_Y || p.y > h - FOOT) return;
    if (p.y < CARD_Y + CARD_H + 4) {
      if (p.x < 6 || p.x > w - 6) this.critters.play("fish", p.x, p.y);
      return;
    }
    this.critters.play("crab", p.x, p.y);
  }

  private warn(text: string): void {
    audio.sfx("invalid");
    this.note = { text, t: 0, warn: true };
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.cf);
    if (!h) return;
    this.shownHint = h;
    audio.sfx("tick", 5);
    const text = h.kind === "wrong" ? "THAT MARK IS ON EMPTY SAND" : h.kind === "clam" ? "PROVED: A CLAM UNDER THERE" : "PROVED: EMPTY SAND THERE";
    this.note = { text, t: 0, warn: false };
  }

  private finish(): void {
    const s = this.cf;
    const view: View = { puzzle: s.puzzle, dug: [...s.dug], marks: [...s.marks], escaped: [...s.escaped] };
    const who = s.puzzle.who;
    const reward = finishPuzzle(s)!;
    this.pendingParty = { t: 0, view, who, burst: false, turned: false };
    this.shownHint = null;
    // Pay now; the counters wait for the icons.
    const wait = Math.max(0, ...[...this.reveals.values()].map((t) => -t)) + 0.5;
    this.rewards.pay(reward, this.game.display.w - 30, CARD_Y + 14, wait);
  }

  // ---- frame ----

  update(dt: number): void {
    // Background animation steps on the calm clock (see engine/fx.ts).
    this.calm.tick(dt);
    this.time = this.calm.t;
    this.cardT += dt;
    this.ebbT += dt;
    if (this.note) this.note.t += dt;
    if (this.note && this.note.t > 2.6) this.note = null;
    for (const [k, v] of this.pops) (v + dt > 0.4 ? this.pops.delete(k) : this.pops.set(k, v + dt));

    // A hold on a covered square does the other tool's job.
    if (this.downAt && this.downCell !== null && !this.held) {
      this.heldT += dt;
      if (this.heldT >= HOLD) {
        this.held = true;
        const i = this.downCell;
        if (!this.cf.dug[i]) this.tapCell(i, this.tool === "dig" ? "mark" : "dig");
      }
    }

    // Holes opening: a puff of sand as each one gives way.
    let ringSound = false;
    const g = this.geo(this.view());
    for (const [k, v] of this.reveals) {
      const t = v + dt;
      if (v < 0 && t >= 0) {
        const { x, y } = this.cellCentre(k, g);
        for (let n = 0; n < 2; n++) this.fx.add({ x: x + rand(-3, 3), y: y + rand(-2, 2), vx: rand(-14, 14), vy: rand(-30, -12), g: 90, life: rand(0.25, 0.45), color: pickOne<PaletteKey>(["e", "d", "f"]) });
        ringSound = true;
      }
      if (t > 0.2) this.reveals.delete(k);
      else this.reveals.set(k, t);
    }
    if (ringSound && this.reveals.size > 0) audio.sfx("tick", 1);

    if (this.pendingParty && ![...this.reveals.values()].some((t) => t < 0)) {
      this.party = this.pendingParty;
      this.pendingParty = null;
    }
    const p = this.party;
    if (p) {
      p.t += dt;
      if (!p.burst) {
        p.burst = true;
        this.celebrate(p);
      }
      if (!p.turned && p.t >= THANKS + TIDE_IN) {
        // The tide turns over the next flat.
        p.turned = true;
        this.ebbT = 0;
        this.cardT = 0;
        this.reveals.clear();
        this.pops.clear();
        this.layout();
      }
      if (p.t >= THANKS + TIDE_IN + 0.05) this.party = null;
    }

    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.game.display.w;
    for (let k = 0; k < 20; k++) {
      this.fx.add({ x: rand(20, w - 20), y: 34 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "5", "6", "k"]), size: 2 });
    }
    const g = this.geo(p.view);
    p.view.puzzle.clams.forEach((c, k) => {
      if (p.view.escaped.includes(c)) return;
      const { x, y } = this.cellCentre(c, g);
      this.fx.add({ x, y, vx: rand(-6, 6), vy: -30, g: 60, life: 0.4, color: "e", size: 1 });
      this.pops.set(c, -k * 0.04);
    });
  }

  // ---- drawing ----

  draw(g: Gfx): void {
    this.sandLayer.draw(g, "flats", (lg) => this.paintFlats(lg));
    this.drawSea(g);
    this.critters.draw(g);
    this.drawFlat(g);
    this.drawTide(g);
    this.fx.draw(g);
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, "CLAM FLATS", "e");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.ui.draw(g);
  }

  /** Wet sand in ripples down the screen, shells, weed and tide pools, dry sand along the foot. Painted once. */
  private paintFlats(g: Gfx): void {
    const { w, h } = g;
    const foot = h - FOOT;
    g.clear("d");
    // Ripples left by the tide: short wavy dashes in loose rows, lit on their crest.
    for (let y = 22, row = 0; y < foot; y += 7, row++) {
      for (let x = (row * 11) % 19 - 19; x < w; x += 19) {
        const len = 4 + ((x * 3 + row * 7) >>> 0) % 6;
        for (let k = 0; k < len; k++) {
          const yy = y + Math.round(Math.sin((x + k) / 4 + row) * 0.8);
          g.pixel(x + k, yy, "c");
          if (k > 0 && k < len - 1) g.pixel(x + k, yy - 1, "e");
        }
      }
    }
    // Tide pools: a rim of wet dark sand, water lit along the far edge.
    for (let k = 0; k < 3; k++) {
      const hsh = hash2(k, 91);
      const cx = k % 2 ? w - 10 - (hsh % 16) : 10 + (hsh % 16);
      const cy = 70 + k * Math.max(40, Math.floor((foot - 90) / 3)) + ((hsh >>> 6) % 20);
      const rx = 7 + (hsh >>> 11) % 5;
      g.ellipse(cx, cy, rx + 1, 4, "c");
      g.ellipse(cx, cy, rx, 3, "3");
      g.rect(cx - rx + 3, cy + 1, rx * 2 - 6, 1, "4");
      g.rect(cx - rx + 4, cy + 2, 3, 1, "5");
      g.pixel(cx + 2, cy - 1, "5");
    }
    // Strands of weed, cockles and whelks the tide left.
    for (let k = 0; k < 14; k++) {
      const hsh = hash2(k, 77);
      const x = 4 + (hsh % Math.max(1, w - 8));
      const y = 62 + ((hsh >>> 8) % Math.max(1, foot - 74));
      const kind = (hsh >>> 4) % 4;
      if (kind === 0) g.sprite("cf_cockle", x, y);
      else if (kind === 1) g.sprite("cf_whelk", x, y);
      else {
        // A wet strand of weed lying along the ripples.
        const len = 6 + (hsh >>> 13) % 6;
        for (let j = 0; j < len; j++) {
          const yy = y + Math.round(Math.sin(j / 2 + k) * 1.2);
          g.pixel(x + j, yy, j % 3 ? "n" : "o");
          if (j % 4 === 1) g.pixel(x + j, yy - 1, "o");
        }
      }
    }
    // A gull's tracks across the sand.
    for (let k = 0, x = 8, y = foot - 18; k < 9; k++, x += 9, y -= 2 + (k % 2)) {
      const sx = x + (k % 2) * 3;
      g.pixel(sx, y, "c");
      g.pixel(sx - 1, y - 1, "c");
      g.pixel(sx + 1, y - 1, "c");
      g.pixel(sx, y - 2, "c");
    }
    // Dry sand along the foot, where the status line and buttons sit.
    g.rect(0, foot, w, h - foot, "e");
    for (let x = 0; x < w; x++) {
      const bump = Math.round(Math.sin(x / 6) * 1 + Math.sin(x / 2.3) * 0.6);
      g.rect(x, foot - 1 + bump, 1, 2 - bump, "e");
      g.pixel(x, foot - 2 + bump, "f");
    }
    for (let k = 0; k < 40; k++) {
      const hsh = hash2(k, 55);
      g.pixel(hsh % w, foot + 2 + ((hsh >>> 8) % (FOOT - 3)), (hsh >>> 4) % 3 ? "d" : "f");
    }
  }

  /** The edge of the sea along the top, washing in and out a little. */
  private drawSea(g: Gfx): void {
    const t = this.time;
    const edge = CARD_Y + CARD_H + 2;
    g.rect(0, 16, g.w, edge - 16, "3");
    g.rect(0, edge - 10, g.w, 10, "4");
    for (let x = 0; x < g.w; x++) {
      const y = edge + Math.round(Math.sin(x / 8 + t * 0.9) * 1.2 + Math.sin(t * 0.6) * 1.5);
      g.rect(x, edge - 2, 1, y - edge + 3, "4");
      g.pixel(x, y + 1, "5");
      if ((x + Math.floor(t * 2)) % 6 === 0) g.pixel(x, y + 2, "6");
    }
  }

  /** The flat: raised squares of sand still covered, holes with their numbers, marks and shells. */
  private drawFlat(g: Gfx): void {
    const v = this.view();
    const geo = this.geo(v);
    const { x0, y0, cs, cols, rows } = geo;
    const near = counts(v.puzzle);
    const party = this.party && !this.party.turned ? this.party : null;
    this.drawRope(g, geo);
    g.rectA(x0 + 2, y0 + 2, cols * cs, rows * cs, "0", 0.25);
    g.rect(x0 - 1, y0 - 1, cols * cs + 1, rows * cs + 1, "b");
    const big = cs >= 16;
    for (let i = 0; i < cols * rows; i++) {
      const x = x0 + (i % cols) * cs;
      const y = y0 + Math.floor(i / cols) * cs;
      const rev = this.reveals.get(i);
      const open = v.dug[i] && !(rev !== undefined && rev < 0);
      if (open) {
        const n = near[i]!;
        this.drawHole(g, x, y, cs, i, n === 0);
        if (n > 0) {
          const s = big ? 2 : 1;
          g.text(String(n), x + Math.floor(cs / 2), y + Math.floor((cs - 5 * s) / 2) + 1, NUMBER_INK[n - 1]!, { align: "center", shadow: "0", scale: s });
        }
        continue;
      }
      this.drawCovered(g, x, y, cs, i);
      if (v.escaped.includes(i)) {
        const k = this.pops.get(i);
        g.rect(x + 2, y + 2, cs - 5, cs - 5, "b");
        const lift = k !== undefined && k >= 0 ? Math.round(Math.sin(clamp01(k / 0.4) * Math.PI) * 3) : 0;
        g.sprite("cf_shell", x + Math.floor(cs / 2), y + Math.floor(cs / 2) - lift, { center: true });
        continue;
      }
      if (party && v.puzzle.clams.includes(i)) {
        // The clams come up out of the sand.
        const k = this.pops.get(i);
        const up = k === undefined ? 1 : k < 0 ? 0 : easeOutBack(clamp01(k / 0.4));
        if (up > 0) {
          g.rect(x + 2, y + 3, cs - 5, cs - 6, "c");
          g.sprite("cf_clam", x + Math.floor(cs / 2), y + Math.floor(cs / 2) + 1 - Math.round(up * 3), { center: true });
        }
        continue;
      }
      if (v.marks.includes(i)) {
        const k = this.pops.get(i);
        const sy = k !== undefined && k >= 0 ? 1 + Math.sin(clamp01(k / 0.4) * Math.PI) * 0.25 : 1;
        // Centred on the square, the pole in the middle; its foot stands on its shadow.
        const cx = x + Math.floor(cs / 2);
        const cy = y + Math.floor(cs / 2);
        const tall = cs >= 18;
        const sh = tall ? STAKE_H : STAKE_S_H;
        g.ellipse(cx + 2, cy + Math.floor(sh / 2) - 1, tall ? 4 : 3, 1, "0", 0.3);
        g.sprite(tall ? "cf_stake" : "cf_stake_s", cx + (tall ? STAKE_POLE : 1), cy, { center: true, sy });
      }
    }
    // A hint: a blinking frame round the square it is about.
    const h = this.shownHint;
    if (h && !this.busy()) {
      const x = x0 + (h.cell % cols) * cs;
      const y = y0 + Math.floor(h.cell / cols) * cs;
      const on = Math.floor(this.time * 4) % 2 === 0;
      g.frame(x - 2, y - 2, cs + 3, cs + 3, on ? "6" : h.kind === "wrong" ? "i" : "g");
    }
  }

  /** A square of sand still covered: a mound with rounded corners, lit from the top left, a grain or a pebble on it. */
  private drawCovered(g: Gfx, x: number, y: number, cs: number, i: number): void {
    const s = cs - 1;
    g.rect(x + 1, y, s - 2, s, "e");
    g.rect(x, y + 1, s, s - 2, "e");
    // Lit top and left, shaded bottom and right.
    g.rect(x + 1, y, s - 2, 1, "f");
    g.rect(x, y + 1, 1, s - 3, "f");
    g.rect(x + 1, y + 1, 1, 1, "f");
    g.rect(x + 1, y + s - 2, s - 2, 1, "d");
    g.rect(x + 2, y + s - 1, s - 4, 1, "c");
    g.rect(x + s - 1, y + 2, 1, s - 4, "d");
    g.pixel(x + s - 2, y + s - 2, "c");
    // Grains, and now and then a pebble or a chip of shell.
    const hsh = hash2(i, 31);
    const span = Math.max(1, s - 8);
    for (let k = 0; k < 3; k++) {
      const v = hash2(i, 40 + k);
      g.pixel(x + 3 + (v % span), y + 3 + ((v >>> 7) % span), k === 2 ? "f" : "d");
    }
    if (cs >= 16) {
      const rx = 3 + (hsh % span);
      const ry = 4 + ((hsh >>> 5) % span);
      if (hsh % 5 === 0) {
        g.rect(x + rx, y + ry, 2, 1, "8");
        g.pixel(x + rx, y + ry, "7");
        g.pixel(x + rx, y + ry + 1, "d");
      } else if (hsh % 5 === 1) {
        g.pixel(x + rx, y + ry, "6");
        g.pixel(x + rx + 1, y + ry, "s");
      } else {
        g.rect(x + rx, y + ry, 3, 1, "d");
        g.pixel(x + rx + 1, y + ry - 1, "f");
      }
    }
  }

  /** A dug hole: walls in shade at the top and left, wet sand at the bottom, sometimes a puddle. */
  private drawHole(g: Gfx, x: number, y: number, cs: number, i: number, empty: boolean): void {
    const s = cs - 1;
    g.rect(x, y, s, s, "c");
    g.rect(x, y, s, 3, "b");
    g.rect(x, y, 2, s, "b");
    g.rect(x, y, s, 1, "a");
    g.rect(x, y, 1, s, "a");
    g.rect(x + 2, y + s - 1, s - 2, 1, "d");
    g.rect(x + s - 1, y + 3, 1, s - 3, "d");
    const hsh = hash2(i, 5);
    g.pixel(x + 4 + (hsh % Math.max(1, s - 8)), y + s - 4, "b");
    if (empty && hsh % 3 === 0 && cs >= 14) {
      // A little seawater left in the hole, lit along its edge.
      const pw = Math.max(3, s - 9);
      g.rect(x + 4, y + s - 4, pw, 2, "3");
      g.rect(x + 5, y + s - 4, pw - 2, 1, "4");
      g.pixel(x + 5, y + s - 4, "5");
    }
  }

  /** A rope round the flat on four posts, a hand's width out from its edge. */
  private drawRope(g: Gfx, geo: Geo): void {
    const { x0, y0, cs, cols, rows } = geo;
    const l = x0 - ROPE;
    const t = y0 - ROPE;
    const r = x0 + cols * cs + ROPE - 2;
    const b = y0 + rows * cs + ROPE - 2;
    // Shadow, then the twisted strands.
    g.rectA(l + 1, t + 2, r - l + 1, 1, "0", 0.25);
    g.rectA(l + 1, b + 2, r - l + 1, 1, "0", 0.25);
    g.rectA(r + 2, t + 1, 1, b - t + 1, "0", 0.25);
    g.rectA(l + 2, t + 1, 1, b - t, "0", 0.15);
    // Two pixels thick, the twist showing as a dark stroke every third pixel.
    for (let x = l; x <= r + 1; x++) {
      const tw = (x - l) % 3;
      g.pixel(x, t, tw === 2 ? "r" : "6");
      g.pixel(x, t + 1, tw === 1 ? "r" : "s");
      g.pixel(x, b, tw === 2 ? "r" : "6");
      g.pixel(x, b + 1, tw === 1 ? "r" : "s");
    }
    for (let y = t; y <= b + 1; y++) {
      const tw = (y - t) % 3;
      g.pixel(l, y, tw === 2 ? "r" : "6");
      g.pixel(l + 1, y, tw === 1 ? "r" : "s");
      g.pixel(r, y, tw === 2 ? "r" : "6");
      g.pixel(r + 1, y, tw === 1 ? "r" : "s");
    }
    for (const [px, py] of [[l, t], [r, t], [l, b], [r, b]] as const) {
      g.ellipse(px + 3, py + 5, 3, 1, "0", 0.3);
      g.sprite("cf_post", px - 1, py - 3);
    }
  }

  /** The tide over a finished flat: water rises from the top over it, then draws back from the next. */
  private drawTide(g: Gfx): void {
    const p = this.party;
    let cover = 0;
    if (p && !p.turned && p.t > THANKS) cover = easeInQuad(clamp01((p.t - THANKS) / TIDE_IN));
    else if (this.ebbT < TIDE_OUT) cover = 1 - easeInOut(clamp01(this.ebbT / TIDE_OUT));
    if (cover <= 0) return;
    const top = CARD_Y + CARD_H;
    const bottom = g.h - FOOT;
    const edge = Math.round(top + (bottom - top) * cover);
    g.rectA(0, top, g.w, edge - top, "4", 0.85);
    for (let x = 0; x < g.w; x++) {
      const y = edge + Math.round(Math.sin(x / 7 + this.time * 2) * 1.5);
      g.rect(x, Math.max(top, y - 2), 1, 2, "5");
      g.pixel(x, y, "6");
    }
  }

  /** The stake / spade switch: two halves, the active one pressed in and lit. */
  private drawToggle(g: Gfx, b: Button): void {
    const half = Math.floor(b.w / 2);
    const y = b.y + 2;
    for (const m of ["dig", "mark"] as const) {
      const x = b.x + (m === "dig" ? 2 : half);
      const w = half - 2;
      const on = this.tool === m;
      if (on) {
        g.rect(x, y, w, b.h - 4, "g");
        g.rect(x, y, w, 1, "h");
      }
      g.sprite(m === "dig" ? "cf_spade" : "cf_flag", x + 3, y + 1);
      g.text(m === "dig" ? "DIG" : "MARK", x + 11, y + 3, on ? "a" : "c");
    }
  }

  private drawCard(g: Gfx): void {
    const p = this.party ?? this.pendingParty;
    const x = 4;
    const w = g.w - 8;
    const h = CARD_H;
    let y = CARD_Y;
    let puzzle = this.cf.puzzle;
    let escaped = this.cf.escaped.length;
    let thanks = false;
    if (p && !p.turned) {
      puzzle = p.view.puzzle;
      escaped = p.view.escaped.length;
      if (this.party) {
        thanks = true;
        const k = this.party.t;
        y -= k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
        if (k > THANKS) y -= Math.round(easeInQuad(clamp01((k - THANKS) / TIDE_IN)) * 70);
      }
    } else if (this.cardT < 0.5) {
      y -= Math.round((1 - easeOutBack(clamp01(this.cardT / 0.5))) * 60);
    }
    g.rectA(x + 2, y + h + 1, w - 4, 2, "0", 0.35);
    g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
    if (thanks) {
      g.text(`${p!.who.toUpperCase()}:`, x + 8, y + 8, "n");
      g.text("A FINE HAUL! THANK YOU!", x + 8, y + 17, "n");
      g.sprite("ui_heart", x + w - 14, y + 15 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    g.sprite("cf_sign", x + 3, y + 8);
    const tx = x + 22;
    g.text(puzzle.who, tx, y + 5, "a");
    const lines = wrapText(puzzle.ask, w - 22 - 34);
    lines.slice(0, 3).forEach((l, k) => g.text(l, tx, y + 13 + k * 7, "c"));
    g.rect(x + w - 34, y + 4, 1, h - 8, "e");
    const items = entries(payFor(puzzle, escaped));
    items.forEach(([id, n], k) => {
      const ry = y + (items.length === 1 ? 13 : 8 + k * 11);
      g.sprite(RESOURCES[id].icon, x + w - 28, ry);
      g.text(String(n), x + w - 18, ry + 1, id === "fish" && escaped > 0 ? "i" : "a");
    });
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 6;
    const s = this.cf;
    let text: string;
    let color: PaletteKey = "a";
    if (this.party) text = "THE TIDE COMES IN";
    else if (this.pendingParty) text = "";
    else if (this.note) {
      text = this.note.text;
      color = this.note.warn ? "i" : "a";
    } else if (s.solved < 1 && s.marks.length === 0 && s.escaped.length === 0) text = "TAP SAND TO DIG, HOLD TO MARK";
    else {
      text = `CLAMS LEFT ${Math.max(0, clamsLeft(s))}`;
      if (s.escaped.length) text += `   GOT AWAY ${s.escaped.length}`;
    }
    // Dark ink on the dry sand, with a lit edge under it.
    if (text) g.text(text, g.w / 2, y, color, { align: "center", shadow: "f" });
  }
}
