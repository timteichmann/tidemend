// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The trades' tutorials, played live (see trades/lesson.ts): the keeper
 * talks in a small box at the top of the screen (or the foot, when the cue
 * is up there; in the side column on a screen on its side) while the trade's
 * own screen runs on a clean practice board. The spot to tap, or the drag
 * to make, is lit up with the rest of the screen dimmed a little, and a hand
 * shows the move. Only that move gets through; Skip ends the tutorial at
 * any time.
 *
 * Practice is played in a copy of the game state: nothing in it is saved,
 * paid or counted (see Game.practice). Ending the lesson puts the real state
 * back and opens the trade afresh, as the player left it.
 *
 * Input passes through here on its way to the scenes, under the guide's
 * dialog (menu/guide.ts), which also draws and updates the lesson beneath it.
 */
import { hostOf, type Character } from "../core/characters";
import type { Game } from "../core/game";
import type { GameState } from "../core/state";
import { drawPortrait, PORTRAIT_H, PORTRAIT_W } from "../art/portraits";
import { audio } from "../engine/audio";
import type { Point } from "../engine/display";
import { LINE_H, textWidth, wrapText } from "../engine/font";
import { CalmClock } from "../engine/fx";
import type { Gfx } from "../engine/gfx";
import { t } from "../engine/i18n";
import type { PointerHandler } from "../engine/input";
import { getMotion } from "../engine/motion";
import type { Scene } from "../engine/scene";
import { defineSprite } from "../engine/sprites";
import { Button, ButtonGroup, drawPaper } from "../engine/ui";
import { grow, overlaps, type Cue, type Lesson, type LessonStep, type Rect } from "../trades/lesson";
import { getTrade } from "../trades/registry";
import { storeTrade } from "../trades/stage";
import { idleFace } from "./dialog";

/** Letters typed per second, as in the guide. */
const TYPE_RATE = 55;
const TALK_RATE = 7;
/** Seconds a drag cue's hand takes from one end to the other, and rests at each. */
const DRAG_GLIDE = 0.9;
const DRAG_REST = 0.35;
/** The box's padding. */
const PAD = 5;
const BTN_H = 13;
const NEXT_W = 50;
/** The first line of words, under the name, from the box's top; upright, Skip beside the name needs a little more room. */
const TEXT_Y = PAD + 11;
const TEXT_Y_SKIP = PAD + 13;
/** How far a cue's frame reaches past it (see drawRing). */
const RING = 2;

const HAND_H = 12;
/** A hand pointing up, its fingertip at (3, 0). */
defineSprite("lesson_hand", [
  "..00.....",
  ".0660....",
  ".0660....",
  ".0660....",
  ".066000..",
  ".06606600",
  "006606670",
  "066666670",
  "066666670",
  ".06666670",
  "..066670.",
  "...0000..",
]);

/** A scene that can be practised on: its puzzle's state (see TradeScene.lessonState). */
interface Practised extends Scene {
  readonly lessonState: unknown;
  /** On its side, where the box goes (see TradeScene.lessonSide). */
  lessonSide?(): Rect | null;
  /** Its buttons on the screen (see TradeScene.lessonButtons), for the box on its side to stop above. */
  lessonButtons?(): Rect[];
}

interface Running {
  trade: string;
  /** The key the lesson counts as seen under: the trade, or "trade:topic" (see Guide.open). */
  key: string;
  lesson: Lesson<Practised>;
  host: Character;
  /** The real game state, put back at the end. */
  real: GameState;
  tide: boolean;
  scene: Practised;
  step: number;
  /** The puzzle as the step began, for putting it back after a wrong move. */
  start: string;
  /** Seconds left of a finished step's playing out, or -1 while it is still to be done. */
  settle: number;
  /** Said "not quite" over this step. */
  oops: boolean;
  /** Seconds the puzzle has been changed without the step being done. */
  changed: number;
}

export class Lessons implements PointerHandler {
  private run: Running | null = null;
  private typed = 0;
  private talk = 0;
  private calm = new CalmClock();
  /** Time on the current step, for the hand's movement. */
  private stepT = 0;
  private ui = new ButtonGroup();
  /** Where the current press went: to the scene, or to nothing. */
  private pressed: "scene" | "box" | null = null;
  private unsubscribe: (() => void) | null = null;

  constructor(private game: Game, private scenes: PointerHandler) {}

  get active(): boolean {
    return this.run !== null;
  }

  /** The lesson of a trade (of its part on show, `topic`), if it has one. */
  static of(tradeId: string, topic: string | null): Lesson | undefined {
    const trade = getTrade(tradeId);
    if (topic) return trade?.lessons?.[topic];
    return trade?.lesson;
  }

  /** Start the lesson `l` of trade `tradeId`, counted as seen under `key` once over. */
  start(tradeId: string, key: string, l: Lesson): void {
    const host = hostOf(tradeId);
    const trade = getTrade(tradeId);
    if (!host || !trade) return;
    this.drop();
    const game = this.game;
    this.scenes.pointerCancel();
    const real = game.state;
    const tide = game.tideTrade === tradeId;
    game.state = structuredClone(real);
    game.practice = true;
    game.tideTrade = null;
    game.stats.setTrade(null);
    const lesson = l as unknown as Lesson<Practised>;
    lesson.setup(game);
    const scene = trade.createScene(game) as Practised;
    this.run = { trade: tradeId, key, lesson, host, real, tide, scene, step: 0, start: "", settle: -1, oops: false, changed: 0 };
    game.scenes.go(scene);
    this.unsubscribe = game.display.onResize(() => this.layout());
    this.turnTo(0);
  }

  /**
   * End the lesson: the real state comes back and the trade opens as it was.
   * `seen` counts it as heard, so it doesn't play again by itself.
   */
  end(seen = true): void {
    const r = this.run;
    if (!r) return;
    this.run = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.ui.clear();
    this.pressed = null;
    const game = this.game;
    game.state = r.real;
    game.practice = false;
    if (seen && !game.state.seenGuides.includes(r.key)) {
      game.state.seenGuides.push(r.key);
      game.save();
    }
    if (game.trade === r.trade) game.openTrade(r.trade, r.tide);
  }

  /** Put the lesson away without opening the trade again (leaving it, or a new state coming in). */
  drop(): void {
    const r = this.run;
    if (!r) return;
    this.run = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.ui.clear();
    this.game.state = r.real;
    this.game.practice = false;
  }

  private get step(): LessonStep<Practised> | undefined {
    const r = this.run;
    return r ? r.lesson.steps[r.step] : undefined;
  }

  private turnTo(k: number): void {
    const r = this.run!;
    r.step = k;
    r.settle = -1;
    r.oops = false;
    r.changed = 0;
    r.start = JSON.stringify(r.scene.lessonState);
    this.stepT = 0;
    this.typed = getMotion() === "off" ? Infinity : 0;
    this.talk = 0;
    this.layout();
  }

  private next(): void {
    const r = this.run!;
    if (r.step + 1 < r.lesson.steps.length) this.turnTo(r.step + 1);
    else this.end();
  }

  /** The step's board back as it began, after a move that wasn't the one asked for. */
  private retry(): void {
    const r = this.run!;
    const trade = getTrade(r.trade)!;
    storeTrade(this.game, r.trade, JSON.parse(r.start));
    r.scene = trade.createScene(this.game) as Practised;
    this.game.scenes.go(r.scene);
    const k = r.step;
    this.turnTo(k);
    r.oops = true;
    audio.sfx("invalid");
  }

  /** The scene is on screen and settled, so its cue can be worked out. */
  private get ready(): boolean {
    const r = this.run;
    return !!r && this.game.scenes.current === r.scene && !this.game.scenes.busy;
  }

  /** The step on show, from 0; -1 with no lesson running. */
  get stepIndex(): number {
    return this.run?.step ?? -1;
  }

  /** The step's cue as it stands (null while its move plays out, or it has none). */
  cue(): Cue | null {
    const s = this.step;
    if (!s?.cue || !this.ready || this.run!.settle >= 0) return null;
    return s.cue(this.run!.scene);
  }

  // ---- the box ----

  private text(): string {
    const s = this.step;
    if (!s) return "";
    return this.run!.oops ? `${t("Not quite. Let's try that again.")} ${t(s.say)}` : t(s.say);
  }

  /** The step has a move to make, rather than a Next to tap. */
  private get acts(): boolean {
    return !!this.step?.done || !!this.step?.moves;
  }

  private get textY(): number {
    return this.frame() ? TEXT_Y : TEXT_Y_SKIP;
  }

  /**
   * The words in lines for a box `w` wide: beside the portrait while they
   * are level with it, under it as wide as the box.
   */
  private lines(w: number): string[] {
    const narrow = w - 2 * PAD - PORTRAIT_W - 5;
    const wide = w - 2 * PAD;
    const out: string[] = [];
    let line = "";
    for (const word of this.text().split(" ")) {
      const room = this.textY + out.length * LINE_H < PAD + PORTRAIT_H + 2 ? narrow : wide;
      const next = line ? `${line} ${word}` : word;
      if (line && textWidth(next) > room) {
        out.push(line);
        line = word;
      } else line = next;
    }
    if (line) out.push(line);
    // A word too long for any line is wrapped within it by the usual means.
    return out.flatMap((l) => (textWidth(l) > wide ? wrapText(l, wide) : [l]));
  }

  /** Where line `i` starts, from the box's left. */
  private lineX(i: number): number {
    return this.textY + i * LINE_H < PAD + PORTRAIT_H + 2 ? PAD + PORTRAIT_W + 5 : PAD;
  }

  /** Upright, the Next button fits beside the last line of words, `w` being the box's width. */
  private nextBeside(lines: readonly string[], w: number): boolean {
    const i = lines.length - 1;
    return i > 0 && !this.frame() && this.lineX(i) + textWidth(lines[i]!) + 6 <= w - PAD - NEXT_W;
  }

  /** How tall a box `bw` wide is with the step's words. */
  private boxH(bw: number): number {
    const F = this.frame();
    const lines = this.lines(bw);
    const textH = this.textY + lines.length * LINE_H;
    // On its side Skip is in the foot row (the keeper's name takes the top), with Next if there is one.
    if (F || (!this.acts && !this.nextBeside(lines, bw))) {
      return Math.max(F ? 66 : 0, PORTRAIT_H + 2 * PAD + (this.acts ? 0 : BTN_H - 4), textH + BTN_H + (F ? 3 : 1) + PAD - 2);
    }
    return Math.max(PORTRAIT_H + 2 * PAD, textH + (this.acts ? PAD - 2 : BTN_H + PAD - LINE_H - 1));
  }

  /**
   * The box: at the top, or at the foot if the cue is up there; in the side
   * column on its side, or over the play area if it can't keep off the cue there.
   */
  private box(): Rect {
    const { w, h } = this.game.display;
    const F = this.frame();
    const x = F ? F.x : 4;
    const bw = F ? F.w : w - 8;
    const bh = this.boxH(bw);
    const top = F ? F.y : 19;
    const foot = F ? F.y + F.h - bh : h - bh - 2;
    const box = { x, y: top, w: bw, h: bh };
    const cue = this.keepClear();
    const free = (r: Rect) => !cue.some((c) => overlaps(c, r));
    if (!free(box)) {
      const low = { ...box, y: foot };
      if (!F || free(low)) return low;
      const px = F.x + F.w + 10;
      const pw = Math.min(172, w - px - 4);
      const ph = this.boxH(pw);
      const over = { x: px + Math.floor((w - 4 - px - pw) / 2), y: h - ph - 6, w: pw, h: ph };
      return free(over) ? over : low;
    }
    if (F) {
      // On its side, the box hides the order card under it altogether (SIDE_CARD_H, and its shadow).
      // Down to the next of the scene's buttons that it can stop above whole, with
      // whatever it reaches into (the hint line, the Tavern's signs) hidden whole rather than cut through.
      const column = (this.run?.scene.lessonButtons?.() ?? []).filter((r) => r.x < x + bw && r.x + r.w > x);
      let bottom = top + bh;
      let stop = F.y + F.h;
      for (let k = 0; k < column.length; k++) {
        stop = Math.min(F.y + F.h, ...column.filter((r) => r.y - 1 >= bottom).map((r) => r.y - 1));
        const cut = column.filter((r) => r.y < stop && r.y + r.h > bottom);
        if (!cut.length) break;
        bottom = Math.max(...cut.map((r) => r.y + r.h + 1));
      }
      const tall = { ...box, h: Math.max(bh, stop - top) };
      if (free(tall)) return tall;
    }
    return box;
  }

  /** The side column's room, on a screen on its side; null upright. */
  private frame(): Rect | null {
    const { w, h } = this.game.display;
    if (w <= h) return null;
    const own = this.run?.scene.lessonSide?.();
    if (own) return own;
    const sw = Math.max(112, Math.min(148, Math.round(w * 0.3)));
    return { x: 4, y: 21, w: sw - 10, h: h - 25 };
  }

  /** What the cue lights up. */
  private litRects(): Rect[] {
    const c = this.cue();
    if (!c) return [];
    return [...(c.show ?? touchRects(c)), ...[c.look ?? []].flat()];
  }

  /** What the box must not cover: all that is lit, frames and all, and wherever the finger goes. */
  private keepClear(): Rect[] {
    const c = this.cue();
    return c ? [...this.litRects().map((r) => grow(r, RING)), ...touchRects(c)] : [];
  }

  /** The box the buttons were laid out for, to lay them out again when it moves. */
  private laidOut = "";

  private layout(): void {
    this.ui.clear();
    if (!this.run) return;
    const b = this.box();
    this.laidOut = JSON.stringify(b);
    const sw = textWidth(t("Skip")) + 8;
    const footSkip = !!this.frame();
    const sx = footSkip ? b.x + PAD : b.x + b.w - PAD - sw;
    const sy = footSkip ? b.y + b.h - PAD - BTN_H : b.y + 2;
    this.ui.add(new Button(sx, sy, sw, BTN_H, t("Skip"), () => this.end(), { style: "quiet" }));
    if (!this.acts) {
      const last = this.run.step + 1 >= this.run.lesson.steps.length;
      const label = last ? t("Let's go") : t("Next");
      this.ui.add(new Button(b.x + b.w - PAD - NEXT_W, b.y + b.h - PAD - BTN_H, NEXT_W, BTN_H, label, () => this.next(), { style: "primary" }));
    }
  }

  // ---- input: the lesson lets through only the move it asks for ----

  pointerDown(p: Point): void {
    if (!this.run) return this.scenes.pointerDown(p);
    this.pressed = null;
    if (this.ui.down(p)) return;
    const b = this.box();
    if (inside(p, b)) {
      this.pressed = "box";
      return;
    }
    const c = this.cue();
    const from = c?.tap ?? c?.drag?.[0];
    if (from && inside(p, from, 2)) {
      this.pressed = "scene";
      this.scenes.pointerDown(p);
    }
  }

  pointerMove(p: Point): void {
    if (!this.run) return this.scenes.pointerMove(p);
    this.ui.move(p);
    if (this.pressed === "scene") this.scenes.pointerMove(p);
  }

  pointerUp(p: Point): void {
    if (!this.run) return this.scenes.pointerUp(p);
    const was = this.pressed;
    this.pressed = null;
    if (this.ui.up(p)) return;
    if (was === "box") {
      // A tap on the words types them out, or (with nothing to do) turns to the next.
      if (!this.done) this.typed = Infinity;
      else if (!this.acts) {
        audio.sfx("tap");
        this.next();
      }
      return;
    }
    if (was !== "scene") return;
    const c = this.cue();
    const to = c?.tap ?? c?.drag?.[1];
    if (to && inside(p, to, 2)) this.scenes.pointerUp(p);
    else this.scenes.pointerCancel();
  }

  wheel(p: Point, dy: number): void {
    if (!this.run) this.scenes.wheel?.(p, dy);
  }

  pointerCancel(): void {
    this.pressed = null;
    this.ui.cancel();
    this.scenes.pointerCancel();
  }

  // ---- time ----

  private get done(): boolean {
    return this.typed >= this.text().length;
  }

  get animating(): boolean {
    return this.active;
  }

  update(dt: number): void {
    const r = this.run;
    if (!r) return;
    this.calm.tick(dt);
    this.stepT += dt;
    if (!this.done) {
      this.typed += dt * TYPE_RATE;
      this.talk += dt;
    }
    if (r.settle < 0 && JSON.stringify(this.box()) !== this.laidOut) this.layout();
    const s = this.step;
    if (!(s?.done || s?.moves) || !this.ready) return;
    if (r.settle >= 0) {
      if ((r.settle -= dt) < 0) this.next();
      return;
    }
    const moved = JSON.stringify(r.scene.lessonState) !== r.start;
    if (s.moves ? moved : s.done!(r.scene)) {
      r.settle = s.settle ?? 0.5;
      this.ui.clear();
      return;
    }
    if (this.pressed !== "scene" && moved && (r.changed += dt) > (s.patience ?? 0)) this.retry();
  }

  // ---- drawing ----

  private face(): "open" | "blink" | "talk" {
    if (!this.done && Math.floor(this.talk * TALK_RATE) % 2 === 1) return "talk";
    return idleFace(this.calm.t);
  }

  draw(g: Gfx): void {
    const r = this.run;
    if (!r) return;
    const c = this.cue();
    const holes = this.litRects();
    if (holes.length) dimExcept(g, holes, 0.3);
    for (const h of holes) this.drawRing(g, h);
    if (c) this.drawHand(g, c);

    const b = this.box();
    drawPaper(g, b.x, b.y, b.w, b.h);
    g.shadow(b.x + PAD - 1, b.y + PAD - 1, PORTRAIT_W + 2, PORTRAIT_H + 2, 0.2);
    drawPortrait(g, r.host.id, b.x + PAD, b.y + PAD, this.face());
    g.text(t(r.host.name), b.x + PAD + PORTRAIT_W + 5, b.y + PAD, "c");
    let left = Math.floor(this.typed);
    this.lines(b.w).forEach((line, i) => {
      if (left <= 0) return;
      g.text(line.slice(0, left), b.x + this.lineX(i), b.y + this.textY + i * LINE_H, "a");
      left -= line.length + 1;
    });
    this.ui.draw(g);
  }

  /** A lit frame round a cue, blinking slowly (steady with motion off). */
  private drawRing(g: Gfx, h: Rect): void {
    const on = getMotion() === "off" || Math.floor(this.calm.t * 2) % 2 === 0;
    g.frame(h.x - 1, h.y - 1, h.w + 2, h.h + 2, "0");
    g.frame(h.x - 2, h.y - 2, h.w + 4, h.h + 4, on ? "g" : "h");
  }

  /**
   * The hand: pressing on a tap, gliding from one end of a drag to the other.
   * It points a little right of and below the middle, so what it points at
   * (a number, say) stays in sight.
   */
  private drawHand(g: Gfx, c: Cue): void {
    const still = getMotion() === "off";
    const spot = (r: Rect) => ({ x: r.x + Math.floor(r.w * 0.75), y: Math.min(r.y + Math.floor(r.h * 0.75), g.h - HAND_H - 1) });
    let at: Point;
    if (c.drag) {
      const a = spot(c.drag[0]);
      const b = spot(c.drag[1]);
      const period = DRAG_GLIDE + 2 * DRAG_REST;
      const k = still ? 0 : Math.min(1, Math.max(0, ((this.stepT % period) - DRAG_REST) / DRAG_GLIDE));
      const e = k * k * (3 - 2 * k);
      at = { x: Math.round(a.x + (b.x - a.x) * e), y: Math.round(a.y + (b.y - a.y) * e) };
    } else if (c.tap) {
      const m = spot(c.tap);
      at = { x: m.x, y: m.y + (still ? 0 : Math.floor(this.stepT * 2.5) % 2) };
    } else return;
    g.sprite("lesson_hand", at.x - 3, at.y);
  }
}

/** Where a cue takes the finger. */
function touchRects(c: Cue): Rect[] {
  return [...(c.tap ? [c.tap] : []), ...(c.drag ?? [])];
}

function inside(p: Point, r: Rect, slack = 0): boolean {
  return p.x >= r.x - slack && p.x < r.x + r.w + slack && p.y >= r.y - slack && p.y < r.y + r.h + slack;
}

/** Dim the screen but `holes`, in bands between the holes' top and bottom edges. */
function dimExcept(g: Gfx, holes: readonly Rect[], alpha: number): void {
  const ys = [...new Set([0, g.h, ...holes.flatMap((h) => [h.y, h.y + h.h])])].filter((y) => y >= 0 && y <= g.h).sort((a, b) => a - b);
  for (let i = 0; i + 1 < ys.length; i++) {
    const y0 = ys[i]!;
    const y1 = ys[i + 1]!;
    const cut = holes.filter((h) => h.y <= y0 && h.y + h.h >= y1).map((h) => [h.x, h.x + h.w] as const).sort((a, b) => a[0] - b[0]);
    let x = g.left;
    for (const [a, b] of cut) {
      if (a > x) g.rectA(x, y0, a - x, y1 - y0, "0", alpha);
      x = Math.max(x, b);
    }
    if (x < g.right) g.rectA(x, y0, g.right - x, y1 - y0, "0", alpha);
  }
}
