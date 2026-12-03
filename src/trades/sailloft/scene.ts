// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sail Loft screen: the sailor's order on top, the canvas in its wooden
 * stretcher frame with row and column clues in the middle, and undo / the
 * stitch-or-mark switch / clear / hint below.
 *
 * The rules live in logic.ts and change instantly; everything here only
 * animates the result. A drag is previewed on top of the real grid and
 * committed as one stroke when the finger lifts. When a sail is finished
 * the order has already been paid and replaced, so the finished canvas is
 * kept as a snapshot for the reveal until the player moves on. Resource
 * counters lag behind until the reward icons arrive.
 */
import { entries } from "../../core/economy";
import type { Game } from "../../core/game";
import { audio } from "../../engine/audio";
import { RESOURCES, type Bundle, type ResourceId } from "../../core/resources";
import { contentX, type Point } from "../../engine/display";
import { textWidth } from "../../engine/font";
import { Critters, isTap } from "../../art/critters";
import { CalmClock, Particles, chance, clamp01, easeInOut, easeInQuad, easeOutBack, easeOutQuad, lerp, pickOne, rand, sway } from "../../engine/fx";
import { bake, type Baked } from "../../engine/bake";
import { Gfx } from "../../engine/gfx";
import { Layer } from "../../engine/layer";
import type { PaletteKey } from "../../engine/palette";
import { freshSeed } from "../../engine/rng";
import type { Scene } from "../../engine/scene";
import { Button, ButtonGroup } from "../../engine/ui";
import {
  BLANK, CROSS, FILL, clearAll, cluesOf, finishPuzzle, hint, isSolved, newSailloft, paint, parseSailloft, runsOf, sameRuns,
  strokeCells, strokeTarget, undo, widthOf, type Clues, type Hint, type Mark, type Puzzle, type SailloftState,
} from "./logic";
import { SPOOLS } from "./sprites";
import { tradeStage } from "../stage";
import * as topBar from "../topbar";

const TOP_RESOURCES: ResourceId[] = ["cloth"];
/** Card at the top: position and height. */
const CARD_Y = 22;
const CARD_H = 30;
/** Space kept free under the board for the status line and buttons. */
const BOTTOM = 40;
/** Wooden stretcher frame around the canvas. */
const FRAME = 4;
/** Gap between the clues and the grid. */
const PAD = 3;
/** Horizontal gap between the numbers of a row clue, and line height of column clues. */
const CLUE_GAP = 3;
const CLUE_LINE = 7;
const MIN_CELL = 9;
const MAX_CELL = 28;
/** Free height above and below the board from which the loft window is shown. */
const WINDOW_ROOM = 110;

/** Stitched squares while working: navy thread, lit from the top left. */
const THREAD = { hi: "3", base: "2", dark: "1" } as const;

const SLIDE_OUT = 0.35;
const SLIDE_IN = 0.5;
/** Seconds per diagonal of the colour reveal, and how long each square takes to turn. */
const WAVE = 0.045;
const TURN = 0.18;

/** Board geometry for one picture at the current screen size. */
export interface Geo {
  n: number;
  cell: number;
  /** Top-left of the grid (its outer grid line). */
  gx: number;
  gy: number;
  /** Grid size in pixels, including the outer lines. */
  size: number;
  /** Clue areas: row clues to the left, column clues above. */
  rowW: number;
  colH: number;
  /** The wooden frame's outer box. */
  fx: number;
  fy: number;
  fw: number;
  fh: number;
  clues: Clues;
}

/** Pixel width of a row clue written left to right. */
function rowClueWidth(clue: readonly number[]): number {
  const nums = clue.length ? clue : [0];
  return nums.reduce((s, v) => s + textWidth(String(v)), 0) + CLUE_GAP * (nums.length - 1);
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

/** A finished sail on display. `t` counts from the moment of finishing. */
interface Celebration {
  t: number;
  puzzle: Puzzle;
  cells: number[];
  reward: Bundle;
  /** When the colour reveal starts, and when it has reached the last square. */
  at: number;
  done: number;
  burst: boolean;
  /** Set when the player moves on: time the slide-out started. */
  leaving: number | null;
}

/** A drag in progress: the cell it started on and what it paints. */
interface Stroke {
  anchor: number;
  to: Mark;
  cells: number[];
  /** Cell under the finger now. */
  at: number;
}

export function loadSailloft(game: Game): SailloftState {
  const stage = tradeStage(game, "sailloft");
  const s = parseSailloft(game.state.trades.sailloft, stage) ?? newSailloft(freshSeed(), stage);
  s.stage = stage;
  game.state.trades.sailloft = s;
  return s;
}

const FLAG_TONES: [PaletteKey, PaletteKey][] = [["i", "j"], ["6", "s"], ["4", "3"], ["g", "h"]];

/** One bunting flag: a pennant whose lower half leans with the breeze (`sw` -1..1). */
function paintFlag(g: Gfx, x: number, top: number, c: number, sw: number): void {
  const [base, dark] = FLAG_TONES[c]!;
  for (let r = 0; r < 6; r++) {
    const half = Math.max(0, 3 - Math.floor(r / 2));
    const ox = r >= 3 ? sw : 0;
    g.rect(x + 3 - half - 1 + ox, top + r, half * 2 + 2, 1, "0");
    if (half > 0) {
      g.rect(x + 3 - half + ox, top + r, half * 2, 1, base);
      g.pixel(x + 3 + half - 1 + ox, top + r, dark);
    }
  }
}

const flagCache = new Map<string, Baked>();

/** A flag as an image, drawn with its left edge one pixel left of `x` (see drawBunting). */
function flagImage(c: number, sw: number): Baked {
  const key = `${c}|${sw}`;
  let img = flagCache.get(key);
  if (!img) {
    img = bake(10, 6, (ctx) => paintFlag(new Gfx(ctx, 10, 6), 1, 0, c, sw));
    flagCache.set(key, img);
  }
  return img;
}

export class SailloftScene implements Scene {
  private sl: SailloftState;
  private ui = new ButtonGroup();
  private time = 0;
  private calm = new CalmClock();
  private mode: typeof FILL | typeof CROSS = FILL;
  private stroke: Stroke | null = null;
  private geoCache: { rows: readonly string[]; h: number; geo: Geo } | null = null;

  // ---- visual-only state ----
  private fx = new Particles();
  /** A spider on the wall, a mouse on the floor, when tapped (art/critters.ts). */
  private critters = new Critters(() => ({ left: 0, right: this.game.display.w }));
  private downAt: Point | null = null;
  /** Per-cell pop timers (seconds since the square changed; negative = still waiting). */
  private pops = new Map<number, number>();
  /** Lines that just matched their clue, keyed "r3" / "c5", with time since. */
  private glints = new Map<string, number>();
  private floaters: Floater[] = [];
  private flyers: Flyer[] = [];
  private pending = new Map<ResourceId, number>();
  private bumps = new Map<ResourceId, number>();
  private party: Celebration | null = null;
  private enterT = 10;
  private cardT = 10;
  private shownHint: Hint | null = null;
  private hintT = 0;
  private shake = 0;
  private flags: { ph: number; c: number }[] = [];
  private dust: { x: number; y: number; ph: number }[] = [];
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game) {
    this.sl = loadSailloft(game);
    // A sail saved in its finished state is handed in right away.
    if (isSolved(this.sl)) {
      const r = finishPuzzle(this.sl);
      if (r) this.game.grant(r);
      this.persist();
    }
  }

  enter(): void {
    this.layout();
    this.unsubscribe = this.game.display.onResize(() => this.layout());
    this.enterT = 0;
    this.cardT = 0;
  }

  exit(): void {
    this.unsubscribe?.();
  }

  private layout(): void {
    const { w, h } = this.game.display;
    this.geoCache = null;
    this.ui.clear();
    topBar.addButtons(this.ui, this.game);
    const by = h - 19;
    if (this.party) {
      if (this.party.t >= this.party.done + 0.5 && this.party.leaving === null) {
        this.ui.add(new Button(Math.round(w / 2 - 40), by, 80, 14, "NEXT SAIL", () => this.next(), { style: "primary" }));
      }
    } else {
      const ox = contentX(w);
      this.ui.add(new Button(ox + 3, by, 38, 14, "UNDO", () => this.doUndo(), { icon: (g, x, y) => this.arrowIcon(g, x, y) }));
      const tb = this.ui.add(new Button(ox + 44, by, 54, 14, "", () => this.toggleMode()));
      tb.icon = (g) => this.drawToggle(g, tb);
      this.ui.add(new Button(ox + 101, by, 38, 14, "CLEAR", () => this.doClear()));
      this.ui.add(new Button(ox + 142, by, 35, 14, "HINT", () => this.doHint(), { style: "primary" }));
    }
    this.flags = Array.from({ length: Math.ceil(w / 12) }, (_, k) => ({ ph: rand(0, 10), c: k % 4 }));
    this.dust = Array.from({ length: 9 }, () => ({ x: rand(0, w), y: rand(60, h - 40), ph: rand(0, 10) }));
  }

  private arrowIcon(g: Gfx, x: number, y: number): void {
    g.rect(x + 1, y + 2, 1, 3, "a");
    g.rect(x + 2, y + 1, 1, 5, "a");
    g.rect(x + 3, y + 3, 3, 1, "a");
    g.rect(x + 5, y + 4, 1, 2, "a");
  }

  /** The stitch / mark switch: two halves, the active one pressed in and lit. */
  private drawToggle(g: Gfx, b: Button): void {
    const half = Math.floor(b.w / 2);
    const y = b.y + 2;
    for (const m of [FILL, CROSS] as const) {
      const x = b.x + (m === FILL ? 2 : half);
      const w = half - 2;
      const on = this.mode === m;
      if (on) {
        g.rect(x, y, w, b.h - 4, "g");
        g.rect(x, y, w, 1, "h");
      }
      const cx = x + Math.floor(w / 2) - 3;
      if (m === FILL) {
        // A stitched square.
        g.rect(cx, y + 2, 7, 7, "0");
        g.rect(cx + 1, y + 3, 5, 5, THREAD.base);
        g.rect(cx + 1, y + 3, 5, 1, THREAD.hi);
        g.rect(cx + 1, y + 3, 1, 5, THREAD.hi);
      } else {
        // An x on plain canvas.
        g.rect(cx, y + 2, 7, 7, "0");
        g.rect(cx + 1, y + 3, 5, 5, "f");
        for (let k = 0; k < 3; k++) {
          g.pixel(cx + 2 + k, y + 4 + k, "i");
          g.pixel(cx + 4 - k, y + 4 + k, "i");
        }
      }
    }
    g.rect(b.x + half - 1, y, 1, b.h - 4, "d");
  }

  private persist(): void {
    this.game.state.trades.sailloft = this.sl;
    this.game.save();
  }

  // ---- geometry ----

  /** The picture being shown: the finished one while it is on display, otherwise the live one. */
  private viewPuzzle(): Puzzle {
    return this.party ? this.party.puzzle : this.sl.puzzle;
  }

  /** The grid as shown: the snapshot while celebrating, otherwise the live grid with the drag previewed. */
  private viewCells(): number[] {
    if (this.party) return this.party.cells;
    const st = this.stroke;
    if (!st) return this.sl.cells;
    const out = [...this.sl.cells];
    for (const i of st.cells) out[i] = st.to;
    return out;
  }

  geo(): Geo {
    const rows = this.viewPuzzle().rows;
    const { w, h } = this.game.display;
    if (this.geoCache && this.geoCache.rows === rows && this.geoCache.h === h) return this.geoCache.geo;
    const n = widthOf(rows);
    const clues = cluesOf(rows);
    const rowW = Math.max(...clues.rows.map(rowClueWidth));
    const colH = Math.max(1, ...clues.cols.map((c) => c.length)) * CLUE_LINE - 2;
    const top = CARD_Y + CARD_H + 6;
    const bottom = h - BOTTOM;
    const availW = w - 4 - FRAME * 2 - 4 - rowW - PAD;
    // Leave room above for the name banner shown at the reveal.
    const availH = bottom - top - FRAME * 2 - 4 - colH - PAD;
    const cell = Math.max(MIN_CELL, Math.min(MAX_CELL, Math.floor((availW - 1) / n), Math.floor((availH - 1) / n)));
    const size = n * cell + 1;
    const fw = rowW + PAD + size + FRAME * 2 + 4;
    const fh = colH + PAD + size + FRAME * 2 + 4;
    // Centre the grid itself (not the grid plus clues) when there is room, so the picture sits in the middle.
    const centred = Math.round((w - size) / 2) - (rowW + PAD + FRAME + 2);
    const fx = Math.max(2, Math.min(w - 2 - fw, centred));
    // Slightly above the middle of the free space reads better than dead centre.
    // Tall screens get the loft window above the board, so the board moves down a little to make room.
    const free = Math.max(0, bottom - top - fh);
    const fy = top + Math.round(free * (free > WINDOW_ROOM ? 0.6 : 0.42));
    const gx = fx + FRAME + 2 + rowW + PAD;
    const gy = fy + FRAME + 2 + colH + PAD;
    const geo: Geo = { n, cell, gx, gy, size, rowW, colH, fx, fy, fw, fh, clues };
    this.geoCache = { rows, h, geo };
    return geo;
  }

  /** Top-left of the inside of cell `i`. */
  private cellPos(i: number, g = this.geo()): Point {
    return { x: g.gx + (i % g.n) * g.cell + 1, y: g.gy + Math.floor(i / g.n) * g.cell + 1 };
  }

  /** Centre of cell `i`, for tests and effects. */
  cellCenter(i: number): Point {
    const g = this.geo();
    const p = this.cellPos(i, g);
    return { x: p.x + Math.floor((g.cell - 1) / 2), y: p.y + Math.floor((g.cell - 1) / 2) };
  }

  /** Cell under `p`, or null; with `clamp`, the nearest cell when outside the grid (for drags). */
  private cellAt(p: Point, clamp = false): number | null {
    const g = this.geo();
    let c = Math.floor((p.x - g.gx) / g.cell);
    let r = Math.floor((p.y - g.gy) / g.cell);
    if (!clamp) {
      // A little slack around the edge helps on touch screens.
      const slack = 3;
      if (p.x < g.gx - slack || p.y < g.gy - slack || p.x >= g.gx + g.size + slack || p.y >= g.gy + g.size + slack) return null;
    }
    c = Math.max(0, Math.min(g.n - 1, c));
    r = Math.max(0, Math.min(g.n - 1, r));
    return r * g.n + c;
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

  // ---- input ----

  pointerDown(p: Point): void {
    this.downAt = null;
    if (this.ui.down(p)) return;
    this.downAt = p;
    if (this.party || this.enterT < SLIDE_IN) return;
    const i = this.cellAt(p);
    if (i === null) return;
    this.shownHint = null;
    const to = strokeTarget(this.sl.cells[i]!, this.mode);
    this.stroke = { anchor: i, to, cells: strokeCells(this.sl, i, i), at: i };
    this.markSound(to, 0);
  }

  /** Stitching ticks, crossing rustles, unpicking whooshes; `level` climbs along a stroke. */
  private markSound(to: number, level: number): void {
    if (to === FILL) audio.sfx("tick", Math.min(6, level));
    else if (to === CROSS) audio.sfx("card");
    else audio.sfx("slide");
  }

  pointerMove(p: Point): void {
    this.ui.move(p);
    const st = this.stroke;
    if (!st) return;
    const i = this.cellAt(p, true)!;
    if (i === st.at) return;
    st.at = i;
    const len = st.cells.length;
    st.cells = strokeCells(this.sl, st.anchor, i);
    if (st.cells.length > len) this.markSound(st.to, st.cells.length - 1);
  }

  pointerUp(p: Point): void {
    if (this.ui.up(p)) return;
    const st = this.stroke;
    this.stroke = null;
    if (st) this.commit(st);
    else if (isTap(this.downAt, p)) this.tapBackdrop(p);
  }

  /** The bare loft wall or floorboards. */
  private tapBackdrop(p: Point): void {
    const g = this.geo();
    const { h } = this.game.display;
    if (p.y < CARD_Y + CARD_H + 12 || p.y > h - 22) return;
    if (p.x >= g.fx - 3 && p.x < g.fx + g.fw + 3 && p.y >= g.fy - 3 && p.y < g.fy + g.fh + 3) return;
    const floor = h - 44;
    if (p.y >= floor + 2) return this.critters.play("mouse", p.x, p.y);
    if (p.y < floor - 2) this.critters.play("spider", p.x, p.y, { top: Math.max(CARD_Y + CARD_H + 10, p.y - 34) });
  }

  pointerCancel(): void {
    this.ui.cancel();
    this.stroke = null;
  }

  private toggleMode(): void {
    this.mode = this.mode === FILL ? CROSS : FILL;
  }

  /** Lines whose clue is matched right now, as "r3" / "c5" keys. */
  private doneLines(): Set<string> {
    const out = new Set<string>();
    const g = this.geo();
    const cells = this.sl.cells;
    for (let r = 0; r < g.n; r++) {
      if (sameRuns(runsOf(cells.slice(r * g.n, r * g.n + g.n)), g.clues.rows[r]!)) out.add(`r${r}`);
    }
    for (let c = 0; c < g.n; c++) {
      const line = Array.from({ length: g.n }, (_, r) => cells[r * g.n + c]!);
      if (sameRuns(runsOf(line), g.clues.cols[c]!)) out.add(`c${c}`);
    }
    return out;
  }

  private commit(st: Stroke): void {
    const before = this.doneLines();
    const n = paint(this.sl, st.cells, st.to);
    if (n === 0) return;
    this.popCells(st.cells, st.to);
    this.glintNew(before);
    if (isSolved(this.sl)) this.solved();
    this.persist();
  }

  /** Little pops and thread fluff on squares that just changed. */
  private popCells(cells: readonly number[], to: number): void {
    cells.forEach((i, k) => {
      this.pops.set(i, -k * 0.025);
      const c = this.cellCenter(i);
      if (to === FILL) {
        if (chance(0.6)) this.fx.add({ x: c.x + rand(-2, 2), y: c.y, vx: rand(-14, 14), vy: rand(-26, -10), g: 60, drag: 0.1, life: rand(0.25, 0.4), color: pickOne([THREAD.hi, "4"]) });
      } else if (to === CROSS) {
        if (chance(0.3)) this.fx.add({ x: c.x, y: c.y, vx: rand(-8, 8), vy: rand(-14, -6), drag: 0.1, life: 0.25, color: "i" });
      } else if (chance(0.5)) {
        this.fx.add({ x: c.x + rand(-2, 2), y: c.y, vx: rand(-10, 10), vy: rand(-18, -6), drag: 0.1, life: rand(0.25, 0.4), color: pickOne(["6", "s"]) });
      }
    });
  }

  /** A short shine on clues that a stroke has just matched. */
  private glintNew(before: Set<string>): void {
    const g = this.geo();
    let fresh = 0;
    for (const key of this.doneLines()) {
      if (before.has(key)) continue;
      this.glints.set(key, 0);
      const idx = Number(key.slice(1));
      const x = key[0] === "r" ? g.gx - PAD - 4 : g.gx + idx * g.cell + Math.floor(g.cell / 2);
      const y = key[0] === "r" ? g.gy + idx * g.cell + Math.floor(g.cell / 2) : g.gy - PAD - 4;
      this.fx.burst(x, y, 5, 22, { life: 0.35, twinkle: true, drag: 0.05 }, ["6", "g"]);
      fresh++;
    }
    // A chime when a clue is matched, higher as more of the sail is done.
    if (fresh > 0 && !isSolved(this.sl)) audio.sfx("match", Math.min(6, Math.floor((this.doneLines().size / (2 * g.n)) * 6)));
  }

  private solved(): void {
    const puzzle = this.sl.puzzle;
    const cells = [...this.sl.cells];
    const reward = finishPuzzle(this.sl)!;
    const n = widthOf(puzzle.rows);
    const at = 0.3;
    const done = at + (2 * n - 2) * WAVE + TURN;
    this.party = { t: 0, puzzle, cells, reward, at, done, burst: false, leaving: null };
    this.shownHint = null;
    this.stroke = null;
    this.layout();
    // Pay now; the counters wait for the icons.
    this.reward(reward, this.game.display.w - 30, CARD_Y + 12, done + 0.2);
  }

  /** Move on from a finished sail: it slides away and the next one comes in. */
  private next(): void {
    const p = this.party;
    if (!p || p.leaving !== null) return;
    p.leaving = p.t;
    this.layout();
  }

  private doUndo(): void {
    if (this.party) return;
    this.shownHint = null;
    const before = this.doneLines();
    const cells = undo(this.sl);
    if (!cells) {
      this.game.toasts.show("NOTHING TO UNDO");
      audio.sfx("invalid");
      return;
    }
    audio.sfx("undo");
    this.popCells(cells, -1);
    this.glintNew(before);
    this.persist();
  }

  private doClear(): void {
    if (this.party) return;
    this.shownHint = null;
    const marked = this.sl.cells.map((c, i) => (c !== BLANK ? i : -1)).filter((i) => i >= 0);
    if (clearAll(this.sl) === 0) return;
    audio.sfx("slide");
    this.popCells(marked, BLANK);
    this.game.toasts.show("UNPICKED - UNDO BRINGS IT BACK");
    this.persist();
  }

  private doHint(): void {
    if (this.party) return;
    const h = hint(this.sl);
    this.shownHint = h;
    this.hintT = 0;
    if (h) audio.sfx("ping", 2);
    else this.game.toasts.show("ALL STITCHED!");
  }

  // ---- effects ----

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
      this.floaters.push({ text: `+${n}`, icon, x: x - 8, y: y + 22 + k * 9, t: -delay, color: "f" });
    });
  }

  private celebrate(p: Celebration): void {
    audio.sfx("win");
    const g = this.geo();
    const n = g.n;
    // Sparks in the picture's own colours, from its stitched squares.
    for (let k = 0; k < 18; k++) {
      const r = Math.floor(rand(0, n));
      const c = Math.floor(rand(0, n));
      const ch = p.puzzle.rows[r]![c]!;
      if (ch === ".") continue;
      const pos = this.cellCenter(r * n + c);
      this.fx.burst(pos.x, pos.y, 3, 30, { g: 40, life: 0.6, drag: 0.1 }, [ch as PaletteKey, "6", "g"]);
    }
    const w = this.game.display.w;
    for (let k = 0; k < 24; k++) {
      this.fx.add({ x: rand(20, w - 20), y: g.fy + rand(0, 10), vx: rand(-30, 30), vy: rand(-80, -30), g: 110, life: rand(0.8, 1.3), color: pickOne(["g", "k", "5", "p", "6"]), size: 2 });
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
    this.hintT += dt;
    this.shake = Math.max(0, this.shake - dt);
    for (const [k, v] of this.pops) (v > 0.3 ? this.pops.delete(k) : this.pops.set(k, v + dt));
    for (const [k, v] of this.glints) (v > 0.5 ? this.glints.delete(k) : this.glints.set(k, v + dt));
    for (const [k, v] of this.bumps) (v - dt <= 0 ? this.bumps.delete(k) : this.bumps.set(k, v - dt));

    const p = this.party;
    if (p) {
      const before = p.t;
      p.t += dt;
      if (!p.burst && p.t >= p.done) {
        p.burst = true;
        this.celebrate(p);
      }
      // A soft tick as each diagonal of squares turns to colour.
      if (p.t >= p.at && p.t < p.done) {
        const d0 = Math.floor((before - p.at) / WAVE);
        const d1 = Math.floor((p.t - p.at) / WAVE);
        if (d1 > d0) this.waveFx(p, d1);
      }
      if (before < p.done + 0.5 && p.t >= p.done + 0.5) this.layout();
      if (p.leaving !== null && p.t >= p.leaving + SLIDE_OUT) {
        // The next sail slides in.
        this.party = null;
        this.pops.clear();
        this.glints.clear();
        this.enterT = 0;
        this.cardT = 0;
        this.layout();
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
  }

  /** Twinkles along the diagonal that has just turned to colour. */
  private waveFx(p: Celebration, d: number): void {
    const n = widthOf(p.puzzle.rows);
    for (let r = 0; r < n; r++) {
      const c = d - r;
      if (c < 0 || c >= n || p.puzzle.rows[r]![c] === "." || !chance(0.35)) continue;
      const pos = this.cellCenter(r * n + c);
      this.fx.add({ x: pos.x, y: pos.y, vx: rand(-10, 10), vy: rand(-20, -8), life: 0.3, twinkle: true, color: pickOne(["6", "g"]) });
    }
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

  /** Walls, floor and the band of window light, painted once (see engine/layer.ts). */
  private backLayer = new Layer();

  private drawBackdrop(g: Gfx): void {
    const fy = g.h - 44;
    this.backLayer.draw(g, "", (lg) => this.paintLoft(lg));
    // Motes of dust drift through the light.
    for (const d of this.dust) {
      const x = Math.round(d.x + Math.sin(this.time * 0.4 + d.ph) * 6);
      const y = Math.round(d.y - ((this.time * 1.2 + d.ph * 10) % 30));
      if (Math.sin(this.time * 0.8 + d.ph) > 0.2) g.pixel(x, y, "d");
    }
    this.drawWindow(g);
    this.drawBunting(g);
    this.drawFloorProps(g, fy);
  }

  private paintLoft(g: Gfx): void {
    g.clear("b");
    // Loft walls: wide boards with a dark seam and a lit edge.
    for (let x = 6; x < g.w; x += 19) {
      g.rect(x, 18, 1, g.h, "a");
      g.rect(x + 1, 18, 1, g.h, "c");
    }
    // Floorboards under the buttons.
    const fy = g.h - 44;
    g.rect(0, fy, g.w, g.h - fy, "c");
    g.rect(0, fy, g.w, 1, "0");
    g.rect(0, fy + 1, g.w, 1, "d");
    for (let y = fy + 9; y < g.h; y += 8) g.rect(0, y, g.w, 1, "b");
    for (let k = 0; k * 23 < g.w + 40; k++) {
      const row = Math.floor((k * 7) % 3);
      g.rect((k * 37) % (g.w + 20), fy + 2 + row * 8, 1, 7, "b");
    }
    // Light from the loft window, falling across the wall.
    g.ctx.globalAlpha = 0.06;
    for (let y = 18; y < fy; y += 2) g.rect(g.w - 64 + Math.floor((y - 18) / 4), y, 34, 2, "g");
    g.ctx.globalAlpha = 1;
  }

  /** The loft window, looking out over the cove, where tall screens leave room above the board. */
  private drawWindow(g: Gfx): void {
    const geo = this.geo();
    const top = CARD_Y + CARD_H + 18;
    const room = geo.fy - 10 - top;
    if (room < 50) return;
    const h = Math.min(104, room);
    const w = Math.min(96, Math.round(h * 0.9));
    const x = Math.round((g.w - w) / 2);
    const y = top + Math.round((room - h) / 2);
    // Frame and sill.
    g.rect(x - 3, y - 3, w + 6, h + 6, "0");
    g.rect(x - 2, y - 2, w + 4, h + 4, "d");
    g.rect(x - 2, y - 2, w + 4, 1, "e");
    g.rect(x - 2, y - 2, 1, h + 4, "e");
    g.rect(x - 1, y - 1, w + 2, h + 2, "0");
    // Sky with a soft band near the horizon, then the sea.
    const horizon = y + Math.round(h * 0.62);
    g.rect(x, y, w, horizon - y, "4");
    g.rect(x, horizon - 6, w, 6, "5");
    g.rect(x, horizon, w, y + h - horizon, "3");
    g.rect(x, horizon, w, 1, "5");
    // Glints on the water, shifting slowly.
    for (let k = 0; k < 9; k++) {
      const gx = x + ((k * 23 + Math.floor(this.time * 1.5) * (k % 2 ? 1 : -1)) % w + w) % w;
      const gy = horizon + 3 + ((k * 7) % Math.max(1, y + h - horizon - 4));
      if (Math.sin(this.time * 1.2 + k) > -0.2) g.rect(Math.min(gx, x + w - 3), gy, 3, 1, "4");
    }
    // A cloud drifting with the wind.
    const cx = x + Math.round(((this.time * 1.2) % (w + 30)) - 20);
    for (const [ox, oy, cw] of [[0, 2, 14], [3, 0, 7], [8, 1, 5]] as const) {
      const l = Math.max(x, cx + ox);
      const r = Math.min(x + w, cx + ox + cw);
      if (r > l) g.rect(l, y + 8 + oy, r - l, 3 - (oy > 0 ? 1 : 0), "6");
    }
    // A little boat bobbing on the horizon, its sail leaning in the gusts.
    const bx = x + Math.round(w * 0.68);
    const bob = Math.round(Math.sin(this.time * 0.9) * 0.6);
    const lean = sway(this.time, bx, 1);
    g.rect(bx - 3, horizon - 1 + bob, 8, 2, "a");
    g.rect(bx - 2, horizon + 1 + bob, 6, 1, "a");
    g.rect(bx, horizon - 8 + bob, 1, 7, "a");
    for (let r = 0; r < 6; r++) g.rect(bx + 1 + (r < 3 ? lean : 0), horizon - 8 + r + bob, 1 + Math.floor(r / 2), 1, "6");
    // A gull gliding across.
    const gt = (this.time * 0.07) % 1;
    const gxp = x + Math.round(gt * (w + 12)) - 6;
    const gyp = y + 18 + Math.round(Math.sin(this.time * 0.6) * 3);
    const flap = Math.sin(this.time * 3.5) > 0 ? 1 : 0;
    for (const [ox, oy] of [[-2, -flap], [-1, 0], [0, 1], [1, 0], [2, -flap]] as const) {
      const px = gxp + ox;
      if (px >= x && px < x + w) g.pixel(px, gyp + oy, "6");
    }
    // Mullions, and light on the panes.
    g.rect(x + Math.floor(w / 2), y, 1, h, "0");
    g.rect(x, y + Math.floor(h / 2), w, 1, "0");
    g.rect(x + Math.floor(w / 2) + 1, y, 1, h, "c");
    g.rect(x, y + Math.floor(h / 2) + 1, w, 1, "c");
    g.ctx.globalAlpha = 0.25;
    for (let k = 0; k < 4; k++) g.rect(x + 3 + k, y + 3 + k * 2, 1, 6, "6");
    g.ctx.globalAlpha = 1;
    g.rect(x - 5, y + h + 2, w + 10, 3, "0");
    g.rect(x - 4, y + h + 2, w + 8, 1, "e");
    g.rect(x - 4, y + h + 3, w + 8, 1, "c");
    g.rectA(x - 4, y + h + 5, w + 8, 2, "0", 0.25);
  }

  /** Pennants made from offcuts, on a line under the card; they stir in the draught from the window. */
  private drawBunting(g: Gfx): void {
    const geo = this.geo();
    const y = CARD_Y + CARD_H + 4;
    // Only where the board leaves room.
    if (geo.fy - y < 14) return;
    // The string sags in a gentle curve; runs of pixels at the same height are drawn as one rect.
    const sag = (x: number) => y + Math.round(Math.sin((x / g.w) * Math.PI) * 3);
    for (let x0 = 0, x = 1; x <= g.w; x++) {
      if (x === g.w || sag(x) !== sag(x0)) {
        g.rect(x0, sag(x0), x - x0, 1, "a");
        x0 = x;
      }
    }
    this.flags.forEach((f, k) => {
      const x = 4 + k * 12;
      const top = y + Math.round(Math.sin(((x + 3) / g.w) * Math.PI) * 3) + 1;
      const sw = sway(this.time * 0.5, x * 2 + f.ph, 1);
      // A flag takes one of a dozen looks (colour and sway), each cached as a tiny image.
      if (Layer.enabled) g.ctx.drawImage(flagImage(f.c, sw), x - 1, top);
      else paintFlag(g, x, top, f.c, sw);
    });
  }

  /** Spools, shears and a bolt of canvas on the floor, where tall screens leave room. */
  private drawFloorProps(g: Gfx, fy: number): void {
    const geo = this.geo();
    // They stand against the wall, so they need a little room under the frame.
    if (fy - (geo.fy + geo.fh + 3) < 12) return;
    g.ellipse(22, fy + 1, 12, 1.5, "0", 0.25);
    g.sprite("sl_bolt", 12, fy - 5);
    g.ellipse(g.w - 30, fy + 1, 4, 1, "0", 0.25);
    g.sprite(SPOOLS[0], g.w - 34, fy - 8);
    g.ellipse(g.w - 20, fy + 1, 4, 1, "0", 0.25);
    g.sprite(SPOOLS[2], g.w - 24, fy - 8);
    g.sprite(SPOOLS[1], g.w - 29, fy - 17);
    g.ellipse(g.w - 44, fy + 1, 5, 1, "0", 0.25);
    g.sprite("sl_pins", g.w - 49, fy - 7);
  }

  private drawTopBar(g: Gfx): void {
    topBar.draw(g, "SAIL LOFT", "5", this.counters());
  }

  private drawCard(g: Gfx): void {
    const p = this.party;
    const x = 4;
    const w = g.w - 8;
    const h = CARD_H;
    let y = CARD_Y;
    const puzzle = this.viewPuzzle();
    let thanks = false;
    if (p) {
      if (p.t >= p.done) {
        thanks = true;
        const k = p.t - p.done;
        // A small happy hop, then up and away when moving on.
        y -= k < 0.3 ? Math.round(Math.sin((k / 0.3) * Math.PI) * 3) : 0;
        if (p.leaving !== null) y -= Math.round(easeInQuad(clamp01((p.t - p.leaving) / SLIDE_OUT)) * 70);
      }
    } else if (this.cardT < 0.5) {
      y -= Math.round((1 - easeOutBack(clamp01(this.cardT / 0.5))) * 60);
    }
    g.rectA(x + 2, y + h + 1, w - 4, 2, "0", 0.35);
    g.panel(x, y, w, h, thanks ? "p" : "f", thanks ? "n" : "a");
    if (thanks) {
      g.text(`${puzzle.patron}:`, x + 8, y + 7, "n");
      g.text("JUST WHAT I WANTED!", x + 8, y + 16, "n");
      g.sprite("ui_heart", x + w - 14, y + 13 + Math.round(Math.sin(this.time * 4)), { center: true });
      return;
    }
    // The sailor's order on the left, the payment on the right.
    g.sprite("sl_sign", x + 3, y + 7);
    const tx = x + 22;
    const n = widthOf(puzzle.rows);
    g.text(puzzle.patron, tx, y + 5, "a");
    g.text(`${n}X${n}`, x + w - 38, y + 5, "d", { align: "right" });
    g.text("A SAIL FOR", tx, y + 13, "c");
    g.text(puzzle.boat, tx, y + 20, "c");
    g.rect(x + w - 34, y + 4, 1, h - 8, "e");
    const items = entries(puzzle.reward);
    items.forEach(([id, amount], k) => {
      const ry = y + (items.length === 1 ? 11 : 6 + k * 10);
      g.sprite(RESOURCES[id].icon, x + w - 28, ry);
      g.text(String(amount), x + w - 18, ry + 1, "a");
    });
  }

  /** Horizontal offset of the board for sliding in and out. */
  private boardOffset(): number {
    const p = this.party;
    if (p && p.leaving !== null) return -Math.round(easeInQuad(clamp01((p.t - p.leaving) / SLIDE_OUT)) * 200);
    if (this.enterT < SLIDE_IN) return Math.round((1 - easeOutQuad(clamp01(this.enterT / SLIDE_IN))) * 200);
    return 0;
  }

  private drawBoard(g: Gfx): void {
    const geo = this.geo();
    const off = this.boardOffset();
    if (off !== 0) {
      g.ctx.save();
      g.ctx.translate(off, 0);
    }
    this.drawFrame(g, geo);
    this.drawClues(g, geo);
    this.drawGrid(g, geo);
    if (off !== 0) g.ctx.restore();
  }

  /** The wooden stretcher with the canvas laced into it. */
  private drawFrame(g: Gfx, geo: Geo): void {
    const { fx, fy, fw, fh } = geo;
    g.rectA(fx + 2, fy + fh, fw - 2, 3, "0", 0.3);
    g.rect(fx, fy, fw, fh, "0");
    g.rect(fx + 1, fy + 1, fw - 2, fh - 2, "d");
    g.rect(fx + 1, fy + 1, fw - 2, 1, "e");
    g.rect(fx + 1, fy + 1, 1, fh - 2, "e");
    g.rect(fx + 1, fy + fh - 2, fw - 2, 1, "c");
    g.rect(fx + fw - 2, fy + 1, 1, fh - 2, "c");
    // Wood grain.
    for (let k = 0; k < 3; k++) {
      g.rect(fx + 8 + k * 31, fy + 2, 6, 1, "c");
      g.rect(fx + 16 + k * 29, fy + fh - 3, 5, 1, "b");
    }
    // Pegs in the corners.
    for (const [px, py] of [[fx + 1, fy + 1], [fx + fw - 4, fy + 1], [fx + 1, fy + fh - 4], [fx + fw - 4, fy + fh - 4]] as const) {
      g.rect(px, py, 3, 3, "b");
      g.pixel(px, py, "c");
    }
    // The canvas inside, cream with its edge folded over.
    const ix = fx + FRAME;
    const iy = fy + FRAME;
    g.rect(ix - 1, iy - 1, fw - FRAME * 2 + 2, fh - FRAME * 2 + 2, "0");
    g.rect(ix, iy, fw - FRAME * 2, fh - FRAME * 2, "f");
    g.rect(ix, iy, fw - FRAME * 2, 1, "6");
    // Lacing along the top and left: little stitches binding the canvas to the frame.
    for (let x = ix + 3; x < fx + fw - FRAME - 2; x += 6) g.rect(x, fy + 1, 1, FRAME - 1, "r");
    for (let y = iy + 3; y < fy + fh - FRAME - 2; y += 6) g.rect(fx + 1, y, FRAME - 1, 1, "r");
  }

  /** Row clues left of the grid, column clues above; matched clues fade back. */
  private drawClues(g: Gfx, geo: Geo): void {
    const p = this.party;
    // Clues fade away as the picture appears.
    const fade = p ? clamp01((p.t - p.at) / 0.4) : 0;
    if (fade >= 1) {
      this.drawBanner(g, geo, p!);
      return;
    }
    const cells = this.viewCells();
    const { n, cell, gx, gy, clues } = geo;
    const st = this.stroke;
    const focusR = st ? Math.floor(st.at / n) : -1;
    const focusC = st ? st.at % n : -1;
    const h = this.shownHint;
    const pulse = Math.sin(this.hintT * 8) > -0.3;
    // Strips behind the clues, one per line, every other one shaded so the eye can follow it to the grid.
    for (let k = 0; k < n; k++) {
      const ry = gy + k * cell + 1;
      const cx = gx + k * cell + 1;
      const rowFocus = k === focusR || (h?.kind === "step" && h.row && h.line === k && pulse);
      const colFocus = k === focusC || (h?.kind === "step" && !h.row && h.line === k && pulse);
      g.rect(gx - PAD - geo.rowW - 1, ry, geo.rowW + PAD, cell - 1, rowFocus ? "g" : k % 2 ? "e" : "f");
      g.rect(cx, gy - PAD - geo.colH - 1, cell - 1, geo.colH + PAD, colFocus ? "g" : k % 2 ? "e" : "f");
      for (const key of [`r${k}`, `c${k}`]) {
        const t = this.glints.get(key);
        if (t === undefined || t > 0.25) continue;
        if (key[0] === "r") g.rect(gx - PAD - geo.rowW - 1, ry, geo.rowW + PAD, cell - 1, "6");
        else g.rect(cx, gy - PAD - geo.colH - 1, cell - 1, geo.colH + PAD, "6");
      }
    }
    if (fade > 0) {
      // Let the canvas show through as the clues fade.
      g.rectA(gx - PAD - geo.rowW - 1, gy, geo.rowW + PAD, geo.size, "f", fade);
      g.rectA(gx, gy - PAD - geo.colH - 1, geo.size, geo.colH + PAD, "f", fade);
      if (fade > 0.5) return;
    }
    const ty = Math.floor((cell - 1 - 5) / 2) + 1;
    for (let r = 0; r < n; r++) {
      const done = sameRuns(runsOf(cells.slice(r * n, r * n + n)), clues.rows[r]!);
      const nums = clues.rows[r]!.length ? clues.rows[r]! : [0];
      let x = gx - PAD - rowClueWidth(clues.rows[r]!);
      for (const v of nums) {
        g.text(String(v), x, gy + r * cell + ty, done ? "d" : "a");
        x += textWidth(String(v)) + CLUE_GAP;
      }
    }
    for (let c = 0; c < n; c++) {
      const line = Array.from({ length: n }, (_, r) => cells[r * n + c]!);
      const done = sameRuns(runsOf(line), clues.cols[c]!);
      const nums = clues.cols[c]!.length ? clues.cols[c]! : [0];
      const cx = gx + c * cell + Math.ceil(cell / 2);
      nums.forEach((v, k) => {
        const y = gy - PAD - (nums.length - k) * CLUE_LINE + 1;
        g.text(String(v), cx, y, done ? "d" : "a", { align: "center" });
      });
    }
  }

  /** After the reveal, the picture's name on a ribbon where the column clues were. */
  private drawBanner(g: Gfx, geo: Geo, p: Celebration): void {
    const k = clamp01((p.t - p.done) / 0.35);
    if (k <= 0) return;
    const text = `${p.puzzle.name.toUpperCase()}!`;
    const w = textWidth(text) + 12;
    const cx = geo.gx + Math.floor(geo.size / 2);
    const x = Math.round(Math.max(geo.fx + 2, Math.min(geo.fx + geo.fw - 2 - w, cx - w / 2)));
    const y = geo.gy - PAD - Math.floor(geo.colH / 2) - 6 - Math.round((1 - easeOutBack(k)) * 6);
    // Ribbon tails.
    g.rect(x - 3, y + 3, 5, 8, "0");
    g.rect(x - 2, y + 4, 3, 6, "j");
    g.rect(x + w - 2, y + 3, 5, 8, "0");
    g.rect(x + w - 1, y + 4, 3, 6, "j");
    g.panel(x, y, w, 12, "i", "0", "k");
    g.text(text, x + w / 2, y + 4, "6", { align: "center", shadow: "j" });
  }

  private drawGrid(g: Gfx, geo: Geo): void {
    const { n, cell, gx, gy, size } = geo;
    const cells = this.viewCells();
    const p = this.party;
    const cs = cell - 1;
    // Grid lines: thin, with a darker line every five squares so counting is easy. Only on boards
    // that split evenly into fives: on a 6x6 to 9x9 it would just set off a lone short strip.
    g.rect(gx, gy, size, size, "r");
    for (let k = 5; k < n && n % 5 === 0; k += 5) {
      g.rect(gx + k * cell, gy, 1, size, "c");
      g.rect(gx, gy + k * cell, size, 1, "c");
    }
    g.frame(gx - 1, gy - 1, size + 2, size + 2, "a");
    const st = this.stroke;
    for (let i = 0; i < n * n; i++) {
      const pos = this.cellPos(i, geo);
      const r = Math.floor(i / n);
      const c = i % n;
      if (p && p.t >= p.at + (r + c) * WAVE) {
        this.drawRevealed(g, geo, p, i, pos);
        continue;
      }
      const m = cells[i]!;
      const pop = this.pops.get(i);
      // A changed square swells by a pixel for a moment.
      const grow = pop !== undefined && pop >= 0 && pop < 0.09 ? 1 : 0;
      if (m === FILL) this.drawStitch(g, pos.x - grow, pos.y - grow, cs + grow * 2);
      else {
        g.rect(pos.x, pos.y, cs, cs, "f");
        if (cs >= 9) g.pixel(pos.x + 1, pos.y + 1, "6");
        if (m === CROSS) this.drawCross(g, pos.x - grow, pos.y - grow, cs + grow * 2);
      }
    }
    if (p) this.drawOutline(g, geo, p);
    // Faint guides along the row and column under the finger.
    if (st) {
      const fr = Math.floor(st.at / n);
      const fc = st.at % n;
      g.rectA(gx + 1, gy + fr * cell + 1, size - 2, cs, "g", 0.12);
      g.rectA(gx + fc * cell + 1, gy + 1, cs, size - 2, "g", 0.12);
      if (st.cells.length > 1) this.drawCount(g, st.cells.length, this.cellPos(st.at, geo), cs);
    }
    this.drawHintMark(g, geo);
  }

  /** Ink outline around the revealed picture, on the grid lines between stitched and plain squares (see docs/art-style.md). */
  private drawOutline(g: Gfx, geo: Geo, p: Celebration): void {
    const { n, cell, gx, gy } = geo;
    const rows = p.puzzle.rows;
    const on = (r: number, c: number) => r >= 0 && c >= 0 && r < n && c < n && rows[r]![c] !== ".";
    const shown = (r: number, c: number) => p.t >= p.at + (r + c) * WAVE + TURN * 0.4;
    for (let r = 0; r < n; r++) {
      for (let c = 0; c < n; c++) {
        if (!on(r, c) || !shown(r, c)) continue;
        const x = gx + c * cell;
        const y = gy + r * cell;
        if (!on(r - 1, c)) g.rect(x, y, cell + 1, 1, "0");
        if (!on(r + 1, c)) g.rect(x, y + cell, cell + 1, 1, "0");
        if (!on(r, c - 1)) g.rect(x, y, 1, cell + 1, "0");
        if (!on(r, c + 1)) g.rect(x + cell, y, 1, cell + 1, "0");
      }
    }
  }

  /** A stitched square: raised navy thread with a cross-stitch texture on bigger squares. */
  private drawStitch(g: Gfx, x: number, y: number, s: number): void {
    g.rect(x, y, s, s, THREAD.base);
    g.rect(x, y, s, 1, THREAD.hi);
    g.rect(x, y, 1, s, THREAD.hi);
    g.rect(x, y + s - 1, s, 1, THREAD.dark);
    g.rect(x + s - 1, y, 1, s, THREAD.dark);
    if (s >= 10) {
      // Two little diagonal stitches.
      const m = Math.floor(s / 2);
      g.pixel(x + m - 1, y + m - 1, THREAD.hi);
      g.pixel(x + m, y + m, THREAD.hi);
      g.pixel(x + m - 1, y + m, THREAD.dark);
    }
  }

  private drawCross(g: Gfx, x: number, y: number, s: number): void {
    const inset = Math.max(2, Math.floor(s / 4));
    const len = s - inset * 2;
    for (let k = 0; k < len; k++) {
      g.pixel(x + inset + k, y + inset + k, "c");
      g.pixel(x + s - 1 - inset - k, y + inset + k, "c");
    }
  }

  /** How many squares the drag covers, in a little tag above the finger. */
  private drawCount(g: Gfx, count: number, pos: Point, cs: number): void {
    const s = String(count);
    const w = textWidth(s) + 6;
    const x = Math.round(pos.x + cs / 2 - w / 2);
    const y = pos.y - 14;
    g.panel(x, y, w, 10, "1", "0", "2");
    g.text(s, x + w / 2, y + 3, "g", { align: "center" });
  }

  /** A square of the finished picture, in its own colour; the grid line under it disappears too. */
  private drawRevealed(g: Gfx, geo: Geo, p: Celebration, i: number, pos: Point): void {
    const { n, cell } = geo;
    const r = Math.floor(i / n);
    const c = i % n;
    const ch = p.puzzle.rows[r]![c]!;
    const t = p.t - p.at - (r + c) * WAVE;
    // Squares cover the line to their right and below, so the picture becomes one image.
    const w = cell - (c === n - 1 ? 1 : 0);
    const h = cell - (r === n - 1 ? 1 : 0);
    if (t < TURN * 0.4) {
      // A white flash as the square turns.
      g.rect(pos.x - 1, pos.y - 1, cell + 1, cell + 1, ch === "." ? "f" : "6");
      return;
    }
    g.rect(pos.x - 1, pos.y - 1, w + 1, h + 1, ch === "." ? "f" : (ch as PaletteKey));
    // Once all done, a sheen sweeps across the picture now and then.
    const since = p.t - p.done;
    if (since > 0 && ch !== ".") {
      const band = ((since * 14) % (n * 3 + 10)) - 5;
      if (Math.abs(r + c - band) < 0.8) g.rectA(pos.x - 1, pos.y - 1, w + 1, h + 1, "6", 0.35);
    }
  }

  private drawHintMark(g: Gfx, geo: Geo): void {
    const h = this.shownHint;
    if (!h || this.party) return;
    const pos = this.cellPos(h.cell, geo);
    const cs = geo.cell - 1;
    const on = Math.sin(this.hintT * 8) > -0.3;
    if (h.kind === "mistake") {
      // A gentle shake around the square that does not belong.
      const dx = this.hintT < 0.4 ? Math.round(Math.sin(this.hintT * 45) * 1.5 * (1 - this.hintT / 0.4)) : 0;
      g.frame(pos.x - 3 + dx, pos.y - 3, cs + 6, cs + 6, "0");
      g.frame(pos.x - 2 + dx, pos.y - 2, cs + 4, cs + 4, on ? "i" : "k");
      g.frame(pos.x - 1 + dx, pos.y - 1, cs + 2, cs + 2, on ? "i" : "k");
      return;
    }
    // The square to fill (a ghost stitch) or mark (a ghost x), framed in gold.
    if (on) {
      if (h.fill) {
        g.ctx.globalAlpha = 0.5;
        this.drawStitch(g, pos.x, pos.y, cs);
        g.ctx.globalAlpha = 1;
      }
      else this.drawCross(g, pos.x, pos.y, cs);
    }
    g.frame(pos.x - 2, pos.y - 2, cs + 4, cs + 4, "0");
    g.frame(pos.x - 1, pos.y - 1, cs + 2, cs + 2, on ? "g" : "h");
  }

  private drawInfo(g: Gfx): void {
    const y = g.h - 32;
    const p = this.party;
    let text: string;
    const h = this.shownHint;
    if (p) text = p.t >= p.done ? "STITCHED TO PERFECTION!" : "";
    else if (h?.kind === "mistake") text = "THIS SQUARE DOESN'T BELONG";
    else if (h?.kind === "step") text = `${h.row ? "ROW" : "COLUMN"} ${h.line + 1} DECIDES THIS ONE`;
    else if (this.stroke) text = this.stroke.to === BLANK ? "UNPICKING" : this.stroke.to === CROSS ? "MARKING PLAIN CANVAS" : "STITCHING";
    else if (this.sl.solved < 2 && this.sl.history.length === 0) text = "DRAG TO STITCH TO THE NUMBERS";
    else if (this.mode === CROSS) text = "MARK SQUARES THAT STAY PLAIN";
    else text = `SAIL ${this.sl.solved + 1}`;
    g.text(text, g.w / 2, y, "f", { align: "center", shadow: "0" });
  }
}
