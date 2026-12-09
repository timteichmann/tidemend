// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * How restored buildings look nicer with every stage (core/stages.ts). Each
 * stage adds to the one before, drawn over the restored art:
 *
 *  2. flowers and plants: beds under the windows, bushes, pots;
 *  3. a trade sign, and something mended for good (an attic window, a
 *     gallery rail, a gilded clock face);
 *  4. something festive: bunting, lanterns, a life ring;
 *  5. the finishing touches: climbing roses, more lamps, gold trim.
 *
 * Positions follow the geometry of each style in buildingArt.ts.
 */
import type { PaletteKey } from "../engine/palette";
import { DARK, LIGHT } from "../engine/palette";
import { nextRandom, type RngState } from "../engine/rng";
import type { BuildingArt, Grid } from "./buildingArt";

/** Rows of empty sky the pier's sprite keeps above its deck, for what later stages put on it. */
export const PIER_TOP = 6;
/** Rows above the deck of pier art `a`: its own, or PIER_TOP. */
export function pierTop(a: BuildingArt): number {
  return (a.style === "pier" ? a.top : undefined) ?? PIER_TOP;
}
/** The pier's stem: its width, and its left column on art `a` wide (in the middle). */
export const STEM_W = 8;
export function stemX(a: { w: number }): number {
  return Math.floor(a.w / 2) - STEM_W / 2;
}
/** The harbor office on the pier's deck: its width, the height of its walls and of its roof. */
export const OFFICE = { w: 20, wallH: 10, roofH: 7 } as const;
/** The office's left column on pier art `a`, centred over the stem. */
export function officeX(a: { w: number }): number {
  return stemX(a) + STEM_W / 2 - OFFICE.w / 2;
}
/** Rows of the tide mill: the top of its walls, the deck they stand on, and the waterline up from the bottom. */
export const MILL_ROWS = { wallY: 10, deckY: 22, water: 5 } as const;
/** The moorings' pontoon: the row of its deck, the waterline up from the bottom, and where the booth starts. */
export const MOORING_ROWS = { deckY: 21, water: 4, boothX: 18 } as const;
/** The stone cargo: the row of its flags, the waterline up from the bottom, and the crane's post. */
export const CARGO_ROWS = { deckY: 14, water: 3, craneX: 26 } as const;

const BLOOMS: readonly PaletteKey[] = ["k", "g", "6", "l", "h", "q"];
const FLAGS: readonly PaletteKey[] = ["i", "g", "4", "k", "p", "l"];

const rnd = (rng: RngState, n: number) => Math.floor(nextRandom(rng) * n);
const bloom = (rng: RngState) => BLOOMS[rnd(rng, BLOOMS.length)]!;

/** A low bed of plants with flowers, two or three rows tall, standing on row `bottom`. */
function flowerBed(g: Grid, x0: number, x1: number, bottom: number, rng: RngState) {
  for (let x = x0; x <= x1; x++) {
    g.set(x, bottom, (x + bottom) % 3 === 0 ? "n" : "o");
    g.set(x, bottom - 1, nextRandom(rng) < 0.55 ? "o" : "p");
  }
  for (let x = x0 + rnd(rng, 2); x <= x1; x += 2 + rnd(rng, 2)) {
    const k = bloom(rng);
    const tall = nextRandom(rng) < 0.4;
    g.set(x, bottom - 1, k);
    if (tall) {
      g.set(x, bottom - 1, "o");
      g.set(x, bottom - 2, k);
    }
  }
}

/** A clay pot with a little plant, standing on row `bottom`. */
function pot(g: Grid, x: number, bottom: number, rng: RngState) {
  g.rect(x, bottom - 1, 3, 2, "i");
  g.set(x + 2, bottom - 1, "j");
  g.set(x + 2, bottom, "j");
  g.rect(x, bottom - 2, 3, 1, "h");
  g.set(x, bottom - 3, "o");
  g.set(x + 1, bottom - 3, "p");
  g.set(x + 2, bottom - 3, "o");
  g.set(x + 1, bottom - 4, bloom(rng));
}

/**
 * A string of pennants from (x0, y0) to (x1, y1), sagging a little in the
 * middle. Skips columns `skip` says no to.
 */
function bunting(g: Grid, x0: number, y0: number, x1: number, y1: number, skip: (x: number) => boolean = () => false) {
  const n = x1 - x0;
  let f = 0;
  for (let x = x0; x <= x1; x++) {
    const t = n > 0 ? (x - x0) / n : 0;
    const sag = Math.round(Math.sin(t * Math.PI) * Math.min(2, n / 12));
    const y = Math.round(y0 + (y1 - y0) * t) + sag;
    if (skip(x)) continue;
    g.set(x, y, "a");
    if ((x - x0) % 4 === 2 && x + 1 <= x1 && !skip(x + 1)) {
      const k = FLAGS[f++ % FLAGS.length]!;
      g.set(x, y + 1, LIGHT[k]);
      g.set(x + 1, y + 1, k);
      g.set(x, y + 2, k);
      g.set(x + 1, y + 2, DARK[k]);
      g.set(x, y + 3, DARK[k]);
    }
  }
}

/** A lantern hanging from row `y` (three wide, four tall), lit at night. */
function lantern(g: Grid, x: number, y: number) {
  g.set(x + 1, y, "0");
  g.rect(x, y + 1, 3, 3, "0");
  g.set(x + 1, y + 1, "f");
  g.set(x + 1, y + 2, "g");
  g.set(x, y + 1, "t");
  g.set(x + 2, y + 3, "t");
  g.glow(x + 1, y + 1, 1, 2);
}

/** A painted sign board with gold lettering. */
function sign(g: Grid, x: number, y: number, w: number, h: number, rng: RngState) {
  g.box(x, y, w, h, "d", "0");
  g.rect(x + 1, y + 1, w - 2, 1, "e");
  g.rect(x + 1, y + h - 2, w - 2, 1, "c");
  const ly = y + Math.floor(h / 2);
  for (let i = x + 2; i < x + w - 2; i++) if (nextRandom(rng) < 0.7) g.set(i, ly, i % 3 === 0 ? "h" : "g");
}

/** A sign hanging on two short chains from row `y`. */
function hangingSign(g: Grid, x: number, y: number, w: number, h: number, rng: RngState) {
  g.set(x + 1, y, "t");
  g.set(x + w - 2, y, "t");
  sign(g, x, y + 1, w, h, rng);
}

/** Roses climbing from the ground at column x, over what is already drawn. */
function roses(g: Grid, x: number, bottom: number, height: number, rng: RngState) {
  let cx = x;
  for (let y = bottom; y > bottom - height; y--) {
    if (g.get(cx, y) === null) break;
    g.set(cx, y, "n");
    const side = nextRandom(rng) < 0.5 ? -1 : 1;
    if (nextRandom(rng) < 0.6 && g.get(cx + side, y) !== null) g.set(cx + side, y, nextRandom(rng) < 0.35 ? (nextRandom(rng) < 0.5 ? "k" : "j") : "o");
    if (nextRandom(rng) < 0.25) cx += nextRandom(rng) < 0.5 ? -1 : 1;
    cx = Math.max(x - 1, Math.min(x + 1, cx));
  }
}

/** A red and white life ring, five across, centred on (cx, cy). */
function lifeRing(g: Grid, cx: number, cy: number) {
  for (let y = -2; y <= 2; y++) {
    for (let x = -2; x <= 2; x++) {
      const d = x * x + y * y;
      if (d < 2 || d > 5) continue;
      const k: PaletteKey = (x < 0) === (y < 0) ? "i" : "6";
      g.set(cx + x, cy + y, d === 5 ? DARK[k] : k);
    }
  }
}

/** A round attic window, four across, lit at night. */
function oculus(g: Grid, x: number, y: number) {
  g.rect(x + 1, y, 2, 1, "0");
  g.rect(x + 1, y + 3, 2, 1, "0");
  g.rect(x, y + 1, 1, 2, "0");
  g.rect(x + 3, y + 1, 1, 2, "0");
  g.set(x + 1, y + 1, "f");
  g.set(x + 2, y + 1, "g");
  g.set(x + 1, y + 2, "h");
  g.set(x + 2, y + 2, "h");
  g.glow(x + 1, y + 1, 2, 2);
}

// ---- per style ----

function house(g: Grid, a: Extract<BuildingArt, { style: "house" }>, stage: number, rng: RngState) {
  const cx = a.w / 2;
  const L = 3;
  const R = a.w - 4;
  const top = a.roofH;
  const foot = a.h - 3;
  const doorW = 7;
  const doorX = Math.floor(cx - doorW / 2);
  const dy = a.h - 11;
  const wins = [doorX - 10, doorX + doorW + 3];
  if (stage === 2) {
    for (const x of wins) flowerBed(g, x - 1, x + 7, foot - 1, rng);
    pot(g, doorX + doorW + 1, a.h - 3, rng);
  } else if (stage === 3) {
    sign(g, doorX - 1, dy - 8, doorW + 2, 4, rng);
    oculus(g, Math.floor(cx) - 2, Math.floor(a.roofH * 0.5) - 1);
  } else if (stage === 4) {
    bunting(g, L + 1, top, R - 1, top);
  } else if (stage === 5) {
    roses(g, L, foot - 1, foot - top - 2, rng);
    roses(g, R, foot - 1, foot - top - 2, rng);
    lantern(g, doorX + doorW, dy);
    // The flower boxes overflow.
    for (const x of wins) for (let i = 0; i < 7; i += 2) g.set(x + i, top + 10, bloom(rng));
  }
}

function tower(g: Grid, a: Extract<BuildingArt, { style: "tower" }>, stage: number, rng: RngState) {
  const cx = Math.floor(a.w / 2);
  if (stage === 2) {
    flowerBed(g, 0, 4, a.h - 5, rng);
    flowerBed(g, a.w - 5, a.w - 1, a.h - 5, rng);
  } else if (stage === 3) {
    // A railing round the gallery, and a second lit window lower down.
    for (const [x0, x1] of [[1, cx - 6], [cx + 5, a.w - 2]] as const) {
      g.rect(x0, 11, x1 - x0 + 1, 1, "t");
      for (let x = x0; x <= x1; x += 2) g.set(x, 12, "u");
    }
    g.box(cx - 1, 37, 3, 5, "g", "0");
    g.set(cx, 38, "f");
    g.glow(cx, 38, 1, 3);
  } else if (stage === 4) {
    lifeRing(g, cx + 5, a.h - 15);
  } else if (stage === 5) {
    // A gilded top to the cap, lamps by the door, roses up the side.
    g.set(cx - 1, 0, "g");
    g.set(cx, 0, "h");
    lantern(g, cx - 5, a.h - 12);
    lantern(g, cx + 3, a.h - 12);
    roses(g, cx - 6, a.h - 5, 14, rng);
  }
}

function forge(g: Grid, a: Extract<BuildingArt, { style: "forge" }>, stage: number, rng: RngState) {
  const foot = a.h - 3;
  if (stage === 2) {
    flowerBed(g, 1, 5, foot - 1, rng);
  } else if (stage === 3) {
    // A sign with a horseshoe over the forge mouth.
    g.box(10, 18, 7, 5, "d", "0");
    g.rect(11, 19, 5, 1, "e");
    g.set(12, 20, "u");
    g.set(14, 20, "u");
    g.set(12, 21, "t");
    g.set(13, 21, "u");
    g.set(14, 21, "t");
  } else if (stage === 4) {
    lantern(g, 7, 15);
    // Horseshoes for luck on the chimney.
    for (const y of [12, 20]) {
      g.set(2, y, "g");
      g.set(4, y, "g");
      g.set(2, y + 1, "h");
      g.set(3, y + 1, "g");
      g.set(4, y + 1, "h");
    }
  } else if (stage === 5) {
    roses(g, 6, foot - 1, 16, rng);
    g.rect(1, 1, 5, 1, "g");
    g.set(5, 1, "h");
  }
}

function belfry(g: Grid, a: Extract<BuildingArt, { style: "belfry" }>, stage: number, rng: RngState) {
  const cx = Math.floor(a.w / 2);
  const by = 18;
  const cy = by + 15;
  const dy = a.h - 12;
  if (stage === 2) {
    flowerBed(g, 0, 3, a.h - 4, rng);
    flowerBed(g, a.w - 4, a.w - 1, a.h - 4, rng);
  } else if (stage === 3) {
    // The clock face gilded, with hour marks.
    g.rect(cx - 2, cy - 2, 5, 5, "f");
    for (const [x, y] of [[0, -2], [2, 0], [0, 2], [-2, 0]] as const) g.set(cx + x, cy + y, "h");
    g.set(cx, cy - 1, "0");
    g.set(cx, cy, "0");
    g.set(cx + 1, cy, "0");
  } else if (stage === 4) {
    // A garland along the louvre sill.
    for (let x = 3; x < a.w - 3; x++) g.set(x, by + 11, (x + by) % 3 === 0 ? bloom(rng) : (x % 2 ? "o" : "p"));
    g.set(3, by + 12, "o");
    g.set(a.w - 4, by + 12, "o");
  } else if (stage === 5) {
    lantern(g, cx - 6, dy);
    lantern(g, cx + 4, dy);
    roses(g, a.w - 2, a.h - 4, 22, rng);
  }
}

function stall(g: Grid, a: Extract<BuildingArt, { style: "stall" }>, stage: number, rng: RngState) {
  if (stage === 2) {
    // Bunches of herbs and lavender drying under the awning.
    for (const [x, k] of [[9, "p"], [13, "l"]] as const) {
      g.set(x, 10, "0");
      g.set(x, 11, "n");
      g.set(x - 1, 12, "o");
      g.set(x, 12, k);
      g.set(x + 1, 12, "o");
      g.set(x, 13, k);
    }
    pot(g, 1, a.h - 12, rng);
  } else if (stage === 3) {
    hangingSign(g, 16, 10, 9, 4, rng);
  } else if (stage === 4) {
    lantern(g, 5, 9);
    lantern(g, a.w - 8, 9);
  } else if (stage === 5) {
    // A gold fringe on the awning, and flower boxes on the counter front.
    for (let x = 1; x < a.w - 1; x += 4) {
      const y = 1 + 8 + 1;
      if (g.get(x, y) !== null) g.set(x, y, "g");
    }
    flowerBed(g, 2, 8, a.h - 2, rng);
    flowerBed(g, a.w - 9, a.w - 3, a.h - 2, rng);
  }
}

function gate(g: Grid, a: Extract<BuildingArt, { style: "gate" }>, stage: number, rng: RngState) {
  const l = Math.floor(a.w / 2) - 7;
  const r = Math.floor(a.w / 2) + 6;
  if (stage === 2) {
    flowerBed(g, 0, l - 3, a.h - 1, rng);
    flowerBed(g, r + 5, a.w - 1, a.h - 1, rng);
  } else if (stage === 3) {
    hangingSign(g, l + 4, 13, r - l - 4, 4, rng);
  } else if (stage === 4) {
    bunting(g, 0, a.h - 9, l - 3, a.h - 9);
    bunting(g, r + 5, a.h - 9, a.w - 1, a.h - 9);
  } else if (stage === 5) {
    lantern(g, l - 1, 5);
    lantern(g, r + 1, 5);
    // The trees hang heavy with fruit.
    for (const [tx, ty, tr] of [[9, 9, 8], [a.w - 10, 8, 7]] as const) {
      for (let n = 0; n < 6; n++) {
        const x = tx - tr + 2 + rnd(rng, tr * 2 - 3);
        const y = ty - tr + 2 + rnd(rng, tr * 2 - 3);
        if (g.get(x, y) !== "o" && g.get(x, y) !== "p") continue;
        g.set(x, y, "i");
        g.set(x, y - 1, "h");
      }
    }
  }
}

function garden(g: Grid, a: Extract<BuildingArt, { style: "garden" }>, stage: number, rng: RngState) {
  const fence = 5;
  const gateL = Math.floor(a.w / 2) - 3;
  const gateR = gateL + 5;
  if (stage === 2) {
    // Flowers along the front fence.
    for (let x = 3; x < a.w - 3; x += 3) {
      if (x + 1 >= gateL && x <= gateR + 1) continue;
      g.set(x, a.h - 2, "o");
      g.set(x, a.h - 3, "p");
      g.set(x, a.h - 4, bloom(rng));
    }
  } else if (stage === 3) {
    sign(g, Math.floor(a.w / 2) - 4, 0, 8, 4, rng);
  } else if (stage === 4) {
    // A rose arch over the gate: leafy posts and a leafy top, dotted with roses.
    const y0 = a.h - fence - 9;
    for (const x of [gateL - 1, gateR + 1]) {
      g.rect(x, y0, 2, a.h - y0 - 2, "n");
      g.rect(x, y0, 1, a.h - y0 - 2, "o");
    }
    g.rect(gateL - 1, y0, gateR - gateL + 4, 2, "o");
    g.rect(gateL - 1, y0 - 1, gateR - gateL + 4, 1, "0");
    g.rect(gateL, y0 + 1, gateR - gateL + 2, 1, "n");
    for (let y = y0; y < a.h - 2; y += 2) {
      g.set(gateL - 1 + rnd(rng, 2), y, nextRandom(rng) < 0.5 ? "k" : "j");
      g.set(gateR + 1 + rnd(rng, 2), y + 1, nextRandom(rng) < 0.5 ? "k" : "6");
    }
    for (let x = gateL; x <= gateR + 1; x += 2) g.set(x, y0, nextRandom(rng) < 0.6 ? "k" : "6");
  } else if (stage === 5) {
    lantern(g, 0, 1);
    lantern(g, a.w - 3, 1);
    // Every bed in full flower.
    for (let n = 0; n < 16; n++) {
      const x = 4 + rnd(rng, a.w - 8);
      const y = 8 + rnd(rng, 9);
      const k = g.get(x, y);
      if (k === "o" || k === "p") g.set(x, y, bloom(rng));
    }
  }
}

function pier(g: Grid, a: Extract<BuildingArt, { style: "pier" }>, stage: number, rng: RngState) {
  const T = pierTop(a);
  // Rails, lamps and bunting keep clear of the office.
  const hx = a.office ? officeX(a) - 1 : a.w;
  const hr = a.office ? officeX(a) + OFFICE.w + 1 : a.w;
  const clear = (x: number) => x < hx || x >= hr;
  const sx = a.stem ? stemX(a) : a.w;
  const posts: number[] = [];
  for (let x = 2; x < a.w; x += 9) if (!(x + 1 >= sx && x < sx + STEM_W)) posts.push(x);
  if (stage === 2) {
    // A rope rail on short posts along the deck.
    for (const x of posts) {
      if (!clear(x)) continue;
      g.rect(x, T - 3, 1, 3, "c");
      g.set(x, T - 4, "0");
    }
    for (let x = posts[0]!; x <= posts[posts.length - 1]!; x++) {
      if (posts.includes(x) || !clear(x)) continue;
      const k = (x - 2) % 9;
      g.set(x, T - 3 + (k >= 3 && k <= 5 ? 1 : 0), "e");
    }
  } else if (stage === 3) {
    lifeRing(g, posts[2]!, T + 4);
    lifeRing(g, posts[posts.length - 3]!, T + 4);
    hangingSign(g, a.stem ? posts[1]! + 2 : Math.floor(a.w / 2) - 5, T + 5, 10, 4, rng);
  } else if (stage === 4) {
    // Lamp posts at both ends.
    for (const x of [posts[0]! + 1, posts[posts.length - 1]! - 2]) {
      g.rect(x, T - 3, 1, 3, "t");
      g.rect(x - 1, T - 6, 3, 3, "0");
      g.set(x, T - 5, "g");
      g.set(x, T - 4, "h");
      g.glow(x, T - 5, 1, 2);
    }
  } else if (stage === 5) {
    // Bunting strung between the lamps, to the office's eaves if it stands between them.
    const l = posts[0]! + 3;
    const r = posts[posts.length - 1]! - 4;
    if (a.office) {
      bunting(g, l, T - 5, hx - 1, T - 7);
      bunting(g, hr + 1, T - 7, r, T - 5);
    } else bunting(g, l, T - 5, r, T - 5);
  }
}

function flats(g: Grid, a: Extract<BuildingArt, { style: "flats" }>, stage: number, rng: RngState) {
  const cy = a.h - 5;
  const hx = a.w - 15 - 4;
  if (stage === 2) {
    // Tufts of marram grass on the crown of the sandbar.
    for (const x of [3, 9, 18, 28]) {
      if (g.get(x, cy - 4) === null) continue;
      g.set(x, cy - 5, "o");
      g.set(x + 1, cy - 6, "p");
      g.set(x - 1, cy - 6, "o");
      g.set(x, cy - 7, "p");
    }
  } else if (stage === 3) {
    // A signpost on the sand beside the hut, its board hung from an arm.
    const px = hx - 3;
    g.rect(px, cy - 11, 1, 10, "c");
    g.set(px, cy - 12, "0");
    g.rect(px - 9, cy - 11, 9, 1, "b");
    hangingSign(g, px - 9, cy - 10, 8, 4, rng);
  } else if (stage === 4) {
    // A pole by the baskets with bunting strung to the hut.
    g.rect(2, cy - 12, 1, 9, "c");
    g.set(2, cy - 13, "0");
    bunting(g, 3, cy - 12, hx - 1, 6);
  } else if (stage === 5) {
    lantern(g, hx - 3, 7);
    // A full basket more, and pink shells along the shore.
    g.box(19, cy - 3, 5, 3, "g", "0");
    g.rect(20, cy - 3, 3, 1, "6");
    for (let x = 4; x < a.w - 6; x += 5) if (g.get(x, cy + 2) !== null) g.set(x, cy + 2, "k");
  }
}

function press(g: Grid, a: Extract<BuildingArt, { style: "press" }>, stage: number, rng: RngState) {
  const wallY = 10;
  if (stage === 2) {
    pot(g, a.w - 10, a.h - 1, rng);
    flowerBed(g, 0, 2, a.h - 1, rng);
  } else if (stage === 3) {
    hangingSign(g, a.w - 10, wallY + 8, 8, 4, rng);
  } else if (stage === 4) {
    bunting(g, 1, wallY, a.w - 2, wallY);
  } else if (stage === 5) {
    lantern(g, a.w - 5, wallY + 1);
    roses(g, 1, a.h - 2, 14, rng);
    // A gold apple on the ridge.
    const cx = Math.floor(a.w / 2);
    g.set(cx - 1, 0, "g");
    g.set(cx, 0, "h");
  }
}

function mill(g: Grid, a: Extract<BuildingArt, { style: "mill" }>, stage: number, rng: RngState) {
  const { wallY, deckY } = MILL_ROWS;
  const x0 = 11;
  const cx = x0 + Math.floor((a.w - 1 - x0) / 2);
  if (stage === 2) {
    // Pots of flowers along the deck.
    pot(g, x0, deckY - 1, rng);
    pot(g, x0 + 9, deckY - 1, rng);
  } else if (stage === 3) {
    hangingSign(g, x0 + 2, wallY + 9, 8, 4, rng);
  } else if (stage === 4) {
    // Bunting from the gable down to the wheel's post.
    bunting(g, 2, wallY + 2, cx - 4, 3);
    g.rect(1, wallY + 2, 1, deckY - wallY - 2, "c");
    g.set(1, wallY + 1, "0");
  } else if (stage === 5) {
    lantern(g, a.w - 4, wallY + 2);
    // A gold fish weathervane on the ridge.
    g.set(cx - 1, 0, "0");
    g.rect(cx - 2, 0, 1, 1, "g");
    g.set(cx, 0, "h");
    g.set(cx + 1, 0, "g");
  }
}

function moorings(g: Grid, a: Extract<BuildingArt, { style: "moorings" }>, stage: number, rng: RngState) {
  const { deckY, boothX } = MOORING_ROWS;
  const x1 = a.w - 4;
  if (stage === 2) {
    // A pot of flowers by the booth.
    pot(g, boothX - 4, deckY - 1, rng);
  } else if (stage === 3) {
    hangingSign(g, boothX + 1, 15, 7, 4, rng);
  } else if (stage === 4) {
    // Bunting from the flagpole to the booth's roof.
    bunting(g, 7, 5, boothX + 2, 7);
  } else if (stage === 5) {
    lantern(g, x1 - 1, 11);
    // A gold ball on the flagpole.
    g.set(6, 2, "g");
    g.set(6, 3, "h");
  }
}

function cargo(g: Grid, stage: number, rng: RngState) {
  const { deckY, craneX } = CARGO_ROWS;
  if (stage === 2) {
    pot(g, 15, deckY - 1, rng);
  } else if (stage === 3) {
    hangingSign(g, craneX - 8, 6, 7, 4, rng);
  } else if (stage === 4) {
    // Bunting from the jib down to a pole at the cargo's landward end.
    g.rect(0, 3, 1, deckY - 4, "c");
    g.set(0, 2, "0");
    bunting(g, 1, 3, craneX - 13, 4);
  } else if (stage === 5) {
    lantern(g, craneX + 2, 2);
    // A gold ball atop the crane.
    g.set(craneX + 1, 0, "g");
  }
}

/** Dress restored art `g` up for `stage`: every stage from 2 up adds its touches. */
export function dress(g: Grid, art: BuildingArt, stage: number, rng: RngState): void {
  for (let s = 2; s <= stage; s++) {
    if (art.style === "house") house(g, art, s, rng);
    else if (art.style === "tower") tower(g, art, s, rng);
    else if (art.style === "forge") forge(g, art, s, rng);
    else if (art.style === "belfry") belfry(g, art, s, rng);
    else if (art.style === "stall") stall(g, art, s, rng);
    else if (art.style === "gate") gate(g, art, s, rng);
    else if (art.style === "garden") garden(g, art, s, rng);
    else if (art.style === "flats") flats(g, art, s, rng);
    else if (art.style === "press") press(g, art, s, rng);
    else if (art.style === "mill") mill(g, art, s, rng);
    else if (art.style === "moorings") moorings(g, art, s, rng);
    else if (art.style === "cargo") cargo(g, s, rng);
    else pier(g, art, s, rng);
  }
}
