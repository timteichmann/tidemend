// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Thin drawing layer over a low-resolution canvas. All coordinates are snapped to whole pixels. */
import { GLYPH_H, GLYPH_ORDER, glyph, textWidth } from "./font";
import { bake, type Baked } from "./bake";
import { DARK, PALETTE, type PaletteKey } from "./palette";
import { getSprite, spriteImage, type Variant } from "./sprites";

export type Align = "left" | "center" | "right";

export interface TextOpts {
  align?: Align;
  shadow?: PaletteKey;
  scale?: number;
}

export interface SpriteOpts {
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

const atlases = new Map<PaletteKey, Baked>();

/** Each glyph's x in the atlas; glyphs sit side by side with a blank column between. */
const glyphX = new Map<string, number>();
let atlasW = 0;
for (const ch of GLYPH_ORDER) {
  glyphX.set(ch, atlasW);
  atlasW += glyph(ch).w + 1;
}

function glyphAtlas(c: PaletteKey): Baked {
  let a = atlases.get(c);
  if (a) return a;
  a = bake(atlasW, GLYPH_H, (ctx) => {
    ctx.fillStyle = PALETTE[c];
    for (const ch of GLYPH_ORDER) {
      const gx = glyphX.get(ch)!;
      glyph(ch).rows.forEach((row, y) => {
        for (let i = 0; i < row.length; i++) if (row[i] === "#") ctx.fillRect(gx + i, y, 1, 1);
      });
    }
  });
  atlases.set(c, a);
  return a;
}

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

  clear(c: PaletteKey): void {
    this.rect(this.left, 0, this.w, this.h, c);
  }

  rect(x: number, y: number, w: number, h: number, c: PaletteKey): void {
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

  /** Translucent rectangle. */
  rectA(x: number, y: number, w: number, h: number, c: PaletteKey, alpha: number): void {
    this.ctx.globalAlpha = alpha;
    this.rect(x, y, w, h, c);
    this.ctx.globalAlpha = 1;
  }

  /** Filled pixel ellipse centred on (cx, cy), optionally translucent. Used for soft ground shadows. */
  ellipse(cx: number, cy: number, rx: number, ry: number, c: PaletteKey, alpha = 1): void {
    this.ctx.globalAlpha = alpha;
    this.ctx.fillStyle = PALETTE[c];
    const r = Math.max(1, Math.round(ry));
    for (let j = -r + 1; j < r; j++) {
      const half = Math.round(rx * Math.sqrt(1 - (j / r) ** 2));
      this.ctx.fillRect(Math.round(cx - half), Math.round(cy + j), half * 2, 1);
    }
    this.ctx.globalAlpha = 1;
  }

  text(s: string, x: number, y: number, c: PaletteKey, o: TextOpts = {}): void {
    const scale = o.scale ?? 1;
    const w = textWidth(s) * scale;
    let sx = Math.round(o.align === "center" ? x - w / 2 : o.align === "right" ? x - w : x);
    const sy = Math.round(y);
    if (o.shadow) this.drawText(s, sx, sy + scale, o.shadow, scale);
    this.drawText(s, sx, sy, c, scale);
  }

  private drawText(s: string, x: number, y: number, c: PaletteKey, scale: number): void {
    const atlas = glyphAtlas(c);
    for (const ch of s) {
      const gl = glyph(ch);
      if (ch !== " ") {
        const gx = glyphX.get(glyphX.has(ch) ? ch : "?")!;
        this.ctx.drawImage(atlas, gx, 0, gl.w, GLYPH_H, x, y, gl.w * scale, GLYPH_H * scale);
      }
      x += (gl.w + 1) * scale;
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
    this.rect(x + 1, y, w - 2, h, border);
    this.rect(x, y + 1, w, h - 2, border);
    this.rect(x + 1, y + 1, w - 2, h - 2, fill);
    if (!hi) return;
    this.rect(x + 2, y + 1, w - 4, 1, hi);
    this.rect(x + 1, y + 2, 1, h - 4, hi);
    if (h < 8) return;
    const lo = DARK[fill];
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
