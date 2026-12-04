// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The townsfolk's large portraits, BIG_PORTRAIT_W x BIG_PORTRAIT_H, for the
 * trade introductions (menu/guide.ts). Same people and parts as the small
 * portraits (art/portraits.ts, LOOKS), with room for the town's detail:
 * shadows cast by hair, hats and the chin, rounded forms, eyes with a
 * catchlight, a nose, folds and buttons.
 *
 * Parts are painted in layers from back to front. Shading is the house way,
 * light from the top left (docs/art-style.md): a material's edges facing down
 * or right take its shadow tone, edges facing up or left its highlight, and a
 * part in front casts a band of shadow down and to the right onto the parts
 * behind it.
 *
 * Three frames per face: `bigportrait_<id>`, `_blink` and `_talk`.
 */
import type { Gfx } from "../engine/gfx";
import { DARK, type PaletteKey } from "../engine/palette";
import { defineSpriteFromGrid } from "../engine/sprites";
import { CLOTH, HAIR, LOOKS, type Look, type Ramp } from "./portraits";

export const BIG_PORTRAIT_W = 40;
export const BIG_PORTRAIT_H = 44;

const W = BIG_PORTRAIT_W;
const H = BIG_PORTRAIT_H;
/** Left eye's left column (the right eye mirrors it) and top row. */
const EYE_L = 15;
const EYE_R = 23;
const EYE_Y = 21;
const MOUTH_Y = 28;

type Frame = "open" | "blink" | "talk";

function inEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): boolean {
  const dx = (x + 0.5 - cx) / rx;
  const dy = (y + 0.5 - cy) / ry;
  return dx * dx + dy * dy <= 1;
}

/** Materials painted in layers onto the W x H grid; later layers are in front. */
class Canvas {
  readonly mat: (Ramp | null)[] = new Array<Ramp | null>(W * H).fill(null);
  readonly layer: number[] = new Array<number>(W * H).fill(0);
  readonly detail: (PaletteKey | null)[] = new Array<PaletteKey | null>(W * H).fill(null);
  /** The layer being painted; parts bump it with `front()`. */
  private at = 0;

  front(): void {
    this.at++;
  }
  set(x: number, y: number, r: Ramp | null): void {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    this.mat[y * W + x] = r;
    this.layer[y * W + x] = this.at;
  }
  get(x: number, y: number): Ramp | null {
    return x >= 0 && y >= 0 && x < W && y < H ? this.mat[y * W + x]! : null;
  }
  layerAt(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < W && y < H ? this.layer[y * W + x]! : -1;
  }
  rect(x0: number, y0: number, x1: number, y1: number, r: Ramp | null): void {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, r);
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, r: Ramp | null, keep: (x: number, y: number) => boolean = () => true): void {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inEllipse(x, y, cx, cy, rx, ry) && keep(x, y)) this.set(x, y, r);
  }
  /** A fixed colour on top of the material, if the pixel shows `on` (any material if omitted). */
  dot(x: number, y: number, k: PaletteKey, on?: Ramp): void {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    if (on && this.mat[y * W + x] !== on) return;
    this.detail[y * W + x] = k;
  }
  /** A dot and its mirror image across the face's middle. */
  pair(x: number, y: number, k: PaletteKey, on?: Ramp): void {
    this.dot(x, y, k, on);
    this.dot(W - 1 - x, y, k, on);
  }
}

/** Hair that falls behind the head and shoulders. */
function backHair(c: Canvas, l: Look): void {
  const h = l.hair;
  if (l.style === "long") {
    c.ellipse(20, 19, 12, 12, h);
    c.rect(8, 20, 31, 38, h);
    // Ends that curl in at the shoulders.
    c.rect(9, 39, 13, 39, h);
    c.rect(26, 39, 30, 39, h);
  } else if (l.style === "pony") {
    c.ellipse(31.5, 15, 3.5, 4, h);
    c.rect(30, 17, 33, 27, h);
    c.rect(31, 28, 33, 31, h);
    c.rect(32, 32, 33, 33, h);
  } else if (l.style === "bun") {
    c.ellipse(20, 8, 5, 4, h);
  } else if (l.style === "curly") {
    // A cloud of curls with a bumpy outline.
    c.ellipse(20, 17, 13, 12, h, (x, y) => y <= 27 && !(!inEllipse(x, y, 20, 17, 12, 11) && (x * 3 + y * 2) % 5 < 2));
  }
}

function body(c: Canvas, l: Look): void {
  const cl = l.clothes;
  c.ellipse(20, 47, 18, 11.5, cl, (_x, y) => y >= 36);
  // The neckline.
  c.rect(18, 36, 21, 37, neckRamp(l));
  c.rect(19, 38, 20, 38, neckRamp(l));
  if (l.apron) {
    const a = l.apron;
    c.rect(13, 39, 26, H - 1, a);
    c.rect(13, 37, 14, 38, a);
    c.rect(25, 37, 26, 38, a);
  }
  if (l.scarf) {
    const s = l.scarf;
    c.rect(14, 33, 25, 35, s);
    c.rect(13, 34, 26, 35, s);
    c.rect(17, 36, 22, 36, s);
    c.rect(18, 37, 21, 37, s);
    c.rect(19, 38, 20, 38, s);
  }
}

/** Folds, seams and buttons, once the body is shaded. */
function bodyDetail(c: Canvas, l: Look): void {
  const cl = l.clothes;
  const fold = cl[2];
  // Where the arms meet the chest.
  for (let y = 39; y < H; y++) c.pair(9 + (y > 41 ? 0 : 1), y, fold, cl);
  if (!l.apron && !l.scarf) {
    for (const y of [40, 43]) c.dot(20, y, DARK[cl[2]], cl);
  }
  if (l.apron) {
    const a = l.apron;
    for (let x = 17; x <= 22; x++) c.dot(x, 41, a[2], a);
    c.dot(17, 42, a[2], a);
    c.dot(22, 42, a[2], a);
  }
  if (l.scarf) {
    c.dot(19, 35, l.scarf[2], l.scarf);
    c.dot(20, 36, l.scarf[2], l.scarf);
  }
}

/** The neck: the face's tones, so it differs only by the chin's shadow. */
const necks = new Map<Ramp, Ramp>();
function neckRamp(l: Look): Ramp {
  let r = necks.get(l.skin);
  if (!r) necks.set(l.skin, (r = [l.skin[1], l.skin[1], l.skin[2]]));
  return r;
}

function neck(c: Canvas, l: Look): void {
  c.rect(16, 28, 23, 37, neckRamp(l));
}

function face(c: Canvas, l: Look): void {
  const s = l.skin;
  // Ears first so the head's outline runs in front of them.
  c.ellipse(10.5, 22.5, 2, 3, s);
  c.ellipse(29.5, 22.5, 2, 3, s);
  c.ellipse(20, 20.5, 9.5, 10, s);
  c.ellipse(20, 24, 8, 8.5, s);
}

function frontHair(c: Canvas, l: Look): void {
  const h = l.hair;
  const top = (cy: number, below: number) => c.ellipse(20, cy, 10.5, 9, h, (_x, y) => y <= below);
  switch (l.style) {
    case "bald":
      c.rect(9, 16, 11, 21, h);
      c.rect(28, 16, 30, 21, h);
      c.rect(10, 15, 11, 15, h);
      c.rect(28, 15, 29, 15, h);
      return;
    case "short":
    case "pony":
    case "bun":
      top(19, 15);
      c.rect(10, 15, 11, 20, h);
      c.rect(28, 15, 29, 20, h);
      // A parting: the fringe sweeps down on one side.
      c.rect(12, 16, 18, 16, h);
      c.rect(12, 17, 15, 17, h);
      return;
    case "bob":
      top(19, 16);
      c.rect(9, 15, 12, 28, h);
      c.rect(27, 15, 30, 28, h);
      c.rect(10, 29, 12, 29, h);
      c.rect(27, 29, 29, 29, h);
      c.rect(13, 17, 26, 17, h);
      return;
    case "long":
      top(19, 15);
      c.rect(9, 15, 11, 27, h);
      c.rect(28, 15, 30, 27, h);
      c.rect(12, 16, 14, 16, h);
      c.rect(25, 16, 27, 16, h);
      return;
    case "curly":
      c.ellipse(20, 15.5, 11.5, 7.5, h, (x, y) => (y <= 15 || (y <= 21 && (x <= 11 || x >= 28))) && !(!inEllipse(x, y, 20, 15.5, 10.5, 6.5) && (x * 3 + y * 2) % 5 < 2));
      return;
  }
}

/** Strands, curls and partings drawn over the shaded hair. */
function hairDetail(c: Canvas, l: Look): void {
  const h = l.hair;
  switch (l.style) {
    case "short":
    case "pony":
    case "bun":
      for (const [x, y] of [[15, 12], [16, 13], [22, 11], [23, 12], [24, 13]] as const) c.dot(x, y, h[2], h);
      for (const [x, y] of [[13, 13], [14, 12], [15, 11]] as const) c.dot(x, y, h[0], h);
      if (l.style === "bun") for (const [x, y] of [[19, 7], [20, 8], [21, 7]] as const) c.dot(x, y, h[2], h);
      return;
    case "long":
    case "bob":
      // A centre parting and long strands.
      c.dot(20, 11, h[2], h);
      c.dot(20, 12, h[2], h);
      for (const [x, y] of [[16, 12], [15, 13], [13, 14], [24, 12], [25, 13], [27, 14]] as const) c.dot(x, y, h[0], h);
      for (let y = 19; y <= 36; y += 3) c.pair(10, y, h[2], h);
      return;
    case "curly":
      for (let y = 6; y < 28; y += 3) {
        for (let x = 8 + ((y / 3) % 2) * 2; x < 32; x += 4) {
          c.dot(x, y, h[2], h);
          c.dot(x - 1, y - 1, h[0], h);
        }
      }
      return;
    case "bald":
      // The shine on a bald head.
      c.dot(15, 12, l.skin[0] === "f" ? "6" : l.skin[0], l.skin);
      c.dot(14, 13, l.skin[0] === "f" ? "6" : l.skin[0], l.skin);
      return;
  }
}

function beard(c: Canvas, l: Look): void {
  const h = l.hair;
  if (l.beard === "full") {
    c.ellipse(20, 23, 10, 10.5, h, (x, y) => y >= 27 || ((x <= 12 || x >= 27) && y >= 20));
    c.rect(16, 26, 23, 26, h);
    c.rect(15, 27, 24, 27, h);
  } else if (l.beard === "moustache") {
    c.rect(16, 26, 23, 26, h);
    c.rect(15, 27, 17, 27, h);
    c.rect(22, 27, 24, 27, h);
    c.set(15, 28, h);
    c.set(24, 28, h);
  }
}

function hat(c: Canvas, l: Look): void {
  const h = l.hat;
  if (!h) return;
  const r = h.ramp;
  const band = h.band ?? ([DARK[r[1]], DARK[r[2]], DARK[DARK[r[2]]]] as const);
  switch (h.style) {
    case "cap":
      c.ellipse(20, 15.5, 11, 7, r, (_x, y) => y <= 14);
      c.rect(9, 15, 30, 15, band);
      c.rect(8, 16, 26, 16, band);
      return;
    case "captain":
      c.ellipse(20, 11, 12.5, 5, r, (_x, y) => y <= 12);
      c.rect(9, 12, 30, 13, r);
      c.rect(9, 14, 30, 14, band);
      c.rect(11, 15, 28, 16, CLOTH.leather);
      return;
    case "souwester":
      c.ellipse(20, 14, 10.5, 7, r, (_x, y) => y <= 14);
      c.rect(7, 15, 32, 15, r);
      c.rect(5, 16, 34, 17, r);
      c.rect(31, 18, 34, 21, r);
      c.rect(32, 22, 34, 23, r);
      return;
    case "kerchief":
      c.ellipse(20, 17, 11.5, 8.5, r, (_x, y) => y <= 16);
      c.rect(30, 16, 32, 18, r);
      c.rect(32, 19, 33, 21, r);
      return;
    case "chef":
      c.ellipse(20, 7.5, 9.5, 5.5, r);
      c.rect(12, 7, 27, 14, r);
      c.rect(11, 15, 28, 16, r);
      return;
    case "straw":
      c.ellipse(20, 10, 8, 5, r, (_x, y) => y <= 12);
      c.rect(12, 10, 27, 12, r);
      c.rect(12, 13, 27, 14, band);
      c.rect(5, 15, 34, 15, r);
      c.rect(3, 16, 36, 17, r);
      return;
    case "beanie":
      c.ellipse(20, 15, 11, 9, r, (_x, y) => y <= 15);
      c.rect(9, 15, 30, 17, band);
      c.ellipse(20, 5.5, 3, 2.5, CLOTH.linen);
      return;
  }
}

/** Weave, pleats and badges drawn over the shaded hat. */
function hatDetail(c: Canvas, l: Look): void {
  const h = l.hat;
  if (!h) return;
  const r = h.ramp;
  switch (h.style) {
    case "captain":
      c.dot(19, 12, "g");
      c.dot(20, 12, "g");
      c.dot(19, 13, "h");
      c.dot(20, 13, "h");
      return;
    case "chef":
      for (const x of [15, 19, 23]) for (let y = 9; y <= 14; y++) c.dot(x, y, r[2], r);
      return;
    case "straw":
      for (let x = 6; x <= 34; x += 3) c.dot(x, 16, r[2], r);
      for (let x = 14; x <= 26; x += 3) c.dot(x, 9, r[2], r);
      return;
    case "beanie": {
      const band = c.get(9, 16)!;
      for (let x = 11; x <= 29; x += 2) c.dot(x, 16, band[2], band);
      return;
    }
    case "souwester":
      c.dot(14, 11, r[0], r);
      c.dot(13, 12, r[0], r);
      return;
    case "kerchief":
      for (const [x, y] of [[15, 11], [24, 11], [19, 13], [13, 14], [26, 14]] as const) c.dot(x, y, r[0], r);
      return;
    case "cap":
      c.dot(20, 9, r[2], r);
      return;
  }
}

/** The fixed-colour details of the face, in the given frame. */
function features(c: Canvas, l: Look, frame: Frame): void {
  const s = l.skin;
  const shade = s[2];
  const brow = l.hair === HAIR.white || l.hair === HAIR.grey ? l.hair[2] : l.hair[1];
  for (const ex of [EYE_L, EYE_R]) {
    const outer = ex === EYE_L ? ex - 1 : ex + 2;
    if (frame === "blink") {
      c.dot(ex, EYE_Y + 2, "0");
      c.dot(ex + 1, EYE_Y + 2, "0");
      c.dot(outer, EYE_Y + 1, "0");
    } else {
      for (let y = EYE_Y; y <= EYE_Y + 2; y++) {
        c.dot(ex, y, "0");
        c.dot(ex + 1, y, "0");
      }
      // A catchlight towards the light, and a lash at the outer corner.
      c.dot(ex, EYE_Y, "6");
      c.dot(outer, EYE_Y, "0");
    }
    // Brows, where the skin shows.
    const b0 = ex === EYE_L ? ex - 1 : ex;
    for (let x = b0; x < b0 + 3; x++) c.dot(x, EYE_Y - 3, brow, s);
    c.dot(ex === EYE_L ? b0 : b0 + 2, EYE_Y - 2, brow, s);
    if (l.lines) {
      c.dot(outer + (ex === EYE_L ? -1 : 1), EYE_Y + 2, shade, s);
      c.dot(outer, EYE_Y + 3, shade, s);
    }
  }
  // The nose, lit from the left.
  c.dot(19, 23, s[0], s);
  c.dot(19, 24, s[0], s);
  c.dot(20, 23, shade, s);
  c.dot(20, 24, shade, s);
  c.dot(21, 25, shade, s);
  c.dot(19, 26, shade, s);
  c.dot(20, 26, shade, s);
  if (l.blush) {
    for (const x of [14, 15]) c.pair(x, 26, "k", s);
  }
  if (l.freckles) {
    for (const [x, y] of [[13, 25], [15, 24], [16, 26], [14, 27]] as const) c.pair(x, y, shade, s);
  }
  if (l.lines) {
    c.pair(17, 27, shade, s);
    c.pair(16, 28, shade, s);
  }
  const lip = DARK[shade];
  if (frame === "talk") {
    for (let x = 18; x <= 21; x++) c.dot(x, MOUTH_Y + 1, "a");
    c.dot(18, MOUTH_Y + 2, "a");
    c.dot(19, MOUTH_Y + 2, "j");
    c.dot(20, MOUTH_Y + 2, "j");
    c.dot(21, MOUTH_Y + 2, "a");
    c.dot(19, MOUTH_Y + 3, lip);
    c.dot(20, MOUTH_Y + 3, lip);
  } else {
    c.dot(17, MOUTH_Y, lip);
    for (let x = 18; x <= 21; x++) c.dot(x, MOUTH_Y + 1, lip);
    c.dot(22, MOUTH_Y, lip);
    // The lower lip catches the light.
    c.dot(19, MOUTH_Y + 2, s[0], s);
  }
  if (l.glasses) {
    const g = l.glasses;
    for (const ex of [EYE_L, EYE_R]) {
      const x0 = ex - 2;
      const x1 = ex + 3;
      for (let x = x0; x <= x1; x++) {
        c.dot(x, EYE_Y - 1, g);
        c.dot(x, EYE_Y + 3, g);
      }
      for (let y = EYE_Y; y <= EYE_Y + 2; y++) {
        c.dot(x0, y, g);
        c.dot(x1, y, g);
      }
      // A glint on the lens.
      c.dot(ex + 2, EYE_Y, "6");
    }
    c.dot(19, EYE_Y, g);
    c.dot(20, EYE_Y, g);
    c.dot(11, EYE_Y, g);
    c.dot(12, EYE_Y, g);
    c.dot(27, EYE_Y, g);
    c.dot(28, EYE_Y, g);
  }
}

/** Paint the parts back to front, each its own layer. */
function paint(l: Look): Canvas {
  const c = new Canvas();
  for (const part of [backHair, neck, body, face, frontHair, beard, hat]) {
    c.front();
    part(c, l);
  }
  return c;
}

/** The palette keys of a large portrait, row by row; null is transparent. */
export function bigPortraitPixels(l: Look, frame: Frame = "open"): (PaletteKey | null)[] {
  const c = paint(l);
  const px: (PaletteKey | null)[] = new Array<PaletteKey | null>(W * H).fill(null);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const r = c.mat[i];
      if (!r) continue;
      const same = (dx: number, dy: number) => c.get(x + dx, Math.min(H - 1, y + dy)) === r;
      const lay = c.layer[i]!;
      // Something in front, up or to the left, casts its shadow here.
      const cast = ([[-1, -1], [0, -1], [-1, 0], [0, -2], [-1, -2]] as const).some(([dx, dy]) => {
        const o = c.get(x + dx, y + dy);
        return o !== null && o !== r && c.layerAt(x + dx, y + dy) > lay;
      });
      if (!same(1, 0) || !same(0, 1) || cast) px[i] = r[2];
      else if (!same(-1, 0) || !same(0, -1)) px[i] = r[0];
      else px[i] = r[1];
    }
  }
  // Details that sit on the shaded materials.
  bodyDetail(c, l);
  hairDetail(c, l);
  hatDetail(c, l);
  features(c, l, frame);
  for (let i = 0; i < W * H; i++) if (c.detail[i] && c.mat[i]) px[i] = c.detail[i]!;
  // Ink around everything; the bottom edge is the frame's.
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && c.mat[y * W + x] !== null;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (filled(x, y)) continue;
      if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) px[y * W + x] = "0";
    }
  }
  return px;
}

export function bigPortraitSprite(id: string, frame: Frame = "open"): string {
  return frame === "open" ? `bigportrait_${id}` : `bigportrait_${id}_${frame}`;
}

/**
 * A large portrait in its frame: the sky and the sea behind, and the keeper's
 * shadow cast on them. `x`, `y` is the portrait's top left.
 */
export function drawBigPortrait(g: Gfx, id: string, x: number, y: number, frame: Frame = "open"): void {
  g.panel(x - 1, y - 1, W + 2, H + 2, "5", "a", null);
  // Clouds in the sky; the sea below catches glints.
  for (const [cx, cy] of [[3, 8], [30, 12]] as const) {
    g.rect(x + cx, y + cy, 7, 2, "6");
    g.rect(x + cx + 2, y + cy - 1, 3, 1, "6");
  }
  g.rect(x, y + 26, W, H - 26, "4");
  g.rect(x, y + 26, W, 1, "3");
  for (const [dx, dy] of [[3, 29], [31, 28], [6, 34], [34, 32]] as const) g.rect(x + dx, y + dy, 3, 1, "5");
  // The keeper's shadow falls back and to the right, inside the frame.
  g.sprite(bigPortraitSprite(id, frame), x + 2, y + 1, { variant: "shadow", alpha: 0.25, clipY: y + H });
  g.sprite(bigPortraitSprite(id, frame), x, y);
}

for (const [id, look] of Object.entries(LOOKS)) {
  for (const frame of ["open", "blink", "talk"] as const) {
    defineSpriteFromGrid(bigPortraitSprite(id, frame), W, H, bigPortraitPixels(look, frame));
  }
}
