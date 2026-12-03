// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Depth for the town's buildings. buildingArt.ts draws each building as a
 * flat front; this module stands it up as a solid: the right-hand side wall
 * and roof recede up and to the right (an oblique view, the light from the
 * top left, so they're in shade), with the front drawn over them unchanged.
 * Round, open and low pieces (the lighthouse, the stall, the orchard gate,
 * the garden, the pier) keep their flat look.
 */
import { DARK, type PaletteKey } from "../engine/palette";
import { nextRandom, type RngState } from "../engine/rng";
import { Grid, type BuildingArt } from "./buildingArt";

type K = PaletteKey | null;

/** How far a building's depth reaches: `x` to the right of its front, `y` above it. */
export interface Depth {
  x: number;
  y: number;
}

const NONE: Depth = { x: 0, y: 0 };
/** Two across for one up: the usual pixel-art oblique. */
const SOLID: Depth = { x: 4, y: 2 };

export function depthOf(art: BuildingArt): Depth {
  return art.style === "house" || art.style === "forge" || art.style === "belfry" ? SOLID : NONE;
}

/** Is the point (x, y) of the front, in pixels with fractions, inside a part? */
type Shape = (x: number, y: number) => boolean;
/** The colour of a receding face at depth `t` behind the front point (sx, sy); undefined leaves it alone. */
type Paint = (sx: number, sy: number, t: number) => K | undefined;

/**
 * Sweeps the front shape `inside` back along the depth and paints the faces it
 * leaves behind, onto `out` (whose front sits `oy` rows down). Each pixel takes
 * the nearest point of the shape behind it, so its colour follows the front.
 */
function sweep(out: Grid, d: Depth, inside: Shape, paint: Paint, mark: Set<number>, oy = d.y) {
  const steps = d.x * 4;
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      const fx = x + 0.5;
      const fy = y - oy + 0.5;
      if (inside(fx, fy)) continue;
      for (let s = 1; s <= steps; s++) {
        const t = (s / steps) * d.x;
        const sx = fx - t;
        const sy = fy + (t * d.y) / d.x;
        if (!inside(sx, sy)) continue;
        const k = paint(sx, sy, t);
        if (k !== undefined) {
          out.set(x, y, k);
          mark.add(y * out.w + x);
        }
        break;
      }
    }
  }
}

/** Ink round the receding faces wherever they meet the empty air. */
function outline(out: Grid, mark: Set<number>) {
  const edge: number[] = [];
  for (const i of mark) {
    const x = i % out.w;
    const y = Math.floor(i / out.w);
    if (out.get(x, y) === null) continue;
    if (out.get(x + 1, y) === null || out.get(x - 1, y) === null || out.get(x, y + 1) === null || out.get(x, y - 1) === null) edge.push(i);
  }
  for (const i of edge) out.px[i] = "0";
}

/** Lap siding seen from the side: the boards' shadow lines run back with the wall. */
function houseDepth(out: Grid, a: Extract<BuildingArt, { style: "house" }>, ruined: boolean, d: Depth, mark: Set<number>, rng: RngState) {
  const cx = a.w / 2;
  const top = a.roofH;
  const foot = a.h - 3;
  const side = a.wallDark;
  const sideDark = DARK[a.wallDark];
  // The side wall, footing and all.
  const wall: Shape = (x, y) => x >= 2 && x < a.w - 2 && y >= top - 1 && y < a.h;
  sweep(out, d, wall, (_sx, sy) => {
    const r = Math.floor(sy);
    if (r >= a.h - 1) return "0";
    if (r >= foot) return r === foot ? "8" : "9";
    // The eaves shade the top of the wall.
    if (r < top + 2) return sideDark;
    return (r - top - 2) % 3 === 0 ? sideDark : side;
  }, mark);
  // The roof's right-hand slope, running back from the gable: courses of shingles
  // follow the ridge, the eave's fascia along the bottom.
  const roofRow = (y: number) => Math.floor(y);
  const span = (r: number) => {
    const hw = Math.round(((r + 1) * (a.w / 2)) / a.roofH);
    return [Math.floor(cx - hw), Math.ceil(cx + hw)] as const;
  };
  const roof: Shape = (x, y) => {
    const r = roofRow(y);
    if (r < 0 || r >= a.roofH) return false;
    const [x0, x1] = span(r);
    return x >= x0 && x < x1;
  };
  sweep(out, d, roof, (sx, sy, t) => {
    const r = roofRow(sy);
    if (r === a.roofH - 1) return "0";
    const course = Math.floor(r / 3);
    const joint = r % 3 === 1 && Math.floor(t + course * 2) % 3 === 0;
    if (r % 3 === 2 || joint) return DARK[a.roofDark];
    // The course just under the ridge catches a little light.
    return r === 0 || (r % 3 === 0 && sx > cx + 2 && sx < cx + 4) ? a.roof : DARK[a.roof];
  }, mark);
  // The chimney's shaded side and its cap.
  if (a.chimney) {
    const x = a.w - 12;
    const y0 = ruined ? 3 : 0;
    const stack: Shape = (px, py) => px >= x - (ruined ? 0 : 1) && px < x + (ruined ? 5 : 6) && py >= y0 && py < 10 && !roof(px, py);
    sweep(out, { x: 2, y: 1 }, stack, (_sx, sy) => {
      const r = Math.floor(sy);
      if (!ruined && r < 2) return "9";
      return r % 4 === 1 ? "a" : "j";
    }, mark, d.y);
  }
  if (ruined) {
    // Missing boards down the side and slipped tiles on the slope.
    for (const i of mark) {
      const k = out.px[i];
      if ((k === side || k === sideDark) && nextRandom(rng) < 0.12) out.px[i] = "a";
      else if ((k === DARK[a.roof] || k === a.roof) && nextRandom(rng) < 0.1) out.px[i] = nextRandom(rng) < 0.5 ? "a" : "o";
    }
  }
}

function forgeDepth(out: Grid, a: Extract<BuildingArt, { style: "forge" }>, ruined: boolean, d: Depth, mark: Set<number>, rng: RngState) {
  const cw = 7;
  const foot = a.h - 3;
  const yRoof = (x: number) => 10 + Math.round(((Math.floor(x) - cw) * 6) / (a.w - 1 - cw));
  // The chimney stack's side and the top of its cap, above the lean-to.
  const stackTop = ruined ? 4 : 0;
  const stack: Shape = (x, y) => x >= 0 && x < cw && y >= stackTop && y < foot;
  sweep(out, d, stack, (_sx, sy) => {
    const r = Math.floor(sy);
    if (!ruined && r < 3) return r < 1 ? "7" : "8";
    return r % 3 === 2 ? "1" : "9";
  }, mark);
  // The lean-to: slate on top, stone down the side, and the footing.
  const shed: Shape = (x, y) => (x >= cw && x < a.w && y >= yRoof(x) && y < foot) || (x >= 0 && x < a.w && y >= foot && y < a.h);
  sweep(out, d, shed, (sx, sy) => {
    const r = Math.floor(sy);
    if (r >= a.h - 1) return "0";
    if (sx < a.w - 1 && r < yRoof(sx) + 1) {
      // Seams run down the slope; the high end by the stack catches the light.
      const c = Math.floor(sx - cw);
      return c % 3 === 2 ? "2" : c < 3 ? "4" : "3";
    }
    if (r >= foot) return "9";
    return r % 3 === 2 ? "1" : "9";
  }, mark);
  if (ruined) {
    for (const i of mark) if ((out.px[i] === "3" || out.px[i] === "4") && nextRandom(rng) < 0.15) out.px[i] = "a";
  }
}

function belfryDepth(out: Grid, a: Extract<BuildingArt, { style: "belfry" }>, ruined: boolean, d: Depth, mark: Set<number>) {
  const cx = Math.floor(a.w / 2);
  const spire = 14;
  const top = spire + 2;
  // The tower's side: sandstone courses in shade.
  const body: Shape = (x, y) => (x >= 1 && x < a.w - 1 && y >= top - 1 && y < a.h - 3) || (x >= 0 && x < a.w && y >= a.h - 3 && y < a.h);
  sweep(out, d, body, (_sx, sy) => {
    const r = Math.floor(sy);
    if (r >= a.h - 1) return "0";
    if (r >= a.h - 3) return "9";
    if (r < top + 1) return "9";
    return (r - top) % 4 === 3 ? "9" : "8";
  }, mark);
  if (ruined) {
    // The snapped spire leaves the top of the walls open.
    return;
  }
  // The spire's right-hand face: from the finial down to the back corner.
  const ax = cx + 0.5;
  const ay = 2;
  const bx = a.w;
  const by = top;
  const tri = (x: number, y: number) => {
    // Inside the triangle apex, front-right corner, back-right corner.
    const cxr = bx + d.x;
    const cyr = by - d.y;
    const s1 = (bx - ax) * (y - ay) - (by - ay) * (x - ax);
    const s2 = (cxr - bx) * (y - by) - (cyr - by) * (x - bx);
    const s3 = (ax - cxr) * (y - cyr) - (ay - cyr) * (x - cxr);
    return (s1 >= 0 && s2 >= 0 && s3 >= 0) || (s1 <= 0 && s2 <= 0 && s3 <= 0);
  };
  for (let y = 0; y < out.h; y++) {
    for (let x = 0; x < out.w; x++) {
      const fx = x + 0.5;
      const fy = y - d.y + 0.5;
      if (!tri(fx, fy) || fy >= top) continue;
      out.set(x, y, (x + y) % 2 === 0 && fy > ay + 6 ? "1" : "2");
      mark.add(y * out.w + x);
    }
  }
}

/**
 * The building `front` (drawn by buildingArt.ts for `art`) stood up as a
 * solid: a grid `depthOf(art)` wider and taller, the front at its bottom left.
 */
export function withDepth(front: Grid, art: BuildingArt, ruined: boolean, rng: RngState): Grid {
  const d = depthOf(art);
  if (d.x === 0 && d.y === 0) return front;
  const out = new Grid(front.w + d.x, front.h + d.y);
  const mark = new Set<number>();
  if (art.style === "house") houseDepth(out, art, ruined, d, mark, rng);
  else if (art.style === "forge") forgeDepth(out, art, ruined, d, mark, rng);
  else if (art.style === "belfry") belfryDepth(out, art, ruined, d, mark);
  for (let y = 0; y < front.h; y++) {
    for (let x = 0; x < front.w; x++) {
      const k = front.get(x, y);
      if (k === null) continue;
      out.set(x, y + d.y, k);
      mark.delete((y + d.y) * out.w + x);
    }
  }
  outline(out, mark);
  out.glows = front.glows.map((r) => ({ ...r, y: r.y + d.y }));
  return out;
}
