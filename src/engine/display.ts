// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Owns the canvas. The game renders at a low logical resolution and the
 * canvas is scaled up by a whole number of device pixels, so pixel art never
 * gets blurry or uneven. Held upright the game is designed for 180 x 320; on
 * its side (landscape phones, tablets, desktops) for 320 x 180. The scale is
 * the largest that fits that size, but at most a few CSS pixels per game
 * pixel (the UI size setting, see uisize.ts): phones never reach that cap,
 * while desktops get more room rather than a giant UI (and large monitors a
 * higher cap, so it isn't a tiny one either). The logical size then grows to
 * fill the screen, and scenes lay out for it (portrait scenes centre their
 * 180 px wide content, see contentX; landscape ones spread out).
 */
import { canTurnView, onViewChoice, viewTurn } from "./view";
import { onUiSize, uiCap, uiSize } from "./uisize";

export const LOGICAL_W = 180;
export const MIN_H = 320;
/**
 * Only safety limits: past them the scale goes up rather than the logical
 * size. Nothing is ever taller than MAX_H; only landscape gets wider than it.
 */
export const MAX_W = 1024;
export const MAX_H = 640;

interface Fit {
  /** Device pixels per logical pixel. */
  scale: number;
  /** Logical width. */
  w: number;
  /** Logical height. */
  h: number;
}

/**
 * The scale for a viewport (in device pixels) and the logical size that fills
 * it: the largest whole-number scale that fits the design size (180 x 320, or
 * 320 x 180 on a screen wider than tall), but no more than `maxScale`.
 */
export function fitViewport(vw: number, vh: number, maxScale = Infinity): Fit {
  // Round first: fractional DPRs make e.g. 1080 come out as 1079.99.
  vw = Math.round(vw);
  vh = Math.round(vh);
  const wide = vw > vh;
  const minW = wide ? MIN_H : LOGICAL_W;
  const minH = wide ? LOGICAL_W : MIN_H;
  const maxW = wide ? MAX_W : MAX_H;
  const maxH = MAX_H;
  const fits = Math.max(1, Math.floor(Math.min(vw / minW, vh / minH)));
  const atLeast = Math.ceil(Math.max(vw / maxW, vh / maxH));
  const scale = Math.max(1, Math.min(fits, Math.max(Math.floor(maxScale), atLeast)));
  const w = Math.max(minW, Math.min(maxW, Math.floor(vw / scale)));
  const h = Math.max(minH, Math.min(maxH, Math.floor(vh / scale)));
  return { scale, w, h };
}

/**
 * A play area's zoom (see TradeScene.zoom), as fine as the screen allows
 * while every zoomed pixel stays the same whole number of device pixels:
 * `fit` is how many times over the room holds the play area, `scale` the
 * device pixels per logical pixel. The zoom is `n / scale` for the largest
 * whole `n` that fits, at least 1 and at most `max`. `res` is the canvas
 * resolution (canvas pixels per logical pixel) that draws it in whole canvas
 * pixels: 1 for whole-number zooms, so those draw exactly as before.
 */
export function boardZoom(fit: number, scale: number, max: number): { zoom: number; res: number } {
  scale = Math.max(1, Math.round(scale));
  // (A hair over, so a fit of exactly 7/6 isn't floored to 6/6 by rounding.)
  const n = Math.max(scale, Math.min(max * scale, Math.floor(fit * scale + 1e-9)));
  return { zoom: n / scale, res: scale / gcd(scale, n) };
}

function gcd(a: number, b: number): number {
  while (b) [a, b] = [b, a % b];
  return a;
}

/**
 * Left edge of a scene's 180 px wide design area on a screen `w` wide.
 * Scenes draw backgrounds across the whole width and their content from here.
 */
export function contentX(w: number): number {
  return Math.floor((w - LOGICAL_W) / 2);
}

/** The visible viewport in device pixels. */
function viewport(): { vw: number; vh: number; dpr: number } {
  const dpr = window.devicePixelRatio || 1;
  return {
    vw: (window.visualViewport?.width ?? window.innerWidth) * dpr,
    vh: (window.visualViewport?.height ?? window.innerHeight) * dpr,
    dpr,
  };
}

export interface Point {
  x: number;
  y: number;
}

/** A logical size is laid out on its side: wider than tall. */
export function isLandscape(w: number, h: number): boolean {
  return w > h;
}

export class Display {
  readonly ctx: CanvasRenderingContext2D;
  w = LOGICAL_W;
  h = MIN_H;
  scale = 1;
  /**
   * Canvas pixels per logical pixel: 1, but more while a play area is zoomed
   * by a fraction (see boardZoom). Always divides `scale`, so the browser still
   * scales the canvas by whole device pixels. Scenes draw in logical pixels as ever.
   */
  res = 1;
  /** Degrees clockwise the canvas is turned to show as the View setting asks (view.ts): 0 or ±90. */
  turn = 0;
  private listeners: ((w: number, h: number) => void)[] = [];
  private resListeners: (() => void)[] = [];

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D not supported");
    this.ctx = ctx;
    this.resize();
    window.addEventListener("resize", () => this.resize());
    window.visualViewport?.addEventListener("resize", () => this.resize());
    onUiSize(() => this.resize());
    onViewChoice(() => this.resize());
    // Turning the phone from one side onto the other keeps the size, but not which way the canvas turns.
    screen.orientation?.addEventListener?.("change", () => this.resize());
  }

  /** Wider than tall: scenes use their landscape layouts. */
  get landscape(): boolean {
    return isLandscape(this.w, this.h);
  }

  /**
   * The UI size setting changes something on this screen: the scale the
   * smallest size allows is below the one that fits. Phones never get there.
   */
  get sizeMatters(): boolean {
    const { vw, vh, dpr } = viewport();
    return fitViewport(vw, vh).scale > fitViewport(vw, vh, uiCap("small", Math.min(vw, vh) / dpr) * dpr).scale;
  }

  /** Subscribe to size changes; returns an unsubscribe function. */
  onResize(fn: (w: number, h: number) => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  /** Called when the canvas resolution changes (which clears the canvas), but not the logical size. */
  onResolution(fn: () => void): void {
    this.resListeners.push(fn);
  }

  /** Set the canvas resolution (see `res`): 1 or a divisor of `scale`. */
  setResolution(res: number): void {
    if (this.scale % res) res = 1;
    if (res === this.res) return;
    this.res = res;
    this.sizeCanvas();
    for (const fn of this.resListeners) fn();
  }

  /** The canvas's pixels at the resolution, drawn in logical pixels. Resizing clears it and its state. */
  private sizeCanvas(): void {
    this.canvas.width = this.w * this.res;
    this.canvas.height = this.h * this.res;
    this.ctx.setTransform(this.res, 0, 0, this.res, 0, 0);
    this.ctx.imageSmoothingEnabled = false;
  }

  resize(): void {
    const { vw, vh, dpr } = viewport();
    // Turned a quarter, the game fits the screen the other way round.
    const turn = canTurnView() ? viewTurn(vw, vh) : 0;
    const [fw, fh] = turn ? [vh, vw] : [vw, vh];
    const { scale: s, w, h } = fitViewport(fw, fh, uiCap(uiSize(), Math.min(vw, vh) / dpr) * dpr);
    this.scale = s;
    this.turn = turn;
    this.w = w;
    this.h = h;
    // A resolution the new scale can't show in whole device pixels waits for the scene to choose again.
    if (s % this.res) this.res = 1;
    this.sizeCanvas();
    this.canvas.style.width = `${(this.w * s) / dpr}px`;
    this.canvas.style.height = `${(this.h * s) / dpr}px`;
    // Turned about its centre, which the page keeps in the middle of the screen.
    this.canvas.style.transform = turn ? `rotate(${turn}deg)` : "";
    for (const fn of this.listeners) fn(this.w, this.h);
  }

  toLogical(clientX: number, clientY: number): Point {
    const r = this.canvas.getBoundingClientRect();
    if (!this.turn) {
      return {
        x: ((clientX - r.left) / r.width) * this.w,
        y: ((clientY - r.top) / r.height) * this.h,
      };
    }
    // Turn the point back about the centre, into the canvas's own (unturned) frame.
    const dx = clientX - (r.left + r.width / 2);
    const dy = clientY - (r.top + r.height / 2);
    const [lx, ly] = this.turn > 0 ? [dy, -dx] : [-dy, dx];
    // Turned, the box's width is the canvas's height and the other way round.
    return {
      x: (lx / r.height + 0.5) * this.w,
      y: (ly / r.width + 0.5) * this.h,
    };
  }
}
