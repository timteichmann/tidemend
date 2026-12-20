// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The country round the town, for screens wider than the town's 180 columns:
 * the woods on the left, coming down off the hill to the beach with the
 * lanes running into them, and on the right a headland of gorse ending in a
 * cliff where the beach gives out, with stacks standing in the sea below.
 *
 * The town itself never moves for it (layout.ts): the world only fills what
 * a wider screen shows beyond it. It starts a little way out, so phones
 * held upright, which show only a few columns more, look as they always did.
 * Painted once with the land (scenery.ts), in map columns, as in summer;
 * the season layer paints it again over its snow, blossom or leaves in the
 * season's colours: snow on the crowns, hedges and cliff, the woods turning,
 * the fields sprouting, ripe, stubbled or white.
 */
import type { Season } from "../core/seasons";
import type { Gfx } from "../engine/gfx";
import type { PaletteKey } from "../engine/palette";
import { hash2 as hash } from "../engine/rng";
import type { TownFrame } from "./layout";
import { laneH, laneTop } from "./scenery";
import { snowOn } from "./seasonArt";

/** The woods' edge wanders about this column (they lie left of it). */
export const WOODS_X = -30;
/** The cliff starts about this column (the headland lies right of it). */
export const CLIFF_X = 208;

/** The woods' edge on screen row `y`. */
function woodsEdge(y: number): number {
  return WOODS_X + Math.round(Math.sin(y / 17) * 6 + Math.sin(y / 6) * 2 - 2);
}

/** The cliff's top edge at column `x` (rows above it are grass): low where the beach gives out, rising along the headland. */
function cliffTop(x: number, shore: number): number {
  const rise = Math.min(12, Math.max(0, (x - CLIFF_X) / 4));
  return shore - 12 - Math.round(rise + Math.sin(x / 7) * 1.5 + Math.sin(x / 2.9) * 0.6);
}

/** The far tree line, as scenery.ts paints it. */
function farLine(x: number, oy: number): number {
  return Math.round(44 + oy + Math.sin(x / 31 + 1) * 5 + Math.sin(x / 13) * 2);
}

/**
 * Paint the world beyond the town, as far as `g` reaches, in a season's
 * colours. Summer is the land layer's; any other season is painted over it
 * (and over the season's own drifts), so its shadows, already on the land
 * underneath, are left out rather than darkened twice.
 */
export function paintWorld(g: Gfx, f: TownFrame, shore: number, lanes: { base: number; seed: number }[], season: Season = "summer"): void {
  if (g.left < WOODS_X + 8) paintWoods(g, f, shore, lanes, season);
  if (g.right > CLIFF_X - 12) paintHeadland(g, f, shore, lanes, season);
}


/** Does a tree's crown round (cx, cy), radius r, reach a lane's rows (with a margin)? */
function onLane(lanes: { base: number; seed: number }[], cx: number, cy: number, r: number): boolean {
  return lanes.some(({ base, seed }) => {
    const top = laneTop(base, seed, cx) - 2;
    const bottom = top + laneH(seed, cx) + 3;
    return cy + r >= top && cy - r + 2 <= bottom;
  });
}

/** A crown's colours: its body, the lit side, the light clumps and the brightest touch. */
type Leaves = { body: PaletteKey; lit: PaletteKey; clump: PaletteKey; top: PaletteKey };
const GREEN: Leaves = { body: "n", lit: "o", clump: "p", top: "q" };
/** Autumn's turning woods: half still green or yellowing, the rest amber, brick and wine. */
const TURNED: Leaves[] = [
  { body: "i", lit: "h", clump: "g", top: "g" },
  GREEN,
  { body: "n", lit: "o", clump: "q", top: "g" },
  { body: "c", lit: "h", clump: "g", top: "q" },
  { body: "o", lit: "p", clump: "q", top: "g" },
  { body: "j", lit: "i", clump: "h", top: "g" },
];

/**
 * One crown of a broadleaf, lit from the top left, a darker rim below and
 * right; some trees a darker green than others. In autumn the leaves turn,
 * in spring some trees are in blossom, in winter snow lies on top.
 */
function crown(g: Gfx, x: number, y: number, r: number, seed: number, season: Season = "summer"): void {
  const dark = seed % 3 === 0;
  const c = season === "autumn" ? TURNED[(seed >>> 3) % TURNED.length]! : GREEN;
  const blossom = season === "spring" && (seed >>> 3) % 3 === 0;
  g.ellipse(x + 1, y + 1, r, r - 1, "1");
  g.ellipse(x, y, r, r - 1, c.body);
  g.ellipse(x - 1, y - 1, r - 2, r - 2, dark ? c.body : c.lit);
  if (dark) g.ellipse(x - 2, y - 2, r - 3, r - 3, c.lit);
  // Clumps of leaves catching the light (or blossom), and a shadowed lobe low on the right.
  for (let k = 0; k < r + 1; k++) {
    const h = hash(seed, k);
    const px = x - r + 2 + (h % Math.max(1, r));
    const py = y - r + 2 + ((h >>> 5) % Math.max(1, r - 1));
    const lit: PaletteKey = blossom ? (seed % 2 ? "k" : "6") : dark ? c.lit : c.clump;
    g.pixel(px, py, (h >>> 9) % 3 ? lit : c.body);
  }
  g.rect(x + Math.floor(r / 3), y + r - 3, 2, 1, "1");
  g.pixel(x - Math.floor(r / 2), y - r + 2, blossom ? "6" : dark ? c.clump : c.top);
  if (season === "winter") snowOn(g, x, y, r, r - 1, seed);
}

/**
 * The woods: crowns crowding down the hill from the far tree line to the
 * beach, deep shade between them, ragged at the edge where single trees
 * stand out on the grass. The lanes run on into them as shaded tracks.
 */
function paintWoods(g: Gfx, f: TownFrame, shore: number, lanes: { base: number; seed: number }[], season: Season): void {
  const oy = f.sky;
  const over = season !== "summer";
  // What lies on the ground under the trees, and on the tracks: snow, fallen leaves or nothing.
  const floor: PaletteKey | null = season === "winter" ? "7" : season === "autumn" ? "h" : null;
  const left = g.left;
  const bottom = shore - 12;
  // The shade under the trees, out to the edge.
  for (let x = left; x < WOODS_X + 6; x++) {
    const top = farLine(x, oy) - 1;
    for (let y = top; y < bottom; y++) {
      if (x >= woodsEdge(y)) continue;
      const r = hash(x, y);
      g.pixel(x, y, floor && r % 7 === 0 ? floor : r % 4 ? "1" : "n");
    }
  }
  // The tracks on through the trees, in their shade, a fleck of light here and there.
  for (const { base, seed } of lanes) {
    for (let x = left; x < WOODS_X + 6; x++) {
      const y = laneTop(base, seed, x);
      if (x >= woodsEdge(y)) continue;
      const h = laneH(seed, x);
      g.rect(x, y, 1, h, "c");
      g.pixel(x, y, "b");
      g.pixel(x, y + h - 1, "b");
      const r = hash(x, base + 3);
      if (r % 9 === 0) g.pixel(x, y + 1 + (r % (h - 2)), season === "winter" ? "7" : "d");
      if (r % 23 === 0) g.rect(x, y + 1, 2, 1, season === "winter" ? "6" : "e");
      if (season === "autumn" && r % 5 === 1) g.pixel(x, y + 1 + (r % (h - 2)), r % 2 ? "h" : "i");
    }
  }
  // Crowns, row by row down the hill so the nearer ones overlap: staggered, jittered, none on the tracks.
  for (let row = 0, y = farLine(left, oy) + 2; y < bottom - 3; row++, y += 7) {
    for (let x = left - 8 + (row % 2) * 6; x < WOODS_X + 10; x += 11) {
      const h = hash(x * 3 + row, 311);
      const cx = x + (h % 5) - 2;
      const cy = Math.max(farLine(cx, oy) + 3, y + ((h >>> 4) % 3) - 1);
      const r = 5 + ((h >>> 8) % 3);
      // Within the edge (the odd one a little past it), off the tracks, and not down on the beach.
      if (cx + r - 2 > woodsEdge(cy) + ((h >>> 12) % 4 === 0 ? 3 : 0)) continue;
      if (cy + r > bottom || onLane(lanes, cx, cy, r)) continue;
      crown(g, cx, cy, r, h, season);
    }
  }
  // Single trees standing out on the grass at the edge, with their shadows; trunks where the woods meet the sand.
  for (let n = 0; n < 10; n++) {
    const h = hash(n, 517);
    const y = f.y(66) + (h % Math.max(1, bottom - 12 - f.y(66)));
    const x = woodsEdge(y) + 6 + ((h >>> 6) % 9);
    const r = 4 + ((h >>> 10) % 2);
    if (onLane(lanes, x, y, r + 3) || y + r + 3 > bottom) continue;
    if (!over) g.ellipse(x + 4, y + r + 2, r + 2, 2, "1", 0.35);
    g.rect(x, y + 2, 1, r + 2, "a");
    crown(g, x, y, r, h, season);
  }
  for (let x = left + 2; x < WOODS_X + 2; x += 5 + (hash(x, 9) % 4)) {
    if (x >= woodsEdge(bottom - 1)) continue;
    g.rect(x, bottom - 3, 1, 4, "a");
    g.pixel(x + 1, bottom - 2, "b");
    if (!over) g.rectA(x - 1, bottom + 1, 4, 1, "0", 0.3);
  }
}

/**
 * The headland: the beach runs out against fallen rocks and the land ends
 * in a cliff of layered grey stone, grass curling over its lip, foam at its
 * foot; gorse on the cliff top, and stacks standing out in the shallows.
 */
function paintHeadland(g: Gfx, f: TownFrame, shore: number, lanes: { base: number; seed: number }[], season: Season): void {
  const right = g.right;
  const winter = season === "winter";
  const foot = shore + 3;
  // The cliff face: the grass's lip, then courses of stone, lit on their ledges.
  for (let x = CLIFF_X; x < right; x++) {
    const top = cliffTop(x, shore);
    // Grass down to the lip (over the beach the land painted there).
    g.rect(x, top - 4, 1, 4, "o");
    g.pixel(x, top - 1, "p");
    // In winter snow along the lip, drifted deeper here and there.
    if (winter) g.rect(x, top - 2 - (hash(x, 39) % 2), 1, 2 + (hash(x, 39) % 2), hash(x, 37) % 4 ? "6" : "7");
    for (let y = top; y < foot; y++) {
      const d = y - top;
      const band = Math.floor((d + Math.round(Math.sin(x / 11) * 1.5)) / 4);
      let k: PaletteKey = band % 2 ? "9" : "8";
      if ((d + Math.round(Math.sin(x / 11) * 1.5)) % 4 === 0) k = "7";
      if (hash(x, y) % 17 === 0) k = "9";
      // Darker towards the water, where the spray keeps it wet.
      if (d > foot - top - 4) k = k === "7" ? "8" : "9";
      g.pixel(x, y, k);
    }
    // Grass hanging over the lip in tufts.
    if (hash(x, 41) % 3 === 0) g.pixel(x, top, winter ? "6" : "o");
    if (hash(x, 43) % 5 === 0) g.rect(x, top, 1, 2, winter ? "7" : "n");
    // Cracks running down the face.
    if (hash(x, 47) % 13 === 0) g.rect(x, top + 2, 1, 5 + (hash(x, 53) % 4), "2");
  }
  // Where the beach runs out: a tumble of boulders against the cliff's end.
  for (const [dx, dy, r] of [[-4, -4, 3], [-9, -2, 2], [-1, 0, 3], [-6, 1, 2]] as const) {
    const x = CLIFF_X + dx;
    const y = shore + dy;
    g.ellipse(x + 1, y + 1, r + 1, r, "9");
    g.ellipse(x, y, r, r - 1, "8");
    g.pixel(x - r + 1, y - r + 2, "7");
  }
  g.rect(CLIFF_X, cliffTop(CLIFF_X, shore), 1, foot - cliffTop(CLIFF_X, shore), "9");
  // Foam along the foot.
  for (let x = CLIFF_X - 10; x < right; x++) {
    const h = hash(x, 61);
    if (h % 3) g.pixel(x, foot, "5");
    if (h % 5 === 0) g.pixel(x, foot + 1, "6");
  }
  paintFields(g, f, lanes, season);
  // Gorse on the cliff top below the lower lane: dark bushes starred with yellow.
  const low = lanes[lanes.length - 1]!;
  for (let n = 0; n < 16; n++) {
    const h = hash(n, 727);
    const x = CLIFF_X - 8 + (h % Math.max(1, right - CLIFF_X));
    const y0 = laneTop(low.base, low.seed, x) + 12;
    const y = y0 + ((h >>> 8) % Math.max(1, cliffTop(x, shore) - 6 - y0));
    if (y + 4 >= cliffTop(x, shore)) continue;
    const r = 3 + ((h >>> 4) % 3);
    if (onLane(lanes, x, y, r)) continue;
    if (season === "summer") g.ellipse(x + 1, y + 2, r + 1, 1, "0", 0.25);
    g.ellipse(x, y, r, r - 1, "n");
    g.ellipse(x - 1, y - 1, r - 1, r - 2, "o");
    // Gorse flowers all year, thickest in spring, few in the cold.
    const flowers = season === "spring" ? 2 * r + 4 : season === "summer" ? r + 2 : Math.ceil(r / 2);
    for (let k = 0; k < flowers; k++) {
      const s = hash(h, k);
      g.pixel(x - r + 1 + (s % (2 * r - 1)), y - r + 2 + ((s >>> 6) % Math.max(1, 2 * r - 3)), k % 3 ? "g" : "q");
    }
    if (winter) snowOn(g, x, y, r, r - 1, h);
  }
  // Stacks out in the shallows, clear of the boats' lanes, each with its ring of foam.
  for (const [dx, dy, w, h] of [[24, 16, 12, 18], [46, 10, 7, 9], [78, 30, 14, 22], [126, 20, 9, 12]] as const) {
    const x = CLIFF_X + dx;
    const base = shore + dy;
    if (x - w > right) continue;
    g.ellipse(x + w / 2, base + 1, w / 2 + 4, 2, "5");
    g.ellipse(x + w / 2, base + 1, w / 2 + 3, 1, "4");
    for (let y = base - h; y <= base; y++) {
      // Wider towards the foot, ragged; lit on the left, in shadow on the right, ledges across.
      const k = (y - (base - h)) / h;
      const ww = Math.max(3, Math.round(w * (0.6 + 0.4 * k)) - (hash(x, y) % 2));
      const x0 = x + Math.floor((w - ww) / 2) + (hash(y, x) % 3 === 0 ? 1 : 0);
      const lit = Math.max(1, Math.floor(ww / 3));
      g.rect(x0, y, ww, 1, "8");
      g.rect(x0, y, lit, 1, "7");
      g.rect(x0 + ww - lit, y, lit, 1, "9");
      if ((base - y) % 5 === 0) g.rect(x0 + 1, y, ww - 1, 1, "9");
      g.pixel(x0 - 1, y, "0");
      g.pixel(x0 + ww, y, "0");
    }
    // A cap of grass, and a gull's white on the tallest.
    const cw = Math.max(3, Math.round(w * 0.6));
    g.rect(x + Math.floor((w - cw) / 2), base - h - 1, cw, 2, "o");
    g.rect(x + Math.floor((w - cw) / 2), base - h - 1, cw - 1, 1, winter ? "6" : "p");
    if (h >= 18) g.rect(x + Math.floor(w * 0.6), base - h + 4, 2, 1, "6");
  }
}

/** The near hill's crest, as scenery.ts paints it. */
function hillTop(x: number, oy: number): number {
  return Math.round(50 + oy + Math.sin(x / 23) * 5 + Math.sin(x / 9) * 2);
}

/** Where the fields begin, clear of the town's last buildings. */
const FIELDS_X = 194;

/**
 * A field's rows in each season, by kind (crops, barley, ploughed): the
 * colour of the first of every three rows, then of the others (the second
 * sometimes speckled with the third).
 */
const FIELD_ROWS: Record<Season, [PaletteKey, PaletteKey, PaletteKey][]> = {
  // Young shoots in brown earth, barley coming up green, the ploughed strip sprouting.
  spring: [["p", "c", "c"], ["o", "p", "p"], ["b", "c", "p"]],
  summer: [["p", "o", "o"], ["e", "q", "e"], ["b", "c", "c"]],
  // Ripe gold, the barley cut to stubble, the plough's.
  autumn: [["d", "g", "e"], ["d", "e", "f"], ["b", "c", "c"]],
  // Snow lying in every furrow, the ridges showing through.
  winter: [["o", "6", "7"], ["d", "6", "7"], ["b", "6", "7"]],
};
/** The hedges' odd bright twig: hawthorn blossom, leaves, turning leaves, snow. */
const HEDGE_TOP: Record<Season, PaletteKey> = { spring: "6", summer: "o", autumn: "h", winter: "6" };

/**
 * Fields on the headland's slopes above the lanes, each hedged: young
 * green crops in rows, barley, a ploughed strip, grazing left as grass.
 */
function paintFields(g: Gfx, f: TownFrame, lanes: { base: number; seed: number }[], season: Season): void {
  const right = g.right;
  if (right <= FIELDS_X) return;
  const oy = f.sky;
  const [up, low] = lanes as [{ base: number; seed: number }, { base: number; seed: number }];
  const bands: [(x: number) => number, (x: number) => number, number][] = [
    [(x) => hillTop(x, oy) + 5, (x) => laneTop(up.base, up.seed, x) - 3, 1],
    [(x) => laneTop(up.base, up.seed, x) + laneH(up.seed, x) + 3, (x) => laneTop(low.base, low.seed, x) - 3, 2],
  ];
  for (const [top, bottom, seed] of bands) {
    // Split the band into plots of their own widths.
    let x0 = FIELDS_X + (seed === 2 ? 6 : 0);
    for (let n = 0; x0 < right; n++) {
      const h = hash(n, 900 + seed);
      const pw = 30 + (h % 20);
      const x1 = x0 + pw;
      const kind = (h >>> 6) % 4;
      for (let x = x0 + 2; x < x1 - 1; x++) {
        const y0 = top(x) + 2;
        const y1 = bottom(x) - 1;
        for (let y = y0; y < y1; y++) {
          const row = (y - y0) % 3;
          const rows = FIELD_ROWS[season][kind];
          if (!rows) continue;
          // The second colour, speckled with the third: summer's barley as it always was.
          const k = row === 0 ? rows[0] : hash(x, y) % 5 ? rows[1] : rows[2];
          g.pixel(x, y, k);
        }
        // The hedges along the top and foot of the plot.
        g.rect(x, top(x), 1, 2, "n");
        if (hash(x, seed) % 3 === 0) g.pixel(x, top(x) - 1, HEDGE_TOP[season]);
        if (season === "winter") g.pixel(x, top(x), "6");
        g.rect(x, bottom(x) - 1, 1, 2, "n");
        if (hash(x, seed + 5) % 3 === 0) g.pixel(x, bottom(x) - 2, HEDGE_TOP[season]);
        if (season === "winter") g.pixel(x, bottom(x) - 1, "6");
      }
      // And between plots: a hedge down the side, bushier, with the odd tree.
      for (const hx of [x0, x0 + 1]) {
        for (let y = top(hx); y < bottom(hx) + 1; y++) g.pixel(hx, y, hx === x0 ? "n" : (hash(hx, y) % 3 ? "n" : HEDGE_TOP[season]));
      }
      if (h % 3 === 0) {
        const ty = top(x0) + 2 + ((h >>> 10) % Math.max(1, bottom(x0) - top(x0) - 6));
        if (season === "summer") g.ellipse(x0 + 4, ty + 4, 4, 1, "1", 0.3);
        crown(g, x0 + 1, ty, 3, h, season);
      }
      x0 = x1;
    }
  }
}
