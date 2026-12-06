// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * What the small and the large portraits share (art/portraits.ts,
 * art/bigPortraits.ts): a grid painted with materials in layers, the neck's
 * tones and the ink line around the figure.
 */
import type { PaletteKey } from "../engine/palette";
import type { Look, Ramp } from "./portraits";

export function inEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): boolean {
  const dx = (x + 0.5 - cx) / rx;
  const dy = (y + 0.5 - cy) / ry;
  return dx * dx + dy * dy <= 1;
}

/** Materials painted in layers onto a w x h grid; a material is its ramp, and later layers are in front. */
export class Canvas {
  readonly mat: (Ramp | null)[];
  readonly layer: number[];
  readonly detail: (PaletteKey | null)[];
  /** The layer being painted; parts bump it with `front()`. */
  private at = 0;

  constructor(readonly w: number, readonly h: number) {
    this.mat = new Array<Ramp | null>(w * h).fill(null);
    this.layer = new Array<number>(w * h).fill(0);
    this.detail = new Array<PaletteKey | null>(w * h).fill(null);
  }

  private inside(x: number, y: number): boolean {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }
  front(): void {
    this.at++;
  }
  set(x: number, y: number, r: Ramp | null): void {
    if (!this.inside(x, y)) return;
    this.mat[y * this.w + x] = r;
    this.layer[y * this.w + x] = this.at;
  }
  get(x: number, y: number): Ramp | null {
    return this.inside(x, y) ? this.mat[y * this.w + x]! : null;
  }
  layerAt(x: number, y: number): number {
    return this.inside(x, y) ? this.layer[y * this.w + x]! : -1;
  }
  rect(x0: number, y0: number, x1: number, y1: number, r: Ramp | null): void {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, r);
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, r: Ramp | null, keep: (x: number, y: number) => boolean = () => true): void {
    for (let y = 0; y < this.h; y++) for (let x = 0; x < this.w; x++) if (inEllipse(x, y, cx, cy, rx, ry) && keep(x, y)) this.set(x, y, r);
  }
  /** A fixed colour on top of the material, if the pixel shows `on` (any material if omitted). */
  dot(x: number, y: number, k: PaletteKey, on?: Ramp): void {
    if (!this.inside(x, y)) return;
    if (on && this.mat[y * this.w + x] !== on) return;
    this.detail[y * this.w + x] = k;
  }
  /** A dot and its mirror image across the face's middle. */
  pair(x: number, y: number, k: PaletteKey, on?: Ramp): void {
    this.dot(x, y, k, on);
    this.dot(this.w - 1 - x, y, k, on);
  }
  /** Ink around everything painted, into `px`; the bottom edge is the frame's. */
  inkAround(px: (PaletteKey | null)[]): void {
    const filled = (x: number, y: number) => this.inside(x, y) && this.mat[y * this.w + x] !== null;
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        if (filled(x, y)) continue;
        if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) px[y * this.w + x] = "0";
      }
    }
  }
}

/** The neck: the face's tones, so it differs only by the chin's shadow. */
const necks = new Map<Ramp, Ramp>();
export function neckRamp(l: Look): Ramp {
  let r = necks.get(l.skin);
  if (!r) necks.set(l.skin, (r = [l.skin[1], l.skin[1], l.skin[2]]));
  return r;
}
