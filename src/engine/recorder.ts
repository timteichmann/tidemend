// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Skips frames that wouldn't change anything. Scenes draw into this recorder
 * instead of the real canvas: it notes the calls (cheap), compares them with
 * the previous frame's as it goes, and only replays them onto the canvas when
 * something differs. An untouched canvas also spares the browser its own
 * per-frame work, which is the biggest cost left on phones.
 *
 * When a frame lines up call for call with the last one and only some calls
 * differ (a sign bobbing, a few flakes falling), only the part of the screen
 * they cover is repainted: clipped to it, with just the calls that reach it,
 * in their order. The pixels come out exactly as a full repaint would leave
 * them, since everything outside that part would be drawn the same as before.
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
  /** For tools: the screens' worth repainted, summed over the frames drawn (a full repaint is 1). */
  area = 0;
  /** Repaint only what changed (see the top); off repaints whole frames. */
  partial = true;
  /** The two frames' states as they are compared, and each draw's bounds in the new one. */
  private was = new Walker();
  private now = new Walker();
  private bounds: number[] = [];

  /** Start a frame. */
  begin(): void {
    this.n = 0;
    this.same = true;
    this.alpha = 1;
  }

  /**
   * Finish the frame: replay it onto `ctx` if it differs from the last one
   * (or `force`, e.g. after a resize cleared the canvas). Returns whether it drew.
   * Given the screen's size `w` x `h`, a frame that changed in part repaints
   * only that part.
   */
  end(ctx: CanvasRenderingContext2D, force = false, w = 0, h = 0): boolean {
    if (!force && this.same && this.n === this.prevLen) {
      this.skipped++;
      return false;
    }
    const box = !force && this.partial && w > 0 && this.n === this.prevLen ? this.changedBox(w, h) : null;
    if (box && box[2]! * box[3]! <= PART_MAX * w * h) {
      replay(this.cur, this.n, ctx, box, this.bounds);
      // Leave the context's state as a full repaint would, for the next frame.
      this.now.leaveOn(ctx);
      this.area += (box[2]! * box[3]!) / (w * h);
    } else {
      replay(this.cur, this.n, ctx);
      this.area++;
    }
    [this.cur, this.prev] = [this.prev, this.cur];
    this.prevLen = this.n;
    this.drawn++;
    return true;
  }

  /**
   * The part of the screen (x, y, w, h, whole pixels) where this frame differs
   * from the last, noting each draw's bounds; null when the two don't line up
   * call for call, or the frame leaves a transform or clip behind.
   */
  private changedBox(w: number, h: number): number[] | null {
    const prev = this.prev;
    const cur = this.cur;
    const n = this.n;
    const a = this.was.reset();
    const b = this.now.reset();
    const bounds = this.bounds;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    let draws = 0;
    let i = 0;
    while (i < n) {
      const op = cur[i];
      if (prev[i] !== op) return null;
      a.step(prev, i);
      const next = b.step(cur, i);
      if (a.unsupported || b.unsupported) return null;
      if (op === RECT || op === IMG2 || op === IMG4 || op === IMG8) {
        bounds[draws * 4] = b.x0;
        bounds[draws * 4 + 1] = b.y0;
        bounds[draws * 4 + 2] = b.x1;
        bounds[draws * 4 + 3] = b.y1;
        draws++;
        let differs = !a.sameState(b);
        for (let k = i + 1; !differs && k < next; k++) differs = prev[k] !== cur[k];
        if (differs) {
          for (const s of [a, b]) {
            if (s.x0 >= s.x1 || s.y0 >= s.y1) continue;
            x0 = Math.min(x0, s.x0);
            y0 = Math.min(y0, s.y0);
            x1 = Math.max(x1, s.x1);
            y1 = Math.max(y1, s.y1);
          }
        }
      }
      i = next;
    }
    if (!b.settledAtTop()) return null;
    if (x0 >= x1 || y0 >= y1) return [0, 0, 0, 0];
    // Whole pixels, and one more all round for anything drawn between them.
    const bx = Math.max(0, Math.floor(x0) - 1);
    const by = Math.max(0, Math.floor(y0) - 1);
    const bw = Math.min(w, Math.ceil(x1) + 1) - bx;
    const bh = Math.min(h, Math.ceil(y1) + 1) - by;
    return bw > 0 && bh > 0 ? [bx, by, bw, bh] : [0, 0, 0, 0];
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

/** Above this share of the screen changed, a frame is repainted whole: clipping wouldn't save much. */
const PART_MAX = 0.6;

/**
 * Replay a frame onto `ctx`; given a `box` (x, y, w, h), only inside it, with
 * only the draws whose `bounds` (x0 y0 x1 y1 per draw, in order) reach it.
 */
function replay(ops: unknown[], n: number, ctx: CanvasRenderingContext2D, box?: number[], bounds?: number[]): void {
  const num = (i: number) => ops[i] as number;
  let i = 0;
  let draw = 0;
  if (box) {
    if (box[2] === 0) return;
    ctx.save();
    ctx.beginPath();
    ctx.rect(box[0]!, box[1]!, box[2]!, box[3]!);
    ctx.clip();
  }
  const bx0 = box ? box[0]! : 0, by0 = box ? box[1]! : 0;
  const bx1 = box ? bx0 + box[2]! : 0, by1 = box ? by0 + box[3]! : 0;
  while (i < n) {
    const op = ops[i];
    if (bounds && (op === RECT || op === IMG2 || op === IMG4 || op === IMG8)) {
      const d = draw++ * 4;
      // Outside the box (or clipped away entirely): skip the call and its arguments.
      if (bounds[d]! >= bx1 || bounds[d + 2]! <= bx0 || bounds[d + 1]! >= by1 || bounds[d + 3]! <= by0 || bounds[d]! >= bounds[d + 2]! || bounds[d + 1]! >= bounds[d + 3]!) {
        i += op === RECT ? 5 : op === IMG2 ? 4 : op === IMG4 ? 6 : 10;
        continue;
      }
    }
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
  if (box) ctx.restore();
}

/** One context state on the stack: alpha, fill, smoothing (undefined: as before the frame), transform, clip. */
interface Saved {
  alpha: number | undefined;
  fill: string | undefined;
  smooth: boolean | undefined;
  sx: number;
  sy: number;
  tx: number;
  ty: number;
  cx0: number;
  cy0: number;
  cx1: number;
  cy1: number;
}

/**
 * Follows a recorded frame's context state call by call, and each draw's
 * bounds on the screen (within the clip), for comparing two frames.
 */
class Walker implements Saved {
  alpha: number | undefined;
  fill: string | undefined;
  smooth: boolean | undefined;
  sx = 1;
  sy = 1;
  tx = 0;
  ty = 0;
  cx0 = -Infinity;
  cy0 = -Infinity;
  cx1 = Infinity;
  cy1 = Infinity;
  /** The current path's rects, joined. */
  private px0 = Infinity;
  private py0 = Infinity;
  private px1 = -Infinity;
  private py1 = -Infinity;
  private stack: Saved[] = [];
  private depth = 0;
  /** A clip set outside any save: it would outlast the frame. */
  unsupported = false;
  /** The last draw's bounds, clipped. */
  x0 = 0;
  y0 = 0;
  x1 = 0;
  y1 = 0;

  reset(): this {
    this.alpha = this.fill = this.smooth = undefined;
    this.sx = this.sy = 1;
    this.tx = this.ty = 0;
    this.cx0 = this.cy0 = -Infinity;
    this.cx1 = this.cy1 = Infinity;
    this.px0 = this.py0 = Infinity;
    this.px1 = this.py1 = -Infinity;
    this.depth = 0;
    this.unsupported = false;
    return this;
  }

  /** Whether a draw now would come out the same as under `o`'s state. */
  sameState(o: Walker): boolean {
    return this.alpha === o.alpha && this.fill === o.fill && this.smooth === o.smooth &&
      this.sx === o.sx && this.sy === o.sy && this.tx === o.tx && this.ty === o.ty &&
      this.cx0 === o.cx0 && this.cy0 === o.cy0 && this.cx1 === o.cx1 && this.cy1 === o.cy1;
  }

  /** The frame ends as it began: no transform or clip left behind (alpha, fill and smoothing may differ). */
  settledAtTop(): boolean {
    return this.depth === 0 && this.sx === 1 && this.sy === 1 && this.tx === 0 && this.ty === 0 && this.cx0 === -Infinity && this.cx1 === Infinity;
  }

  /** Set what the frame left set on `ctx` (after the clipped replay restored its state). */
  leaveOn(ctx: CanvasRenderingContext2D): void {
    if (this.alpha !== undefined) ctx.globalAlpha = this.alpha;
    if (this.fill !== undefined) ctx.fillStyle = this.fill;
    if (this.smooth !== undefined) ctx.imageSmoothingEnabled = this.smooth;
  }

  /** Bounds of the rect (x, y, w, h) under the transform, within the clip. */
  private box(x: number, y: number, w: number, h: number): void {
    const ax = this.tx + this.sx * x, bx = this.tx + this.sx * (x + w);
    const ay = this.ty + this.sy * y, by = this.ty + this.sy * (y + h);
    this.x0 = Math.max(this.cx0, Math.min(ax, bx));
    this.x1 = Math.min(this.cx1, Math.max(ax, bx));
    this.y0 = Math.max(this.cy0, Math.min(ay, by));
    this.y1 = Math.min(this.cy1, Math.max(ay, by));
  }

  /** Follow the call at `i`; returns where the next one starts. */
  step(ops: unknown[], i: number): number {
    const num = (k: number) => ops[k] as number;
    switch (ops[i]) {
      case ALPHA:
        this.alpha = num(i + 1);
        return i + 2;
      case FILL:
        this.fill = ops[i + 1] as string;
        return i + 2;
      case SMOOTH:
        this.smooth = ops[i + 1] as boolean;
        return i + 2;
      case RECT:
        this.box(num(i + 1), num(i + 2), num(i + 3), num(i + 4));
        return i + 5;
      case IMG2: {
        const img = ops[i + 1] as { width: number; height: number };
        this.box(num(i + 2), num(i + 3), img.width, img.height);
        return i + 4;
      }
      case IMG4:
        this.box(num(i + 2), num(i + 3), num(i + 4), num(i + 5));
        return i + 6;
      case IMG8:
        this.box(num(i + 6), num(i + 7), num(i + 8), num(i + 9));
        return i + 10;
      case SAVE: {
        const s = (this.stack[this.depth++] ??= {} as Saved);
        s.alpha = this.alpha;
        s.fill = this.fill;
        s.smooth = this.smooth;
        s.sx = this.sx;
        s.sy = this.sy;
        s.tx = this.tx;
        s.ty = this.ty;
        s.cx0 = this.cx0;
        s.cy0 = this.cy0;
        s.cx1 = this.cx1;
        s.cy1 = this.cy1;
        return i + 1;
      }
      case RESTORE:
        if (this.depth > 0) {
          const s = this.stack[--this.depth]!;
          this.alpha = s.alpha;
          this.fill = s.fill;
          this.smooth = s.smooth;
          this.sx = s.sx;
          this.sy = s.sy;
          this.tx = s.tx;
          this.ty = s.ty;
          this.cx0 = s.cx0;
          this.cy0 = s.cy0;
          this.cx1 = s.cx1;
          this.cy1 = s.cy1;
        }
        return i + 1;
      case TRANSLATE:
        this.tx += num(i + 1) * this.sx;
        this.ty += num(i + 2) * this.sy;
        return i + 3;
      case SCALE:
        this.sx *= num(i + 1);
        this.sy *= num(i + 2);
        return i + 3;
      case BEGIN_PATH:
        this.px0 = this.py0 = Infinity;
        this.px1 = this.py1 = -Infinity;
        return i + 1;
      case PATH_RECT: {
        this.box(num(i + 1), num(i + 2), num(i + 3), num(i + 4));
        // (box() clipped it: harmless, the clip below intersects with the clip anyway.)
        this.px0 = Math.min(this.px0, this.x0);
        this.py0 = Math.min(this.py0, this.y0);
        this.px1 = Math.max(this.px1, this.x1);
        this.py1 = Math.max(this.py1, this.y1);
        return i + 5;
      }
      case CLIP:
        if (this.depth === 0) this.unsupported = true;
        // Two rects in one path clip to their union, which may be more than both: that only
        // makes the bounds larger than drawn, never smaller.
        this.cx0 = Math.max(this.cx0, this.px0);
        this.cy0 = Math.max(this.cy0, this.py0);
        this.cx1 = Math.min(this.cx1, this.px1);
        this.cy1 = Math.min(this.cy1, this.py1);
        return i + 1;
      default:
        throw new Error("FrameRecorder: corrupt op list");
    }
  }
}
