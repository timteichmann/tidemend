// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tidemend's shared palette. Every sprite, tile and UI element uses only these
 * colours. Each colour has a single-character key that sprite maps refer to;
 * "." is reserved for transparency.
 *
 * The palette leans coastal: sea blues, weathered wood, warm lamplight.
 */
export const PALETTE = {
  "0": "#0e1620", // ink
  "1": "#1b2a3a", // deep night
  "2": "#2c4257", // slate
  "3": "#3f6a86", // sea
  "4": "#5b97b5", // shallows
  "5": "#93c9d9", // foam
  "6": "#e8f1ec", // shell white
  "7": "#b9c2c0", // fog
  "8": "#7d8a8c", // stone
  "9": "#4e5859", // wet stone
  a: "#3a2a22", // dark wood
  b: "#5e4232", // wood
  c: "#8a6446", // driftwood
  d: "#b88d5f", // pale wood
  e: "#e0c08a", // sand
  f: "#f6e2b0", // cream
  g: "#f2b84b", // lamplight
  h: "#e07a3a", // amber
  i: "#b8483a", // brick
  j: "#7a2e3a", // wine
  k: "#e58a9a", // rose
  l: "#8e5aa8", // plum
  m: "#5a3d7a", // deep plum
  n: "#2f5e3a", // pine
  o: "#4f8a4a", // leaf
  p: "#8cc062", // sprout
  q: "#d6e27a", // lime
  r: "#a8a296", // sailcloth
  s: "#ccc6b0", // linen
  t: "#5b6670", // iron
  u: "#96a2aa", // steel
  v: "#c9d3d6", // shine
} as const;

export type PaletteKey = keyof typeof PALETTE;
export const TRANSPARENT = ".";

export function isPaletteKey(k: string): k is PaletteKey {
  return Object.prototype.hasOwnProperty.call(PALETTE, k);
}

/** The colour of cast shadows, laid on see-through (Gfx.rectA and ellipse in "0"): a violet night blue, so what lies in shade stays colourful. */
export const SHADOW = "#130e2e";

export type Rgb = readonly [number, number, number];

export function rgbOf(hex: string): Rgb {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function hexOf(c: Rgb): string {
  const n = (Math.round(c[0]) << 16) | (Math.round(c[1]) << 8) | Math.round(c[2]);
  return `#${n.toString(16).padStart(6, "0")}`;
}

/** `a` turned `t` of the way to `b`. */
export function mixRgb(a: Rgb, b: Rgb, t: number): Rgb {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

const tones = new Map<string, string>();

/** A tone between two palette colours, `t` of the way from `a` to `b`: for skies, water and other wide stretches (Gfx.fill). */
export function tone(a: PaletteKey, b: PaletteKey, t: number): string {
  const key = `${a}${b}${t}`;
  let hex = tones.get(key);
  if (!hex) tones.set(key, (hex = hexOf(mixRgb(rgbOf(PALETTE[a]), rgbOf(PALETTE[b]), t))));
  return hex;
}

/** A colour in OKLab, where equal steps look about equally big. */
function labOf(k: PaletteKey): Rgb {
  const [r, g, b] = rgbOf(PALETTE[k]).map((v) => (v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

const labs = new Map<PaletteKey, Rgb>();

/** How different two palette colours look: 0 the same, about 4 hard to tell apart, 12 and up plainly different, 100 black to white. With `light` below 1 brightness counts for less, and hue for more. */
export function colorDistance(a: PaletteKey, b: PaletteKey, light = 1): number {
  const [p, q] = [a, b].map((k) => {
    let lab = labs.get(k);
    if (!lab) labs.set(k, (lab = labOf(k)));
    return lab;
  }) as [Rgb, Rgb];
  return 100 * Math.hypot(light * (p[0] - q[0]), p[1] - q[1], p[2] - q[2]);
}

function nearestKey(target: Rgb): PaletteKey {
  let best: PaletteKey = "0";
  let bestD = Infinity;
  for (const k of Object.keys(PALETTE) as PaletteKey[]) {
    const [r, g, b] = rgbOf(PALETTE[k]);
    const d = (r - target[0]) ** 2 + (g - target[1]) ** 2 + (b - target[2]) ** 2;
    if (d < bestD) {
      bestD = d;
      best = k;
    }
  }
  return best;
}

/**
 * Maps every colour to a washed-out, greyish counterpart *within the palette*.
 * Used to draw derelict buildings and the unrestored town.
 */
export const DERELICT: Record<PaletteKey, PaletteKey> = (() => {
  const out = {} as Record<PaletteKey, PaletteKey>;
  for (const k of Object.keys(PALETTE) as PaletteKey[]) {
    const [r, g, b] = rgbOf(PALETTE[k]);
    const lum = 0.3 * r + 0.59 * g + 0.11 * b;
    const mix = 0.8;
    // Desaturate, darken slightly, nudge toward a cold blue-grey.
    const t: [number, number, number] = [
      (r * (1 - mix) + lum * mix) * 0.9,
      (g * (1 - mix) + lum * mix) * 0.92,
      (b * (1 - mix) + lum * mix) * 0.97,
    ];
    out[k] = nearestKey(t);
  }
  return out;
})();

/**
 * One step lighter / darker within the palette, for each colour: the ramps that
 * procedural art uses for highlights and shade (light comes from the top left).
 */
export const LIGHT: Record<PaletteKey, PaletteKey> = {
  "0": "1", "1": "2", "2": "3", "3": "4", "4": "5", "5": "6", "6": "6", "7": "6", "8": "7", "9": "8",
  a: "b", b: "c", c: "d", d: "e", e: "f", f: "6", g: "f", h: "g", i: "k", j: "i", k: "f", l: "k", m: "l",
  n: "o", o: "p", p: "q", q: "f", r: "s", s: "6", t: "u", u: "v", v: "6",
};
export const DARK: Record<PaletteKey, PaletteKey> = {
  "0": "0", "1": "0", "2": "1", "3": "2", "4": "3", "5": "4", "6": "7", "7": "8", "8": "9", "9": "1",
  a: "0", b: "a", c: "b", d: "c", e: "d", f: "e", g: "h", h: "i", i: "j", j: "a", k: "i", l: "m", m: "1",
  n: "1", o: "n", p: "o", q: "p", r: "8", s: "r", t: "2", u: "t", v: "u",
};
