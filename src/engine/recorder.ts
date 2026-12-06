// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Skips frames that wouldn't change anything. Scenes draw into this recorder
 * instead of the real canvas: it notes the calls (cheap), compares them with
 * the previous frame's as it goes, and only replays them onto the canvas when
 * something differs. An untouched canvas also spares the browser its own
 * per-frame work, which is the biggest cost left on phones.
 *
 * Covers exactly the parts of CanvasRenderingContext2D the game uses. Images
 * are compared by identity, so cached images must not be repainted in
 * place once drawn (Layer paints a fresh canvas each time, see layer.ts).
 */

type Img = CanvasImageSource;

const ALPHA = 1;
const FILL = 2;
const SMOOTH = 3;
const RECT = 4;
const IMG2 = 5;
const IMG4 = 6;
const IMG8 = 7;
const SAVE = 8;
const RESTORE = 9;
const TRANSLATE = 10;
const SCALE = 11;
const BEGIN_PATH = 12;
const PATH_RECT = 13;
const CLIP = 14;

export class FrameRecorder {
  private cur: unknown[] = [];
  private prev: unknown[] = [];
  private prevLen = -1;
  private n = 0;
  private same = true;
  private alpha = 1;
  private fill: string = "#000000";
  private smooth = false;
  /** Frames drawn and frames skipped, for tools and tests. */
  drawn = 0;
  skipped = 0;

  /** Start a frame. */
  begin(): void {
    this.n = 0;
    this.same = true;
    this.alpha = 1;
  }

  /**
   * Finish the frame: replay it onto `ctx` if it differs from the last one
   * (or `force`, e.g. after a resize cleared the canvas). Returns whether it drew.
   */
  end(ctx: CanvasRenderingContext2D, force = false): boolean {
    if (!force && this.same && this.n === this.prevLen) {
      this.skipped++;
      return false;
    }
    replay(this.cur, this.n, ctx);
    [this.cur, this.prev] = [this.prev, this.cur];
    this.prevLen = this.n;
    this.drawn++;
    return true;
  }

  /** Whether the frame recorded so far differs from the last one drawn (without drawing it). */
  changed(): boolean {
    return !(this.same && this.n === this.prevLen);
  }

  /** Forget the last frame, so the next one is drawn for sure. */
  invalidate(): void {
    this.prevLen = -1;
  }

  private push(v: unknown): void {
    const i = this.n++;
    if (this.same && this.prev[i] !== v) this.same = false;
    this.cur[i] = v;
  }

  // ---- the CanvasRenderingContext2D subset ----

  get globalAlpha(): number {
    return this.alpha;
  }
  set globalAlpha(v: number) {
    this.alpha = v;
    this.push(ALPHA);
    this.push(v);
  }

  get fillStyle(): string {
    return this.fill;
  }
  set fillStyle(v: string) {
    this.fill = v;
    this.push(FILL);
    this.push(v);
  }

  get imageSmoothingEnabled(): boolean {
    return this.smooth;
  }
  set imageSmoothingEnabled(v: boolean) {
    this.smooth = v;
    this.push(SMOOTH);
    this.push(v);
  }

  fillRect(x: number, y: number, w: number, h: number): void {
    this.push(RECT);
    this.push(x);
    this.push(y);
    this.push(w);
    this.push(h);
  }

  drawImage(img: Img, ...a: number[]): void {
    this.push(a.length === 2 ? IMG2 : a.length === 4 ? IMG4 : IMG8);
    this.push(img);
    for (const v of a) this.push(v);
  }

  save(): void {
    this.push(SAVE);
  }

  restore(): void {
    this.push(RESTORE);
  }

  translate(x: number, y: number): void {
    this.push(TRANSLATE);
    this.push(x);
    this.push(y);
  }

  scale(x: number, y: number): void {
    this.push(SCALE);
    this.push(x);
    this.push(y);
  }

  beginPath(): void {
    this.push(BEGIN_PATH);
  }

  rect(x: number, y: number, w: number, h: number): void {
    this.push(PATH_RECT);
    this.push(x);
    this.push(y);
    this.push(w);
    this.push(h);
  }

  clip(): void {
    this.push(CLIP);
  }
}

function replay(ops: unknown[], n: number, ctx: CanvasRenderingContext2D): void {
  const num = (i: number) => ops[i] as number;
  let i = 0;
  while (i < n) {
    switch (ops[i++]) {
      case ALPHA:
        ctx.globalAlpha = num(i++);
        break;
      case FILL:
        ctx.fillStyle = ops[i++] as string;
        break;
      case SMOOTH:
        ctx.imageSmoothingEnabled = ops[i++] as boolean;
        break;
      case RECT:
        ctx.fillRect(num(i), num(i + 1), num(i + 2), num(i + 3));
        i += 4;
        break;
      case IMG2:
        ctx.drawImage(ops[i] as Img, num(i + 1), num(i + 2));
        i += 3;
        break;
      case IMG4:
        ctx.drawImage(ops[i] as Img, num(i + 1), num(i + 2), num(i + 3), num(i + 4));
        i += 5;
        break;
      case IMG8:
        ctx.drawImage(ops[i] as Img, num(i + 1), num(i + 2), num(i + 3), num(i + 4), num(i + 5), num(i + 6), num(i + 7), num(i + 8));
        i += 9;
        break;
      case SAVE:
        ctx.save();
        break;
      case RESTORE:
        ctx.restore();
        break;
      case TRANSLATE:
        ctx.translate(num(i), num(i + 1));
        i += 2;
        break;
      case SCALE:
        ctx.scale(num(i), num(i + 1));
        i += 2;
        break;
      case BEGIN_PATH:
        ctx.beginPath();
        break;
      case PATH_RECT:
        ctx.rect(num(i), num(i + 1), num(i + 2), num(i + 3));
        i += 4;
        break;
      case CLIP:
        ctx.clip();
        break;
      default:
        throw new Error("FrameRecorder: corrupt op list");
    }
  }
}
