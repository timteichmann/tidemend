// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Scenes and a scene manager with a short pixel-friendly fade between them. */
import type { Point } from "./display";
import type { Gfx } from "./gfx";
import type { PointerHandler } from "./input";

export interface Scene {
  enter?(): void;
  exit?(): void;
  update(dt: number): void;
  draw(g: Gfx): void;
  /**
   * Whether something moves, or is about to start moving, on its own between
   * calm steps (not answering a tap): the frame loop then stays awake rather
   * than sleep until the next step (see loop.ts). Optional: the loop also
   * looks a refresh ahead after every sleep and notices fast movement itself.
   */
  animating?(): boolean;
  pointerDown?(p: Point): void;
  pointerMove?(p: Point): void;
  pointerUp?(p: Point): void;
  pointerCancel?(): void;
  wheel?(p: Point, dy: number): void;
}

const FADE = 0.18;

export class SceneManager implements PointerHandler {
  current: Scene | null = null;
  private pending: Scene | null = null;
  private fadeT = 0;
  private fadingOut = false;

  go(scene: Scene): void {
    if (!this.current) {
      this.current = scene;
      scene.enter?.();
      return;
    }
    this.pending = scene;
    this.fadingOut = true;
    this.fadeT = 0;
  }

  get busy(): boolean {
    return this.pending !== null || this.fadeT > 0;
  }

  /** The scene is changing, or the current one animates on its own (Scene.animating). */
  get animating(): boolean {
    return this.busy || !!this.current?.animating?.();
  }

  update(dt: number): void {
    if (this.fadingOut) {
      this.fadeT += dt / FADE;
      if (this.fadeT >= 1) {
        this.current?.exit?.();
        this.current = this.pending;
        this.pending = null;
        this.fadingOut = false;
        this.fadeT = 1;
        this.current?.enter?.();
      }
    } else if (this.fadeT > 0) {
      this.fadeT = Math.max(0, this.fadeT - dt / FADE);
    }
    this.current?.update(dt);
  }

  draw(g: Gfx): void {
    this.current?.draw(g);
    if (this.fadeT > 0) {
      // Quantised fade keeps the look crisp.
      g.dim(Math.ceil(this.fadeT * 4) / 4);
    }
  }

  pointerDown(p: Point): void {
    if (!this.busy) this.current?.pointerDown?.(p);
  }
  pointerMove(p: Point): void {
    if (!this.busy) this.current?.pointerMove?.(p);
  }
  pointerUp(p: Point): void {
    if (!this.busy) this.current?.pointerUp?.(p);
  }
  pointerCancel(): void {
    this.current?.pointerCancel?.();
  }
  wheel(p: Point, dy: number): void {
    if (!this.busy) this.current?.wheel?.(p, dy);
  }
}
