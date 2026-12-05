// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Portraits of the townsfolk (core/characters.ts): head and shoulders,
 * PORTRAIT_W x PORTRAIT_H, built from parts (hair, hat, beard, glasses,
 * clothes) so every face shares one style.
 *
 * Each part paints a material onto a grid, back to front, each its own layer.
 * The grid is then shaded the house way, light from the top left
 * (docs/art-style.md): a material's edges facing down or right take its
 * shadow tone, edges facing up or left its highlight, and a part in front
 * (hair, a hat, the chin) casts its shadow down and right onto the parts
 * behind it.
 * Small details (eyes, brows, mouth) go on top in fixed colours, and an ink
 * outline goes around the lot.
 *
 * Three frames per face: `portrait_<id>`, `_blink` and `_talk` (mouth open).
 */
import type { Gfx } from "../engine/gfx";
import { DARK, type PaletteKey } from "../engine/palette";
import { defineSpriteFromGrid } from "../engine/sprites";

export const PORTRAIT_W = 24;
export const PORTRAIT_H = 26;

/** Highlight, base and shadow of a material. */
export type Ramp = readonly [PaletteKey, PaletteKey, PaletteKey];

export const SKIN = {
  fair: ["f", "e", "d"],
  tan: ["e", "d", "c"],
  brown: ["d", "c", "b"],
  deep: ["c", "b", "a"],
} as const satisfies Record<string, Ramp>;

export const HAIR = {
  black: ["9", "2", "1"],
  brown: ["c", "b", "a"],
  chestnut: ["h", "c", "b"],
  ginger: ["g", "h", "i"],
  blond: ["f", "g", "h"],
  grey: ["v", "u", "t"],
  white: ["6", "7", "8"],
} as const satisfies Record<string, Ramp>;

export const CLOTH = {
  sea: ["4", "3", "2"],
  leaf: ["p", "o", "n"],
  plum: ["l", "m", "1"],
  brick: ["h", "i", "j"],
  rose: ["f", "k", "i"],
  linen: ["6", "s", "r"],
  wood: ["d", "c", "b"],
  iron: ["v", "u", "t"],
  slate: ["3", "2", "1"],
  oilskin: ["q", "g", "h"],
  straw: ["f", "e", "d"],
  leather: ["c", "b", "a"],
} as const satisfies Record<string, Ramp>;

export type HairStyle = "short" | "bob" | "long" | "bun" | "curly" | "bald" | "pony";
export type HatStyle = "cap" | "captain" | "souwester" | "kerchief" | "chef" | "straw" | "beanie";

export interface Look {
  skin: Ramp;
  hair: Ramp;
  style: HairStyle;
  clothes: Ramp;
  hat?: { style: HatStyle; ramp: Ramp; band?: Ramp };
  /** A bib apron over the clothes, or a neckerchief. */
  apron?: Ramp;
  scarf?: Ramp;
  beard?: "full" | "moustache";
  glasses?: PaletteKey;
  blush?: boolean;
  freckles?: boolean;
  /** Laughter lines for the older folk. */
  lines?: boolean;
}

export const LOOKS: Record<string, Look> = {
  marrow: { skin: SKIN.brown, hair: HAIR.white, style: "bun", clothes: CLOTH.sea, scarf: CLOTH.brick, glasses: "g", lines: true },
  hobb: { skin: SKIN.fair, hair: HAIR.grey, style: "bald", clothes: CLOTH.wood, apron: CLOTH.leather, beard: "full", lines: true },
  lowen: { skin: SKIN.tan, hair: HAIR.brown, style: "short", clothes: CLOTH.slate, hat: { style: "souwester", ramp: CLOTH.oilskin }, beard: "moustache" },
  posy: { skin: SKIN.fair, hair: HAIR.ginger, style: "pony", clothes: CLOTH.leaf, hat: { style: "straw", ramp: CLOTH.straw, band: CLOTH.rose }, freckles: true },
  quenby: { skin: SKIN.deep, hair: HAIR.black, style: "curly", clothes: CLOTH.plum, glasses: "u" },
  dot: { skin: SKIN.tan, hair: HAIR.chestnut, style: "bob", clothes: CLOTH.rose, apron: CLOTH.linen, blush: true },
  tilly: { skin: SKIN.brown, hair: HAIR.black, style: "short", clothes: CLOTH.linen, hat: { style: "chef", ramp: CLOTH.linen }, blush: true },
  merryn: { skin: SKIN.fair, hair: HAIR.blond, style: "long", clothes: CLOTH.sea, hat: { style: "kerchief", ramp: CLOTH.brick } },
  fenn: { skin: SKIN.fair, hair: HAIR.white, style: "bun", clothes: CLOTH.plum, scarf: CLOTH.rose, glasses: "t", blush: true, lines: true },
  petra: { skin: SKIN.deep, hair: HAIR.black, style: "long", clothes: CLOTH.leaf, hat: { style: "kerchief", ramp: CLOTH.oilskin }, apron: CLOTH.wood },
  barnaby: { skin: SKIN.tan, hair: HAIR.brown, style: "short", clothes: CLOTH.brick, apron: CLOTH.linen, beard: "full", blush: true },
  oswin: { skin: SKIN.fair, hair: HAIR.grey, style: "short", clothes: CLOTH.slate, hat: { style: "captain", ramp: CLOTH.slate, band: CLOTH.oilskin }, beard: "full", lines: true },
  greta: { skin: SKIN.brown, hair: HAIR.chestnut, style: "pony", clothes: CLOTH.iron, apron: CLOTH.leather, scarf: CLOTH.brick },
  linnet: { skin: SKIN.tan, hair: HAIR.brown, style: "curly", clothes: CLOTH.leaf, hat: { style: "beanie", ramp: CLOTH.brick } },
  wenna: { skin: SKIN.brown, hair: HAIR.ginger, style: "short", clothes: CLOTH.oilskin, hat: { style: "cap", ramp: CLOTH.sea }, freckles: true },
  jory: { skin: SKIN.tan, hair: HAIR.chestnut, style: "short", clothes: CLOTH.brick, apron: CLOTH.leather, hat: { style: "cap", ramp: CLOTH.wood }, beard: "moustache", blush: true },
  ansel: { skin: SKIN.deep, hair: HAIR.black, style: "curly", clothes: CLOTH.sea, apron: CLOTH.leather, hat: { style: "beanie", ramp: CLOTH.wood }, beard: "full" },
};

const W = PORTRAIT_W;
const H = PORTRAIT_H;
/** Eyes, in the face's frame. */
const EYE_L = 9;
const EYE_R = 14;
const EYE_Y = 13;
const MOUTH_Y = 18;

function inEllipse(x: number, y: number, cx: number, cy: number, rx: number, ry: number): boolean {
  const dx = (x + 0.5 - cx) / rx;
  const dy = (y + 0.5 - cy) / ry;
  return dx * dx + dy * dy <= 1;
}

/** Paints materials onto a W x H grid; a material is its ramp. */
class Canvas {
  readonly mat: (Ramp | null)[] = new Array<Ramp | null>(W * H).fill(null);
  readonly layer: number[] = new Array<number>(W * H).fill(0);
  readonly detail: (PaletteKey | null)[] = new Array<PaletteKey | null>(W * H).fill(null);
  /** The layer being painted; each part bumps it with `front()`. */
  private at = 0;

  front(): void {
    this.at++;
  }
  set(x: number, y: number, r: Ramp | null): void {
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    this.mat[y * W + x] = r;
    this.layer[y * W + x] = this.at;
  }
  layerAt(x: number, y: number): number {
    return x >= 0 && y >= 0 && x < W && y < H ? this.layer[y * W + x]! : -1;
  }
  get(x: number, y: number): Ramp | null {
    return x >= 0 && y >= 0 && x < W && y < H ? this.mat[y * W + x]! : null;
  }
  rect(x0: number, y0: number, x1: number, y1: number, r: Ramp | null): void {
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) this.set(x, y, r);
  }
  ellipse(cx: number, cy: number, rx: number, ry: number, r: Ramp | null, keep: (x: number, y: number) => boolean = () => true): void {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) if (inEllipse(x, y, cx, cy, rx, ry) && keep(x, y)) this.set(x, y, r);
  }
  dot(x: number, y: number, k: PaletteKey): void {
    this.detail[y * W + x] = k;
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
  c.rect(10, 18, 13, 21, neckRamp(l));
}

function face(c: Canvas, l: Look): void {
  c.ellipse(12, 13.5, 6, 7, l.skin);
  c.rect(5, 12, 5, 14, l.skin);
  c.rect(18, 12, 18, 14, l.skin);
}

function body(c: Canvas, l: Look): void {
  c.rect(6, 21, 17, 21, l.clothes);
  c.rect(3, 22, 20, H - 1, l.clothes);
  c.rect(2, 23, 21, H - 1, l.clothes);
  // An open collar.
  c.rect(11, 21, 12, 22, neckRamp(l));
  if (l.apron) {
    c.rect(8, 23, 15, H - 1, l.apron);
    c.set(8, 22, l.apron);
    c.set(15, 22, l.apron);
  }
  if (l.scarf) {
    c.rect(8, 21, 15, 21, l.scarf);
    c.rect(9, 22, 14, 22, l.scarf);
    c.rect(11, 23, 12, 23, l.scarf);
  }
}

/** Hair that falls behind the head and shoulders. */
function backHair(c: Canvas, l: Look): void {
  if (l.style === "long") {
    c.ellipse(12, 12, 7.5, 8, l.hair);
    c.rect(4, 12, 19, 22, l.hair);
  } else if (l.style === "pony") {
    c.rect(18, 9, 20, 15, l.hair);
    c.rect(19, 16, 20, 18, l.hair);
  } else if (l.style === "bun") {
    c.ellipse(12, 4, 2.5, 2, l.hair);
  } else if (l.style === "curly") {
    c.ellipse(12, 11, 8, 7.5, l.hair, (x, y) => y <= 15 && !((x + y) % 2 === 0 && !inEllipse(x, y, 12, 11, 7, 6.5)));
  }
}

/** The hair over the forehead and at the temples. */
function frontHair(c: Canvas, l: Look): void {
  const top = (cy: number, below: number) => c.ellipse(12, cy, 6.5, 5.5, l.hair, (_x, y) => y <= below);
  switch (l.style) {
    case "bald":
      c.rect(5, 10, 6, 12, l.hair);
      c.rect(17, 10, 18, 12, l.hair);
      return;
    case "short":
    case "pony":
    case "bun":
      top(11, 9);
      c.rect(6, 10, 6, 11, l.hair);
      c.rect(17, 10, 17, 11, l.hair);
      // A parting: the fringe sweeps down on one side.
      c.rect(7, 10, 9, 10, l.hair);
      return;
    case "bob":
      top(11, 10);
      c.rect(5, 10, 6, 17, l.hair);
      c.rect(17, 10, 18, 17, l.hair);
      return;
    case "long":
      top(11, 10);
      c.rect(5, 10, 6, 16, l.hair);
      c.rect(17, 10, 18, 16, l.hair);
      return;
    case "curly":
      c.ellipse(12, 10.5, 7, 5.5, l.hair, (x, y) => y <= 10 || (y <= 12 && (x <= 6 || x >= 17)));
      return;
  }
}

function beard(c: Canvas, l: Look): void {
  if (l.beard === "full") {
    c.ellipse(12, 15, 6.5, 6.5, l.hair, (x, y) => y >= 16 || ((x <= 6 || x >= 17) && y >= 13));
    c.rect(9, 17, 14, 17, l.hair);
  } else if (l.beard === "moustache") {
    c.rect(9, 17, 14, 17, l.hair);
    c.set(9, 18, l.hair);
    c.set(14, 18, l.hair);
  }
}

function hat(c: Canvas, l: Look): void {
  const h = l.hat;
  if (!h) return;
  const band = h.band ?? ([DARK[h.ramp[1]], DARK[h.ramp[2]], DARK[DARK[h.ramp[2]]]] as const);
  switch (h.style) {
    case "cap":
      c.ellipse(12, 8.5, 7, 4, h.ramp, (_x, y) => y <= 8);
      c.rect(5, 9, 19, 9, band);
      return;
    case "captain":
      c.ellipse(12, 6.5, 7.5, 3.5, h.ramp, (_x, y) => y <= 7);
      c.rect(6, 7, 17, 7, h.ramp);
      c.rect(6, 8, 17, 8, band);
      c.rect(7, 9, 16, 9, CLOTH.leather);
      return;
    case "souwester":
      c.ellipse(12, 8, 6.5, 4.5, h.ramp, (_x, y) => y <= 8);
      c.rect(4, 9, 19, 9, h.ramp);
      c.rect(3, 10, 20, 10, h.ramp);
      c.rect(19, 11, 20, 12, h.ramp);
      return;
    case "kerchief":
      c.ellipse(12, 10.5, 7, 5.5, h.ramp, (_x, y) => y <= 10);
      c.rect(18, 10, 19, 11, h.ramp);
      c.set(20, 12, h.ramp);
      return;
    case "chef":
      c.ellipse(12, 4, 6.5, 3.5, h.ramp);
      c.rect(7, 4, 16, 8, h.ramp);
      c.rect(6, 9, 17, 9, h.ramp);
      return;
    case "straw":
      c.ellipse(12, 6, 5, 3, h.ramp, (_x, y) => y <= 7);
      c.rect(7, 6, 16, 7, h.ramp);
      c.rect(7, 8, 16, 8, band);
      c.rect(3, 9, 20, 9, h.ramp);
      c.rect(2, 10, 21, 10, h.ramp);
      return;
    case "beanie":
      c.ellipse(12, 9, 6.5, 5, h.ramp, (_x, y) => y <= 9);
      c.rect(6, 9, 17, 10, band);
      c.ellipse(12, 3, 1.5, 1.5, CLOTH.linen);
      return;
  }
}

/** The fixed-colour details of the face, in the given frame. */
function features(c: Canvas, l: Look, frame: "open" | "blink" | "talk"): void {
  const shade = l.skin[2];
  const brow = l.hair === HAIR.white || l.hair === HAIR.grey ? l.hair[2] : l.hair[1];
  for (const x of [EYE_L, EYE_R]) {
    if (frame === "blink") {
      c.dot(x, EYE_Y + 1, "0");
      c.dot(x + (x === EYE_L ? -1 : 1), EYE_Y + 1, shade);
    } else {
      c.dot(x, EYE_Y, "0");
      c.dot(x, EYE_Y + 1, "0");
    }
    const inner = x === EYE_L ? x + 1 : x - 1;
    const outer = x === EYE_L ? x - 1 : x + 1;
    if (c.get(inner, EYE_Y - 2) === l.skin) c.dot(inner, EYE_Y - 2, brow);
    if (c.get(x, EYE_Y - 2) === l.skin) c.dot(x, EYE_Y - 2, brow);
    if (c.get(outer, EYE_Y - 2) === l.skin && l.lines) c.dot(outer, EYE_Y - 1, shade);
  }
  if (l.glasses) {
    for (const x of [EYE_L, EYE_R]) {
      for (const [dx, dy] of [[-1, -1], [0, -1], [1, -1], [-1, 2], [0, 2], [1, 2], [-1, 0], [-1, 1], [1, 0], [1, 1]] as const) {
        c.dot(x + dx, EYE_Y + dy, l.glasses);
      }
    }
    c.dot(11, EYE_Y, l.glasses);
    c.dot(12, EYE_Y, l.glasses);
  }
  c.dot(11, 16, shade);
  if (l.blush) {
    c.dot(EYE_L - 1, 16, "k");
    c.dot(EYE_R + 1, 16, "k");
  }
  if (l.freckles) for (const x of [8, 10, 13, 15]) c.dot(x, 15 + (x % 2), shade);
  if (l.lines) {
    c.dot(8, 18, shade);
    c.dot(15, 18, shade);
  }
  const lip = DARK[shade];
  if (frame === "talk") {
    c.dot(11, MOUTH_Y, "a");
    c.dot(12, MOUTH_Y, "a");
    c.dot(11, MOUTH_Y + 1, "j");
    c.dot(12, MOUTH_Y + 1, "j");
  } else {
    c.dot(10, MOUTH_Y, lip);
    c.dot(11, MOUTH_Y + 1, lip);
    c.dot(12, MOUTH_Y + 1, lip);
    c.dot(13, MOUTH_Y, lip);
  }
}

/** The palette keys of a portrait, row by row; null is transparent. */
export function portraitPixels(l: Look, frame: "open" | "blink" | "talk" = "open"): (PaletteKey | null)[] {
  const c = new Canvas();
  for (const part of [backHair, neck, body, face, frontHair, beard, hat]) {
    c.front();
    part(c, l);
  }
  features(c, l, frame);
  const px: (PaletteKey | null)[] = new Array<PaletteKey | null>(W * H).fill(null);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      const r = c.mat[i];
      if (!r) continue;
      const same = (dx: number, dy: number) => {
        const yy = Math.min(H - 1, y + dy);
        return c.get(x + dx, yy) === r;
      };
      // Something in front, up or to the left, casts its shadow here.
      const cast = ([[-1, -1], [0, -1], [-1, 0]] as const).some(([dx, dy]) => {
        const o = c.get(x + dx, y + dy);
        return o !== null && o !== r && c.layerAt(x + dx, y + dy) > c.layer[i]!;
      });
      px[i] = c.detail[i] ?? (!same(1, 0) || !same(0, 1) || cast ? r[2] : !same(-1, 0) || !same(0, -1) ? r[0] : r[1]);
    }
  }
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

export function portraitSprite(id: string, frame: "open" | "blink" | "talk" = "open"): string {
  return frame === "open" ? `portrait_${id}` : `portrait_${id}_${frame}`;
}

/**
 * A portrait in a little frame: the sky and the sea behind, and the
 * keeper's shadow cast on them. `x`, `y` is the portrait's top left.
 */
export function drawPortrait(g: Gfx, id: string, x: number, y: number, frame: "open" | "blink" | "talk" = "open"): void {
  g.panel(x - 1, y - 1, W + 2, H + 2, "5", "a", null);
  g.rect(x + 1, y + 4, 5, 1, "6");
  g.rect(x + 2, y + 3, 2, 1, "6");
  g.rect(x, y + 15, W, H - 15, "4");
  g.rect(x, y + 15, W, 1, "3");
  g.rect(x + 1, y + 18, 2, 1, "5");
  g.rect(x + 21, y + 17, 2, 1, "5");
  g.sprite(portraitSprite(id, frame), x + 1, y + 1, { variant: "shadow", alpha: 0.25, clipY: y + H });
  g.sprite(portraitSprite(id, frame), x, y);
}

for (const [id, look] of Object.entries(LOOKS)) {
  for (const frame of ["open", "blink", "talk"] as const) {
    defineSpriteFromGrid(portraitSprite(id, frame), W, H, portraitPixels(look, frame));
  }
}
