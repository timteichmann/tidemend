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

export function color(k: PaletteKey): string {
  return PALETTE[k];
}

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function nearestKey(target: [number, number, number]): PaletteKey {
  let best: PaletteKey = "0";
  let bestD = Infinity;
  for (const k of Object.keys(PALETTE) as PaletteKey[]) {
    const [r, g, b] = rgb(PALETTE[k]);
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
    const [r, g, b] = rgb(PALETTE[k]);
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
