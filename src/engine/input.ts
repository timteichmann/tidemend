// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Unified touch/mouse/pen input via Pointer Events. Tracks one pointer at a time. */
import type { Display, Point } from "./display";

export interface PointerHandler {
  pointerDown(p: Point): void;
  pointerMove(p: Point): void;
  pointerUp(p: Point): void;
  pointerCancel(): void;
  /** The mouse wheel turned at `p`, by `dy` logical pixels (down is positive). */
  wheel?(p: Point, dy: number): void;
}

export function attachInput(display: Display, handler: PointerHandler): void {
  const el = display.canvas;
  let active: number | null = null;

  el.addEventListener("pointerdown", (e) => {
    if (active !== null) return;
    active = e.pointerId;
    el.setPointerCapture(e.pointerId);
    handler.pointerDown(display.toLogical(e.clientX, e.clientY));
    e.preventDefault();
  });
  el.addEventListener("pointermove", (e) => {
    if (e.pointerId !== active) return;
    handler.pointerMove(display.toLogical(e.clientX, e.clientY));
  });
  const end = (e: PointerEvent, cancel: boolean) => {
    if (e.pointerId !== active) return;
    active = null;
    if (cancel) handler.pointerCancel();
    else handler.pointerUp(display.toLogical(e.clientX, e.clientY));
  };
  el.addEventListener("pointerup", (e) => end(e, false));
  el.addEventListener("pointercancel", (e) => end(e, true));
  el.addEventListener("wheel", (e) => {
    if (!handler.wheel) return;
    // Lines and pages to CSS pixels, then to logical ones.
    const css = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? window.innerHeight : 1);
    const p = display.toLogical(e.clientX, e.clientY);
    handler.wheel(p, display.toLogical(e.clientX, e.clientY + css).y - p.y);
    e.preventDefault();
  }, { passive: false });
  el.addEventListener("contextmenu", (e) => e.preventDefault());
}
