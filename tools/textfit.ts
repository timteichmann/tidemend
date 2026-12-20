// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Text fit: finds text that runs past the panel, card, button or tag it sits
 * on, past the edge of the screen, or over other text.
 *
 * It listens to every draw through Gfx's record-only hook (drawWatch in
 * src/engine/gfx.ts): texts, and the boxes they can sit on (panels, sprites
 * and filled rectangles). Each text's box is where its ink can reach (and
 * its shadow). Its container is the smallest box drawn before it, in the
 * same frame, that holds the middle of the text. Then:
 *
 * - overflow: the text's box is not inside its container;
 * - nobox: no container holds it, only the scene's backdrop;
 * - offscreen: it runs past the screen's edge;
 * - clipped: it is cut off sideways by a clip (cut off at the top or bottom
 *   is how scrolled lists look, and is fine);
 * - overlap: it overlaps another text drawn in the same frame;
 * - covered: something opaque drawn after it (a button, an icon) hides part of it;
 * - truncated: wrapped text had more lines than room, and the rest was left out (font.ts's upTo).
 *
 * Used by tools/textfit.test.ts (`npm run textfit`, every scene, size,
 * language and stress state) and tools/textfit-quick.test.ts (the worst
 * case at the design size, in `npm test`). Drawing must not be cached for
 * this (bake.ts's `caching.on = false`): a cached look is copied, not drawn.
 */
import { cutWatch, glyph, textWidth } from "../src/engine/font";
import { drawWatch, type Gfx } from "../src/engine/gfx";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export type FindingKind = "overflow" | "nobox" | "offscreen" | "clipped" | "overlap" | "covered" | "truncated";

export interface Finding {
  scene: string;
  lang: string;
  size: string;
  data: string;
  kind: FindingKind;
  text: string;
  box: Box;
  /** The container (overflow), the clip (clipped) or the other text's box (overlap). */
  other?: Box;
  otherText?: string;
  otherKind?: string;
  /** How far past, in pixels (for overlaps: the smaller side of the overlap). */
  px: number;
}

interface TextDraw {
  s: string;
  box: Box;
  /** Without the shadow: what overlaps are judged by. */
  ink: Box;
  clip: Box | null;
  /** Boxes drawn so far in the frame when the text was drawn. */
  under: number;
}

interface BoxDraw {
  kind: string;
  box: Box;
  /** Drawn see-through (a dark foot, a shadow, a dimmed backdrop): can hold text, but hides none. */
  seeThrough: boolean;
}

const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;
const contains = (b: Box, x: number, y: number) => x >= b.x && y >= b.y && x < b.x + b.w && y < b.y + b.h;
const past = (a: Box, b: Box) => Math.max(b.x - a.x, b.y - a.y, a.x + a.w - (b.x + b.w), a.y + a.h - (b.y + b.h), 0);

/** Where the ink of `s` can reach when drawn at (x, y): its width, and its tallest glyph (with descenders). */
function inkBox(s: string, x: number, y: number, scale: number, small: boolean): Box {
  let rows = 0;
  for (const ch of s) if (ch !== " ") rows = Math.max(rows, glyph(ch, small).rows.length);
  return { x, y, w: textWidth(s, small) * scale, h: rows * scale };
}

type Transform = { a: number; d: number; e: number; f: number };

/** Records one frame's draws on one canvas; check() then judges them. */
export class TextWatch {
  private texts: TextDraw[] = [];
  private boxes: BoxDraw[] = [];
  private cuts: { lines: readonly string[]; n: number }[] = [];
  /** Texts drawn somewhere else (into a cache), which can't be judged here. */
  baked: string[] = [];
  /** Every text judged, for the coverage counts. */
  textsSeen = 0;

  constructor(private ctx: unknown) {}

  install(): void {
    cutWatch.on = (lines, n) => this.cuts.push({ lines, n });
    drawWatch.on = {
      text: (g, s, x, y, scale, small, shadow) => {
        if (!s.trim()) return;
        if (g.ctx !== this.ctx) {
          this.baked.push(s);
          return;
        }
        const ink = this.map(g, inkBox(s, x, y, scale, small));
        const box = shadow ? { ...ink, h: ink.h + scale } : ink;
        this.texts.push({ s, box, ink, clip: this.clip(g), under: this.boxes.length });
      },
      box: (g, kind, x, y, w, h) => {
        if (g.ctx !== this.ctx || w <= 0 || h <= 0) return;
        // Only what the clip lets through is drawn.
        let box = this.map(g, { x, y, w, h });
        const c = this.clip(g);
        if (c) {
          const x0 = Math.max(box.x, c.x);
          const y0 = Math.max(box.y, c.y);
          box = { x: x0, y: y0, w: Math.min(box.x + box.w, c.x + c.w) - x0, h: Math.min(box.y + box.h, c.y + c.h) - y0 };
          if (box.w <= 0 || box.h <= 0) return;
        }
        this.boxes.push({ kind, box, seeThrough: (g.ctx as { globalAlpha: number }).globalAlpha < 1 });
      },
    };
  }

  uninstall(): void {
    drawWatch.on = null;
    cutWatch.on = null;
  }

  /** Forget the frame so far (call before drawing one). */
  reset(): void {
    this.texts = [];
    this.boxes = [];
    this.cuts = [];
  }

  private map(g: Gfx, b: Box): Box {
    const m = (g.ctx as unknown as { getTransform(): Transform }).getTransform();
    const x0 = m.a * b.x + m.e;
    const x1 = m.a * (b.x + b.w) + m.e;
    const y0 = m.d * b.y + m.f;
    const y1 = m.d * (b.y + b.h) + m.f;
    return { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
  }

  private clip(g: Gfx): Box | null {
    const c = (g.ctx as unknown as { clipBox?(): readonly number[] }).clipBox?.();
    if (!c || !Number.isFinite(c[0]!) || !Number.isFinite(c[2]!)) return null;
    return { x: c[0]!, y: c[1]!, w: c[2]! - c[0]!, h: c[3]! - c[1]! };
  }

  /** Judge the frame drawn since the last reset, on a w x h screen. */
  check(w: number, h: number, where: Omit<Finding, "kind" | "text" | "box" | "px">): Finding[] {
    const out: Finding[] = [];
    const screen = { x: 0, y: 0, w, h };
    // The backdrop: a fill over the whole screen holds no text of its own.
    const backdrop = (b: Box) => b.x <= 0 && b.y <= 0 && b.x + b.w >= w && b.y + b.h >= h;
    // Behind a dimmed backdrop (a dialog or menu over the scene): judged in the scene's own shots, not here.
    let dimmed = -1;
    this.boxes.forEach((b, i) => {
      if (b.seeThrough && backdrop(b.box)) dimmed = i;
    });
    const visible: TextDraw[] = [];
    for (const t of this.texts) {
      if (t.under <= dimmed) continue;
      // Wholly cut away by a clip: not shown, nothing to judge.
      if (t.clip && !(t.box.x < t.clip.x + t.clip.w && t.box.x + t.box.w > t.clip.x && t.box.y < t.clip.y + t.clip.h && t.box.y + t.box.h > t.clip.y)) continue;
      // Wholly off the screen: a scroll or slide that put it out of view.
      if (t.box.x >= w || t.box.y >= h || t.box.x + t.box.w <= 0 || t.box.y + t.box.h <= 0) continue;
      // Covered by something opaque drawn after it (a dialog over the town): not shown either.
      let hidden = false;
      for (let i = t.under; i < this.boxes.length && !hidden; i++) {
        const b = this.boxes[i]!;
        if (!b.seeThrough && inside(t.box, b.box)) hidden = true;
      }
      if (hidden) continue;
      // Partly hidden: an opaque box drawn after it that covers some of its ink, but not all.
      let cover: BoxDraw | null = null;
      let coverPx = 0;
      let sheet: Box | null = null;
      // Only the rows a clip lets through can be covered: a scrolled list cuts its lines at the top and bottom.
      const ink = shownInk(t);
      for (let i = t.under; i < this.boxes.length; i++) {
        const b = this.boxes[i]!;
        // A sprite's box is mostly see-through round its art: only panels and fills count.
        if (b.seeThrough || b.kind === "sprite" || b.box.w < 2 || b.box.h < 2) continue;
        // A sheet slid over the scene (a building's sheet over the town: upright across the screen, on its side a panel down it) hides what is behind it by design,
        // and so does what is drawn on it.
        if (b.box.w * b.box.h >= 20 * t.box.w * t.box.h && (b.box.w >= w - 2 || b.box.h >= h - 30)) {
          sheet ??= b.box;
          continue;
        }
        if (sheet && inside(b.box, sheet)) continue;
        const ox = Math.min(ink.x + ink.w, b.box.x + b.box.w) - Math.max(ink.x, b.box.x);
        const oy = Math.min(ink.y + ink.h, b.box.y + b.box.h) - Math.max(ink.y, b.box.y);
        if (ox > 0 && oy > 0 && Math.min(ox, oy) > coverPx) {
          coverPx = Math.min(ox, oy);
          cover = b;
        }
      }
      visible.push(t);
      this.textsSeen++;
      const add = (kind: FindingKind, px: number, other?: Box, otherText?: string, otherKind?: string) =>
        out.push({ ...where, kind, text: t.s, box: t.box, px, other, otherText, otherKind });
      if (!inside(t.box, screen)) add("offscreen", past(t.box, screen), screen);
      if (t.clip && (t.box.x < t.clip.x || t.box.x + t.box.w > t.clip.x + t.clip.w)) {
        add("clipped", Math.max(t.clip.x - t.box.x, t.box.x + t.box.w - (t.clip.x + t.clip.w)), t.clip);
      }
      // Its container: the topmost box under its middle that is at least its size
      // and at least as tall as a capital (a smaller one, like a progress bar's fill or a rim's
      // shading, is part of what it sits on, not what holds it).
      const cx = t.box.x + t.box.w / 2;
      const cy = t.box.y + t.box.h / 2;
      let home: BoxDraw | null = null;
      for (let i = t.under - 1; i >= 0 && !home; i--) {
        const b = this.boxes[i]!;
        if (backdrop(b.box) || b.box.h < Math.min(t.ink.h, 7) || b.box.w * b.box.h < t.box.w * t.box.h) continue;
        if (contains(b.box, cx, cy)) home = b;
      }
      if (cover) add("covered", coverPx, cover.box, undefined, cover.kind);
      if (!home) add("nobox", 0);
      else if (!inside(t.box, home.box)) add("overflow", past(t.box, home.box), home.box, undefined, home.kind);
    }
    for (const c of this.cuts) {
      out.push({ ...where, kind: "truncated", text: c.lines.slice(c.n).join(" "), box: { x: 0, y: 0, w: 0, h: 0 }, px: c.lines.length - c.n, otherText: c.lines.slice(0, c.n).join(" ") });
    }
    // Overlaps: two different texts whose ink crosses, unless something opaque drawn between them covers the crossing.
    for (let i = 0; i < visible.length; i++) {
      for (let j = i + 1; j < visible.length; j++) {
        const a = visible[i]!;
        const b = visible[j]!;
        if (a.s === b.s && a.ink.x === b.ink.x && a.ink.y === b.ink.y) continue;
        const x0 = Math.max(a.ink.x, b.ink.x);
        const y0 = Math.max(a.ink.y, b.ink.y);
        const ox = Math.min(a.ink.x + a.ink.w, b.ink.x + b.ink.w) - x0;
        const oy = Math.min(a.ink.y + a.ink.h, b.ink.y + b.ink.h) - y0;
        if (ox <= 0 || oy <= 0) continue;
        const cross = { x: x0, y: y0, w: ox, h: oy };
        let covered = false;
        for (let k = a.under; k < b.under && !covered; k++) {
          const c = this.boxes[k]!;
          if (!c.seeThrough && inside(cross, c.box)) covered = true;
        }
        if (!covered) out.push({ ...where, kind: "overlap", text: a.s, box: a.ink, other: b.ink, otherText: b.s, px: Math.min(ox, oy) });
      }
    }
    return out;
  }
}

/** A screen size as the game lays it out: logical width and height. */
export interface Size {
  name: string;
  w: number;
  h: number;
}

/** The sizes judged: the design size, tools/fit.ts's screens as display.ts fits them, and the shortest and tallest. */
export async function sizes(): Promise<Size[]> {
  const { fitViewport, LOGICAL_W, MIN_H, MAX_H } = await import("../src/engine/display");
  // CSS size and device pixel ratio, as in tools/fit.ts.
  const screens: Record<string, [number, number, number]> = {
    small: [360, 740, 3],
    iphone: [390, 844, 3],
    promax: [430, 932, 3],
    pixel: [412, 915, 2.625],
    ipad: [820, 1180, 2],
    desktop: [1440, 860, 1],
    // On their side: the smallest, a phone, a tablet, a laptop.
    smallland: [640, 360, 2],
    phoneland: [844, 390, 3],
    ipadland: [1180, 820, 2],
    laptop: [1280, 720, 1.5],
  };
  const out: Size[] = [{ name: "design", w: LOGICAL_W, h: MIN_H }];
  for (const [name, [cw, ch, dpr]] of Object.entries(screens)) {
    const f = fitViewport(cw * dpr, ch * dpr);
    out.push({ name, w: f.w, h: f.h });
  }
  // The tallest a portrait phone gets (21:9, e.g. 1080 x 2520 at 6x), and the safety limit.
  out.push({ name: "tall", w: LOGICAL_W, h: 420 }, { name: "max", w: LOGICAL_W, h: MAX_H });
  return out;
}

/** One line per finding, for the console. */
export function describeFinding(f: Finding): string {
  const b = (x: Box) => `${x.x},${x.y} ${x.w}x${x.h}`;
  const what =
    f.kind === "overlap" ? `over "${f.otherText}" by ${f.px}px` :
    f.kind === "overflow" ? `${f.px}px past its ${f.otherKind} at ${b(f.other!)}` :
    f.kind === "clipped" ? `${f.px}px cut off sideways` :
    f.kind === "offscreen" ? `${f.px}px off the screen` :
    f.kind === "covered" ? `${f.px}px under a ${f.otherKind} at ${b(f.other!)}` :
    f.kind === "truncated" ? `${f.px} line(s) left out after "${f.otherText}"` : "on no panel";
  return `${f.scene} [${f.lang} ${f.size} ${f.data}] ${f.kind}: "${f.text}" at ${b(f.box)}: ${what}`;
}

/** A text's ink cut to the rows its clip lets through (sideways cuts are judged on their own, as "clipped"). */
function shownInk(t: { ink: Box; clip: Box | null }): Box {
  if (!t.clip) return t.ink;
  const y0 = Math.max(t.ink.y, t.clip.y);
  const y1 = Math.min(t.ink.y + t.ink.h, t.clip.y + t.clip.h);
  return { ...t.ink, y: y0, h: Math.max(0, y1 - y0) };
}
