// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Harbor art. Boats are seen from above and built once at load time: a hull
 * shape drawn from a profile, painted in one of the hull looks, with deck
 * fittings stamped on from the text maps below. Every boat is made bow-up
 * (north-south) and then transposed for the east-west version; transposing
 * swaps left with top and right with bottom, so the light still comes from
 * the top left. Style (see docs/art-style.md): ink ("0") outline, three tones
 * per material, shadows cast in code.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSprite, defineSpriteFromGrid, defineSpritesLater, parseSprite, type SpriteDef } from "../../engine/sprites";
import { KINDS, LOOKS } from "./logic";

/** Grid cell size in pixels, and the boat's width (leaving a little water around it). */
export const CELL = 26;
export const BOAT_W = 22;
export const boatLen = (len: number): number => len * CELL - 4;

interface HullLook {
  name: string;
  hi: PaletteKey;
  base: PaletteKey;
  shadow: PaletteKey;
}

/** Hull paint by look. Look 0 is the timber barge's, kept for it alone so it always stands out. */
const LOOKS_ART: readonly HullLook[] = [
  { name: "Gold", hi: "f", base: "g", shadow: "h" },
  { name: "Red", hi: "k", base: "i", shadow: "j" },
  { name: "Green", hi: "p", base: "o", shadow: "n" },
  { name: "Plum", hi: "k", base: "l", shadow: "m" },
  { name: "White", hi: "6", base: "s", shadow: "r" },
  { name: "Navy", hi: "4", base: "2", shadow: "1" },
  { name: "Rose", hi: "6", base: "k", shadow: "j" },
];

// ---- deck fittings (bow-up orientation) ----

const ROPE = parseSprite("hb_rope", [
  "..0000..",
  ".0eddc0.",
  "0ed00dc0",
  "0d0..0c0",
  "0d0..0b0",
  "0dc00cb0",
  ".0ccbb0.",
  "..0000..",
]);

const CRATE = defineSprite("hb_crate", [
  "0000000000",
  "0feeeeeed0",
  "0ebddddbc0",
  "0edbddbdc0",
  "0eddbbddc0",
  "0eddbbddc0",
  "0edbddbdc0",
  "0ebddddbc0",
  "0dccccccb0",
  "0000000000",
]);

const BARREL = defineSprite("hb_barrel", [
  "..0000..",
  ".0vuut0.",
  "0vedddt0",
  "0ueddct0",
  "0udddct0",
  "0tdcccb0",
  ".0tttt0.",
  "..0000..",
]);

/** A wicker basket of the morning's catch: silver fish on dark weave. */
const NETS = parseSprite("hb_catch", [
  "..00000000..",
  ".0eddddddc0.",
  "0dbab6vvuab0",
  "0d6vvuabbbb0",
  "0dbbab6vvub0",
  "0dab6vvuabb0",
  "0cbabbaab6b0",
  ".0cbbbbbbb0.",
  "..00000000..",
]);

const CABIN = parseSprite("hb_cabin", [
  "00000000000000",
  "066666666666s0",
  "06ssssssssssr0",
  "06s55s55s55sr0",
  "06s44s44s44sr0",
  "06ssssssssssr0",
  "06ssssssssssr0",
  "06ssssssssssr0",
  "06ssssssssssr0",
  "06ssssssssssr0",
  "06ssssssssssr0",
  "06rrrrrrrrrrr0",
  "00000000000000",
]);

/** A round log end (top) and its bark down the length; drawn in code. */
const LOG_W = 5;

/** The barge's mast step and its furled sail along the boom. */
const MAST = parseSprite("hb_mast", [
  ".000.",
  "0dcb0",
  "0cbb0",
  ".000.",
]);

// ---- hull ----

type Grid = (PaletteKey | null)[];

/** Half-width of the hull at row `y` of `L`: a curved bow over the first rows, a rounded stern. */
function halfWidth(y: number, L: number): number {
  const half = BOAT_W / 2;
  const bow = 16;
  if (y < bow) {
    // An ogive: round shoulders that meet in a soft point.
    const k = (bow - y - 0.5) / bow;
    return Math.max(2, Math.round(half * Math.sqrt(1 - k * k) - k * 1.5));
  }
  if (y === L - 1) return half - 3;
  if (y === L - 2) return half - 1;
  return half;
}

function stamp(g: Grid, w: number, s: SpriteDef, x0: number, y0: number): void {
  for (let y = 0; y < s.h; y++) {
    for (let x = 0; x < s.w; x++) {
      const k = s.px[y * s.w + x];
      if (k && x0 + x >= 0 && x0 + x < w) g[(y0 + y) * w + x0 + x] = k;
    }
  }
}

/** A thwart (cross seat) at row `y`, painted like the hull: lit top edge, base, dark lower edge. */
function thwart(g: Grid, y: number, paint: HullLook): void {
  for (let x = 0; x < BOAT_W; x++) {
    if (!isDeck(g[y * BOAT_W + x] ?? null)) continue;
    g[y * BOAT_W + x] = paint.hi;
    g[(y + 1) * BOAT_W + x] = paint.base;
    g[(y + 2) * BOAT_W + x] = paint.shadow;
  }
}

const DECK = new Set<PaletteKey | null>(["d", "c", "e"]);
const isDeck = (k: PaletteKey | null): boolean => DECK.has(k);

/** Each hull length's rings (see boatGrid), by grid cell with a border of one; 0 is not yet known. */
const RINGS = new Map<number, Int8Array>();

/** A boat of `len` cells, bow up, in `look` with the fittings of `kind` (the barge for look 0). */
function boatGrid(len: number, look: number, kind: number): Grid {
  const W = BOAT_W;
  const L = boatLen(len);
  const paint = LOOKS_ART[look] ?? LOOKS_ART[1]!;
  const inside = (x: number, y: number): boolean => {
    if (y < 0 || y >= L || x < 0 || x >= W) return false;
    const h = halfWidth(y, L);
    return x >= W / 2 - h && x < W / 2 + h;
  };
  const g: Grid = new Array(W * L).fill(null);
  // The hull's shape only depends on its length: its rings are worked out once per length.
  let rings = RINGS.get(L);
  if (!rings) RINGS.set(L, (rings = new Int8Array((W + 2) * (L + 2))));
  const memo = rings;
  /** Distance (in rings) to the outside, capped at 4. */
  const ring = (x: number, y: number): number => {
    const i = (y + 1) * (W + 2) + x + 1;
    if (memo[i]) return memo[i]!;
    for (let r = 1; r <= 4; r++) {
      for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) === r && !inside(x + dx, y + dy) && (r === 1 ? dx === 0 || dy === 0 : true)) return (memo[i] = r);
      }
    }
    return (memo[i] = 5);
  };
  for (let y = 0; y < L; y++) {
    for (let x = 0; x < W; x++) {
      if (!inside(x, y)) continue;
      const r = ring(x, y);
      if (r === 1) {
        g[y * W + x] = "0";
        continue;
      }
      if (r <= 4) {
        // Light from the top left: the left side and bow catch it, the right side and stern fall into shade.
        // The inner lip (ring 4) is the inside of the gunwale, so it is lit on the opposite side.
        const side = x < W * 0.36 ? -1 : x >= W * 0.64 ? 1 : 0;
        const end = y < 6 ? -1 : y >= L - 3 ? 1 : 0;
        // Only the outermost paint on the lit side is highlight, so the hull keeps its colour.
        const t = r === 4 ? -side : r === 3 && side < 0 ? 0 : side !== 0 ? side : end;
        g[y * W + x] = t < 0 ? paint.hi : t > 0 ? paint.shadow : paint.base;
        continue;
      }
      // Deck planks along the length, with darker seams.
      const lip = ring(x - 1, y) === 4 || ring(x, y - 1) === 4;
      const far = ring(x + 1, y) === 4;
      g[y * W + x] = lip ? "c" : far ? "e" : (x - 1) % 4 === 0 ? "c" : "d";
    }
  }
  const mid = W / 2;
  if (look === 0) {
    // The barge: mast near the bow, a furled cream sail along the boom, a hatch aft.
    for (let y = 13; y < L - 9; y++) {
      for (let x = mid - 2; x < mid + 2; x++) g[y * W + x] = x === mid - 2 ? "6" : x === mid + 1 ? "r" : y % 5 === 0 ? "r" : "s";
      g[y * W + mid - 3] = "0";
      g[y * W + mid + 2] = "0";
    }
    g[(L - 9) * W + mid - 2] = "0";
    g[(L - 9) * W + mid - 1] = "0";
    g[(L - 9) * W + mid] = "0";
    g[(L - 9) * W + mid + 1] = "0";
    stamp(g, W, MAST, mid - 3, 10);
    thwart(g, L - 7, paint);
    return g;
  }
  if (len === 2) {
    if (kind === 0) {
      // Rowboat: two seats and a pair of oars along the sides.
      thwart(g, 17, paint);
      thwart(g, 33, paint);
      for (const ox of [5, W - 6]) {
        for (let y = 12; y < L - 6; y++) g[y * W + ox] = y > L - 13 ? "e" : "c";
        g[(L - 13) * W + ox - (ox < mid ? 0 : 0)] = "d";
      }
    } else if (kind === 1) {
      // Lobster skiff: a seat, a coil of rope and a barrel.
      thwart(g, 18, paint);
      stamp(g, W, ROPE, 4, 26);
      stamp(g, W, BARREL, 11, 30);
    } else {
      // Fishing skiff: a seat and a basket of the catch.
      thwart(g, 16, paint);
      stamp(g, W, NETS, 5, 25);
    }
    return g;
  }
  if (kind === 0) {
    // Timber lighter: logs stacked along the hold.
    for (let n = 0; n < 3; n++) {
      const lx = 4 + n * LOG_W;
      for (let y = 14; y < L - 7; y++) {
        for (let x = lx; x < lx + LOG_W; x++) {
          const edge = (x === lx && n === 0) || (x === lx + LOG_W - 1 && n === 2);
          const c = edge ? "0" : x === lx || x === lx + LOG_W - 1 ? "b" : x === lx + 1 ? "e" : x === lx + LOG_W - 2 ? "c" : "d";
          g[y * W + x] = c;
        }
      }
      // End grain at both ends.
      for (const y of [14, L - 8]) {
        for (let x = lx; x < lx + LOG_W; x++) g[y * W + x] = y === 14 ? "0" : "b";
      }
      g[15 * W + lx + 1] = "e";
      g[15 * W + lx + 2] = "f";
      g[15 * W + lx + 3] = "e";
      g[16 * W + lx + 2] = "e";
      if (n !== 1) for (let y = 24; y < L - 12; y += 11) g[y * W + lx + 2] = "b";
    }
    thwart(g, L - 6, paint);
  } else if (kind === 1) {
    // Freight boat: three crates in the hold.
    stamp(g, W, CRATE, mid - 5, 16);
    stamp(g, W, CRATE, mid - 5, 29);
    stamp(g, W, CRATE, mid - 5, 42);
    stamp(g, W, ROPE, mid - 4, 56);
  } else {
    // Fishing boat: a wheelhouse amidships, the catch aft.
    stamp(g, W, CABIN, mid - 7, 20);
    stamp(g, W, NETS, mid - 5, 50);
    thwart(g, 14, paint);
  }
  return g;
}

/** Swap rows and columns: a bow-up boat becomes a bow-left one, lit from the top left all the same. */
function transpose(g: Grid, w: number, h: number): Grid {
  const out: Grid = new Array(w * h).fill(null);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) out[x * h + y] = g[y * w + x]!;
  return out;
}

export const boatSprite = (len: number, v: boolean, look: number, kind: number): string =>
  `hb_boat${len}_${look === 0 ? 0 : look}_${look === 0 ? 0 : kind}_${v ? "v" : "h"}`;

function defineBoat(len: 2 | 3, look: number, kind: number): void {
  // Made when the boat first shows up: a harbour only ever holds a few of the looks.
  const up = boatSprite(len, true, look, kind);
  const across = boatSprite(len, false, look, kind);
  defineSpritesLater([up, across], () => {
    const g = boatGrid(len, look, kind);
    const L = boatLen(len);
    defineSpriteFromGrid(up, BOAT_W, L, g);
    defineSpriteFromGrid(across, L, BOAT_W, transpose(g, BOAT_W, L));
  });
}

defineBoat(2, 0, 0);
// The timber ship outside the mouth: a long navy hull piled with logs, lying east-west.
defineSpriteFromGrid("hb_ship", boatLen(4), BOAT_W, transpose(boatGrid(4, 5, 0), BOAT_W, boatLen(4)));
for (const len of [2, 3] as const) for (let look = 1; look < LOOKS; look++) for (let kind = 0; kind < KINDS[len]; kind++) defineBoat(len, look, kind);

/**
 * The log raft, bow up: four logs side by side, their ends a little staggered,
 * lashed with two bands of pale rope. The outer logs are lit on the left and
 * shaded on the right like everything else.
 */
function raftGrid(): Grid {
  const W = BOAT_W;
  const L = boatLen(2);
  const g: Grid = new Array(W * L).fill(null);
  const lw = LOG_W;
  for (let n = 0; n < 4; n++) {
    const lx = 1 + n * lw;
    const top = [2, 0, 1, 3][n]!;
    const bottom = L - 1 - [1, 3, 0, 2][n]!;
    for (let y = top; y <= bottom; y++) {
      for (let x = lx; x < lx + lw; x++) {
        const end = y === top || y === bottom;
        const side = x === lx || x === lx + lw - 1;
        // Rounded ends: the corners stay water.
        if (end && side) continue;
        let c: PaletteKey = side || end ? "0" : x === lx + 1 ? "e" : x === lx + lw - 2 ? "c" : "d";
        // End grain on the bow end, a knot or two along the bark.
        if (!side && y === top + 1) c = x === lx + 2 ? "f" : "e";
        if (!side && !end && y === top + 2 && x === lx + 2) c = "e";
        if (x === lx + 2 && (y + n * 7) % 17 === 0 && y > top + 3 && y < bottom - 2) c = "b";
        g[y * W + x] = c;
      }
    }
  }
  // Two lashings across all four logs, a knot on the right.
  for (const y of [11, L - 13]) {
    for (let x = 1; x < W - 1; x++) {
      g[(y - 1) * W + x] = "0";
      g[y * W + x] = x % 3 === 0 ? "r" : "6";
      g[(y + 1) * W + x] = x % 3 === 1 ? "r" : "s";
      g[(y + 2) * W + x] = "0";
    }
    g[y * W + W - 1] = "0";
    g[(y + 1) * W + W - 1] = "0";
  }
  return g;
}

export const raftSprite = (v: boolean): string => `hb_raft_${v ? "v" : "h"}`;
defineSpriteFromGrid(raftSprite(true), BOAT_W, boatLen(2), raftGrid());
defineSpriteFromGrid(raftSprite(false), boatLen(2), BOAT_W, transpose(raftGrid(), BOAT_W, boatLen(2)));

// ---- obstacles ----

/** Tiny deterministic noise so procedural art is the same every time. */
const noise = (x: number, y: number, s: number): number => {
  let h = Math.imul(x * 374761393 + y * 668265263 + s * 2147483647, 1274126177);
  h ^= h >>> 13;
  return ((Math.imul(h, 1103515245) >>> 16) & 255) / 255;
};

/** A rock: a lumpy boulder, lit from the top left, moss on its crown. */
function rockGrid(): Grid {
  const S = 22;
  const lumps: [number, number, number][] = [[10, 12, 9], [7, 9, 6], [14, 9, 6], [12, 15, 6]];
  const inside = (x: number, y: number) => lumps.some(([cx, cy, r]) => (x + 0.5 - cx) ** 2 + ((y + 0.5 - cy) * 1.15) ** 2 < r * r);
  const g: Grid = new Array(S * S).fill(null);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      if (!inside(x, y)) continue;
      if (!inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) {
        g[y * S + x] = "0";
        continue;
      }
      const d = (x - 10) * 0.8 + (y - 11);
      let c: PaletteKey = d < -6 ? "7" : d > 4 ? "9" : "8";
      if (!inside(x - 2, y - 2) && d < 0) c = "7";
      if (!inside(x + 2, y + 2)) c = "9";
      if (d < -3 && noise(x, y, 1) > 0.55) c = noise(x, y, 2) > 0.5 ? "p" : "o";
      if (c === "8" && noise(x, y, 3) > 0.9) c = "9";
      g[y * S + x] = c;
    }
  }
  return g;
}

/** A mooring buoy: a red and white float with an iron ring on top. */
function buoyGrid(): Grid {
  const S = 18;
  const g: Grid = new Array(S * S).fill(null);
  const c = 8.5;
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const dx = x - c;
      const dy = y - c;
      const r = Math.sqrt(dx * dx + dy * dy);
      if (r > 8.2) continue;
      if (r > 7.2) {
        g[y * S + x] = "0";
        continue;
      }
      // Quarters of red and white, shaded toward the bottom right.
      const red = (dx < 0) !== (dy < 0);
      const lightK = dx + dy;
      let k: PaletteKey = red ? (lightK < -5 ? "k" : lightK > 4 ? "j" : "i") : lightK < -5 ? "6" : lightK > 4 ? "r" : "s";
      if (r < 3.4 && r > 2.2) k = "0";
      else if (r <= 2.2) k = lightK < 0 ? "v" : "u";
      g[y * S + x] = k;
    }
  }
  return g;
}

defineSpriteFromGrid("hb_rock", 22, 22, rockGrid());
defineSpriteFromGrid("hb_buoy", 18, 18, buoyGrid());
export const ROCK_SPRITES = ["hb_rock", "hb_buoy"] as const;

// ---- Sign icon: an anchor with a coil of rope ----
defineSprite("hb_anchor", [
  "......000.......",
  ".....0v60.......",
  ".....0u.0.......",
  "......00........",
  "...000000000....",
  "...0vuuuuut0....",
  "...000vt000.....",
  ".....0vt0.......",
  "..00.0vt0.00....",
  ".0v0.0vt0.0t0...",
  ".0vu00vt00ut0...",
  "..0vuuvtuut0....",
  "...00uutt00.....",
  ".....0000.......",
  "................",
  "................",
]);

// ---- Quay props ----
defineSprite("hb_bollard", [
  ".0000.",
  "0vuut0",
  "0uutt0",
  "0utt90",
  ".0000.",
]);

defineSprite("hb_stack", [
  "..00000000000..",
  ".0eddddddddddc0",
  "0000000000000c0",
  "0feddddddddc0b0",
  "0000000000000b0",
  "0eddddddddddc00",
  "00000000000000.",
]);

defineSprite("hb_gull", [
  "0.....0",
  ".0...0.",
  "..060..",
  "...0...",
]);

defineSprite("hb_gull2", [
  ".......",
  "00...00",
  "..060..",
  "...0...",
]);

defineSprite("hb_lamp", [
  ".000.",
  "0g6g0",
  "0ggh0",
  ".000.",
  "..0..",
  "..0..",
  "..0..",
  "..0..",
  "..0..",
  "..0..",
  ".000.",
  "00000",
]);

/** A far-off sailboat on the open water. */
defineSprite("hb_sail", [
  "...0....",
  "..060...",
  "..0660..",
  ".06s60..",
  ".0sss60.",
  "0000000.",
  "0dccb0..",
  ".0000...",
]);
