// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Procedural pixel art for town buildings. Each building is generated twice,
 * restored and derelict, from a small spec, and registered as a sprite. The
 * derelict version is additionally drawn with the washed-out DERELICT palette.
 */
import type { PaletteKey } from "../engine/palette";
import { nextRandom, type RngState } from "../engine/rng";
import { defineSpriteFromGrid } from "../engine/sprites";

type K = PaletteKey | null;

class Grid {
  px: K[];
  constructor(
    readonly w: number,
    readonly h: number,
  ) {
    this.px = new Array<K>(w * h).fill(null);
  }
  inside(x: number, y: number) {
    return x >= 0 && y >= 0 && x < this.w && y < this.h;
  }
  set(x: number, y: number, k: K) {
    if (this.inside(x, y)) this.px[y * this.w + x] = k;
  }
  get(x: number, y: number): K {
    return this.inside(x, y) ? this.px[y * this.w + x]! : null;
  }
  rect(x: number, y: number, w: number, h: number, k: K) {
    for (let j = y; j < y + h; j++) for (let i = x; i < x + w; i++) this.set(i, j, k);
  }
  box(x: number, y: number, w: number, h: number, fill: K, line: K) {
    this.rect(x, y, w, h, line);
    this.rect(x + 1, y + 1, w - 2, h - 2, fill);
  }
}

function seedOf(id: string): RngState {
  let h = 2166136261;
  for (const c of id) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return { rngState: h | 0 };
}

export type BuildingArt =
  | { style: "house"; w: number; h: number; roofH: number; wall: PaletteKey; wallDark: PaletteKey; roof: PaletteKey; roofDark: PaletteKey; windows: number; chimney?: boolean }
  | { style: "tower"; w: number; h: number }
  | { style: "stall"; w: number; h: number; awning: PaletteKey }
  | { style: "gate"; w: number; h: number }
  | { style: "pier"; w: number; h: number };

function window(g: Grid, x: number, y: number, lit: boolean, ruined: boolean) {
  g.box(x, y, 6, 6, ruined ? "9" : lit ? "g" : "5", "0");
  if (ruined) {
    for (let i = 0; i < 6; i++) g.set(x + i, y + 5 - i, "c");
    g.set(x + 1, y + 2, "c");
  } else {
    g.rect(x + 3, y + 1, 1, 4, "0");
    g.rect(x + 1, y + 3, 4, 1, "0");
    if (lit) g.set(x + 1, y + 1, "f");
    // Flower box.
    g.rect(x - 1, y + 6, 8, 2, "b");
    g.set(x, y + 5, "o");
    g.set(x + 2, y + 5, "k");
    g.set(x + 4, y + 5, "o");
    g.set(x + 5, y + 5, "g");
  }
}

function house(a: Extract<BuildingArt, { style: "house" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const cx = a.w / 2;
  // Walls with horizontal boards.
  g.box(2, a.roofH - 1, a.w - 4, a.h - a.roofH + 1, a.wall, "0");
  for (let y = a.roofH + 2; y < a.h - 1; y += 3) g.rect(3, y, a.w - 6, 1, a.wallDark);
  // Shade: under the eaves and down the right-hand wall (light comes from the top left).
  g.rect(3, a.roofH, a.w - 6, 1, a.wallDark);
  g.rect(a.w - 5, a.roofH, 2, a.h - a.roofH - 1, a.wallDark);
  // Stone footing.
  g.rect(3, a.h - 3, a.w - 6, 2, "8");
  for (let x = 4; x < a.w - 4; x += 4) g.set(x, a.h - 3, "9");
  // Chimney.
  if (a.chimney) {
    g.box(a.w - 12, 0, 5, 8, "i", "0");
  }
  // Gable roof with tile rows.
  for (let r = 0; r < a.roofH; r++) {
    const hw = Math.round(((r + 1) * (a.w / 2)) / a.roofH);
    const x0 = Math.floor(cx - hw);
    const x1 = Math.ceil(cx + hw) - 1;
    for (let x = x0; x <= x1; x++) {
      const edge = x === x0 || x === x1 || r === a.roofH - 1;
      g.set(x, r, edge ? "0" : r % 3 === 2 || (x + r) % 7 === 0 ? a.roofDark : a.roof);
    }
  }
  // Windows either side of the door.
  const doorW = 7;
  const doorX = Math.floor(cx - doorW / 2);
  const wy = a.roofH + 3;
  const slots = a.windows;
  for (let n = 0; n < slots; n++) {
    const left = n % 2 === 0;
    const k = Math.floor(n / 2);
    const x = left ? doorX - 9 - k * 9 : doorX + doorW + 3 + k * 9;
    window(g, x, wy, !ruined, ruined);
  }
  // Door.
  g.box(doorX, a.h - 11, doorW, 11, ruined ? "a" : "b", "0");
  if (ruined) {
    g.rect(doorX, a.h - 8, doorW, 1, "c");
    g.rect(doorX, a.h - 4, doorW, 1, "c");
  } else {
    g.set(doorX + doorW - 2, a.h - 6, "g");
    g.rect(doorX + 1, a.h - 13, doorW - 2, 1, "g"); // lamp over door
  }
  if (ruined) {
    // Holes in the roof and cracks in the walls.
    for (let n = 0; n < 9; n++) {
      const r = 2 + Math.floor(nextRandom(rng) * (a.roofH - 3));
      const hw = Math.round(((r + 1) * (a.w / 2)) / a.roofH) - 2;
      const x = Math.floor(cx - hw + nextRandom(rng) * hw * 2);
      g.set(x, r, "0");
      g.set(x + 1, r, "0");
    }
    for (let n = 0; n < 4; n++) {
      const x = 4 + Math.floor(nextRandom(rng) * (a.w - 8));
      const y = a.roofH + 1 + Math.floor(nextRandom(rng) * (a.h - a.roofH - 3));
      if (g.get(x, y) === a.wall || g.get(x, y) === a.wallDark) {
        g.set(x, y, "a");
        g.set(x + 1, y + 1, "a");
      }
    }
    g.set(Math.floor(cx), 0, null);
    g.set(Math.floor(cx) - 1, 1, null);
  }
  return g;
}

function tower(a: Extract<BuildingArt, { style: "tower" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const cx = Math.floor(a.w / 2);
  // Cap.
  for (let r = 0; r < 5; r++) g.rect(cx - 1 - r, r, 2 + r * 2, 1, r === 4 ? "0" : "i");
  g.set(cx - 1, 0, "0");
  g.set(cx, 0, "0");
  // Lamp room.
  g.box(cx - 5, 5, 10, 8, ruined ? "9" : "g", "t");
  g.rect(cx - 1, 6, 2, 6, ruined ? "8" : "f");
  // Gallery.
  g.rect(0, 13, a.w, 2, "0");
  g.rect(1, 13, a.w - 2, 1, "a");
  // Tapering striped body.
  const top = 15;
  for (let y = top; y < a.h; y++) {
    const t = (y - top) / (a.h - top);
    const hw = Math.round(5 + t * 3);
    const band = Math.floor((y - top) / 6) % 2 === 0 ? "6" : "i";
    g.rect(cx - hw, y, hw * 2, 1, band);
    g.set(cx - hw, y, "0");
    g.set(cx + hw - 1, y, "0");
  }
  g.rect(cx - 8, a.h - 1, 16, 1, "0");
  g.box(cx - 2, a.h - 9, 5, 9, ruined ? "a" : "b", "0");
  window(g, cx - 3, 26, !ruined, ruined);
  if (ruined) {
    for (let n = 0; n < 6; n++) {
      const y = top + 2 + Math.floor(nextRandom(rng) * (a.h - top - 12));
      g.set(cx - 4 + Math.floor(nextRandom(rng) * 8), y, "9");
    }
  }
  return g;
}

function stall(a: Extract<BuildingArt, { style: "stall" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  // Posts.
  g.rect(3, 6, 2, a.h - 6, "b");
  g.rect(a.w - 5, 6, 2, a.h - 6, "b");
  // Counter.
  g.box(1, a.h - 11, a.w - 2, 11, "c", "0");
  for (let y = a.h - 8; y < a.h - 1; y += 3) g.rect(2, y, a.w - 4, 1, "b");
  // Striped awning with scalloped hem.
  for (let x = 0; x < a.w; x++) {
    const stripe = Math.floor(x / 4) % 2 === 0 ? a.awning : "6";
    let len = 8 + (x % 4 === 1 || x % 4 === 2 ? 1 : 0);
    if (ruined && nextRandom(rng) < 0.3) len -= 2 + Math.floor(nextRandom(rng) * 4);
    g.rect(x, 1, 1, len, stripe);
    g.set(x, 0, "0");
    g.set(x, 1 + len, "0");
  }
  if (ruined) {
    for (let n = 0; n < 6; n++) g.set(Math.floor(nextRandom(rng) * a.w), 2 + Math.floor(nextRandom(rng) * 5), null);
  } else {
    // Goods on the counter.
    g.box(6, a.h - 16, 7, 5, "d", "0");
    g.box(14, a.h - 15, 5, 4, "e", "0");
    g.rect(22, a.h - 13, 2, 2, "i");
    g.rect(25, a.h - 13, 2, 2, "h");
    g.rect(24, a.h - 15, 2, 2, "i");
    g.box(29, a.h - 17, 5, 6, "l", "0");
    g.set(31, a.h - 18, "a");
  }
  return g;
}

function tree(g: Grid, cx: number, cy: number, r: number, fruit: boolean, rng: RngState) {
  g.rect(cx - 1, cy, 3, r + 6, "b");
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      const d = x * x + y * y;
      if (d > r * r) continue;
      const k: PaletteKey = d > (r - 1) * (r - 1) ? "n" : y < -r / 3 && x < 0 ? "p" : "o";
      g.set(cx + x, cy + y, k);
    }
  }
  if (fruit) for (let n = 0; n < 6; n++) g.set(cx - r + 2 + Math.floor(nextRandom(rng) * (r * 2 - 3)), cy - r + 2 + Math.floor(nextRandom(rng) * (r * 2 - 3)), "i");
}

function gate(a: Extract<BuildingArt, { style: "gate" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  tree(g, 9, 9, 8, !ruined, rng);
  tree(g, a.w - 10, 8, 7, !ruined, rng);
  tree(g, Math.floor(a.w / 2), 5, 5, !ruined, rng);
  // Fence.
  for (let x = 0; x < a.w; x += 3) {
    if (ruined && nextRandom(rng) < 0.35) {
      g.rect(x, a.h - 4, 2, 4, "d");
      continue;
    }
    g.rect(x, a.h - 9, 2, 9, "d");
    g.set(x, a.h - 10, "e");
  }
  g.rect(0, a.h - 7, a.w, 1, "c");
  g.rect(0, a.h - 3, a.w, 1, "c");
  // Arch.
  const l = Math.floor(a.w / 2) - 7;
  const r = Math.floor(a.w / 2) + 6;
  g.box(l, 10, 3, a.h - 10, "b", "0");
  g.box(r, 10, 3, a.h - 10, "b", "0");
  g.box(l - 2, 9, r - l + 7, 4, "c", "0");
  g.rect(l + 3, 13, r - l - 3, a.h - 13, null);
  if (ruined) {
    // Brambles across the gate.
    for (let n = 0; n < 40; n++) {
      const x = l + 1 + Math.floor(nextRandom(rng) * (r - l + 2));
      const y = 12 + Math.floor(nextRandom(rng) * (a.h - 12));
      g.set(x, y, nextRandom(rng) < 0.5 ? "n" : "9");
    }
  } else {
    g.set(l + 1, 9, "k");
    g.set(l + 4, 9, "g");
    g.set(r + 1, 9, "k");
  }
  return g;
}

function pier(a: Extract<BuildingArt, { style: "pier" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  for (let x = 2; x < a.w; x += 9) {
    const lean = ruined && nextRandom(rng) < 0.4 ? 1 : 0;
    for (let y = 4; y < a.h; y++) g.rect(x + (y > 8 ? lean : 0), y, 2, 1, "b");
  }
  for (let x = 0; x < a.w; x++) {
    const seg = Math.floor(x / 5);
    if (ruined && seg % 3 !== 0 && (seg * 7) % 5 < 2) continue;
    const k: PaletteKey = x % 5 === 4 ? "b" : seg % 2 === 0 ? "d" : "c";
    g.rect(x, 1, 1, 3, k);
    g.set(x, 0, "a");
    g.set(x, 4, "a");
  }
  return g;
}

/** Generate and register "bld_<id>" (restored) and "bld_<id>_ruin" sprites. */
export function registerBuildingArt(id: string, art: BuildingArt): void {
  for (const ruined of [false, true]) {
    const rng = seedOf(id);
    const g =
      art.style === "house" ? house(art, ruined, rng)
      : art.style === "tower" ? tower(art, ruined, rng)
      : art.style === "stall" ? stall(art, ruined, rng)
      : art.style === "gate" ? gate(art, ruined, rng)
      : pier(art, ruined, rng);
    defineSpriteFromGrid(ruined ? `bld_${id}_ruin` : `bld_${id}`, g.w, g.h, g.px);
  }
}
