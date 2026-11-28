// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Owns the canvas. The game renders at a low logical resolution (180 px wide,
 * at least 320 px tall, portrait) and the canvas is scaled up by a whole number
 * of device pixels, so pixel art never gets blurry or uneven. The logical
 * height grows to fill tall screens; scenes spread out to use it.
 */
export const LOGICAL_W = 180;
export const MIN_H = 320;
/** Only a safety limit; any real portrait screen stays well below it. */
export const MAX_H = 640;

export interface Fit {
  /** Device pixels per logical pixel. */
  scale: number;
  /** Logical height. */
  h: number;
}

/** Largest whole-number scale that fits the viewport (in device pixels), and the height that fills it. */
export function fitViewport(vw: number, vh: number): Fit {
  // Round first: fractional DPRs make e.g. 1080 come out as 1079.99.
  vw = Math.round(vw);
  vh = Math.round(vh);
  const scale = Math.max(1, Math.floor(Math.min(vw / LOGICAL_W, vh / MIN_H)));
  const h = Math.max(MIN_H, Math.min(MAX_H, Math.floor(vh / scale)));
  return { scale, h };
}

export interface Point {
  x: number;
  y: number;
}

export class Display {
  readonly ctx: CanvasRenderingContext2D;
  w = LOGICAL_W;
  h = MIN_H;
  scale = 1;
  private listeners: ((w: number, h: number) => void)[] = [];

  constructor(readonly canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D not supported");
    this.ctx = ctx;
    this.resize();
    window.addEventListener("resize", () => this.resize());
    window.visualViewport?.addEventListener("resize", () => this.resize());
  }

  /** Subscribe to size changes; returns an unsubscribe function. */
  onResize(fn: (w: number, h: number) => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  resize(): void {
    const dpr = window.devicePixelRatio || 1;
    const vw = (window.visualViewport?.width ?? window.innerWidth) * dpr;
    const vh = (window.visualViewport?.height ?? window.innerHeight) * dpr;
    const { scale: s, h } = fitViewport(vw, vh);
    this.scale = s;
    this.w = LOGICAL_W;
    this.h = h;
    this.canvas.width = this.w;
    this.canvas.height = this.h;
    this.canvas.style.width = `${(this.w * s) / dpr}px`;
    this.canvas.style.height = `${(this.h * s) / dpr}px`;
    this.ctx.imageSmoothingEnabled = false;
    for (const fn of this.listeners) fn(this.w, this.h);
  }

  toLogical(clientX: number, clientY: number): Point {
    const r = this.canvas.getBoundingClientRect();
    return {
      x: ((clientX - r.left) / r.width) * this.w,
      y: ((clientY - r.top) / r.height) * this.h,
    };
  }
}
