// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Just enough of a 2D canvas, in plain TypeScript, to render the game outside
 * a browser: fillRect, drawImage (nearest neighbour), globalAlpha, a
 * scale/translate transform, rectangular clips and whole-canvas get/putImageData. Used by the screenshot tool.
 */
import { deflateSync } from "node:zlib";

export class FakeCanvas {
  private _w = 0;
  private _h = 0;
  data = new Uint8ClampedArray(0);
  private ctx = new FakeContext(this);
  get width() { return this._w; }
  set width(v: number) { this._w = v; this.data = new Uint8ClampedArray(v * this._h * 4); }
  get height() { return this._h; }
  set height(v: number) { this._h = v; this.data = new Uint8ClampedArray(this._w * v * 4); }
  getContext() { return this.ctx; }
}

function parseColor(s: string): [number, number, number] {
  const n = parseInt(s.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

class FakeContext {
  fillStyle = "#000000";
  globalAlpha = 1;
  imageSmoothingEnabled = false;
  private m = [1, 0, 0, 1, 0, 0]; // a b c d e f (only scale+translate used)
  /** Device pixels drawing may touch: x0 y0 x1 y1, from clip(); the path is a single rect(). */
  private box = [-Infinity, -Infinity, Infinity, Infinity];
  private path: number[] | null = null;
  private stack: { m: number[]; a: number; box: number[] }[] = [];
  constructor(private c: FakeCanvas) {}

  save() { this.stack.push({ m: [...this.m], a: this.globalAlpha, box: this.box }); }
  restore() { const s = this.stack.pop(); if (s) { this.m = s.m; this.globalAlpha = s.a; this.box = s.box; } }
  beginPath() { this.path = null; }
  rect(x: number, y: number, w: number, h: number) {
    const [x0, y0] = this.tx(x, y);
    const [x1, y1] = this.tx(x + w, y + h);
    this.path = [Math.min(x0, x1), Math.min(y0, y1), Math.max(x0, x1), Math.max(y0, y1)];
  }
  clip() {
    const p = this.path;
    if (!p) throw new Error("FakeContext.clip: only a single rect() path is supported");
    const b = this.box;
    this.box = [Math.max(b[0]!, p[0]!), Math.max(b[1]!, p[1]!), Math.min(b[2]!, p[2]!), Math.min(b[3]!, p[3]!)];
  }
  scale(x: number, y: number) { this.m[0]! *= x; this.m[3]! *= y; }
  translate(x: number, y: number) { this.m[4]! += x * this.m[0]!; this.m[5]! += y * this.m[3]!; }
  setTransform(a = 1, b = 0, c = 0, d = 1, e = 0, f = 0) { this.m = [a, b, c, d, e, f]; }
  getTransform() { const [a, b, c, d, e, f] = this.m as [number, number, number, number, number, number]; return { a, b, c, d, e, f }; }
  /** The clip as device pixels x0 y0 x1 y1 (infinite without one), for tools/textfit.ts. */
  clipBox(): readonly number[] { return this.box; }

  private blend(x: number, y: number, r: number, g: number, b: number, a: number) {
    if (x < 0 || y < 0 || x >= this.c.width || y >= this.c.height || a <= 0) return;
    const k = this.box;
    if (x + 0.5 < k[0]! || y + 0.5 < k[1]! || x + 0.5 > k[2]! || y + 0.5 > k[3]!) return;
    const i = (y * this.c.width + x) * 4;
    const d = this.c.data;
    const da = d[i + 3]! / 255;
    const oa = a + da * (1 - a);
    d[i] = (r * a + d[i]! * da * (1 - a)) / oa;
    d[i + 1] = (g * a + d[i + 1]! * da * (1 - a)) / oa;
    d[i + 2] = (b * a + d[i + 2]! * da * (1 - a)) / oa;
    d[i + 3] = oa * 255;
  }

  private tx(x: number, y: number): [number, number] {
    return [x * this.m[0]! + this.m[4]!, y * this.m[3]! + this.m[5]!];
  }

  fillRect(x: number, y: number, w: number, h: number) {
    const [r, g, b] = parseColor(this.fillStyle);
    let [x0, y0] = this.tx(x, y);
    let [x1, y1] = this.tx(x + w, y + h);
    if (x1 < x0) [x0, x1] = [x1, x0];
    if (y1 < y0) [y0, y1] = [y1, y0];
    for (let j = Math.max(0, Math.round(y0)); j < Math.min(this.c.height, Math.round(y1)); j++)
      for (let i = Math.max(0, Math.round(x0)); i < Math.min(this.c.width, Math.round(x1)); i++) this.blend(i, j, r, g, b, this.globalAlpha);
  }

  clearRect() {}

  /** Untransformed, like the real one; only whole-canvas reads from the origin are needed. */
  getImageData(x: number, y: number, w: number, h: number) {
    if (x !== 0 || y !== 0 || w !== this.c.width || h !== this.c.height) throw new Error("FakeContext.getImageData: whole canvas only");
    return { width: w, height: h, data: new Uint8ClampedArray(this.c.data) };
  }

  putImageData(img: { width: number; height: number; data: Uint8ClampedArray }, x: number, y: number) {
    if (x !== 0 || y !== 0 || img.width !== this.c.width || img.height !== this.c.height) throw new Error("FakeContext.putImageData: whole canvas only");
    this.c.data.set(img.data);
  }

  drawImage(img: FakeCanvas, ...a: number[]) {
    let sx = 0, sy = 0, sw = img.width, sh = img.height, dx: number, dy: number, dw: number, dh: number;
    if (a.length === 2) [dx, dy, dw, dh] = [a[0]!, a[1]!, sw, sh];
    else if (a.length === 4) [dx, dy, dw, dh] = a as [number, number, number, number];
    else [sx, sy, sw, sh, dx, dy, dw, dh] = a as [number, number, number, number, number, number, number, number];
    let [x0, y0] = this.tx(dx, dy);
    let [x1, y1] = this.tx(dx + dw, dy + dh);
    const flipX = x1 < x0, flipY = y1 < y0;
    if (flipX) [x0, x1] = [x1, x0];
    if (flipY) [y0, y1] = [y1, y0];
    const W = x1 - x0, H = y1 - y0;
    for (let j = Math.round(y0); j < Math.round(y1); j++) {
      for (let i = Math.round(x0); i < Math.round(x1); i++) {
        let u = (i + 0.5 - x0) / W, v = (j + 0.5 - y0) / H;
        if (flipX) u = 1 - u;
        if (flipY) v = 1 - v;
        const px = Math.floor(sx + u * sw), py = Math.floor(sy + v * sh);
        if (px < 0 || py < 0 || px >= img.width || py >= img.height) continue;
        const k = (py * img.width + px) * 4;
        const al = img.data[k + 3]! / 255;
        if (al > 0) this.blend(i, j, img.data[k]!, img.data[k + 1]!, img.data[k + 2]!, al * this.globalAlpha);
      }
    }
  }
}

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (const x of b) c = CRC[(c ^ x) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type: string, data: Uint8Array): Buffer {
  const out = Buffer.alloc(12 + data.length);
  out.writeUInt32BE(data.length, 0);
  out.write(type, 4, "ascii");
  Buffer.from(data).copy(out, 8);
  out.writeUInt32BE(crc32(out.subarray(4, 8 + data.length)), 8 + data.length);
  return out;
}

/** Encode RGBA pixels as PNG, upscaled by `scale` (nearest neighbour). */
export function toPng(c: FakeCanvas, scale = 1): Buffer {
  const W = c.width * scale, H = c.height * scale;
  const raw = Buffer.alloc((W * 4 + 1) * H);
  for (let y = 0; y < H; y++) {
    raw[y * (W * 4 + 1)] = 0;
    for (let x = 0; x < W; x++) {
      const s = ((Math.floor(y / scale) * c.width) + Math.floor(x / scale)) * 4;
      const d = y * (W * 4 + 1) + 1 + x * 4;
      raw[d] = c.data[s]!; raw[d + 1] = c.data[s + 1]!; raw[d + 2] = c.data[s + 2]!; raw[d + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(W, 0); ihdr.writeUInt32BE(H, 4);
  ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", new Uint8Array())]);
}
