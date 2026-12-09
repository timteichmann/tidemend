// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Procedural pixel art for town buildings. Each building is generated twice,
 * restored and derelict, from a small spec, and registered as a sprite. The
 * derelict version keeps its colours but is visibly worn down: holes in the
 * roof, boarded windows, missing boards, ivy and weeds. Restoring mends it,
 * and every upgrade after that dresses it up a little more (dressing.ts).
 */
import { DARK, LIGHT, type PaletteKey } from "../engine/palette";
import { nextRandom, type RngState } from "../engine/rng";
import { defineSpriteFromGrid, defineSpritesLater, hasSprite } from "../engine/sprites";
import { STAGES } from "../core/stages";
import { MILL_ROWS, MOORING_ROWS, OFFICE, CARGO_ROWS, STEM_W, dress, officeX, pierTop, stemX } from "./dressing";
import { withDepth } from "./depth";

type K = PaletteKey | null;

/** A patch of a building that is lit from inside after dark. */
export interface Glow {
  x: number;
  y: number;
  w: number;
  h: number;
}

export class Grid {
  px: K[];
  /** Lit glass and lamps, shown through the dark at night. */
  glows: Glow[] = [];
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
  glow(x: number, y: number, w: number, h: number) {
    this.glows.push({ x, y, w, h });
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
  | { style: "house"; w: number; h: number; roofH: number; wall: PaletteKey; wallDark: PaletteKey; roof: PaletteKey; roofDark: PaletteKey; windows: number; chimney?: boolean; shed?: boolean }
  | { style: "tower"; w: number; h: number }
  | { style: "forge"; w: number; h: number }
  | { style: "belfry"; w: number; h: number }
  | { style: "stall"; w: number; h: number; awning: PaletteKey }
  | { style: "gate"; w: number; h: number }
  | { style: "garden"; w: number; h: number }
  /** `top`: rows above the deck (PIER_TOP if left out); `stem`: a walkway out to sea from the middle; `office`: the harbor office on the deck over it. */
  | { style: "pier"; w: number; h: number; top?: number; stem?: boolean; office?: boolean }
  | { style: "flats"; w: number; h: number }
  | { style: "press"; w: number; h: number }
  | { style: "mill"; w: number; h: number }
  | { style: "moorings"; w: number; h: number }
  | { style: "cargo"; w: number; h: number };

function rnd(rng: RngState, n: number): number {
  return Math.floor(nextRandom(rng) * n);
}

/** Darken one step (palette ramp) wherever `ok` accepts the colour. */
function shadeAt(g: Grid, x: number, y: number, ok: (k: PaletteKey) => boolean) {
  const k = g.get(x, y);
  if (k && ok(k)) g.set(x, y, DARK[k]);
}

/**
 * A 7x7 window. Restored ones glow from inside, with shutters and a sill with
 * a flower box; derelict ones are broken or boarded up.
 */
function window(g: Grid, x: number, y: number, o: { ruined: boolean; boarded?: boolean; shutters?: PaletteKey; sill?: boolean }) {
  g.box(x, y, 7, 7, o.ruined ? "a" : "g", "0");
  if (o.ruined && o.boarded) {
    // Two planks nailed across.
    for (let i = 0; i < 7; i++) {
      g.set(x + i, y + 1 + Math.floor(i / 4), "d");
      g.set(x + i, y + 2 + Math.floor(i / 4), "c");
    }
    for (let i = 0; i < 7; i++) g.set(x + i, y + 5 - Math.floor(i / 4), i % 6 === 0 ? "a" : "d");
  } else if (o.ruined) {
    // Broken pane: shards left in the corners, a splintered frame.
    g.set(x + 1, y + 1, "5");
    g.set(x + 2, y + 1, "4");
    g.set(x + 1, y + 2, "4");
    g.set(x + 5, y + 5, "4");
    g.set(x + 4, y + 4, "b");
    g.set(x + 4, y + 5, "b");
    g.set(x + 3, y + 3, "b");
  } else {
    g.glow(x + 1, y + 1, 5, 5);
    // Warm light inside; the deep frame shades the top of the glass.
    g.rect(x + 1, y + 1, 5, 1, "h");
    g.rect(x + 1, y + 5, 5, 1, "f");
    g.rect(x + 3, y + 1, 1, 5, "0");
    g.rect(x + 1, y + 3, 5, 1, "0");
    g.set(x + 1, y + 2, "f");
    g.set(x + 4, y + 2, "f");
  }
  if (o.shutters && !o.ruined) {
    const s = o.shutters;
    for (let j = 0; j < 7; j++) {
      g.set(x - 1, y + j, j % 2 ? s : LIGHT[s]);
      g.set(x + 7, y + j, j % 2 ? DARK[s] : s);
    }
  }
  if (o.sill) {
    g.rect(x - 1, y + 7, 9, 1, o.ruined ? "8" : "6");
    g.set(x + 7, y + 7, o.ruined ? "9" : "7");
    if (!o.ruined) {
      // Flower box under the sill, flowers poking over it.
      g.rect(x, y + 8, 7, 2, "b");
      g.rect(x, y + 8, 6, 1, "c");
      g.set(x, y + 7, "o");
      g.set(x + 1, y + 7, "k");
      g.set(x + 3, y + 7, "p");
      g.set(x + 4, y + 7, "g");
      g.set(x + 6, y + 7, "o");
    }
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
  const L = 3;
  const R = a.w - 4;
  const top = a.roofH;
  const foot = a.h - 3;
  const isWall = (k: PaletteKey) => k === a.wall || k === a.wallDark;
  // Walls of lap siding: a shadow line under every board.
  g.box(2, a.roofH - 1, a.w - 4, a.h - a.roofH + 1, a.wall, "0");
  for (let y = top + 2; y < foot; y += 3) g.rect(L, y, R - L + 1, 1, a.wallDark);
  // Shade (light from the top left): under the eaves, down the right-hand side and
  // along the ground, with a dithered edge. Collected first so nothing darkens twice.
  const mask = new Set<number>();
  const m = (x: number, y: number) => mask.add(y * a.w + x);
  for (let x = L; x <= R; x++) {
    m(x, top);
    m(x, top + 1);
    m(x, foot - 1);
  }
  for (let y = top; y < foot; y++) {
    m(R, y);
    m(R - 1, y);
    m(R - 2, y);
  }
  for (const i of mask) shadeAt(g, i % a.w, Math.floor(i / a.w), isWall);
  // Painted corner boards.
  for (let y = top; y < foot; y++) {
    g.set(L, y, y < top + 2 ? "7" : "6");
    g.set(R, y, y < top + 2 ? "8" : "7");
  }
  // Stone footing, lit on top.
  g.rect(L, foot, R - L + 1, 1, "7");
  g.rect(L, foot + 1, R - L + 1, 1, "8");
  for (let x = L + 2; x < R; x += 4) g.set(x, foot + 1, "9");
  g.rect(R - 1, foot, 2, 2, "9");
  g.set(R - 1, foot, "8");
  // Brick chimney with a stone cap.
  if (a.chimney) {
    const x = a.w - 12;
    g.box(x, 1, 5, 9, "i", "0");
    g.rect(x + 1, 5, 3, 1, "j");
    g.rect(x + 1, 2, 1, 7, "h");
    g.rect(x + 3, 2, 1, 7, "j");
    g.rect(x - 1, 0, 7, 2, "0");
    g.rect(x, 0, 5, 1, "8");
    g.set(x, 0, "7");
    if (ruined) {
      // Toppled top: a ragged stump.
      g.rect(x - 1, 0, 7, 4, null);
      for (let i = 0; i < 5; i++) g.set(x + i, 3 + (i % 2), "0");
      g.set(x + 1, 4, "h");
      g.set(x + 3, 4, "i");
    }
  }
  // Roof: courses of shingles catching the light on top, a shadow line under each,
  // staggered joints, a lit left edge and the right-hand side turning away into shade.
  for (let r = 0; r < a.roofH; r++) {
    const hw = Math.round(((r + 1) * (a.w / 2)) / a.roofH);
    const x0 = Math.floor(cx - hw);
    const x1 = Math.ceil(cx + hw) - 1;
    const course = Math.floor(r / 3);
    const shadeFrom = Math.round(cx + hw * 0.4);
    const litTo = Math.round(cx - hw * 0.1);
    for (let x = x0; x <= x1; x++) {
      if (x === x0 || x === x1 || r === a.roofH - 1) {
        g.set(x, r, "0");
        continue;
      }
      let k: PaletteKey =
        r % 3 === 2 ? a.roofDark
        : r % 3 === 0 && x < litTo ? LIGHT[a.roof]
        : r % 3 === 1 && (x + course * 3) % 6 === 0 ? a.roofDark
        : a.roof;
      if (x === x0 + 1) k = LIGHT[a.roof];
      if (x >= shadeFrom) k = DARK[k];
      g.set(x, r, k);
    }
  }
  if (a.shed) {
    shedFront(g, a, isWall);
    return g;
  }
  // Windows either side of the door.
  const doorW = 7;
  const doorX = Math.floor(cx - doorW / 2);
  const dy = a.h - 11;
  const wy = top + 3;
  for (let n = 0; n < a.windows; n++) {
    const left = n % 2 === 0;
    const k = Math.floor(n / 2);
    const x = left ? doorX - 10 - k * 10 : doorX + doorW + 3 + k * 10;
    window(g, x, wy, { ruined, boarded: ruined && (n + rnd(rng, 2)) % 2 === 0, shutters: a.roof, sill: true });
    // The sill and flower box shade the wall below them.
    for (let i = -1; i < 8; i++) shadeAt(g, x + i, wy + (ruined ? 8 : 10), isWall);
  }
  // Door under a little canopy, on a stone step.
  g.box(doorX, dy, doorW, 11, ruined ? "a" : "b", "0");
  if (ruined) {
    boardUp(g, doorX + 1, dy + 1, doorW - 2, 9);
  } else {
    g.rect(doorX + 1, dy + 1, doorW - 2, 1, "a");
    g.rect(doorX + 1, dy + 2, 1, 8, "c");
    g.rect(doorX + 3, dy + 4, 1, 6, "a");
    g.rect(doorX + 2, dy + 2, 3, 2, "g");
    g.glow(doorX + 2, dy + 2, 3, 2);
    g.set(doorX + 2, dy + 2, "f");
    g.set(doorX + doorW - 2, dy + 6, "g");
    g.rect(doorX - 1, a.h - 2, doorW + 2, 1, "7");
    g.rect(doorX - 1, dy - 3, doorW + 2, 1, "0");
    g.rect(doorX - 1, dy - 2, doorW + 2, 1, a.roof);
    g.rect(doorX - 1, dy - 2, 3, 1, LIGHT[a.roof]);
    g.set(doorX - 1, dy - 2, "0");
    g.set(doorX + doorW, dy - 2, "0");
    g.rect(doorX - 1, dy - 1, doorW + 2, 1, "0");
    // A lamp beside the door.
    g.set(doorX - 2, dy + 1, "0");
    g.set(doorX - 2, dy + 2, "g");
    g.set(doorX - 2, dy + 3, "h");
    g.glow(doorX - 2, dy + 2, 1, 2);
  }
  if (ruined) ruinHouse(g, a, rng);
  return g;
}

/**
 * The front of a garden shed, on a house's walls and roof: a ledged and
 * braced plank door to the right, iron hinges and a latch, and a small
 * window of plain glass reflecting the sky, with a sill.
 */
function shedFront(g: Grid, a: Extract<BuildingArt, { style: "house" }>, isWall: (k: PaletteKey) => boolean) {
  const top = a.roofH;
  const R = a.w - 4;
  // The door: planks in three tones, lit down the left, the lintel's shade along the top.
  const dw = 9;
  const dx = R - 3 - dw;
  const dy = top + 4;
  const dh = a.h - 1 - dy;
  g.box(dx, dy, dw, dh + 1, "c", "0");
  for (let y = dy + 1; y < dy + dh; y++) {
    g.set(dx + 1, y, "d");
    g.set(dx + 3, y, "b");
    g.set(dx + 6, y, "b");
  }
  g.rect(dx + 1, dy + 1, dw - 2, 1, "b");
  // Ledges across the planks, and a brace climbing from the bottom one to the top one.
  const l0 = dy + 3;
  const l1 = dy + dh - 4;
  for (const ly of [l0, l1]) {
    g.rect(dx + 1, ly, dw - 2, 1, "d");
    g.rect(dx + 1, ly + 1, dw - 2, 1, "b");
  }
  for (let y = l1 - 1; y > l0 + 1; y--) {
    const x = dx + 1 + Math.round(((l1 - 1 - y) * (dw - 3)) / (l1 - l0 - 3));
    g.set(x, y, "d");
    g.set(x + 1, y, "b");
  }
  // Strap hinges on the ledges, a latch on the right.
  for (const ly of [l0, l1]) {
    g.rect(dx - 1, ly, 3, 1, "t");
    g.set(dx - 1, ly, "u");
  }
  g.set(dx + dw - 2, dy + Math.floor(dh / 2), "u");
  g.set(dx + dw - 2, dy + Math.floor(dh / 2) + 1, "t");
  // A worn step of stone in front of it.
  g.rect(dx - 1, a.h - 2, dw + 2, 1, "7");
  // A small window to the left: sky on the glass, lit upper left.
  const wx = 3 + 3;
  const wy = top + 4;
  g.box(wx, wy, 7, 7, "3", "0");
  g.rect(wx + 1, wy + 1, 2, 2, "5");
  g.rect(wx + 4, wy + 1, 2, 2, "4");
  g.rect(wx + 1, wy + 4, 2, 2, "4");
  g.set(wx + 1, wy + 1, "6");
  g.rect(wx + 3, wy + 1, 1, 5, "0");
  g.rect(wx + 1, wy + 3, 5, 1, "0");
  g.rect(wx - 1, wy + 7, 9, 1, "6");
  g.set(wx + 7, wy + 7, "7");
  for (let i = -1; i < 8; i++) shadeAt(g, wx + i, wy + 8, isWall);
}

function ruinHouse(g: Grid, a: Extract<BuildingArt, { style: "house" }>, rng: RngState) {
  const cx = a.w / 2;
  const wallKeys = new Set<PaletteKey | null>([a.wall, a.wallDark, DARK[a.wallDark]]);
  const isWall = (x: number, y: number) => wallKeys.has(g.get(x, y));
  // The white trim has gone grey and patchy.
  for (let y = a.roofH; y < a.h - 3; y++) {
    for (const x of [3, a.w - 4]) if (g.get(x, y) === "6" || g.get(x, y) === "7") g.set(x, y, nextRandom(rng) < 0.4 ? a.wallDark : "8");
  }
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

/** Shading across a round body: 0 at the lit left edge, 1 at the right. Dithered between tones. */
function roundTone(rel: number, x: number, y: number, ramp: [PaletteKey, PaletteKey, PaletteKey, PaletteKey]): PaletteKey {
  const d = (x + y) % 2 === 0 ? 0.04 : -0.04;
  const t = rel + d;
  return t < 0.22 ? ramp[0] : t < 0.62 ? ramp[1] : t < 0.84 ? ramp[2] : ramp[3];
}

function tower(a: Extract<BuildingArt, { style: "tower" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const cx = Math.floor(a.w / 2);
  const RED: [PaletteKey, PaletteKey, PaletteKey, PaletteKey] = ["k", "i", "j", "a"];
  const WHITE: [PaletteKey, PaletteKey, PaletteKey, PaletteKey] = ["6", "6", "7", "8"];
  // Domed red cap, lit on the left.
  for (let r = 0; r < 5; r++) {
    const x0 = cx - 1 - r;
    const x1 = cx + r;
    for (let x = x0; x <= x1; x++) {
      const edge = x === x0 || x === x1 || r === 0 || r === 4;
      g.set(x, r, edge ? "0" : roundTone((x - x0) / (x1 - x0), x, r, RED));
    }
  }
  // Lamp room: glass in an iron frame, glowing when lit.
  g.box(cx - 5, 5, 10, 8, ruined ? "9" : "g", "t");
  if (!ruined) {
    g.glow(cx - 4, 6, 8, 6);
    g.rect(cx - 4, 6, 8, 1, "h");
    g.rect(cx - 1, 7, 2, 4, "6");
    g.set(cx - 2, 8, "f");
    g.set(cx + 1, 8, "f");
    g.rect(cx - 4, 11, 8, 1, "h");
    g.rect(cx + 3, 6, 1, 6, "h");
  }
  g.rect(cx - 3, 6, 1, 6, "t");
  g.rect(cx + 2, 6, 1, 6, "t");
  g.rect(cx - 5, 5, 1, 8, "u");
  // Gallery: a lit iron walkway with its shadow on the tower below.
  g.rect(0, 13, a.w, 2, "0");
  g.rect(1, 13, a.w - 2, 1, "t");
  g.rect(1, 13, 5, 1, "u");
  // Tapering, striped round body.
  const top = 15;
  for (let y = top; y < a.h; y++) {
    const t = (y - top) / (a.h - top);
    const hw = Math.round(5 + t * 3);
    const ramp = Math.floor((y - top) / 6) % 2 === 0 ? WHITE : RED;
    for (let x = cx - hw + 1; x < cx + hw - 1; x++) {
      let k = roundTone((x - (cx - hw)) / (hw * 2 - 1), x, y, ramp);
      if (y === top || (y === top + 1 && x % 2 === 0)) k = DARK[k];
      g.set(x, y, k);
    }
    g.set(cx - hw, y, "0");
    g.set(cx + hw - 1, y, "0");
  }
  window(g, cx - 3, 26, { ruined });
  // Door on a stone base.
  g.box(cx - 2, a.h - 11, 5, 8, ruined ? "a" : "b", "0");
  if (!ruined) {
    g.rect(cx - 1, a.h - 10, 3, 1, "a");
    g.rect(cx - 1, a.h - 9, 1, 5, "c");
    g.set(cx + 1, a.h - 7, "g");
  }
  g.box(1, a.h - 4, a.w - 2, 4, "8", "0");
  g.rect(2, a.h - 3, a.w - 4, 1, "7");
  g.rect(a.w - 6, a.h - 3, 4, 2, "9");
  for (let x = 4; x < a.w - 4; x += 5) g.set(x, a.h - 2, "9");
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
    boardUp(g, cx - 1, a.h - 10, 3, 6);
    ivy(g, cx - 6, a.h - 2, 18, rng);
    weeds(g, 0, a.w, rng, 6);
  }
  return g;
}

/**
 * The smithy: a stone chimney stack on the left, a slate lean-to roof running
 * down from it, and an arched forge mouth glowing over the anvil.
 */
function forge(a: Extract<BuildingArt, { style: "forge" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const foot = a.h - 3;
  const stone = (x0: number, y0: number, w: number, h: number) => {
    // Rubble courses: blocks with a dark joint below and a lit edge above, staggered.
    for (let y = y0; y < y0 + h; y++) {
      for (let x = x0; x < x0 + w; x++) {
        const course = Math.floor((y - y0) / 3);
        const joint = (y - y0) % 3 === 2 || (x - x0 + course * 3) % 5 === 4;
        g.set(x, y, joint ? "9" : (y - y0) % 3 === 0 ? "7" : "8");
      }
    }
  };
  // Chimney stack, taller than the roof, with a stone cap.
  const cw = 7;
  g.box(0, 2, cw, foot - 2, "8", "0");
  stone(1, 3, cw - 2, foot - 3);
  g.rect(cw - 2, 3, 1, foot - 3, "9");
  g.rect(0, 0, cw, 3, "0");
  g.rect(1, 1, cw - 2, 1, "7");
  g.set(1, 1, "6");
  // Walls under a lean-to roof that runs down to the right.
  const roofTop = 10;
  const drop = 6;
  const yRoof = (x: number) => roofTop + Math.round(((x - cw) * drop) / (a.w - 1 - cw));
  for (let x = cw; x < a.w; x++) {
    const y = yRoof(x);
    g.set(x, y, "0");
    g.set(x, y + 1, x < a.w - 1 ? "4" : "0");
    g.set(x, y + 2, x < a.w - 1 ? "3" : "0");
    g.set(x, y + 3, x < a.w - 1 ? "2" : "0");
    g.set(x, y + 4, "0");
    if (x < a.w - 1) for (let yy = y + 5; yy < foot; yy++) g.set(x, yy, "8");
    if (x === a.w - 1) for (let yy = y + 4; yy < foot; yy++) g.set(x, yy, "0");
  }
  for (let x = cw; x < a.w - 1; x++) {
    const y0 = yRoof(x) + 5;
    for (let y = y0; y < foot; y++) {
      const joint = (y - y0) % 3 === 2 || (x + Math.floor((y - y0) / 3) * 3) % 6 === 0;
      if (joint) g.set(x, y, "9");
    }
    // Shade under the eaves and down the right-hand side.
    shadeAt(g, x, y0, (k) => k === "8" || k === "9");
    if (x >= a.w - 3) for (let y = y0; y < foot; y++) shadeAt(g, x, y, (k) => k === "8");
  }
  // The forge mouth: an arch with the fire inside and the anvil in front.
  const mx = cw + 1;
  const mw = a.w - cw - 3;
  const my = foot - 12;
  g.box(mx, my + 2, mw, 12, ruined ? "1" : "a", "0");
  g.rect(mx + 1, my + 1, mw - 2, 1, "0");
  g.rect(mx + 2, my, mw - 4, 1, "0");
  g.rect(mx + 2, my + 2, mw - 4, 1, ruined ? "1" : "a");
  if (!ruined) {
    g.glow(mx + 1, my + 2, mw - 2, 9);
    g.rect(mx + 1, my + 7, mw - 2, 4, "h");
    g.rect(mx + 2, my + 6, mw - 4, 1, "h");
    for (let x = mx + 1; x < mx + mw - 1; x += 2) g.set(x, my + 9, "g");
    g.set(mx + 3, my + 8, "f");
    g.set(mx + mw - 4, my + 7, "g");
    // The anvil, dark against the glow.
    g.rect(mx + 1, foot - 5, mw - 3, 1, "t");
    g.rect(mx + 2, foot - 4, mw - 5, 1, "0");
    g.rect(mx + 3, foot - 3, mw - 7, 2, "0");
    g.set(mx + 1, foot - 5, "u");
  } else {
    g.rect(mx + 1, my + 9, mw - 2, 2, "9");
    g.set(mx + 2, my + 9, "8");
  }
  // Stone footing, lit on top.
  g.box(0, foot, a.w, 3, "8", "0");
  g.rect(1, foot, a.w - 2, 1, "7");
  for (let x = 3; x < a.w - 2; x += 4) g.set(x, foot + 1, "9");
  if (ruined) {
    // Toppled chimney top, a hole in the roof with bare rafters, boards across the mouth.
    g.rect(0, 0, cw, 5, null);
    for (let x = 0; x < cw; x++) g.set(x, 4 + (x % 2), "0");
    g.set(2, 5, "7");
    const hx = cw + 3;
    for (let x = hx; x < hx + 5; x++) {
      const y = yRoof(x);
      g.set(x, y + 1, "a");
      g.set(x, y + 2, x % 2 ? "b" : "a");
    }
    g.set(hx + 1, yRoof(hx + 1), null);
    g.set(hx + 2, yRoof(hx + 2), null);
    boardUp(g, mx + 1, my + 3, mw - 2, 8);
    for (let n = 0; n < 5; n++) g.set(1 + rnd(rng, cw - 2), 8 + rnd(rng, foot - 10), "9");
    ivy(g, 2, foot - 1, 16, rng);
    weeds(g, 0, a.w, rng, 5);
  }
  return g;
}

/**
 * The bell tower: a slim sandstone tower under a slate spire, the bell in its
 * open belfry, a little clock face and an arched door.
 */
function belfry(a: Extract<BuildingArt, { style: "belfry" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const cx = Math.floor(a.w / 2);
  const STONE: [PaletteKey, PaletteKey, PaletteKey, PaletteKey] = ["6", "s", "r", "8"];
  // The spire, a pyramid of slate, stands back over the middle of the tower, so
  // depth.ts draws it with the tower's side (belfryDepth); the front starts at its eaves.
  const spire = 14;
  // Body: sandstone courses from the eaves to the ground.
  const top = spire + 2;
  for (let y = top; y < a.h - 3; y++) {
    for (let x = 1; x < a.w - 1; x++) {
      const edge = x === 1 || x === a.w - 2;
      const joint = (y - top) % 4 === 3 || (x + Math.floor((y - top) / 4) * 3) % 6 === 0;
      let k = edge ? "0" : roundTone((x - 1) / (a.w - 3), x, y, STONE);
      if (!edge && joint) k = DARK[k as PaletteKey];
      g.set(x, y, k as PaletteKey);
    }
  }
  // Shade under the eaves.
  for (let x = 2; x < a.w - 2; x++) shadeAt(g, x, top, () => true);
  // The belfry: an arched opening with the bell hanging in the dark.
  const bw = a.w - 6;
  const by = top + 2;
  g.box(3, by + 1, bw, 9, "1", "0");
  g.rect(4, by, bw - 2, 1, "0");
  g.rect(4, by + 1, bw - 2, 1, "1");
  if (!ruined) {
    g.rect(cx - 1, by + 2, 2, 1, "0");
    g.rect(cx - 2, by + 3, 4, 3, "g");
    g.set(cx - 2, by + 3, "f");
    g.rect(cx + 1, by + 3, 1, 3, "h");
    g.rect(cx - 3, by + 6, 6, 1, "h");
    g.set(cx - 1, by + 7, "0");
  }
  // Louvre sill below the belfry.
  g.rect(2, by + 10, a.w - 4, 1, "0");
  g.rect(3, by + 11, a.w - 6, 1, "7");
  // A little clock face.
  const cy = by + 15;
  g.box(cx - 3, cy - 3, 7, 7, ruined ? "7" : "6", "0");
  g.set(cx - 3, cy - 3, null);
  g.set(cx + 3, cy - 3, null);
  g.set(cx - 3, cy + 3, null);
  g.set(cx + 3, cy + 3, null);
  if (!ruined) {
    g.set(cx, cy - 1, "0");
    g.set(cx, cy, "0");
    g.set(cx + 1, cy, "0");
  } else g.set(cx - 1, cy + 1, "8");
  // A slit window, lit at night.
  const wy = cy + 7;
  g.box(cx - 1, wy, 3, 5, ruined ? "a" : "g", "0");
  if (!ruined) g.glow(cx, wy + 1, 1, 3);
  // Arched door on a stone step.
  const dy = a.h - 12;
  g.box(cx - 2, dy, 5, 9, ruined ? "a" : "b", "0");
  g.set(cx - 2, dy, null);
  g.set(cx + 2, dy, null);
  g.set(cx - 1, dy, "0");
  g.set(cx + 1, dy, "0");
  if (!ruined) {
    g.rect(cx - 1, dy + 1, 1, 7, "c");
    g.set(cx + 1, dy + 5, "g");
  }
  g.box(0, a.h - 3, a.w, 3, "8", "0");
  g.rect(1, a.h - 3, a.w - 2, 1, "7");
  if (ruined) {
    // The spire snapped off, the bell gone, the door boarded and ivy up the side.
    for (let y = 0; y < 7; y++) for (let x = 0; x < a.w; x++) g.set(x, y, null);
    for (let x = cx - 2; x <= cx + 2; x++) g.set(x, 7 + ((x * 7) % 3), "0");
    g.rect(cx - 1, 9, 3, 1, "2");
    boardUp(g, cx - 1, dy + 1, 3, 7);
    for (let n = 0; n < 4; n++) g.set(2 + rnd(rng, a.w - 4), top + 14 + rnd(rng, a.h - top - 20), "8");
    ivy(g, a.w - 3, a.h - 4, 20, rng);
    weeds(g, 0, a.w, rng, 4);
  }
  return g;
}

function stall(a: Extract<BuildingArt, { style: "stall" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const counterY = a.h - 11;
  // A shady back wall of dark planks under the awning.
  g.rect(3, 8, a.w - 6, counterY - 8, "a");
  for (let x = 6; x < a.w - 4; x += 5) g.rect(x, 8, 1, counterY - 8, "0");
  if (ruined) for (let n = 0; n < 4; n++) g.rect(4 + rnd(rng, a.w - 10), 10 + rnd(rng, 6), 2 + rnd(rng, 3), 2, null);
  // Posts, lit on the left; the derelict stall has lost one and its awning sags.
  const post = (x: number, y: number) => {
    g.rect(x, y, 2, a.h - y, "b");
    g.rect(x, y, 1, a.h - y, "c");
  };
  post(3, 6);
  if (ruined) post(a.w - 5, a.h - 14);
  else post(a.w - 5, 6);
  // Counter: a lit top, planked front, shade on the right.
  g.box(1, counterY, a.w - 2, 11, "c", "0");
  g.rect(2, counterY + 1, a.w - 4, 1, "d");
  g.rect(2, counterY + 1, 6, 1, "e");
  for (let y = counterY + 3; y < a.h - 1; y += 3) g.rect(2, y, a.w - 4, 1, "b");
  for (let y = counterY + 2; y < a.h - 1; y++) for (let x = a.w - 5; x < a.w - 1; x++) if (x > a.w - 4 || (x + y) % 2) shadeAt(g, x, y, (k) => k === "c" || k === "b");
  // Striped awning with a scalloped hem; the hem curls under, into shade.
  for (let x = 0; x < a.w; x++) {
    const stripe = Math.floor(x / 4) % 2 === 0 ? a.awning : "6";
    let len = 8 + (x % 4 === 1 || x % 4 === 2 ? 1 : 0);
    if (ruined && nextRandom(rng) < 0.3) len -= 2 + Math.floor(nextRandom(rng) * 4);
    const sag = ruined ? Math.max(0, Math.round(((x - a.w / 2) * 6) / a.w)) : 0;
    g.rect(x, 1 + sag, 1, len, stripe);
    g.set(x, 1 + sag, LIGHT[stripe]);
    g.rect(x, sag + len - 1, 1, 2, DARK[stripe]);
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
    // Goods on the counter: crates, apples, oranges and a jar, each with a glint.
    const crate = (x: number, y: number, w: number, h: number, k: PaletteKey) => {
      g.box(x, y, w, h, k, "0");
      g.rect(x + 1, y + 1, w - 2, 1, LIGHT[k]);
      g.rect(x + w - 2, y + 2, 1, h - 3, DARK[k]);
    };
    crate(6, a.h - 16, 7, 5, "d");
    crate(14, a.h - 15, 5, 4, "e");
    const fruit = (x: number, y: number, k: PaletteKey) => {
      g.rect(x, y, 2, 2, k);
      g.set(x, y, LIGHT[k]);
      g.set(x + 1, y + 1, DARK[k]);
    };
    fruit(22, a.h - 13, "i");
    fruit(25, a.h - 13, "h");
    fruit(24, a.h - 15, "i");
    g.box(29, a.h - 17, 5, 6, "l", "0");
    g.rect(30, a.h - 16, 1, 4, "k");
    g.set(31, a.h - 18, "a");
  }
  return g;
}

function tree(g: Grid, cx: number, cy: number, r: number, fruit: boolean, rng: RngState, bare = false) {
  g.rect(cx - 1, cy, 3, r + 6, "b");
  g.rect(cx - 1, cy, 1, r + 6, "c");
  g.rect(cx + 1, cy, 1, r + 6, "a");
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
  // A round crown: dark rim, lit upper left, shade lower right, dithered between.
  for (let y = -r; y <= r; y++) {
    for (let x = -r; x <= r; x++) {
      const d = x * x + y * y;
      if (d > r * r) continue;
      const lit = (-x - y) / (r * 1.4) + ((x + y) % 2 ? 0.08 : -0.08);
      const k: PaletteKey = d > (r - 1) * (r - 1) ? "n" : lit > 0.45 ? "p" : lit < -0.35 ? "n" : "o";
      g.set(cx + x, cy + y, k);
    }
  }
  g.set(cx - Math.floor(r / 2), cy - Math.floor(r / 2), "q");
  if (fruit) {
    for (let n = 0; n < 6; n++) {
      const x = cx - r + 2 + Math.floor(nextRandom(rng) * (r * 2 - 3));
      const y = cy - r + 2 + Math.floor(nextRandom(rng) * (r * 2 - 3));
      g.set(x, y, "i");
      g.set(x, y - 1, "h");
    }
  }
}

function gate(a: Extract<BuildingArt, { style: "gate" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  tree(g, 9, 9, 8, !ruined, rng, ruined);
  tree(g, a.w - 10, 8, 7, !ruined, rng, ruined);
  tree(g, Math.floor(a.w / 2), 5, 5, !ruined, rng);
  // Fence: lit pickets with shaded right edges.
  for (let x = 0; x < a.w; x += 3) {
    if (ruined && nextRandom(rng) < 0.35) {
      g.rect(x, a.h - 4, 2, 4, "d");
      continue;
    }
    g.rect(x, a.h - 9, 1, 9, "e");
    g.rect(x + 1, a.h - 9, 1, 9, "c");
    g.set(x, a.h - 10, "f");
  }
  g.rect(0, a.h - 7, a.w, 1, "c");
  g.rect(0, a.h - 6, a.w, 1, "b");
  g.rect(0, a.h - 3, a.w, 1, "c");
  g.rect(0, a.h - 2, a.w, 1, "b");
  // Arch.
  const l = Math.floor(a.w / 2) - 7;
  const r = Math.floor(a.w / 2) + 6;
  g.box(l, 10, 3, a.h - 10, "b", "0");
  g.box(r, 10, 3, a.h - 10, "b", "0");
  g.rect(l + 1, 13, 1, a.h - 14, "c");
  g.rect(r + 1, 13, 1, a.h - 14, "a");
  g.box(l - 2, 9, r - l + 7, 4, "c", "0");
  g.rect(l - 1, 10, r - l + 5, 1, "d");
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

/**
 * A kitchen garden seen from the lane: a picket fence round two raised beds
 * of herbs, with a gap for the gate. Derelict, the beds are bare and full of
 * weeds and the fence has lost pickets.
 */
function garden(a: Extract<BuildingArt, { style: "garden" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const fence = 5;
  // Trodden earth inside the fence, a shade darker at the back.
  g.rect(1, 3, a.w - 2, a.h - 5, "c");
  g.rect(1, 3, a.w - 2, 2, "b");
  // Two raised beds: a plank rim lit on top, dark soil inside, rows of herbs standing up out of it.
  const bedW = Math.floor((a.w - 8) / 2);
  const by = 7;
  const bedH = a.h - fence - by - 1;
  for (const [k, bx] of [[0, 3], [1, a.w - 3 - bedW]] as const) {
    g.box(bx, by, bedW, bedH, "a", "0");
    g.rect(bx + 1, by, bedW - 2, 1, "d");
    g.rect(bx + 1, by + bedH - 1, bedW - 2, 1, "b");
    if (ruined) {
      for (let n = 0; n < 9; n++) g.set(bx + 1 + rnd(rng, bedW - 2), by + 1 + rnd(rng, bedH - 2), nextRandom(rng) < 0.6 ? "n" : "9");
      continue;
    }
    const flowers: PaletteKey[] = k === 0 ? ["l", "g", "6", "h"] : ["k", "4", "q", "i"];
    for (let row = 0; row < 2; row++) {
      const base = by + 4 + row * 5;
      for (let x = bx + 1 + row, n = 0; x < bx + bedW - 2; x += 3, n++) {
        // A tuft: dark stem, leaves either side, a flower on top.
        g.set(x, base, "n");
        g.set(x + 1, base, "o");
        g.set(x, base - 1, "o");
        g.set(x + 1, base - 1, "p");
        g.set(x, base - 2, "p");
        g.set(x + 1, base - 2, flowers[(n + row) % flowers.length]!);
        g.set(x, base - 3, "0");
        g.set(x + 1, base - 3, "0");
      }
    }
  }
  // Low picket fences at the back and front, with a gap for the gate; posts at the corners.
  const gateL = Math.floor(a.w / 2) - 3;
  const gateR = gateL + 5;
  const pickets = (y: number, gap: boolean) => {
    for (let x = 1; x < a.w - 2; x += 3) {
      if (gap && x + 1 >= gateL && x <= gateR) continue;
      if (ruined && nextRandom(rng) < 0.3) {
        g.set(x, y + fence - 1, "d");
        continue;
      }
      g.set(x, y, "0");
      g.set(x + 1, y, "0");
      g.rect(x, y + 1, 1, fence - 1, "f");
      g.rect(x + 1, y + 1, 1, fence - 1, "e");
    }
    for (const [x0, x1] of gap ? [[0, gateL - 1], [gateR + 2, a.w]] : [[0, a.w]]) g.rect(x0!, y + 2, x1! - x0!, 1, "d");
  };
  pickets(0, false);
  pickets(a.h - fence, true);
  // Posts: lit wood with an ink cap and outer edge.
  const post = (x: number, y: number, h: number) => {
    g.rect(x, y, 2, 1, "0");
    g.rect(x, y + 1, 1, h - 1, "d");
    g.rect(x + 1, y + 1, 1, h - 1, "b");
  };
  post(0, 0, a.h);
  post(a.w - 2, 0, a.h);
  g.rect(0, 1, 1, a.h - 1, "0");
  g.rect(a.w - 1, 1, 1, a.h - 1, "0");
  post(gateL - 1, a.h - fence - 2, fence + 2);
  post(gateR + 1, a.h - fence - 2, fence + 2);
  if (ruined) weeds(g, 0, a.w, rng, 12);
  return g;
}

function pier(a: Extract<BuildingArt, { style: "pier" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  // The deck starts pierTop() rows down: later stages put rails and lamps above it, the office stands on it.
  const T = pierTop(a);
  const sx = a.stem ? stemX(a) : -STEM_W - 9;
  const inStem = (x: number) => x >= sx && x < sx + STEM_W;
  // Posts, lit on the left, darker where they stand in the water.
  for (let x = 2; x < a.w; x += 9) {
    if (inStem(x) || inStem(x + 1)) continue;
    const lean = ruined && nextRandom(rng) < 0.4 ? 1 : 0;
    for (let y = T + 5; y < Math.min(a.h, T + 14); y++) {
      const px = x + (y > T + 8 ? lean : 0);
      g.set(px, y, y > T + 9 ? "b" : "c");
      g.set(px + 1, y, y > T + 9 ? "a" : "b");
    }
  }
  // Deck planks: a lit front edge and a dark underside. Where the stem leaves, its planks carry on instead.
  for (let x = 0; x < a.w; x++) {
    const seg = Math.floor(x / 5);
    if (ruined && !inStem(x) && seg % 3 !== 0 && (seg * 7) % 5 < 2) continue;
    g.set(x, T, "0");
    g.set(x, T + 1, x % 5 === 4 ? "c" : "e");
    if (inStem(x)) continue;
    frontEdge(g, x, T + 2, x % 5 === 4 ? "b" : seg % 2 === 0 ? "d" : "c");
  }
  if (a.stem) stem(g, a, T, ruined, rng);
  if (a.office) office(g, a, T, ruined, rng);
  return g;
}

/** The deck's edge seen from the front, from row `y` down: two rows of plank (`k`), the dark underside, the ink. */
function frontEdge(g: Grid, x: number, y: number, k: PaletteKey): void {
  g.rect(x, y, 1, 2, k);
  g.set(x, y + 2, "a");
  g.set(x, y + 3, "0");
}

/**
 * The walkway out to sea, seen from above: planks across between two lit
 * side beams, post heads beside them every few rows, ending in a front edge
 * like the deck's and two posts down into the water. Derelict, some planks
 * are gone and the water shows through.
 */
function stem(g: Grid, a: Extract<BuildingArt, { style: "pier" }>, T: number, ruined: boolean, rng: RngState): void {
  const sx = stemX(a);
  const end = a.h - 11;
  for (let y = T + 2; y < end; y++) {
    const row = y - T - 2;
    const gone = ruined && row > 3 && Math.floor(row / 3) % 3 === 1 && nextRandom(rng) < 0.8;
    g.set(sx, y, "0");
    g.set(sx + 1, y, "e");
    g.set(sx + STEM_W - 2, y, "b");
    g.set(sx + STEM_W - 1, y, "0");
    if (row % 9 === 4) {
      // Post heads, just outside the beams.
      g.set(sx - 1, y, "c");
      g.set(sx - 1, y + 1, "a");
      g.set(sx + STEM_W, y, "b");
      g.set(sx + STEM_W, y + 1, "a");
    }
    if (gone) continue;
    for (let x = sx + 2; x < sx + STEM_W - 2; x++) g.set(x, y, row % 3 === 2 ? "b" : Math.floor(row / 3) % 2 ? "c" : "d");
  }
  // The end: its front edge, and posts into the water.
  for (let x = sx; x < sx + STEM_W; x++) {
    g.set(x, end, "0");
    g.set(x, end + 1, x === sx ? "0" : "e");
    frontEdge(g, x, end + 2, x === sx + STEM_W - 1 ? "0" : x % 2 ? "c" : "d");
  }
  for (const px of [sx + 1, sx + STEM_W - 3]) {
    for (let y = end + 6; y < a.h; y++) {
      g.set(px, y, y > end + 8 ? "b" : "c");
      g.set(px + 1, y, y > end + 8 ? "a" : "b");
    }
  }
}

/**
 * The harbor office, a little clapboard hut standing on the deck where the
 * stem leaves it, its door onto the walkway, a window either side and the
 * tide bell under the gable. Derelict, its roof has holes, the door is
 * boarded up and a window is broken.
 */
function office(g: Grid, a: Extract<BuildingArt, { style: "pier" }>, T: number, ruined: boolean, rng: RngState): void {
  const hx = officeX(a);
  const { w, wallH, roofH } = OFFICE;
  const wallY = T - wallH;
  // Walls: clapboard, lit along the top of each board.
  g.box(hx + 1, wallY, w - 2, wallH + 1, "5", "0");
  for (let y = wallY + 1; y < T; y++) g.rect(hx + 2, y, w - 4, 1, (y - wallY) % 2 ? "5" : "4");
  g.rect(hx + w - 3, wallY + 1, 1, wallH - 1, "4");
  // The door onto the stem, and a window each side.
  const dx = stemX(a) + 2;
  g.box(dx - 1, T - 7, 6, 8, "b", "0");
  g.rect(dx, T - 6, 4, 6, ruined ? "a" : "c");
  g.rect(dx, T - 6, 1, 6, ruined ? "a" : "d");
  if (ruined) for (let k = 0; k < 4; k++) g.set(dx + k, T - 5 + k, "d");
  else g.set(dx + 3, T - 3, "g");
  for (const wx of [hx + 3, hx + w - 7]) {
    // Lamplit like the houses' windows; dark and one broken while derelict.
    g.box(wx, wallY + 2, 4, 4, ruined ? "1" : "g", "0");
    g.set(wx + 1, wallY + 3, ruined ? "5" : "f");
    if (ruined && wx > hx + 3) g.set(wx + 2, wallY + 4, "0");
    if (!ruined) g.glow(wx + 1, wallY + 3, 2, 2);
  }
  // The roof: a gable over the eaves, dark on the right, the bell under its peak.
  const top = wallY - roofH;
  const mid = (w - 1) / 2;
  for (let r = 0; r < roofH; r++) {
    const half = Math.round(1 + (r * (mid + 0.5)) / (roofH - 1));
    for (let x = Math.ceil(mid - half); x <= Math.floor(mid + half); x++) {
      const edge = x <= Math.ceil(mid - half) || x >= Math.floor(mid + half) || r === roofH - 1 || r === 0;
      if (ruined && !edge && r > 1 && r < roofH - 2 && nextRandom(rng) < 0.3) continue;
      g.set(hx + x, top + r, edge ? "0" : x > mid ? "1" : (x + r) % 3 ? "2" : "3");
    }
  }
  const bx = hx + Math.round(mid);
  g.set(bx, top + 3, "0");
  g.rect(bx - 1, top + 4, 2, 2, ruined ? "t" : "g");
  g.set(bx - 1, top + 4, ruined ? "t" : "f");
}

/**
 * The clam flats: a sandbar out in the bay with a digger's hut on stilts at
 * its right end, baskets of clams and a rake. Derelict, the hut has lost half
 * its roof and its door hangs open, and weed lies in heaps on the sand.
 */
function flats(a: Extract<BuildingArt, { style: "flats" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  // The sandbar: a low mound, lit along its top, wet and dark at the waterline, foam round its foot.
  const cy = a.h - 5;
  const rx = a.w / 2 - 1;
  const ry = 6;
  const cx = a.w / 2;
  for (let y = cy - ry; y < a.h; y++) {
    for (let x = 0; x < a.w; x++) {
      const dx = (x + 0.5 - cx) / rx;
      const dy = (y + 0.5 - cy) / ry;
      const d = dx * dx + dy * dy;
      if (d > 1) continue;
      const below = (x + 0.5 - cx) / rx;
      const k: PaletteKey = d > 0.82 ? (y > cy ? "c" : "d") : y < cy - ry + 2 ? "f" : y > cy + 1 ? "d" : "e";
      g.set(x, y, k);
      if (y === cy + 2 && below > -0.85 && below < 0.85 && (x + y) % 4 === 0) g.set(x, y, "c");
    }
  }
  for (let x = 1; x < a.w - 1; x++) {
    // Foam where the sand meets the water.
    let low = -1;
    for (let y = a.h - 1; y >= 0; y--) if (g.get(x, y) !== null) {
      low = y;
      break;
    }
    if (low >= 0 && low < a.h - 1) g.set(x, low + 1, x % 3 ? "5" : "6");
  }
  // A few shells and ripples on the sand.
  for (let n = 0; n < 6; n++) {
    const x = 4 + rnd(rng, a.w - 20);
    const y = cy - 2 + rnd(rng, 4);
    if (g.get(x, y) === "e") g.set(x, y, n % 2 ? "6" : "k");
  }
  // The hut on stilts at the right end.
  const hw = 15;
  const hx = a.w - hw - 4;
  const roofY = 0;
  const wallY = 6;
  const wallH = 9;
  const floorY = wallY + wallH;
  for (const sx of [hx + 1, hx + hw - 3]) {
    const lean = ruined && sx > hx + 2 ? 1 : 0;
    for (let y = floorY; y < cy + 1; y++) {
      g.set(sx + (y > floorY + 2 ? lean : 0), y, "b");
      g.set(sx + 1 + (y > floorY + 2 ? lean : 0), y, "a");
    }
  }
  // Planked walls, lit on the left.
  g.box(hx, wallY, hw, wallH + 1, "d", "0");
  for (let y = wallY + 2; y < floorY; y += 2) g.rect(hx + 1, y, hw - 2, 1, "c");
  g.rect(hx + 1, wallY + 1, 1, wallH - 1, "e");
  for (let y = wallY + 1; y < floorY; y++) shadeAt(g, hx + hw - 2, y, () => true);
  // Pitched roof of tarred boards, overhanging both sides.
  for (let r = 0; r < 6; r++) {
    const x0 = hx + 6 - r - (r > 3 ? 1 : 0);
    const x1 = hx + hw - 7 + r + (r > 3 ? 1 : 0);
    for (let x = x0 - 1; x <= x1 + 1; x++) {
      const edge = x === x0 - 1 || x === x1 + 1 || r === 5;
      const rel = (x - x0) / Math.max(1, x1 - x0);
      g.set(x, roofY + r, edge ? "0" : rel < 0.35 ? "4" : rel > 0.7 ? "2" : "3");
    }
  }
  // A door on the left and a little window on the right.
  const dx = hx + 3;
  g.box(dx, wallY + 3, 4, wallH - 2, ruined ? "a" : "b", "0");
  if (!ruined) g.set(dx + 2, wallY + 6, "g");
  const wx = hx + hw - 7;
  g.box(wx, wallY + 2, 4, 4, ruined ? "a" : "g", "0");
  if (!ruined) {
    g.set(wx + 1, wallY + 3, "f");
    g.glow(wx + 1, wallY + 3, 2, 2);
  }
  // A ladder down from the door to the sand.
  for (let y = floorY + 1; y < cy; y++) {
    g.set(dx, y, "c");
    g.set(dx + 3, y, "b");
    if ((y - floorY) % 2 === 0) g.rect(dx + 1, y, 2, 1, "d");
  }
  if (ruined) {
    // Half the roof gone to bare rafters, the door off its hinges, weed heaped on the sand.
    for (let r = 0; r < 5; r++) for (let x = hx + 7; x < hx + hw + 2; x++) if (g.get(x, roofY + r) !== null && (x + r) % 3 !== 0) g.set(x, roofY + r, null);
    for (let r = 0; r < 5; r++) g.set(hx + 8 + r, roofY + r, "c");
    g.rect(dx + 4, wallY + 4, 1, wallH - 3, "b");
    for (let n = 0; n < 14; n++) {
      const x = 2 + rnd(rng, a.w - 20);
      const y = cy - 3 + rnd(rng, 5);
      if (g.get(x, y) !== null) g.set(x, y, nextRandom(rng) < 0.6 ? "n" : "o");
    }
    return g;
  }
  // Baskets of clams and a rake stuck in the sand.
  const basket = (x: number, y: number) => {
    g.box(x, y, 6, 4, "d", "0");
    g.rect(x + 1, y + 1, 4, 1, "c");
    for (let k = 0; k < 4; k++) g.set(x + 1 + k, y, k % 2 ? "6" : "s");
    g.set(x + 1, y - 1, "6");
    g.set(x + 3, y - 1, "s");
  };
  basket(6, cy - 5);
  basket(13, cy - 4);
  // The rake: a long handle leaning left, its tines in the sand.
  for (let k = 0; k < 9; k++) g.set(24 - Math.floor(k / 3), cy - 1 - k, k % 3 ? "c" : "b");
  g.rect(23, cy, 4, 1, "t");
  for (const x of [23, 25]) g.set(x, cy + 1, "t");
  return g;
}

/**
 * The cider press: a narrow timber-framed shed with a thatched roof, a
 * barrel by the door and a lit window. Derelict, the thatch has holes, the
 * door is boarded and the barrel has burst its hoops.
 */
function press(a: Extract<BuildingArt, { style: "press" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const roofH = 11;
  const wallY = roofH - 1;
  // Thatch: a steep straw roof with a rounded ridge, lit on the left, combed in streaks.
  for (let r = 0; r < roofH; r++) {
    const hw = Math.min(Math.floor(a.w / 2), 2 + Math.floor(r * 0.9));
    const cx = Math.floor(a.w / 2);
    for (let x = cx - hw; x < cx + hw; x++) {
      const edge = x === cx - hw || x === cx + hw - 1 || r === 0 || r === roofH - 1;
      const rel = (x - (cx - hw)) / (2 * hw);
      let k: PaletteKey = rel < 0.3 ? "f" : rel > 0.7 ? "d" : "e";
      if ((x * 3 + r) % 5 === 0) k = DARK[k];
      g.set(x, r, edge ? "0" : k);
    }
  }
  // Timber-framed wall: cream infill between dark beams.
  const wallH = a.h - wallY - 1;
  g.box(1, wallY, a.w - 2, wallH + 1, "f", "0");
  for (const x of [2, Math.floor(a.w / 2), a.w - 3]) g.rect(x, wallY + 1, 1, wallH - 1, "b");
  g.rect(2, wallY + 1, a.w - 4, 1, "b");
  g.rect(2, wallY + 7, a.w - 4, 1, "b");
  for (let y = wallY + 1; y < a.h - 1; y++) shadeAt(g, a.w - 4, y, (k) => k === "f");
  // A diagonal brace in the left bay.
  for (let k = 0; k < 5; k++) g.set(3 + k, wallY + 6 - k, "b");
  // Window, door and the barrel by it.
  const wx = Math.floor(a.w / 2) + 1;
  g.box(wx, wallY + 2, 5, 5, ruined ? "a" : "g", "0");
  if (!ruined) {
    // Four small panes.
    g.rect(wx + 2, wallY + 3, 1, 3, "0");
    g.rect(wx + 1, wallY + 4, 3, 1, "0");
    g.set(wx + 1, wallY + 3, "f");
    g.glow(wx + 1, wallY + 3, 3, 3);
  }
  const dx = 3;
  const dy = wallY + 9;
  g.box(dx, dy, 6, a.h - dy, ruined ? "a" : "c", "0");
  g.rect(dx + 1, dy + 1, 1, a.h - dy - 2, ruined ? "a" : "d");
  if (!ruined) g.set(dx + 4, dy + 5, "g");
  const bx = a.w - 8;
  const by = a.h - 8;
  g.box(bx, by, 7, 8, "c", "0");
  g.rect(bx + 1, by + 1, 1, 6, "d");
  g.rect(bx + 5, by + 1, 1, 6, "b");
  for (const y of [by + 2, by + 5]) g.rect(bx + 1, y, 5, 1, ruined ? "b" : "t");
  if (ruined) {
    // Holes in the thatch, the door boarded, the barrel burst, weeds.
    for (let n = 0; n < 7; n++) {
      const x = 3 + rnd(rng, a.w - 6);
      const y = 2 + rnd(rng, roofH - 4);
      if (g.get(x, y) !== "0") g.rect(x, y, 2, 1, "a");
    }
    boardUp(g, dx + 1, dy + 1, 4, a.h - dy - 2);
    g.set(bx + 3, by, null);
    g.set(bx + 4, by, null);
    g.set(bx + 6, by + 3, "d");
    ivy(g, 1, a.h - 2, 12, rng);
    weeds(g, 0, a.w, rng, 5);
  } else {
    // Apples heaped on the barrel's lid.
    for (const [x, k] of [[bx + 1, "i"], [bx + 3, "h"], [bx + 5, "i"], [bx + 2, "i"]] as const) {
      const y = x === bx + 2 ? by - 3 : by - 2;
      g.set(x, y, k);
      g.set(x + 1, y, DARK[k]);
      g.set(x, y - 1, LIGHT[k]);
    }
  }
  return g;
}

/**
 * The shadow a building casts on the ground: its silhouette laid down towards the
 * back right, away from the top-left light. Drawn translucent under the building.
 */
function castShadow(g: Grid): Grid {
  const lean = 0.5;
  const squash = 0.3;
  const out = new Grid(g.w + Math.ceil(g.h * lean), g.h);
  for (let y = 0; y < g.h; y++) {
    const up = g.h - 1 - y;
    for (let x = 0; x < g.w; x++) {
      if (g.get(x, y) === null) continue;
      out.set(x + Math.round(up * lean), g.h - 1 - Math.round(up * squash), "0");
    }
  }
  return out;
}

/**
 * Register a building that stands outside the town, in a trade's backdrop,
 * drawn the town's way: sprite `name`, restored and solid (depth.ts), and
 * `${name}_shadow`, its cast shadow, to draw at 0.3-0.4 alpha `depthOf(art).y`
 * rows above the sprite's top.
 */
export function registerOutbuilding(name: string, art: BuildingArt): void {
  if (hasSprite(name)) return;
  defineSpritesLater([name, `${name}_shadow`], () => {
    const rng = seedOf(name);
    const g = withDepth(draw(art, false, rng), art, false, seedOf(`${name}:depth`));
    defineSpriteFromGrid(name, g.w, g.h, g.px);
    const sh = castShadow(g);
    defineSpriteFromGrid(`${name}_shadow`, sh.w, sh.h, sh.px);
  });
}

/** Lit patches of each restored building's sprite, by sprite name (see buildingSprite). */
const GLOWS = new Map<string, Glow[]>();

/** Colours that shine after dark; window crossbars and lamp frames stay dark. */
const SHINES = new Set<K>(["g", "h", "f", "6"]);

/** The lit pixels of `g` alone, on a transparent grid. */
function litPixels(g: Grid): Grid {
  const out = new Grid(g.w, g.h);
  for (const r of g.glows) {
    for (let y = r.y; y < r.y + r.h; y++) for (let x = r.x; x < r.x + r.w; x++) if (SHINES.has(g.get(x, y))) out.set(x, y, g.get(x, y));
  }
  return out;
}

/**
 * The tide mill: a weatherboarded mill house on stilts out in the bay,
 * under a red pantile roof, with its water wheel half sunk on the left.
 * Derelict, the roof is holed to the rafters, the window boarded, a stilt
 * leans and the wheel has lost its paddles.
 */
function mill(a: Extract<BuildingArt, { style: "mill" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const { wallY, deckY } = MILL_ROWS;
  const water = a.h - MILL_ROWS.water;
  const x0 = 11;
  const x1 = a.w - 1;
  const ww = x1 - x0;
  // Stilts from the deck down into the water, weed at the waterline.
  for (const [k, sx] of [x0 + 1, x0 + 9, x1 - 3].entries()) {
    const lean = ruined && k === 1 ? 1 : 0;
    for (let y = deckY + 2; y <= water + 1; y++) {
      const x = sx + (y > deckY + 4 ? lean : 0);
      g.set(x, y, "c");
      g.set(x + 1, y, "a");
      if (y >= water - 1) g.set(x + (y % 2), y, y === water + 1 ? "n" : "o");
    }
  }
  // The deck: a plank floor lit along its top, ink below.
  g.rect(x0 - 2, deckY, ww + 2, 2, "0");
  g.rect(x0 - 1, deckY, ww, 1, "d");
  // Weatherboarded walls: a lip every other row, lit down the left, shaded down the right.
  g.box(x0, wallY, ww, deckY - wallY + 1, "s", "0");
  for (let y = wallY + 2; y < deckY; y += 2) g.rect(x0 + 1, y, ww - 2, 1, "r");
  g.rect(x0 + 1, wallY + 1, 1, deckY - wallY - 1, "6");
  for (let y = wallY + 1; y < deckY; y++) shadeAt(g, x1 - 2, y, () => true);
  // Pantile roof: a gable over the walls, overhanging, lit on its left slope.
  const cx = x0 + Math.floor(ww / 2);
  for (let r = 0; r <= wallY; r++) {
    const hw = Math.min(Math.floor(ww / 2) + 2, 2 + Math.floor(r * 1.4));
    for (let x = cx - hw; x < cx + hw; x++) {
      const edge = x === cx - hw || x === cx + hw - 1 || r === 0 || r === wallY;
      const k: PaletteKey = edge ? "0" : x < cx ? (r % 2 ? "i" : "k") : r % 2 ? "j" : "i";
      g.set(x, r, k);
    }
  }
  // A loft door under the gable, and a window by the stair.
  const ld = cx - 2;
  g.box(ld, wallY - 4, 5, 5, ruined ? "a" : "b", "0");
  g.rect(ld + 1, wallY - 3, 3, 1, "c");
  const wx = x0 + 3;
  if (ruined) {
    g.box(wx, wallY + 3, 6, 5, "a", "0");
    g.rect(wx, wallY + 4, 6, 1, "c");
    g.rect(wx, wallY + 6, 6, 1, "c");
  } else {
    g.box(wx, wallY + 3, 6, 5, "g", "0");
    g.rect(wx + 3, wallY + 3, 1, 5, "0");
    g.set(wx + 1, wallY + 4, "f");
    g.glow(wx + 1, wallY + 4, 4, 3);
  }
  // The door onto the deck.
  const dx = x1 - 8;
  g.box(dx, deckY - 8, 5, 9, "b", "0");
  g.rect(dx + 1, deckY - 7, 1, 7, "c");
  if (!ruined) g.set(dx + 3, deckY - 4, "g");
  // The wheel, half sunk on the left: a driftwood rim, spokes, and paddles out of it.
  const wcx = 6;
  const wcy = deckY + 2;
  const R = 6;
  for (let y = wcy - R - 1; y < water; y++) {
    for (let x = wcx - R - 1; x <= wcx + R + 1; x++) {
      const d = Math.hypot(x - wcx, y - wcy);
      const a = Math.atan2(y - wcy, x - wcx) / (Math.PI / 4);
      const spoke = Math.abs(a - Math.round(a)) * d < 0.6;
      const lost = ruined && (Math.round(a) + 8) % 3 === 0;
      if (d > R + 1.2) continue;
      if (d > R + 0.3) {
        if (spoke && !lost) g.set(x, y, "c");
        continue;
      }
      if (d > R - 0.7) g.set(x, y, "0");
      else if (d > R - 1.8) g.set(x, y, x + y < wcx + wcy ? "d" : "c");
      else if (d < 1.2) g.set(x, y, "t");
      else if (spoke && !(ruined && Math.round(a) === 2)) g.set(x, y, "b");
    }
  }
  // Foam at the waterline round the wheel and the stilts.
  for (let x = 0; x < a.w; x++) if (g.get(x, water - 1) !== null && (x % 3 !== 1)) g.set(x, water, x % 2 ? "5" : "6");
  if (ruined) {
    // A hole in the roof down to bare rafters, boards off the wall, and weed on the deck.
    for (let r = 1; r < wallY - 1; r++) {
      for (let x = cx + 2; x < cx + 2 + Math.min(8, r + 2); x++) {
        if (g.get(x, r) === null || g.get(x, r) === "0") continue;
        g.set(x, r, (x - cx) % 3 === 0 ? "c" : r < 3 ? null : "1");
      }
    }
    for (const y of [wallY + 3, wallY + 4, wallY + 7]) g.rect(x1 - 7, y, 4, 1, "1");
    for (let n = 0; n < 8; n++) g.set(x0 + rnd(rng, ww), deckY - 1, nextRandom(rng) < 0.6 ? "n" : "o");
  }
  return g;
}

/**
 * The moorings: a floating pontoon out in the bay on barrel floats, the
 * mooring master's booth at its right end under a red roof, a flagpole,
 * crates of fruit on the deck, a rowing boat tied alongside and red buoys
 * riding the water either side. Derelict, planks are gone from the deck,
 * the booth's roof is holed and its window boarded, the crates are broken,
 * there is no boat and the one buoy left lies on its side.
 */
function moorings(a: Extract<BuildingArt, { style: "moorings" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const { deckY, boothX } = MOORING_ROWS;
  const water = a.h - MOORING_ROWS.water;
  const x0 = 5;
  const x1 = a.w - 4;
  // Barrel floats under the deck, half sunk, lit on the left.
  for (const fx of [x0 + 1, x0 + 9, x1 - 5]) {
    g.box(fx, deckY + 2, 5, water - deckY - 1, "u", "0");
    g.rect(fx + 1, deckY + 3, 1, water - deckY - 3, "v");
    g.rect(fx + 3, deckY + 3, 1, water - deckY - 3, "t");
    g.rect(fx + 1, deckY + 4, 3, 1, "t");
  }
  // The deck: planks lit along the top, a dark edge below, gaps where boards are gone.
  for (let x = x0; x <= x1; x++) {
    const seg = Math.floor((x - x0) / 4);
    const gone = ruined && x < boothX - 2 && seg % 3 === 1 && (x - x0) % 4 !== 0;
    g.set(x, deckY - 1, "0");
    if (gone) {
      g.set(x, deckY, null);
      g.set(x, deckY - 1, null);
      continue;
    }
    g.set(x, deckY, (x - x0) % 4 === 3 ? "c" : "e");
    g.set(x, deckY + 1, seg % 2 ? "c" : "d");
    g.set(x, deckY + 2, "0");
  }
  g.set(x0 - 1, deckY, "0");
  g.set(x0 - 1, deckY + 1, "0");
  g.set(x1 + 1, deckY, "0");
  g.set(x1 + 1, deckY + 1, "0");
  // The booth: blue weatherboard, a lip every other row, lit down the left.
  const bw = x1 - boothX + 1;
  const wallY = 8;
  g.box(boothX, wallY, bw, deckY - wallY, "4", "0");
  for (let y = wallY + 2; y < deckY - 1; y += 2) g.rect(boothX + 1, y, bw - 2, 1, "3");
  g.rect(boothX + 1, wallY + 1, 1, deckY - wallY - 2, "5");
  for (let y = wallY + 1; y < deckY - 1; y++) shadeAt(g, boothX + bw - 2, y, () => true);
  // A red pitched roof, overhanging, lit on its left slope.
  const cx = boothX + Math.floor(bw / 2);
  for (let r = 0; r <= wallY - 3; r++) {
    const hw = Math.min(Math.floor(bw / 2) + 2, 1 + r * 2);
    for (let x = cx - hw; x <= cx + hw; x++) {
      const edge = x === cx - hw || x === cx + hw || r === 0 || r === wallY - 3;
      g.set(x, r + 3, edge ? "0" : x <= cx ? (r % 2 ? "i" : "k") : "j");
    }
  }
  // A window towards the water and a door onto the deck.
  const wx = boothX + 1;
  if (ruined) {
    g.box(wx, wallY + 2, 4, 4, "a", "0");
    g.rect(wx, wallY + 3, 4, 1, "c");
  } else {
    g.box(wx, wallY + 2, 4, 4, "g", "0");
    g.set(wx + 1, wallY + 3, "f");
    g.glow(wx + 1, wallY + 3, 2, 2);
  }
  const dx = x1 - 4;
  g.box(dx, deckY - 7, 4, 7, "b", "0");
  g.rect(dx + 1, deckY - 6, 1, 5, "c");
  if (!ruined) g.set(dx + 2, deckY - 4, "g");
  // A flagpole at the deck's left end.
  const fp = x0 + 1;
  for (let y = 4; y < deckY - 1; y++) g.set(fp, y, ruined && y < 9 ? null : "c");
  g.set(fp, ruined ? 8 : 3, "0");
  if (!ruined) {
    g.rect(fp + 1, 4, 4, 1, "i");
    g.rect(fp + 1, 5, 3, 1, "6");
    g.set(fp + 4, 5, "i");
  }
  // Foam along the waterline round the floats.
  for (let x = 0; x < a.w; x++) if (g.get(x, water - 1) !== null && x % 3 !== 1) g.set(x, water, x % 2 ? "5" : "6");
  /** A buoy riding the water, red with a white band; `down`: lying on its side. */
  const buoy = (bx: number, by: number, down: boolean) => {
    if (down) {
      g.rect(bx, by, 5, 3, "0");
      g.rect(bx + 1, by + 1, 3, 1, "9");
      g.set(bx + 2, by + 1, "7");
      return;
    }
    g.rect(bx + 1, by - 1, 3, 1, "0");
    g.box(bx, by, 5, 4, "i", "0");
    g.rect(bx + 1, by + 1, 3, 1, "6");
    g.set(bx + 1, by, "k");
    g.rect(bx, by + 4, 5, 1, "5");
  };
  if (ruined) {
    buoy(0, water - 2, true);
    // Broken crates on the deck, and weed along it.
    g.rect(x0 + 4, deckY - 2, 4, 1, "c");
    g.set(x0 + 5, deckY - 3, "b");
    for (let n = 0; n < 7; n++) g.set(x0 + rnd(rng, x1 - x0), deckY - 1, nextRandom(rng) < 0.6 ? "n" : "o");
    return g;
  }
  buoy(0, water - 3, false);
  // Crates of fruit on the deck: apples and pears.
  const crate = (cx0: number, fruit: PaletteKey, shine: PaletteKey) => {
    g.box(cx0, deckY - 4, 5, 4, "d", "0");
    g.rect(cx0 + 1, deckY - 2, 3, 1, "c");
    g.rect(cx0 + 1, deckY - 4, 3, 1, fruit);
    g.set(cx0 + 1, deckY - 4, shine);
    g.set(cx0 + 2, deckY - 5, fruit);
  };
  crate(x0 + 3, "i", "k");
  crate(x0 + 8, "p", "q");
  // A rowing boat tied alongside, below the deck.
  const by = water;
  for (let x = x0 + 4; x < x0 + 15; x++) {
    const end = x === x0 + 4 || x === x0 + 14;
    g.set(x, by - 1, "0");
    g.set(x, by, end ? "0" : "6");
    g.set(x, by + 1, end ? null : "0");
  }
  g.rect(x0 + 5, by - 1, 9, 1, "4");
  g.set(x0 + 6, by - 2, "0");
  g.set(x0 + 12, by - 2, "0");
  return g;
}

/**
 * The stone cargo: a landing stage of dressed granite running out from the
 * beach into the water, flagged on top, its face in courses of blocks, with
 * a timber crane at the seaward end and a stack of stone waiting on it.
 * Derelict, blocks are gone from its face, the crane has fallen across the
 * flags with its jib in the water, and rubble lies about.
 */
function cargo(a: Extract<BuildingArt, { style: "cargo" }>, ruined: boolean, rng: RngState): Grid {
  const g = new Grid(a.w, a.h);
  const { deckY, craneX } = CARGO_ROWS;
  const water = a.h - CARGO_ROWS.water;
  // The face: courses of blocks, each lit along its top, a dark joint between, darker towards the water.
  for (let y = deckY + 2; y < water; y++) {
    const course = Math.floor((y - deckY - 2) / 3);
    const off = course % 2 ? 3 : 0;
    for (let x = 0; x < a.w; x++) {
      const joint = (x + off) % 6 === 5;
      const top = (y - deckY - 2) % 3 === 0;
      const gone = ruined && course === 1 && (x + off) % 12 < 5 && x > 6 && x < a.w - 8;
      g.set(x, y, gone ? "1" : joint ? "9" : top ? "7" : y > water - 3 ? "9" : "8");
    }
  }
  // The flags on top: a lit edge, then the paving.
  for (let x = 0; x < a.w; x++) {
    g.set(x, deckY - 1, "0");
    g.set(x, deckY, x % 7 === 6 ? "8" : "7");
    g.set(x, deckY + 1, "8");
  }
  g.rect(a.w - 1, deckY - 1, 1, water - deckY + 1, "0");
  // Weed and foam at the waterline.
  for (let x = 0; x < a.w; x++) {
    g.set(x, water - 1, x % 3 === 0 ? "n" : x % 3 === 1 ? "o" : g.get(x, water - 1));
    g.set(x, water, x % 2 ? "5" : "6");
  }
  // An iron mooring ring in the face.
  g.set(12, deckY + 5, "t");
  g.set(13, deckY + 6, "t");
  g.set(11, deckY + 6, "u");
  if (ruined) {
    // The crane fallen across the flags, its jib down into the water; rubble about.
    for (let k = 0; k < 18; k++) {
      g.set(craneX - k, deckY - 2 + Math.floor(k / 6), "0");
      g.set(craneX - k, deckY - 3 + Math.floor(k / 6), "c");
    }
    g.rect(craneX, deckY - 5, 2, 4, "0");
    g.set(craneX, deckY - 4, "d");
    for (let n = 0; n < 6; n++) {
      const x = 2 + rnd(rng, a.w - 6);
      g.rect(x, deckY - 2, 2, 1, "9");
      g.set(x, deckY - 3, "8");
    }
    return g;
  }
  // The crane: a post at the seaward end, a jib reaching back over the cargo, a block on its rope.
  for (let y = 1; y < deckY - 1; y++) {
    g.set(craneX, y, "0");
    g.set(craneX + 1, y, "d");
    g.set(craneX + 2, y, "0");
  }
  for (let k = 0; k < 13; k++) {
    g.set(craneX - k, 1 + Math.floor(k / 4), "0");
    g.set(craneX - k, 2 + Math.floor(k / 4), "c");
  }
  const hx = craneX - 11;
  for (let y = 5; y < 9; y++) g.set(hx, y, "s");
  g.box(hx - 2, 9, 5, 4, "8", "0");
  g.rect(hx - 1, 10, 3, 1, "7");
  // The winch on the post.
  g.box(craneX - 1, deckY - 6, 4, 3, "t", "0");
  // A stack of dressed stone on the flags.
  g.box(2, deckY - 5, 6, 4, "8", "0");
  g.box(7, deckY - 5, 6, 4, "8", "0");
  g.box(4, deckY - 8, 6, 4, "8", "0");
  for (const [x, y] of [[3, deckY - 4], [8, deckY - 4], [5, deckY - 7]] as const) g.rect(x, y, 4, 1, "7");
  return g;
}

/** Sprite of building `id` at `stage`: 0 derelict, 1 just restored, up to STAGES. */
export function buildingSprite(id: string, stage: number): string {
  if (stage <= 0) return `bld_${id}_ruin`;
  return stage === 1 ? `bld_${id}` : `bld_${id}_s${Math.min(stage, STAGES)}`;
}

function draw(art: BuildingArt, ruined: boolean, rng: RngState): Grid {
  return art.style === "house" ? house(art, ruined, rng)
    : art.style === "tower" ? tower(art, ruined, rng)
    : art.style === "forge" ? forge(art, ruined, rng)
    : art.style === "belfry" ? belfry(art, ruined, rng)
    : art.style === "stall" ? stall(art, ruined, rng)
    : art.style === "gate" ? gate(art, ruined, rng)
    : art.style === "garden" ? garden(art, ruined, rng)
    : art.style === "flats" ? flats(art, ruined, rng)
    : art.style === "press" ? press(art, ruined, rng)
    : art.style === "mill" ? mill(art, ruined, rng)
    : art.style === "moorings" ? moorings(art, ruined, rng)
    : art.style === "cargo" ? cargo(art, ruined, rng)
    : pier(art, ruined, rng);
}

/**
 * Generate and register the sprites of a building at every stage (see
 * buildingSprite), each with a "_shadow". Restored stages with windows or
 * lamps also get "_lit": their lit pixels alone. Solid buildings' sprites
 * reach depthOf(art) beyond the front, to the right and above (depth.ts).
 */
export function registerBuildingArt(id: string, art: BuildingArt): void {
  for (let stage = 0; stage <= STAGES; stage++) {
    const name = buildingSprite(id, stage);
    // Made when first shown: the town only shows one stage of each building at a time.
    defineSpritesLater([name, `${name}_shadow`, `${name}_lit`], () => {
      const rng = seedOf(id);
      const front = draw(art, stage === 0, rng);
      dress(front, art, stage, seedOf(`${id}:dress`));
      const g = withDepth(front, art, stage === 0, seedOf(`${id}:depth`));
      defineSpriteFromGrid(name, g.w, g.h, g.px);
      const sh = castShadow(g);
      defineSpriteFromGrid(`${name}_shadow`, sh.w, sh.h, sh.px);
      if (stage > 0 && g.glows.length) {
        const lit = litPixels(g);
        defineSpriteFromGrid(`${name}_lit`, lit.w, lit.h, lit.px);
        GLOWS.set(name, g.glows);
      }
    });
  }
}

/** The windows and lamps that glow at night on a building's sprite `name`, if any. */
export function glowsOf(name: string): Glow[] | undefined {
  hasSprite(name);
  return GLOWS.get(name);
}
