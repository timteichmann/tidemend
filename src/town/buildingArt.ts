// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Procedural pixel art for town buildings. Each building is generated twice,
 * restored and derelict, from a small spec, and registered as a sprite. The
 * derelict version keeps its colours but is visibly worn down: holes in the
 * roof, boarded windows, missing boards, ivy and weeds. Restoring mends it.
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

function rnd(rng: RngState, n: number): number {
  return Math.floor(nextRandom(rng) * n);
}

function window(g: Grid, x: number, y: number, lit: boolean, ruined: boolean, boarded = false) {
  g.box(x, y, 6, 6, ruined ? "a" : lit ? "g" : "5", "0");
  if (ruined && boarded) {
    // Two planks nailed across.
    for (let i = 0; i < 6; i++) {
      g.set(x + i, y + 1 + Math.floor(i / 3), "d");
      g.set(x + i, y + 2 + Math.floor(i / 3), "c");
    }
    for (let i = 0; i < 6; i++) g.set(x + i, y + 4 - Math.floor(i / 3), i % 5 === 0 ? "a" : "d");
  } else if (ruined) {
    // Broken pane: shards left in the corners, a splintered frame.
    g.set(x + 1, y + 1, "5");
    g.set(x + 2, y + 1, "4");
    g.set(x + 1, y + 2, "4");
    g.set(x + 4, y + 4, "4");
    g.set(x + 3, y + 3, "b");
    g.set(x + 3, y + 4, "b");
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

/** Ivy climbing from the ground at column x: a wandering stem with leaves. */
function ivy(g: Grid, x: number, bottom: number, height: number, rng: RngState) {
  let cx = x;
  for (let y = bottom; y > bottom - height; y--) {
    if (g.get(cx, y) === null) break;
    g.set(cx, y, "n");
    if (nextRandom(rng) < 0.6) g.set(cx + (nextRandom(rng) < 0.5 ? -1 : 1), y, nextRandom(rng) < 0.4 ? "p" : "o");
    if (nextRandom(rng) < 0.3) cx += nextRandom(rng) < 0.5 ? -1 : 1;
  }
}

/** Weeds along the ground line, over whatever is drawn there. */
function weeds(g: Grid, x0: number, x1: number, rng: RngState, n: number) {
  for (let i = 0; i < n; i++) {
    const x = x0 + rnd(rng, Math.max(1, x1 - x0));
    const h = 1 + rnd(rng, 3);
    for (let j = 0; j < h; j++) g.set(x, g.h - 1 - j, j === h - 1 ? "p" : "o");
  }
}

/** Planks nailed in an X over a door. */
function boardUp(g: Grid, x: number, y: number, w: number, h: number) {
  for (let i = 0; i < h; i++) {
    const a = x + Math.round((i * (w - 1)) / (h - 1));
    const b = x + w - 1 - Math.round((i * (w - 1)) / (h - 1));
    g.set(a, y + i, "d");
    g.set(b, y + i, "d");
    if (a + 1 < x + w) g.set(a + 1, y + i, "c");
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
    if (ruined) {
      // Toppled top: a ragged stump.
      g.rect(a.w - 12, 0, 5, 3, null);
      g.set(a.w - 12, 3, "0");
      g.set(a.w - 11, 3, "0");
      g.set(a.w - 9, 3, "0");
      g.set(a.w - 10, 3, "i");
      g.set(a.w - 8, 3, null);
    }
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
    window(g, x, wy, !ruined, ruined, ruined && (n + rnd(rng, 2)) % 2 === 0);
  }
  // Door.
  g.box(doorX, a.h - 11, doorW, 11, ruined ? "a" : "b", "0");
  if (ruined) {
    boardUp(g, doorX + 1, a.h - 10, doorW - 2, 9);
  } else {
    g.set(doorX + doorW - 2, a.h - 6, "g");
    g.rect(doorX + 1, a.h - 13, doorW - 2, 1, "g"); // lamp over door
  }
  if (ruined) ruinHouse(g, a, rng);
  return g;
}

function ruinHouse(g: Grid, a: Extract<BuildingArt, { style: "house" }>, rng: RngState) {
  const cx = a.w / 2;
  const isWall = (x: number, y: number) => g.get(x, y) === a.wall || g.get(x, y) === a.wallDark;
  // Missing wall boards: dark gaps showing the empty inside.
  for (let n = 0; n < 4; n++) {
    const len = 3 + rnd(rng, 4);
    const x = 3 + rnd(rng, a.w - 8 - len);
    const row = a.roofH + 3 + 3 * rnd(rng, Math.max(1, Math.floor((a.h - a.roofH - 7) / 3)));
    for (let i = 0; i < len; i++) {
      if (!isWall(x + i, row)) continue;
      g.set(x + i, row, "a");
      if (isWall(x + i, row + 1)) g.set(x + i, row + 1, "a");
    }
  }
  // A loose board hanging off at an angle.
  {
    const x = 4 + rnd(rng, 4);
    const y = a.roofH + 6 + rnd(rng, 4);
    for (let i = 0; i < 7; i++) {
      g.set(x + i, y + Math.floor(i / 2), "d");
      g.set(x + i, y + 1 + Math.floor(i / 2), "c");
    }
    g.set(x, y, "0");
  }
  // Faded, weathered paint.
  for (let y = a.roofH; y < a.h - 3; y++) {
    for (let x = 3; x < a.w - 3; x++) if (g.get(x, y) === a.wall && nextRandom(rng) < 0.07) g.set(x, y, a.wallDark);
  }
  // A torn-open corner under the eaves shows the studs.
  {
    const left = nextRandom(rng) < 0.5;
    const w = 6;
    const x0 = left ? 3 : a.w - 3 - w;
    for (let r = 0; r < 5; r++) {
      const span = w - r;
      for (let i = 0; i < span; i++) {
        const x = left ? x0 + i : x0 + w - 1 - i;
        if (!isWall(x, a.roofH + r)) continue;
        g.set(x, a.roofH + r, (x % 3 === 0 ? "c" : "a"));
      }
    }
  }
  // Cracks.
  for (let n = 0; n < 3; n++) {
    let x = 5 + rnd(rng, a.w - 10);
    let y = a.roofH + 1 + rnd(rng, a.h - a.roofH - 6);
    for (let i = 0; i < 4; i++) {
      if (isWall(x, y)) g.set(x, y, "a");
      x += nextRandom(rng) < 0.5 ? 1 : 0;
      y += 1;
    }
  }
  // Roof: slipped tiles, mossy patches and a hole with bare rafters.
  for (let n = 0; n < 10; n++) {
    const r = 2 + rnd(rng, a.roofH - 3);
    const hw = Math.round(((r + 1) * (a.w / 2)) / a.roofH) - 2;
    const x = Math.floor(cx - hw + nextRandom(rng) * hw * 2);
    g.set(x, r, a.roofDark);
    g.set(x + 1, r, a.roofDark);
  }
  for (let n = 0; n < 7; n++) {
    const r = Math.floor(a.roofH / 2) + rnd(rng, Math.ceil(a.roofH / 2) - 1);
    const hw = Math.round(((r + 1) * (a.w / 2)) / a.roofH) - 2;
    const x = Math.floor(cx - hw + nextRandom(rng) * hw * 2);
    g.set(x, r, "o");
    if (nextRandom(rng) < 0.5) g.set(x + 1, r, "p");
  }
  // A caved-in patch of roof: ragged edges, bare rafters and a purlin.
  {
    const rows = Math.max(4, Math.floor(a.roofH / 2));
    const top = Math.floor(a.roofH / 3);
    const hw = 9 + rnd(rng, 4);
    const hx = Math.floor(cx) + (nextRandom(rng) < 0.5 ? -hw : 1);
    for (let r = 0; r < rows; r++) {
      const y = top + r;
      const l = hx + rnd(rng, 3) - (r > 1 ? 1 : 0);
      const rr = hx + hw - rnd(rng, 3);
      for (let x = l; x < rr; x++) {
        const k = g.get(x, y);
        if (k === null || k === "0") continue;
        const edge = x === l || x === rr - 1 || r === 0;
        g.set(x, y, edge ? a.roofDark : (x + y) % 4 === 0 ? "c" : r === Math.floor(rows / 2) ? "b" : "a");
      }
    }
  }
  // The ridge has lost a few tiles.
  g.set(Math.floor(cx), 0, null);
  g.set(Math.floor(cx) - 1, 1, null);
  g.set(Math.floor(cx) - 1, 0, null);
  // Ivy up one corner, weeds along the footing, a fallen stone.
  ivy(g, nextRandom(rng) < 0.5 ? 3 : a.w - 4, a.h - 2, a.h - a.roofH - 2, rng);
  weeds(g, 2, a.w - 2, rng, 7);
  g.set(a.w - 2, a.h - 1, "8");
  g.set(a.w - 1, a.h - 1, "9");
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
    // Shattered lamp glass, a dented cap and a broken gallery rail.
    g.rect(cx - 4, 6, 8, 6, "a");
    g.set(cx - 4, 6, "5");
    g.set(cx - 3, 6, "4");
    g.set(cx + 3, 11, "4");
    g.set(cx - 1, 8, "t");
    g.set(cx, 9, "t");
    g.set(cx + 1, 1, null);
    g.set(cx + 2, 2, null);
    g.set(cx + 3, 3, "j");
    g.rect(a.w - 4, 13, 4, 1, null);
    g.set(a.w - 3, 14, "a");
    // Peeling paint: bare stone shows through the stripes, with long cracks.
    for (let n = 0; n < 10; n++) {
      const y = top + 2 + rnd(rng, a.h - top - 12);
      const x = cx - 4 + rnd(rng, 8);
      g.set(x, y, "8");
      if (nextRandom(rng) < 0.6) g.set(x + 1, y, "7");
    }
    for (let n = 0; n < 2; n++) {
      let x = cx - 3 + rnd(rng, 6);
      for (let y = top + 3 + n * 14; y < top + 11 + n * 14; y++) {
        g.set(x, y, "9");
        if (nextRandom(rng) < 0.4) x += nextRandom(rng) < 0.5 ? -1 : 1;
      }
    }
    boardUp(g, cx - 1, a.h - 8, 3, 7);
    ivy(g, cx - 6, a.h - 2, 18, rng);
    weeds(g, 0, a.w, rng, 6);
  }
  return g;
}

function stall(a: Extract<BuildingArt, { style: "stall" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  // Posts; the derelict stall has lost one and its awning sags.
  g.rect(3, 6, 2, a.h - 6, "b");
  if (ruined) g.rect(a.w - 5, a.h - 14, 2, 14, "b");
  else g.rect(a.w - 5, 6, 2, a.h - 6, "b");
  // Counter.
  g.box(1, a.h - 11, a.w - 2, 11, "c", "0");
  for (let y = a.h - 8; y < a.h - 1; y += 3) g.rect(2, y, a.w - 4, 1, "b");
  // Striped awning with scalloped hem.
  for (let x = 0; x < a.w; x++) {
    const stripe = Math.floor(x / 4) % 2 === 0 ? a.awning : "6";
    let len = 8 + (x % 4 === 1 || x % 4 === 2 ? 1 : 0);
    if (ruined && nextRandom(rng) < 0.3) len -= 2 + Math.floor(nextRandom(rng) * 4);
    const sag = ruined ? Math.max(0, Math.round(((x - a.w / 2) * 6) / a.w)) : 0;
    g.rect(x, 1 + sag, 1, len, stripe);
    g.set(x, sag, "0");
    g.set(x, 1 + sag + len, "0");
  }
  if (ruined) {
    for (let n = 0; n < 6; n++) g.set(Math.floor(nextRandom(rng) * a.w), 2 + Math.floor(nextRandom(rng) * 5), null);
    // Missing counter boards, a tipped-over crate and weeds.
    for (let n = 0; n < 3; n++) g.rect(3 + rnd(rng, a.w - 10), a.h - 7 + 3 * rnd(rng, 2), 3 + rnd(rng, 3), 2, "a");
    g.box(a.w - 14, a.h - 15, 6, 5, "c", "0");
    g.set(a.w - 12, a.h - 13, "b");
    g.set(a.w - 7, a.h - 12, "d");
    weeds(g, 0, a.w, rng, 8);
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

function tree(g: Grid, cx: number, cy: number, r: number, fruit: boolean, rng: RngState, bare = false) {
  g.rect(cx - 1, cy, 3, r + 6, "b");
  if (bare) {
    // Neglected: bare forked branches with a few leaves left.
    for (const dir of [-1, 1]) {
      let x = cx;
      for (let y = cy; y > cy - r; y--) {
        g.set(x, y, "b");
        if ((cy - y) % 2 === 1) x += dir;
        if (nextRandom(rng) < 0.35) g.set(x + dir, y - 1, "o");
      }
    }
    g.rect(cx, cy - r, 1, r, "b");
    return;
  }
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
  tree(g, 9, 9, 8, !ruined, rng, ruined);
  tree(g, a.w - 10, 8, 7, !ruined, rng, ruined);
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
      const p = nextRandom(rng);
      g.set(x, y, p < 0.45 ? "n" : p < 0.8 ? "b" : p < 0.93 ? "o" : "j");
    }
    weeds(g, 0, a.w, rng, 10);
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
