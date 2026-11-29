// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Owns the canvas. The game renders at a low logical resolution (portrait,
 * designed for 180 x 320) and the canvas is scaled up by a whole number of
 * device pixels, so pixel art never gets blurry or uneven. The logical size
 * then grows to fill the screen: wider (up to MAX_W) so there are no bars at
 * the sides, and taller (up to MAX_H). Scenes centre their 180 px wide
 * content (see contentX) and spread out to use the height.
 */
import { experiments } from "./experiments";

export const LOGICAL_W = 180;
export const MIN_H = 320;
/**
 * Covers portrait phones and tablets: with whole-number scales a phone ends
 * up at most a scale step wider than 180 (e.g. 1170 / 6 = 195), an iPad at
 * ~234. Wider screens (landscape, desktop) keep bars beside the game.
 */
export const MAX_W = 240;
/** Only a safety limit; any real portrait screen stays well below it. */
export const MAX_H = 640;

export interface Fit {
  /** Device pixels per logical pixel. */
  scale: number;
  /** Logical width. */
  w: number;
  /** Logical height. */
  h: number;
}

/** Largest whole-number scale that fits the viewport (in device pixels), and the size that fills it. */
export function fitViewport(vw: number, vh: number): Fit {
  // Round first: fractional DPRs make e.g. 1080 come out as 1079.99.
  vw = Math.round(vw);
  vh = Math.round(vh);
  const scale = Math.max(1, Math.floor(Math.min(vw / LOGICAL_W, vh / MIN_H)));
  const w = Math.max(LOGICAL_W, Math.min(MAX_W, Math.floor(vw / scale)));
  const h = Math.max(MIN_H, Math.min(MAX_H, Math.floor(vh / scale)));
  return { scale, w, h };
}

/**
 * Left edge of a scene's 180 px wide design area on a screen `w` wide.
 * Scenes draw backgrounds across the whole width and their content from here.
 */
export function contentX(w: number): number {
  return Math.floor((w - LOGICAL_W) / 2);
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
    const ctx = canvas.getContext("2d", { alpha: experiments.alpha });
    if (!ctx) throw new Error("Canvas 2D not supported");
    this.ctx = ctx;
    if (experiments.blur) canvas.style.imageRendering = "auto";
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
    const { scale: s, w, h } = fitViewport(vw, vh);
    this.scale = s;
    this.w = w;
    this.h = h;
    // With the `native` switch the canvas has a pixel per device pixel and drawing is scaled up.
    const px = experiments.native ? s : 1;
    this.canvas.width = this.w * px;
    this.canvas.height = this.h * px;
    this.canvas.style.width = `${(this.w * s) / dpr}px`;
    this.canvas.style.height = `${(this.h * s) / dpr}px`;
    this.ctx.setTransform(px, 0, 0, px, 0, 0);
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
