// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Bell Tower screen: the order on a card on top, the peal board with every
 * try and its answer, the row of places for the next try, and the bells on
 * their beam. Clear / hint / ring below.
 *
 * Tap a bell to hear it and put it in the next empty place; tap a place to
 * empty it. Ringing plays the try bell by bell, then the answer appears on the
 * board one marker at a time: gold for a right bell in the right place, white
 * for a right bell in the wrong place.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. When an order is done the finished board is kept as a
 * snapshot until it has slid away. Resource counters lag behind until the
 * reward icons arrive.
 */
import { Critters, isTap } from "../../art/critters";
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { RESOURCES, type ResourceId } from "../../core/resources";
import { audio } from "../../engine/audio";
import type { Point } from "../../engine/display";
import { wrapText, textWidth } from "../../engine/font";
import { CalmClock, Particles, clamp01, easeInQuad, easeOutBack, easeOutQuad, pickOne, rand } from "../../engine/fx";
import type { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import { hash2 } from "../../engine/rng";
import type { PaletteKey } from "../../engine/palette";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup } from "../../engine/ui";
import {
  clearDraft, clearSlot, finishPuzzle, hint, isSolved, newBellTower, parseBellTower, place, ring, score, useHint,
  type BellState, type Puzzle,
} from "./logic";
import { BELL_H, BELL_INK, BELL_W, DOT } from "./sprites";
import { loadTrade, storeTrade } from "../stage";
import * as topBar from "../topbar";
import { Rewards } from "../rewards";

const TOP_RESOURCES: ResourceId[] = ["goods"];
const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
const THANKS = 1.6;
const CARD_Y = 22;
const CARD_H = 32;
/** Time between bells when a try is rung, and between markers as the answer appears. */
const BEAT = 0.3;
const PEG = 0.14;
const SWING = 0.7;
const ROW_H = 12;
const SOCKET = 22;
/** Floorboards along the foot, under the status line and the buttons. */
const FOOT = 38;

/** What the board shows: the live order, or the finished one while it celebrates. */
interface View {
  puzzle: Puzzle;
  tries: number[][];
  draft: number[];
  known: number[];
  ruled: number[];
}

/** A try being rung: its bells play, then its answer appears. `t` counts from the press. */
interface Ringing {
  t: number;
  peal: number[];
  /** Markers in the answer: gold ones first. */
  pegs: ("gold" | "white")[];
  /** Bells already played, and markers already shown (for the sounds). */
  played: number;
  shown: number;
}

/** A finished board on its way out. `t` counts from when its answer is fully shown. */
interface Celebration {
  t: number;
  view: View;
  who: string;
  burst: boolean;
}

export class BellTowerScene implements Scene {
  private bt: BellState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();

  // ---- layout ----
  private boardTop = 60;
  private boardBottom = 200;
  private draftY = 220;
  private beamY = 250;

  // ---- input ----
  private downAt: Point | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** Spiders down the tower wall and mice on the floor, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private swings = new Map<number, number>();
  private pops = new Map<number, number>();
  private ringing: Ringing | null = null;
  /** The finished view waiting for its ringing to end before the party starts. */
  private pendingParty: Celebration | null = null;
  private party: Celebration | null = null;
  private rewards: Rewards;
  private enterT = 10;
  private cardT = 10;
  private note: { text: string; t: number; warn: boolean } | null = null;
  private hintSlot: number | null = null;
  private wallLayer = new Layer();
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.rewards = new Rewards(game, "belltower", TOP_RESOURCES);
    this.bt = loadTrade(game, "belltower", parseBellTower, newBellTower);
    // A board saved in its finished state is handed in right away.
    if (isSolved(this.bt)) {
      const r = finishPuzzle(this.bt);
      if (r) this.game.grant(r);
      this.persist();
    }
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
    this.beamY = h - 72;
    this.draftY = this.beamY - 34;
    this.boardTop = CARD_Y + CARD_H + 6;
    this.boardBottom = this.draftY - 8;
    this.ui.clear();
    topBar.addButtons(this.ui, this.game, "belltower");
    const by = h - 19;
    const bw = 52;
    const gap = Math.floor((w - 3 * bw) / 4);
    this.ui.add(new Button(gap, by, bw, 14, "Clear", () => this.doClear()));
    this.ui.add(new Button(gap * 2 + bw, by, bw, 14, "Hint", () => this.doHint()));
    this.ui.add(new Button(gap * 3 + bw * 2, by, bw, 14, "Ring", () => this.doRing(), { style: "primary" }));
  }

  private persist(): void {
    storeTrade(this.game, "belltower", this.bt);
    this.game.save();
  }

  // ---- geometry ----

  private view(): View {
    const p = this.party ?? this.pendingParty;
    if (p && p.t < THANKS + SLIDE_OUT) return p.view;
    return this.bt;
  }

  /** Left edge of each bell on the beam, and the spacing. */
  private bellXs(v = this.view()): { xs: number[]; step: number } {
    const w = this.game.display.w;
    const n = v.puzzle.bells;
    const step = Math.min(24, Math.floor((w - 12) / n));
    const x0 = Math.floor((w - step * (n - 1) - BELL_W) / 2);
    return { xs: Array.from({ length: n }, (_, i) => x0 + i * step), step };
  }

  /** Left edge of each place in the row being set up. */
  private socketXs(v = this.view()): number[] {
    const w = this.game.display.w;
    const n = v.puzzle.slots;
    const step = SOCKET + 4;
    const x0 = Math.floor((w - step * n + 4) / 2);
    return Array.from({ length: n }, (_, i) => x0 + i * step);
  }

  private bellAt(p: Point): number | null {
    const { xs, step } = this.bellXs();
    const top = this.beamY + 2;
    if (p.y < top || p.y > top + BELL_H + 8) return null;
    const i = xs.findIndex((x) => p.x >= x + BELL_W / 2 - step / 2 && p.x < x + BELL_W / 2 + step / 2);
    return i < 0 ? null : i;
  }

  private socketAt(p: Point): number | null {
    if (p.y < this.draftY - 3 || p.y > this.draftY + SOCKET + 3) return null;
    const i = this.socketXs().findIndex((x) => p.x >= x - 2 && p.x < x + SOCKET + 2);
    return i < 0 ? null : i;
  }

  private busy(): boolean {
    return this.ringing !== null || this.party !== null || this.pendingParty !== null;
  }

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const at = this.downAt;
    this.downAt = null;
    if (!at || !isTap(at, p)) return;
    const b = this.bellAt(p);
    if (b !== null && this.bellAt(at) === b) return this.tapBell(b);
    const k = this.socketAt(p);
    if (k !== null && this.socketAt(at) === k) return this.tapSocket(k);
    this.tapScenery(p);
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.downAt = null;
  }

  /** A bell always rings when tapped; while nothing else is going on it also goes into the next place. */
  private tapBell(b: number): void {
    this.swing(b);
    audio.sfx("ping", b);
    if (this.busy()) return;
    this.hintSlot = null;
    const slot = this.bt.draft.indexOf(-1);
    const r = place(this.bt, b);
    if (r === "twice") return this.warn("Each bell rings once here");
    if (r === "full") return this.warn("Tap a place to empty it");
    this.note = null;
    this.pops.set(slot, 0);
    this.persist();
  }

  private tapSocket(k: number): void {
    if (this.busy()) return;
    this.hintSlot = null;
    if (!clearSlot(this.bt, k)) return;
    audio.sfx("pick");
    this.persist();
  }

  /** Bare wall gets a spider; the floor by the buttons a mouse. */
  private tapScenery(p: Point): void {
    const { h } = this.game.display;
    if (p.y < CARD_Y + CARD_H + 2 || p.y > h - 22) return;
    if (p.y > h - FOOT) return this.critters.play("mouse", p.x, h - 23);
    if (p.x > 8 && p.x < this.game.display.w - 8 && p.y < this.boardBottom + 4) return;
    this.critters.play("spider", p.x, p.y);
  }

  private warn(text: string): void {
    audio.sfx("invalid");
    this.note = { text, t: 0, warn: true };
  }

  private doClear(): void {
    if (this.busy()) return;
    this.hintSlot = null;
    if (this.bt.draft.every((b) => b < 0)) return;
    clearDraft(this.bt);
    audio.sfx("slide");
    this.note = null;
    this.persist();
  }

  private doHint(): void {
    if (this.busy()) return;
    const h = hint(this.bt);
    if (!h) return;
    useHint(this.bt, h);
    audio.sfx("tick", 5);
    if (h.kind === "place") {
      this.hintSlot = h.slot;
      this.pops.set(h.slot, 0);
      this.note = { text: `Proved: bell ${h.bell + 1} goes there`, t: 0, warn: false };
    } else if (h.kind === "absent") {
      this.hintSlot = null;
      this.swing(h.bell);
      this.note = { text: `Proved: no bell ${h.bell + 1} in this peal`, t: 0, warn: false };
    } else {
      this.hintSlot = null;
      this.bt.draft.forEach((_, i) => this.pops.set(i, -i * 0.05));
      this.note = { text: "This peal fits every answer", t: 0, warn: false };
    }
    this.persist();
  }

  private doRing(): void {
    if (this.busy()) return;
    const r = ring(this.bt);
    if (r === "unfinished") return this.warn("Fill every place first");
    if (r === "again") return this.warn("Already rung that one");
    this.note = null;
    this.hintSlot = null;
    const peal = this.bt.tries[this.bt.tries.length - 1]!;
    const sc = score(this.bt.puzzle.peal, peal);
    const pegs: Ringing["pegs"] = [...Array<"gold">(sc.exact).fill("gold"), ...Array<"white">(sc.near).fill("white")];
    this.ringing = { t: 0, peal: [...peal], pegs, played: 0, shown: 0 };
    if (isSolved(this.bt)) {
      const view: View = {
        puzzle: this.bt.puzzle, tries: this.bt.tries.map((t) => [...t]), draft: [...this.bt.draft],
        known: [...this.bt.known], ruled: [...this.bt.ruled],
      };
      const who = this.bt.puzzle.who;
      const reward = finishPuzzle(this.bt)!;
      this.pendingParty = { t: 0, view, who, burst: false };
      // Pay now; the counters wait for the icons.
      this.rewards.pay(reward, this.game.display.w - 30, CARD_Y + 14, this.ringLength(this.ringing) + 0.35);
    }
    this.persist();
  }

  /** From the press to the last marker of the answer. */
  private ringLength(r: Ringing): number {
    return r.peal.length * BEAT + 0.25 + r.pegs.length * PEG;
  }

  // ---- effects ----

  private swing(b: number): void {
    this.swings.set(b, 0);
    const { xs } = this.bellXs();
    const x = xs[b]! + BELL_W / 2;
    const y = this.beamY + 8;
    for (const side of [-1, 1]) {
      this.fx.add({ x: x + side * 10, y, vx: side * 16, vy: rand(-6, 2), drag: 0.2, life: 0.4, color: "6" });
    }
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const w = this.game.display.w;
    p.view.puzzle.peal.forEach((b, k) => this.swings.set(b, -k * 0.08));
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(20, w - 20), y: 34 + rand(0, 20), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "f", "k", "p", "6"]), size: 2 });
    }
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
    for (const [k, v] of this.swings) (v + dt > SWING ? this.swings.delete(k) : this.swings.set(k, v + dt));
    for (const [k, v] of this.pops) (v + dt > 0.3 ? this.pops.delete(k) : this.pops.set(k, v + dt));

    const r = this.ringing;
    if (r) {
      r.t += dt;
      // Each bell of the try rings in turn, then the answer's markers drop onto the board.
      while (r.played < r.peal.length && r.t >= r.played * BEAT) {
        const b = r.peal[r.played]!;
        this.swing(b);
        audio.sfx("ping", b);
        r.played++;
      }
      const pegT = r.peal.length * BEAT + 0.25;
      while (r.shown < r.pegs.length && r.t >= pegT + r.shown * PEG) {
        audio.sfx("tick", r.pegs[r.shown] === "gold" ? 6 : 2);
        r.shown++;
      }
      if (r.t >= this.ringLength(r) + 0.15) {
        this.ringing = null;
        if (this.pendingParty) {
          this.party = this.pendingParty;
          this.pendingParty = null;
        }
      }
    }

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst) {
        p.burst = true;
        this.celebrate(p);
      }
      if (before < THANKS + SLIDE_OUT && p.t >= THANKS + SLIDE_OUT) {
        // The next board slides in.
        this.enterT = 0;
        this.cardT = 0;
        this.layout();
      }
      if (p.t >= THANKS + SLIDE_OUT + SLIDE_IN) this.party = null;
    }

    this.rewards.update(dt);
    this.fx.update(dt, this.time);
    this.critters.update(dt);
  }

  // ---- drawing ----

  /** Horizontal slide of the board and places: out to the left when done, in from the right when new. */
  private boardOff(): number {
    const p = this.party;
    if (p && p.t >= THANKS && p.t < THANKS + SLIDE_OUT) return -Math.round(easeInQuad(clamp01((p.t - THANKS) / SLIDE_OUT)) * 220);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * 220);
    return 0;
  }

  draw(g: Gfx): void {
    this.wallLayer.draw(g, `${this.beamY}`, (lg) => this.paintWall(lg));
    this.critters.draw(g);
    const off = this.boardOff();
    if (off) {
      g.ctx.save();
      g.ctx.translate(off, 0);
    }
    this.drawBoard(g);
    this.drawDraft(g);
    if (off) g.ctx.restore();
    this.drawBells(g);
    this.fx.draw(g);
    this.rewards.drawIcons(g);
    this.drawCard(g);
    this.rewards.drawTopBar(g, "Bell Tower", "g");
    this.drawInfo(g);
    this.rewards.drawFloaters(g);
    this.ui.draw(g);
  }

  /**
   * Inside the tower: dressed stone courses lit from the louvres high up,
   * the bell beam on its brackets, and floorboards along the foot. Painted once.
   */
  private paintWall(g: Gfx): void {
    const { w, h } = g;
    g.clear("1");
    const floor = h - FOOT;
    // Each stone bevelled: lit along its top and left, in shade along its foot and right, a chip or two.
    for (let row = 0, y = 18; y < floor; row++, y += 9) {
      const shift = row % 2 ? 0 : 11;
      for (let x = -shift, k = 0; x < w; x += 22, k++) {
        const hsh = hash2(k + row * 17, 5);
        const tone: PaletteKey = hsh % 6 === 0 ? "8" : hsh % 6 === 1 ? "2" : "9";
        g.rect(x + 1, y + 1, 20, 7, tone);
        g.rect(x + 1, y + 1, 20, 1, tone === "8" ? "7" : "8");
        g.rect(x + 1, y + 2, 1, 5, tone === "8" ? "7" : "8");
        g.rect(x + 2, y + 7, 19, 1, tone === "2" ? "1" : "2");
        g.rect(x + 20, y + 2, 1, 5, tone === "2" ? "1" : "2");
        if (hsh % 3 === 0) g.pixel(x + 4 + ((hsh >>> 4) % 14), y + 3 + ((hsh >>> 8) % 3), "2");
        if (hsh % 5 === 0) g.rect(x + 5 + ((hsh >>> 6) % 10), y + 4, 2, 1, tone === "8" ? "9" : "1");
      }
    }
    // Daylight from the louvres, falling in slanting shafts from the top left.
    for (let y = 18; y < 70; y += 2) g.rectA(0, y, w, 2, "5", 0.09 * (1 - (y - 18) / 52));
    for (const sx of [-30, w * 0.45]) {
      for (let y = 18; y < floor; y += 2) {
        const k = (y - 18) / (floor - 18);
        g.rectA(Math.round(sx + (y - 18) * 0.5), y, 26, 2, "5", 0.06 * (1 - k));
      }
    }
    // Shade gathering low on the walls.
    for (let y = floor - 50; y < floor; y += 2) g.rectA(0, y, w, 2, "0", 0.2 * ((y - floor + 50) / 50));
    // The beam the bells hang from: grain along it, iron straps, and its shadow on the stone.
    const by = this.beamY - 4;
    g.rectA(2, by + 6, w, 3, "0", 0.35);
    g.rect(0, by - 1, w, 7, "0");
    g.rect(0, by, w, 5, "c");
    g.rect(0, by, w, 1, "d");
    g.rect(0, by + 4, w, 1, "b");
    for (let x = 0; x < w; x += 13) g.rect(x + (x % 3), by + 2, 6 + (x % 4), 1, "b");
    for (let x = 18; x < w; x += 48) {
      g.rect(x, by - 1, 4, 7, "0");
      g.rect(x + 1, by, 2, 5, "t");
      g.pixel(x + 1, by, "u");
      g.pixel(x + 2, by + 3, "8");
    }
    // Floorboards, dark enough for the status line to read on.
    g.rectA(0, floor - 3, w, 3, "0", 0.3);
    g.rect(0, floor, w, h - floor, "a");
    g.rect(0, floor, w, 1, "0");
    g.rect(0, floor + 1, w, 1, "b");
    for (let y = floor + 7; y < h; y += 7) g.rect(0, y, w, 1, "0");
    for (let row = 0, y = floor + 1; y < h; row++, y += 7) {
      for (let x = (row * 17) % 31; x < w; x += 31) g.rect(x, y, 1, 6, "0");
      for (let x = (row * 13) % 23 + 5; x < w; x += 23) g.rect(x, y + 3, 3, 1, "b");
    }
  }

  private drawCard(g: Gfx): void {
    const p = this.party ?? this.pendingParty;
    const x = 4;
    const w = g.w - 8;
    const h = CARD_H;
    let y = CARD_Y;
    let puzzle = this.bt.puzzle;
    let thanks = false;
    if (p && p.t < THANKS + SLIDE_OUT) {
      puzzle = p.view.puzzle;
      if (this.party) {
        thanks = true;
        const k = this.party.t;
        y -= k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
        if (k > THANKS) y -= Math.round(easeInQuad(clamp01((k - THANKS) / SLIDE_OUT)) * 70);
      }
    } else if (this.cardT < 0.5) {
      y -= Math.round((1 - easeOutBack(clamp01(this.cardT / 0.5))) * 60);
    }
    g.shadow(x, y, w, h);
    g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
    if (thanks) {
      g.text(`${p!.who}:`, x + 8, y + 5, "n");
      g.text("The old peal! Thank you!", x + 8, y + 17, "n");
      g.sprite("ui_heart", x + w - 14, y + 15 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    g.sprite("bt_sign", x + 3, y + 8);
    const tx = x + 22;
    g.text(puzzle.who, tx, y + 3, "a");
    const lines = wrapText(puzzle.ask, w - 22 - 34);
    lines.slice(0, 2).forEach((l, k) => g.text(l, tx, y + 12 + k * 9, "c"));
    g.rect(x + w - 34, y + 4, 1, h - 8, "e");
    const items = entries(puzzle.reward);
    items.forEach(([id, n], k) => {
      const ry = y + (items.length === 1 ? 13 : 8 + k * 11);
      g.sprite(RESOURCES[id].icon, x + w - 28, ry);
      g.text(String(n), x + w - 18, ry, "a");
    });
  }

  /** The peal board: a dark wooden panel ruled like a ledger, one line per try, newest at the bottom. */
  private drawBoard(g: Gfx): void {
    const v = this.view();
    const x0 = 8;
    const x1 = g.w - 8;
    const top = this.boardTop;
    const bottom = this.boardBottom;
    // The board hangs off the wall: its shadow falls down and to the right.
    g.rectA(x0 + 3, top + 3, x1 - x0, bottom - top, "0", 0.35);
    g.rectA(x0 + 5, top + 5, x1 - x0, bottom - top, "0", 0.15);
    // A moulded frame, lit on its top and left edges, in shade on the others.
    g.rect(x0 - 1, top - 1, x1 - x0 + 2, bottom - top + 2, "0");
    g.rect(x0, top, x1 - x0, bottom - top, "c");
    g.rect(x0, top, x1 - x0, 1, "e");
    g.rect(x0, top + 1, x1 - x0, 1, "d");
    g.rect(x0, top, 1, bottom - top, "e");
    g.rect(x0 + 1, top + 1, 1, bottom - top - 1, "d");
    g.rect(x0 + 1, bottom - 1, x1 - x0 - 1, 1, "b");
    g.rect(x1 - 1, top + 1, 1, bottom - top - 1, "b");
    g.rect(x0 + 3, top + 3, x1 - x0 - 6, bottom - top - 6, "0");
    g.rect(x0 + 4, top + 4, x1 - x0 - 8, bottom - top - 8, "a");
    // The panel is sunk in the frame: shade along its top and left, a lit lip at its foot.
    g.rectA(x0 + 4, top + 4, x1 - x0 - 8, 2, "0", 0.4);
    g.rectA(x0 + 4, top + 6, 2, bottom - top - 10, "0", 0.3);
    g.rect(x0 + 4, bottom - 5, x1 - x0 - 8, 1, "b");
    // Brass pins at the corners.
    for (const [px, py] of [[x0 + 1, top + 1], [x1 - 3, top + 1], [x0 + 1, bottom - 3], [x1 - 3, bottom - 3]] as const) {
      g.rect(px, py, 2, 2, "h");
      g.pixel(px, py, "f");
    }
    // The key along the foot of the board.
    const ky = bottom - 11;
    g.rect(x0 + 4, ky - 2, x1 - x0 - 8, 1, "b");
    const legend = "Right place";
    const other = "Wrong place";
    const lx = Math.floor((g.w - (6 + (textWidth(legend) + 1) + 8 + 6 + (textWidth(other) + 1))) / 2);
    this.drawPeg(g, lx, ky + 1, "gold");
    g.text(legend, lx + 6, ky + 1, "e");
    const lx2 = lx + 6 + (textWidth(legend) + 1) + 8;
    this.drawPeg(g, lx2, ky + 1, "white");
    g.text(other, lx2 + 6, ky + 1, "e");
    // Rows: the ones that fit, newest last. A try still ringing isn't on the board yet.
    const r = this.ringing;
    const pending = r && !this.party ? 1 : 0;
    const writing = r && r.t >= r.peal.length * BEAT + 0.25 ? r : null;
    const shownTries = v.tries.length - (pending && !writing ? 1 : 0);
    const room = Math.max(1, Math.floor((ky - 4 - (top + 7)) / ROW_H));
    const first = Math.max(0, shownTries - room);
    const n = v.puzzle.slots;
    const rowW = 14 + n * (DOT + 2) + 4 + Math.ceil(n / 2) * 4;
    const rx = Math.floor((g.w - rowW) / 2);
    for (let line = 0; line < room; line++) {
      const y = top + 7 + line * ROW_H;
      g.rect(x0 + 8, y + ROW_H - 2, x1 - x0 - 16, 1, "b");
      const k = first + line;
      if (k >= shownTries) continue;
      const t = v.tries[k]!;
      g.text(String(k + 1).padStart(2, " "), rx, y + 2, "c", { small: true });
      t.forEach((b, i) => {
        const dx = rx + 14 + i * (DOT + 2);
        g.sprite(`bt_dot_${b}`, dx, y);
        g.text(String(b + 1), dx + 3, y + 2, BELL_INK[b]!, { small: true });
      });
      // The answer: gold markers first, then white, two rows of them.
      const sc = score(v.puzzle.peal, t);
      const pegs: ("gold" | "white")[] = [...Array<"gold">(sc.exact).fill("gold"), ...Array<"white">(sc.near).fill("white")];
      const show = writing && k === v.tries.length - 1 ? writing.shown : pegs.length;
      const px = rx + 14 + n * (DOT + 2) + 4;
      for (let m = 0; m < Math.ceil(n / 2) * 2; m++) {
        const cx = px + Math.floor(m / 2) * 4;
        const cy = y + (m % 2) * 4;
        if (m < show) this.drawPeg(g, cx, cy, pegs[m]!);
        else g.pixel(cx + 1, cy + 1, "b");
      }
      if (sc.exact === n && show === pegs.length) g.sprite("ui_heart", px + Math.ceil(n / 2) * 4 + 6, y + 4, { center: true });
    }
  }

  private drawPeg(g: Gfx, x: number, y: number, kind: "gold" | "white"): void {
    g.rect(x, y, 3, 3, "0");
    if (kind === "gold") {
      g.rect(x, y, 3, 3, "g");
      g.pixel(x, y, "f");
      g.pixel(x + 2, y + 2, "h");
    } else {
      g.rect(x, y, 3, 3, "6");
      g.pixel(x + 1, y + 1, "a");
    }
  }

  /** The places of the next try: empty sockets, or the bell set in each. */
  private drawDraft(g: Gfx): void {
    const v = this.view();
    const xs = this.socketXs(v);
    const y = this.draftY;
    const r = this.ringing;
    const playing = r ? Math.min(r.peal.length - 1, Math.floor(r.t / BEAT)) : -1;
    xs.forEach((x, i) => {
      const b = v.draft[i]!;
      const lit = r && r.t < r.peal.length * BEAT && playing === i;
      // A niche cut into the stone: dark inside, shade under its top and left lip, lit at its sill.
      g.rect(x - 2, y - 2, SOCKET + 4, SOCKET + 4, "8");
      g.rect(x - 2, y - 2, SOCKET + 4, 1, "7");
      g.rect(x - 1, y - 1, SOCKET + 2, SOCKET + 2, "0");
      g.rect(x, y, SOCKET, SOCKET, lit ? "e" : "2");
      g.rect(x, y, SOCKET, 2, lit ? "d" : "1");
      g.rect(x, y, 1, SOCKET, lit ? "d" : "1");
      g.rect(x + 1, y + SOCKET - 1, SOCKET - 1, 1, lit ? "f" : "3");
      if (v.known[i]! >= 0) {
        // A proved place: a gold mark under it.
        g.rect(x + 3, y + SOCKET + 3, SOCKET - 6, 1, "g");
      }
      if (this.hintSlot === i && !this.busy()) {
        const on = Math.floor(this.time * 4) % 2 === 0;
        g.frame(x - 2, y - 2, SOCKET + 4, SOCKET + 4, on ? "6" : "g");
      }
      if (b < 0) {
        g.text(String(i + 1), x + 10, y + 9, "1", { small: true });
        return;
      }
      const pop = this.pops.get(i);
      const [sx, sy] = pop !== undefined && pop >= 0 ? [1 + Math.sin((pop / 0.3) * Math.PI) * 0.2, 1 - Math.sin((pop / 0.3) * Math.PI) * 0.15] : [1, 1];
      const bx = x + Math.floor((SOCKET - BELL_W) / 2);
      g.sprite(`bt_bell_${b}`, bx + BELL_W / 2, y + 1 + BELL_H / 2, { center: true, sx, sy });
      g.text(String(b + 1), bx + 7, y + 10, BELL_INK[b]!, { small: true });
    });
  }

  /** The bells on the beam: they swing when rung, and bells proved absent hang greyed out. */
  private drawBells(g: Gfx): void {
    const v = this.view();
    const { xs } = this.bellXs(v);
    const top = this.beamY + 2;
    xs.forEach((x, b) => {
      const sw = this.swings.get(b);
      const k = sw !== undefined && sw >= 0 ? sw / SWING : 1;
      const dx = Math.round(Math.sin(k * Math.PI * 3) * 2.5 * (1 - k));
      const ruled = v.ruled.includes(b);
      const cx = x + Math.floor(BELL_W / 2);
      // An iron yoke on the beam, the bell's shadow on the stone behind it.
      g.rect(cx - 2, top - 3, 5, 2, "0");
      g.rect(cx - 1, top - 3, 3, 1, "u");
      g.rect(cx, top - 2, 1, 3 + Math.abs(dx) / 2, "a");
      g.sprite(`bt_bell_${b}`, x + dx + 3, top + 3, { variant: "shadow", alpha: 0.3 });
      g.sprite(`bt_bell_${b}`, x + dx, top, { alpha: ruled ? 0.45 : 1 });
      g.text(String(b + 1), x + dx + 7, top + 9, BELL_INK[b]!, { small: true });
      if (ruled) {
        for (let i = 0; i < 9; i++) {
          g.pixel(x + 4 + i + dx, top + 5 + i, "0");
          g.pixel(x + 12 - i + dx, top + 5 + i, "0");
        }
      }
    });
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - FOOT + 9;
    const s = this.bt;
    let text: string;
    let color: PaletteKey = "f";
    if (this.party) text = "The old peal, rung true!";
    else if (this.ringing) text = "";
    else if (this.note) {
      text = this.note.text;
      color = this.note.warn ? "k" : "f";
    } else if (s.tries.length === 0 && s.solved < 1) text = "Tap bells, then ring them";
    else if (s.tries.length === 0 && s.puzzle.repeats && s.solved < 9) text = "A bell may ring twice now";
    else if (s.tries.length === 0 && s.solved < 3) text = "Find the old peal";
    else text = `Peal ${s.solved + 1}   Rings ${s.tries.length}`;
    if (text) g.text(text, g.w / 2, y, color, { align: "center", shadow: "0" });
  }
}
