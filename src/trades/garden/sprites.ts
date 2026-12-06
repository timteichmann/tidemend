// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Kitchen Garden art. The plot, beds and soil are drawn in code (see
 * scene.ts); the nine plants and the sign are text-map sprites.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top left,
 * three tones per material. Every plant has its own colour and shape, so
 * they tell apart at a glance and without colour too.
 */
import { bake, type Baked } from "../../engine/bake";
import { glyph } from "../../engine/font";
import { defineSprite, getSprite, spriteImage } from "../../engine/sprites";
import { PALETTE, type PaletteKey } from "../../engine/palette";

export interface Herb {
  name: string;
  sprite: string;
  /** Main colour, for seed markers and sparks. */
  color: PaletteKey;
  /** A lighter and darker tone of it. */
  light: PaletteKey;
  dark: PaletteKey;
  /** Centre of its blossom on a flower number. */
  eye: PaletteKey;
}

/** The herbs in order: herb v in the rules is HERBS[v - 1]. Small plots use the first four or six, so those differ most. */
export const HERBS: readonly Herb[] = [
  { name: "Mint", sprite: "gd_mint", color: "o", light: "p", dark: "n", eye: "q" },
  { name: "Lavender", sprite: "gd_lavender", color: "l", light: "k", dark: "m", eye: "k" },
  { name: "Marigold", sprite: "gd_marigold", color: "h", light: "g", dark: "i", eye: "j" },
  { name: "Chamomile", sprite: "gd_chamomile", color: "6", light: "6", dark: "7", eye: "g" },
  { name: "Borage", sprite: "gd_borage", color: "4", light: "5", dark: "3", eye: "6" },
  { name: "Radish", sprite: "gd_radish", color: "i", light: "k", dark: "j", eye: "6" },
  { name: "Sage", sprite: "gd_sage", color: "u", light: "v", dark: "t", eye: "6" },
  { name: "Chives", sprite: "gd_chives", color: "k", light: "6", dark: "l", eye: "6" },
  { name: "Dill", sprite: "gd_dill", color: "q", light: "6", dark: "g", eye: "h" },
];

// All plants are 12x12 and stand on the bottom row.

defineSprite("gd_mint", [
  ".....00.....",
  "....0pp0....",
  "....0po0....",
  "..00.00.00..",
  ".0pp0nn0po0.",
  ".0poo00oon0.",
  "..00on0n00..",
  ".00.0nn0.00.",
  "0pp00nn00po0",
  "0pooo00oonn0",
  ".00on0n0n00.",
  "...0000000..",
]);

defineSprite("gd_lavender", [
  "..0....0....",
  ".0k0..0k0.0.",
  ".0l0..0l00k0",
  "0kl0.0kl00l0",
  "0lm0.0lm0kl0",
  ".0l0.0lm0lm0",
  ".0o0..0o0.0.",
  "..0o0.0o00..",
  "..0o0.0o0o0.",
  "...0o00o0o0.",
  "...0nooon00.",
  "....00000...",
]);

defineSprite("gd_marigold", [
  "...00.00....",
  "..0gh0hg0...",
  ".0hgghggh0..",
  ".0ghiiihg0..",
  "0hgiaaaigh0.",
  "0hhiaaaihh0.",
  ".0hgiiihh0..",
  ".0hhhhhhi0..",
  "..0ii0ii00..",
  ".0pp00o0po0.",
  ".0poo0o0on0.",
  "..0000000...",
]);

defineSprite("gd_chamomile", [
  "...0.0.0....",
  "..0606060...",
  ".066666660..",
  "..06ggg60...",
  ".066ghg660..",
  "..06ggh60...",
  ".067666760..",
  "..0707070...",
  "....0o0.....",
  "..00po000...",
  ".0ppo0onn0..",
  "..0000000...",
]);

defineSprite("gd_borage", [
  ".....0......",
  "....050.....",
  "..0.040.0...",
  ".050444050..",
  "..04414400..",
  "...04440....",
  "..0430340...",
  "..030.030...",
  "....0o0.....",
  "..00po000...",
  ".0ppo0onn0..",
  "..0000000...",
]);

defineSprite("gd_radish", [
  "..00...00...",
  ".0pp0.0po0..",
  ".0poo00on0..",
  "..0on0on0...",
  "...00n00....",
  "....0n0.....",
  "...0kiii0...",
  "..0kkiiij0..",
  "..0kiiiij0..",
  "..0iiiijj0..",
  "...0ijjj0...",
  "....0000....",
]);

defineSprite("gd_sage", [
  ".....00.....",
  "....0770....",
  "....07780...",
  ".00.07880.0.",
  "0770.0890070",
  "07780080.780",
  ".07890809880",
  "..0890o00980",
  "...00oo0.00.",
  "..0..0o0....",
  ".070.0n0....",
  "..000000....",
]);

defineSprite("gd_chives", [
  "...00..00...",
  "..0k60060k0.",
  "..0kk00kkl0.",
  "...0l00ll0..",
  "...0o0.0o0..",
  "..0po0.0o0..",
  "..0po00po0..",
  "..0po0po0...",
  "...0popo0...",
  "...0poon0...",
  "...0pon0....",
  "...00000....",
]);

defineSprite("gd_dill", [
  ".000...000..",
  "0qgq0.0qgq0.",
  "0gqg000gqg0.",
  ".00o00o0o0..",
  "...0o0o00...",
  "...00qq0....",
  "..0qgqgq0...",
  "..0gqgqg0...",
  "...00o00....",
  "...0po0.....",
  "...0pon0....",
  "...00000....",
]);

// ---- Sign icon: a watering can over a sprig of mint ----
defineSprite("gd_sign", [
  "................",
  ".....0000.......",
  "....0u..u0......",
  "....0u..u0...0v0",
  "..00000000000u0.",
  ".0vvvvvvvvu0u0..",
  ".0vuuuuuuuuu0...",
  ".0uuuuuuuutt0...",
  ".0utttttttt0....",
  "..0000000000....",
  "...00....00.....",
  "..0pp0..0po0....",
  "..0poo00on0.....",
  "...00on0n00.....",
  ".....0nn0.......",
  "......00........",
]);

/** A flower number: the numeral painted in its herb's colours, with or without a blossom on its corner. */
export interface FlowerNumber {
  img: Baked;
  /** Width of the outlined numeral, and how far below the image's top it starts: centre on it, not on the blossom. */
  w: number;
  top: number;
  /** Centre of the blossom in the image. */
  bx: number;
  by: number;
}

const AROUND: readonly (readonly [number, number])[] = [[-1, 0], [1, 0], [0, -1], [0, 1], [1, 1], [-1, 1], [1, -1], [-1, -1]];

export interface FlowerNumberMap extends Omit<FlowerNumber, "img"> {
  /** Palette keys row by row, null for clear. */
  px: (PaletteKey | null)[];
  iw: number;
  ih: number;
}

/**
 * Herb v's flower number as a grid of palette keys. The numeral is the
 * font's glyph at `scale`, outlined in ink and shaded like a petal: lit
 * along its top edges, the herb's colour in the body, dark along the bottom
 * and right. With `blossom`, a four-petal flower in the same tones and with
 * its own eye sits on the top-right corner; its petals grow with the scale.
 */
export function flowerNumberMap(v: number, blossom: boolean, scale = 2): FlowerNumberMap {
  const herb = HERBS[v - 1]!;
  const gl = glyph(String(v));
  const s = scale;
  const gw = gl.w * s;
  const gh = gl.rows.length * s;
  // Petal size; the blossom's middle petal sits on the numeral's top-right corner.
  const ps = Math.max(1, Math.floor(s / 2));
  const top = 2 * ps;
  const bx = gw + 2 - ps;
  const by = top + 1 - ps;
  // Room for the outline all round, and for the blossom above and to the right.
  const iw = gw + 3 + ps;
  const ih = gh + 2 + top;
  const px: (PaletteKey | null)[] = new Array(iw * ih).fill(null);
  const ink = (x: number, y: number) => x >= 0 && y >= 0 && x < gw && y < gh && gl.rows[Math.floor(y / s)]![Math.floor(x / s)] === "#";
  const set = (x: number, y: number, k: PaletteKey) => {
    if (x >= 0 && y >= 0 && x < iw && y < ih) px[y * iw + x] = k;
  };
  for (let y = -1; y <= gh; y++) {
    for (let x = -1; x <= gw; x++) {
      const at = (ox: number, oy: number) => ink(x + ox, y + oy);
      let k: PaletteKey | null = null;
      if (at(0, 0)) k = !at(0, -1) ? herb.light : !at(0, 1) || !at(1, 0) ? herb.dark : herb.color;
      else if (AROUND.some(([ox, oy]) => at(ox, oy))) k = "0";
      if (k) set(1 + x, top + 1 + y, k);
    }
  }
  if (blossom) {
    // An eye and four petals, lit on the upper left, outlined in ink.
    const petals: readonly (readonly [number, number, PaletteKey])[] = [
      [0, 0, herb.eye], [0, -1, herb.light], [-1, 0, herb.light], [1, 0, herb.color], [0, 1, herb.color],
    ];
    const block = (ox: number, oy: number, k: PaletteKey, grow: number) => {
      for (let y = -grow; y < ps + grow; y++) for (let x = -grow; x < ps + grow; x++) set(bx + ox * ps + x, by + oy * ps + y, k);
    };
    for (const [ox, oy] of petals) block(ox, oy, "0", 1);
    for (const [ox, oy, k] of petals) block(ox, oy, k, 0);
  }
  // The blossom's centre, for what takes its place.
  return { px, iw, ih, w: gw + 2, top, bx: bx + Math.floor(ps / 2), by: by + Math.floor(ps / 2) };
}

const flowerNumbers = new Map<string, FlowerNumber>();

/** Herb v's flower number at `scale`, baked once. */
export function flowerNumber(v: number, blossom = true, scale = 2): FlowerNumber {
  const key = `${v}|${blossom}|${scale}`;
  const hit = flowerNumbers.get(key);
  if (hit) return hit;
  const { px, iw, ih, ...rest } = flowerNumberMap(v, blossom, scale);
  const img = bake(iw, ih, (ctx) => {
    px.forEach((k, i) => {
      if (!k) return;
      ctx.fillStyle = PALETTE[k];
      ctx.fillRect(i % iw, Math.floor(i / iw), 1, 1);
    });
  });
  const out = { img, ...rest };
  flowerNumbers.set(key, out);
  return out;
}

/** A herb drawn soft behind its number, so the number reads first. */
export interface BlurredHerb {
  img: Baked;
  /** Blank margin around the scaled sprite, for the blur to spread into. */
  pad: number;
}

const blurred = new Map<string, BlurredHerb>();

/**
 * The plant sprite at `scale`, blurred once and cached. The blur is done by
 * hand on the pixels (three box passes, about a Gaussian), not with
 * ctx.filter, which older Safari lacks and which would cost every frame.
 */
export function blurredHerb(sprite: string, scale: number): BlurredHerb {
  const key = `${sprite}|${scale}`;
  const hit = blurred.get(key);
  if (hit) return hit;
  const def = getSprite(sprite);
  const r = scale;
  const pad = 3 * r;
  const w = def.w * scale + 2 * pad;
  const h = def.h * scale + 2 * pad;
  const img = bake(w, h, (ctx) => {
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(spriteImage(sprite), pad, pad, def.w * scale, def.h * scale);
    const data = ctx.getImageData(0, 0, w, h);
    boxBlur(data.data, w, h, r);
    ctx.putImageData(data, 0, 0);
  });
  const out = { img, pad };
  blurred.set(key, out);
  return out;
}

/** Blur RGBA pixels in place: three horizontal and vertical box passes of radius r, on premultiplied colour. */
export function boxBlur(px: Uint8ClampedArray, w: number, h: number, r: number): void {
  const n = w * h;
  const ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const a = px[i * 4 + 3]! / 255;
    ch[0]![i] = px[i * 4]! * a;
    ch[1]![i] = px[i * 4 + 1]! * a;
    ch[2]![i] = px[i * 4 + 2]! * a;
    ch[3]![i] = px[i * 4 + 3]!;
  }
  const tmp = new Float32Array(Math.max(w, h));
  const pass = (c: Float32Array, len: number, lines: number, step: number, stride: number) => {
    for (let l = 0; l < lines; l++) {
      const o = l * stride;
      for (let k = 0; k < len; k++) {
        let sum = 0;
        for (let d = -r; d <= r; d++) {
          const j = k + d;
          if (j >= 0 && j < len) sum += c[o + j * step]!;
        }
        tmp[k] = sum / (2 * r + 1);
      }
      for (let k = 0; k < len; k++) c[o + k * step] = tmp[k]!;
    }
  };
  for (const c of ch) {
    for (let it = 0; it < 3; it++) {
      pass(c, w, h, 1, w);
      pass(c, h, w, w, 1);
    }
  }
  for (let i = 0; i < n; i++) {
    const a = ch[3]![i]!;
    const k = a > 0 ? 255 / a : 0;
    px[i * 4] = ch[0]![i]! * k;
    px[i * 4 + 1] = ch[1]![i]! * k;
    px[i * 4 + 2] = ch[2]![i]! * k;
    px[i * 4 + 3] = a;
  }
}
