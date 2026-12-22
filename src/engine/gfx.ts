// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Thin drawing layer over a low-resolution canvas. All coordinates are snapped to whole pixels. */
import { GLYPH_H, GLYPH_ORDER, SMALL_H, SMALL_ORDER, glyph, textWidth } from "./font";
import { bake, caching, type Baked } from "./bake";
import { DARK, PALETTE, SHADOW, tone, type PaletteKey } from "./palette";
import { getSprite, spriteImage, type Variant } from "./sprites";

type Align = "left" | "center" | "right";

/**
 * For tools and tests only (tools/textfit.ts): told of every text, panel,
 * sprite and filled rectangle drawn, in the canvas's current coordinates.
 * Null in the game, where it costs one check per call and draws nothing.
 */
export interface DrawWatch {
  text(g: Gfx, s: string, x: number, y: number, scale: number, small: boolean, shadow: boolean): void;
  box(g: Gfx, kind: "rect" | "panel" | "sprite", x: number, y: number, w: number, h: number): void;
}
export const drawWatch: { on: DrawWatch | null } = { on: null };

interface TextOpts {
  align?: Align;
  shadow?: PaletteKey;
  scale?: number;
  /** Compact 3x5 digits for labels on small game pieces (see font.ts). */
  small?: boolean;
}

interface SpriteOpts {
  variant?: Variant;
  /** Draw centred on (x, y) instead of top-left. */
  center?: boolean;
  scale?: number;
  /** Extra horizontal / vertical stretch on top of `scale`, for squash-and-stretch. Anchored at the bottom centre when `center` is set. */
  sx?: number;
  sy?: number;
  flipX?: boolean;
  alpha?: number;
  /** Only draw the rows above this y, e.g. for something rising out of water. */
  clipY?: number;
}

/** A font's glyphs side by side with a blank column between, baked once per colour. */
class GlyphSheet {
  private atlases = new Map<PaletteKey, Baked>();
  private x = new Map<string, number>();
  private w = 0;

  constructor(private order: readonly string[], private h: number, private small: boolean) {
    for (const ch of order) {
      this.x.set(ch, this.w);
      this.w += glyph(ch, small).w + 1;
    }
  }

  has(ch: string): boolean {
    return this.x.has(ch);
  }

  draw(ctx: CanvasRenderingContext2D, ch: string, c: PaletteKey, x: number, y: number, scale: number): void {
    const gl = glyph(ch, this.small);
    const gx = this.x.get(this.x.has(ch) ? ch : "?")!;
    ctx.drawImage(this.atlas(c), gx, 0, gl.w, this.h, x, y, gl.w * scale, this.h * scale);
  }

  private atlas(c: PaletteKey): Baked {
    let a = this.atlases.get(c);
    if (a) return a;
    a = bake(this.w, this.h, (ctx) => {
      ctx.fillStyle = PALETTE[c];
      for (const ch of this.order) {
        const gx = this.x.get(ch)!;
        glyph(ch, this.small).rows.forEach((row, y) => {
          for (let i = 0; i < row.length; i++) if (row[i] === "#") ctx.fillRect(gx + i, y, 1, 1);
        });
      }
    });
    this.atlases.set(c, a);
    return a;
  }
}

const FULL = new GlyphSheet(GLYPH_ORDER, GLYPH_H, false);
const SMALL = new GlyphSheet(SMALL_ORDER, SMALL_H, true);

/** Labels by colours, size and text (see Gfx.text). */
const texts = new Map<string, Baked>();
/** How often labels not yet in `texts` were drawn: kept apart, so a counter running up doesn't push labels out. */
const textSeen = new Map<string, number>();

/** Panels by size and colours (see Gfx.panel). */
const panels = new Map<string, Baked>();

export class Gfx {
  /** How far drawing is shifted right, inside `content` (see display.contentX). */
  ox = 0;

  constructor(
    public ctx: CanvasRenderingContext2D,
    /** Screen size in logical pixels. */
    public w: number,
    public h: number,
  ) {}

  /** The screen's left edge in the current coordinates (negative inside `content`). */
  get left(): number {
    return -this.ox;
  }

  /** The screen's right edge in the current coordinates. */
  get right(): number {
    return this.w - this.ox;
  }

  /**
   * Draw with x shifted right by `ox`, so a scene designed 180 px wide can be
   * centred on a wider screen; backgrounds still reach the edges from `left` to `right`.
   */
  content(ox: number, fn: () => void): void {
    if (!ox) return fn();
    this.ctx.save();
    this.ctx.translate(ox, 0);
    this.ox += ox;
    try {
      fn();
    } finally {
      this.ox -= ox;
      this.ctx.restore();
    }
  }

  /** Draw with everything outside the rectangle cut away, e.g. a list scrolled under a header. */
  clip(x: number, y: number, w: number, h: number, fn: () => void): void {
    this.ctx.save();
    this.ctx.beginPath();
    this.ctx.rect(x, y, w, h);
    this.ctx.clip();
    try {
      fn();
    } finally {
      this.ctx.restore();
    }
  }

  clear(c: PaletteKey): void {
    this.rect(this.left, 0, this.w, this.h, c);
  }

  rect(x: number, y: number, w: number, h: number, c: PaletteKey): void {
    drawWatch.on?.box(this, "rect", Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    this.ctx.fillStyle = PALETTE[c];
    this.ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
  }

  /** 1px outline inside the given box. */
  frame(x: number, y: number, w: number, h: number, c: PaletteKey): void {
    this.rect(x, y, w, 1, c);
    this.rect(x, y + h - 1, w, 1, c);
    this.rect(x, y, 1, h, c);
    this.rect(x + w - 1, y, 1, h, c);
  }

  pixel(x: number, y: number, c: PaletteKey): void {
    this.rect(x, y, 1, 1, c);
  }

  sprite(name: string, x: number, y: number, o: SpriteOpts = {}): void {
    const def = getSprite(name);
    const s = o.scale ?? 1;
    // Whole pixels keep the art crisp; squash/stretch only ever lasts a few frames.
    const w = Math.max(1, Math.round(def.w * s * (o.sx ?? 1)));
    const h = Math.max(1, Math.round(def.h * s * (o.sy ?? 1)));
    let dx = Math.round(o.center ? x - w / 2 : x);
    // Stretch from the bottom so squashed items stay on the ground.
    const dy = Math.round(o.center ? y + (def.h * s) / 2 - h : y);
    drawWatch.on?.box(this, "sprite", dx, dy, w, o.clipY === undefined ? h : Math.min(h, Math.round(o.clipY) - dy));
    const img = spriteImage(name, o.variant);
    const ctx = this.ctx;
    if (o.alpha !== undefined) ctx.globalAlpha = o.alpha;
    // Rows kept above clipY (source rows scale with the stretch).
    const rows = o.clipY === undefined ? h : Math.min(h, Math.round(o.clipY) - dy);
    if (rows <= 0) {
      if (o.alpha !== undefined) ctx.globalAlpha = 1;
      return;
    }
    const srcH = rows === h ? def.h : Math.max(1, Math.round((rows * def.h) / h));
    if (o.flipX) {
      ctx.save();
      ctx.scale(-1, 1);
      dx = -dx - w;
      if (rows === h) ctx.drawImage(img, dx, dy, w, h);
      else ctx.drawImage(img, 0, 0, def.w, srcH, dx, dy, w, rows);
      ctx.restore();
    } else if (rows === h) {
      ctx.drawImage(img, dx, dy, w, h);
    } else {
      ctx.drawImage(img, 0, 0, def.w, srcH, dx, dy, w, rows);
    }
    if (o.alpha !== undefined) ctx.globalAlpha = 1;
  }

  /** A rectangle in a tone between the palette's (see palette.ts `tone`), for wide stretches of sky, water or wall. */
  fill(x: number, y: number, w: number, h: number, hex: string, alpha = 1): void {
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = hex;
    this.ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    this.ctx.globalAlpha = 1;
  }

  /** Translucent rectangle. In ink ("0") it is a shadow, and takes the shadows' colour. */
  rectA(x: number, y: number, w: number, h: number, c: PaletteKey, alpha: number): void {
    this.ctx.globalAlpha = alpha;
    if (c === "0") {
      drawWatch.on?.box(this, "rect", Math.round(x), Math.round(y), Math.round(w), Math.round(h));
      this.ctx.fillStyle = SHADOW;
      this.ctx.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
    } else this.rect(x, y, w, h, c);
    this.ctx.globalAlpha = 1;
  }

  /** Filled pixel ellipse centred on (cx, cy), optionally translucent. Used for soft ground shadows. */
  ellipse(cx: number, cy: number, rx: number, ry: number, c: PaletteKey, alpha = 1): void {
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = c === "0" && alpha < 1 ? SHADOW : PALETTE[c];
    const r = Math.max(1, Math.round(ry));
    for (let j = -r + 1; j < r; j++) {
      const half = Math.round(rx * Math.sqrt(1 - (j / r) ** 2));
      this.ctx.fillRect(Math.round(cx - half), Math.round(cy + j), half * 2, 1);
    }
    this.ctx.globalAlpha = 1;
  }

  text(s: string, x: number, y: number, c: PaletteKey, o: TextOpts = {}): void {
    const scale = o.scale ?? 1;
    const w = textWidth(s, o.small) * scale;
    const sx = Math.round(o.align === "center" ? x - w / 2 : o.align === "right" ? x - w : x);
    const sy = Math.round(y);
    const small = !!o.small;
    drawWatch.on?.text(this, s, sx, sy, scale, small, !!o.shadow);
    // Glyphs are opaque, so a label drawn again and again is painted once and copied, unless
    // see-through: then its shadow and letters would each blend where they overlap.
    if (caching.on && this.ctx.globalAlpha === 1 && s.length > 1) {
      const key = `${c}|${o.shadow ?? ""}|${scale}|${small ? "s" : ""}|${s}`;
      const cached = texts.get(key);
      if (cached) {
        this.ctx.drawImage(cached, sx, sy);
        return;
      }
      // Only text shown for a few frames at least, not every step of a counter running up.
      const seen = textSeen.get(key) ?? 0;
      if (seen >= 2) {
        textSeen.delete(key);
        let tw = 0;
        for (const ch of s) tw += (glyph(ch, small).w + 1) * scale;
        const th = (GLYPH_H + (o.shadow ? 1 : 0)) * scale;
        const img = bake(Math.max(1, tw), th, (ctx) => {
          const tg = new Gfx(ctx, tw, th);
          if (o.shadow) tg.drawText(s, 0, scale, o.shadow, scale, small);
          tg.drawText(s, 0, 0, c, scale, small);
        });
        if (texts.size >= 512) texts.clear();
        texts.set(key, img);
        this.ctx.drawImage(img, sx, sy);
        return;
      }
      if (textSeen.size >= 512) textSeen.clear();
      textSeen.set(key, seen + 1);
    }
    if (o.shadow) this.drawText(s, sx, sy + scale, o.shadow, scale, small);
    this.drawText(s, sx, sy, c, scale, small);
  }

  private drawText(s: string, x: number, y: number, c: PaletteKey, scale: number, small: boolean): void {
    for (const ch of s) {
      if (ch !== " ") (small && SMALL.has(ch) ? SMALL : FULL).draw(this.ctx, ch, c, x, y, scale);
      x += (glyph(ch, small).w + 1) * scale;
    }
  }

  /**
   * Rounded-corner panel with a 1px border, bevelled when `hi` is given: lit
   * along the top and left edges, shaded one step darker along the bottom
   * and right, as if raised in light from the top left. Pressed buttons and
   * frames pass `hi` null and stay flat.
   */
  panel(x: number, y: number, w: number, h: number, fill: PaletteKey = "f", border: PaletteKey = "a", hi: PaletteKey | null = "6"): void {
    x = Math.round(x);
    y = Math.round(y);
    drawWatch.on?.box(this, "panel", x, y, w, h);
    // Panels are opaque, so each look is painted once and copied, unless see-through: then
    // its overlapping fills each blend, and a copy wouldn't look the same.
    if (caching.on && this.ctx.globalAlpha === 1 && w >= 4 && h >= 4) {
      const key = `${w},${h},${fill},${border},${hi}`;
      let img = panels.get(key);
      if (!img) {
        if (panels.size >= 256) panels.clear();
        img = bake(w, h, (ctx) => new Gfx(ctx, w, h).paintPanel(0, 0, w, h, fill, border, hi));
        panels.set(key, img);
      }
      this.ctx.drawImage(img, x, y);
      return;
    }
    this.paintPanel(x, y, w, h, fill, border, hi);
  }

  /** `fill` at the alpha set already, for paintPanel. */
  private tint(x: number, y: number, w: number, h: number, hex: string): void {
    this.ctx.fillStyle = hex;
    this.ctx.fillRect(x, y, w, h);
  }

  private paintPanel(x: number, y: number, w: number, h: number, fill: PaletteKey, border: PaletteKey, hi: PaletteKey | null): void {
    this.rect(x + 1, y, w - 2, h, border);
    this.rect(x, y + 1, w, h - 2, border);
    this.rect(x + 1, y + 1, w - 2, h - 2, fill);
    if (!hi) return;
    this.rect(x + 2, y + 1, w - 4, 1, hi);
    this.rect(x + 1, y + 2, 1, h - 4, hi);
    if (h < 8) return;
    const lo = DARK[fill];
    // The face turns from the light into the shade: a glow under the lit edge, a deeper foot.
    if (h >= 12 && w >= 12) {
      this.tint(x + 2, y + 2, w - 4, 1, tone(fill, hi, 0.4));
      const foot = Math.min(4, Math.floor(h / 6));
      this.tint(x + 2, y + h - 2 - foot, w - 4, foot, tone(fill, lo, 0.12));
      this.tint(x + 2, y + h - 3, w - 4, 1, tone(fill, lo, 0.3));
    }
    this.rect(x + 2, y + h - 2, w - 3, 1, lo);
    this.rect(x + w - 2, y + 2, 1, h - 4, lo);
  }

  /**
   * The shadow a rounded panel at (x, y) casts on what is under it: the same
   * shape, 2 px down and to the right, in ink at `alpha`. Draw it first.
   */
  shadow(x: number, y: number, w: number, h: number, alpha = 0.25): void {
    x = Math.round(x) + 2;
    y = Math.round(y) + 2;
    this.rectA(x + 1, y, w - 2, 1, "0", alpha);
    this.rectA(x, y + 1, w, h - 2, "0", alpha);
    this.rectA(x + 1, y + h - 1, w - 2, 1, "0", alpha);
  }

  dim(alpha = 0.55): void {
    this.ctx.globalAlpha = alpha;
    this.clear("0");
    this.ctx.globalAlpha = 1;
  }
}
