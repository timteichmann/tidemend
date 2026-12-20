// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tavern art. The 52 card faces and the card back are assembled here from a
 * blank card, the pixel font and the suit emblems, and registered as sprites
 * so the scene can squash, flip and flash them like any other sprite.
 * Style (see docs/art-style.md): ink ("0") outline, light from the top left,
 * three tones per material.
 */
import type { PaletteKey } from "../../engine/palette";
import { defineSprite, defineSpriteFromGrid, parseSprite, type SpriteDef } from "../../engine/sprites";
import { type Card } from "./logic";

/** Card size in pixels; rows of a table overlap so the top strip (rank and suit) shows. */
export const CW = 21;
export const CH = 30;

interface Suit {
  name: string;
  /** Colour of the rank numeral and the corner pip, the signs of the suit on a covered card. */
  ink: PaletteKey;
  /** The small sign in the top right corner, in the suit's colours. */
  pip: readonly string[];
  /** The emblem in the middle of the card, about 13 x 13. */
  emblem: readonly string[];
}

/** Two warm suits and two cool ones, so the colour alone already sorts them in pairs. */
export const SUITS: readonly Suit[] = [
  {
    name: "Shells",
    ink: "i",
    pip: [
      ".iii.",
      "ikiki",
      "iiiii",
      ".iii.",
      "ii.ii",
    ],
    emblem: [
      "....00000....",
      "..006kkkk00..",
      ".06i6ikikik0.",
      ".06ikikikik0.",
      "0i6ikikikiji0",
      "0ikikikikiji0",
      "0ikikikikiji0",
      ".0kikikikij0.",
      "..0ikikiki0..",
      "..00kikik00..",
      ".0kkk0i0jjj0.",
      ".00000000000.",
    ],
  },
  {
    name: "Anchors",
    ink: "1",
    pip: [
      "..1..",
      "11111",
      "..1..",
      "1.1.1",
      ".111.",
    ],
    emblem: [
      ".....000.....",
      "....0v.t0....",
      ".....0u0.....",
      "..000000000..",
      "..0vuuuuut0..",
      "..0000u0000..",
      ".....0u0.....",
      ".....0u0.....",
      "00...0u0...00",
      "0v0..0u0..0t0",
      "0vu0.0u0.0ut0",
      ".0vu00u00ut0.",
      "..0vuuuuut0..",
      "...0000000...",
    ],
  },
  {
    name: "Fish",
    ink: "3",
    pip: [
      ".....",
      ".33.3",
      "33333",
      ".33.3",
      ".....",
    ],
    emblem: [
      "...000000..00",
      "..055544400u0",
      ".0505444404u0",
      "055554444430.",
      "054444444330.",
      ".04444433330.",
      "..0333333030.",
      "...000000.00.",
    ],
  },
  {
    name: "Lanterns",
    ink: "h",
    pip: [
      ".hhh.",
      "hgggh",
      "hgfgh",
      "hgggh",
      ".hhh.",
    ],
    emblem: [
      ".....000.....",
      "....0t.t0....",
      "...0000000...",
      "..0vuuuuut0..",
      "..000000000..",
      "..0f6gggh0...",
      "..0fgg6gh0...",
      "..0fg666h0...",
      "..0ggg6hh0...",
      "..0ghhhhh0...",
      "..000000000..",
      "...0vuuut0...",
      "....00000....",
    ],
  },
];

export const RANK_LABELS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;

/**
 * Bold card numerals, nine pixels tall with two-pixel strokes. Only the rank
 * and suit matter in play, so they fill the top strip that stays visible on
 * covered cards: the numeral on the left, the suit's pip on the right.
 */
const NUMERALS: Record<string, readonly string[]> = {
  A: [".####.", "##..##", "##..##", "##..##", "######", "##..##", "##..##", "##..##", "##..##"],
  "2": [".####.", "##..##", "....##", "....##", "...##.", "..##..", ".##...", "##....", "######"],
  "3": [".####.", "##..##", "....##", "....##", "..###.", "....##", "....##", "##..##", ".####."],
  "4": ["##..##", "##..##", "##..##", "##..##", "######", "....##", "....##", "....##", "....##"],
  "5": ["######", "##....", "##....", "#####.", "....##", "....##", "....##", "##..##", ".####."],
  "6": [".####.", "##..##", "##....", "##....", "#####.", "##..##", "##..##", "##..##", ".####."],
  "7": ["######", "....##", "....##", "...##.", "...##.", "..##..", "..##..", "..##..", "..##.."],
  "8": [".####.", "##..##", "##..##", "##..##", ".####.", "##..##", "##..##", "##..##", ".####."],
  "9": [".####.", "##..##", "##..##", "##..##", ".#####", "....##", "....##", "##..##", ".####."],
  "1": [".##.", "###.", ".##.", ".##.", ".##.", ".##.", ".##.", ".##.", "####"],
  "0": [".####.", "##..##", "##..##", "##..##", "##..##", "##..##", "##..##", "##..##", ".####."],
  J: ["..####", "....##", "....##", "....##", "....##", "....##", "##..##", "##..##", ".####."],
  Q: [".####.", "##..##", "##..##", "##..##", "##..##", "##..##", "##.##.", ".####.", "....##"],
  K: ["##..##", "##..##", "##.##.", "####..", "###...", "####..", "##.##.", "##..##", "##..##"],
};
const NUMERAL_H = 9;
/** First row below the top strip, where the suit emblem goes. */
const BODY = 3 + NUMERAL_H + 1;

/** The blank card: "0" ink, "6" paper, "s" the shaded right and bottom edge. */
const BLANK = [
  "." + "0".repeat(CW - 2) + ".",
  ...Array.from({ length: CH - 3 }, () => "0" + "6".repeat(CW - 3) + "s0"),
  "0" + "s".repeat(CW - 2) + "0",
  "." + "0".repeat(CW - 2) + ".",
];

type Grid = (PaletteKey | null)[];

function stamp(grid: Grid, def: SpriteDef, x0: number, y0: number, only?: PaletteKey): void {
  for (let y = 0; y < def.h; y++) {
    for (let x = 0; x < def.w; x++) {
      const k = def.px[y * def.w + x];
      if (k) grid[(y0 + y) * CW + x0 + x] = only ?? k;
    }
  }
}

/** Stamps a rank in the bold numerals from column `x0` down from row `y0`. */
function stampRank(grid: Grid, label: string, x0: number, y0: number, c: PaletteKey): void {
  for (const ch of label) {
    const g = NUMERALS[ch]!;
    g.forEach((row, y) => [...row].forEach((p, x) => p === "#" && (grid[(y0 + y) * CW + x0 + x] = c)));
    x0 += g[0]!.length + 1;
  }
}

export const cardSprite = (c: Card): string => `tv_card_${c}`;

function buildCards(): void {
  const blank = parseSprite("tv_blank", BLANK);
  SUITS.forEach((suit, si) => {
    const emblem = defineSprite(`tv_emblem_${si}`, suit.emblem);
    const pip = defineSprite(`tv_pip_${si}`, suit.pip);
    for (let rank = 1; rank <= 13; rank++) {
      const grid: Grid = [...blank.px];
      const label = RANK_LABELS[rank - 1]!;
      // Rank and pip fill the top strip, the part a covering card leaves visible.
      stampRank(grid, label, 2, 2, suit.ink);
      stamp(grid, pip, CW - 2 - pip.w, 2 + Math.floor((NUMERAL_H - pip.h) / 2));
      if (rank > 10) {
        // Court cards sit in a lamplit frame, so they stand out from the numbers.
        for (let y = BODY - 1; y <= CH - 3; y++) {
          for (let x = 2; x <= CW - 4; x++) grid[y * CW + x] = y === BODY - 1 || y === CH - 3 || x === 2 || x === CW - 4 ? "g" : "f";
        }
      }
      stamp(grid, emblem, 1 + Math.floor((CW - 3 - emblem.w) / 2), BODY + Math.floor((CH - 2 - BODY - emblem.h) / 2));
      defineSpriteFromGrid(cardSprite(si * 13 + rank - 1), CW, CH, grid);
    }
  });

  // The back: sea-blue cloth with a lattice and a brass anchor.
  const back: Grid = [...blank.px];
  for (let y = 1; y < CH - 1; y++) {
    for (let x = 1; x < CW - 1; x++) {
      const edge = x === 2 || x === CW - 3 || y === 2 || y === CH - 3;
      const inFrame = x >= 2 && x <= CW - 3 && y >= 2 && y <= CH - 3;
      let k: PaletteKey = "3";
      if (x === 1 || y === 1) k = "4";
      else if (x === CW - 2 || y === CH - 2) k = "2";
      else if (edge && inFrame) k = "5";
      else if (inFrame && (x + y) % 4 === 0) k = "4";
      else if (inFrame && (x - y + 40) % 4 === 0) k = "2";
      back[y * CW + x] = k;
    }
  }
  // A plain patch in the middle, so the anchor reads against the lattice.
  const anchor = parseSprite("tv_back_anchor", ["...g...", "..f.h..", "...g...", ".fgggh.", "...g...", "g..g..h", ".g.g.h.", "..ghh.."]);
  const ax = Math.floor((CW - anchor.w) / 2);
  const ay = Math.floor((CH - anchor.h) / 2);
  for (let y = ay - 2; y < ay + anchor.h + 2; y++) for (let x = ax - 2; x < ax + anchor.w + 2; x++) back[y * CW + x] = "3";
  stamp(back, anchor, ax, ay);
  defineSpriteFromGrid("tv_back", CW, CH, back);
}
buildCards();

// ---- Sign icon: a fanned pair of cards, a shell on the front one ----
defineSprite("tv_sign", [
  "................",
  "..0000000.......",
  "..0434340.......",
  "..0343400000000.",
  "..04343066666s0.",
  "..0343406kkkk60.",
  "..043430kikiki0.",
  "..034340ikikij0.",
  "..0434306iiijs0.",
  "..03434066jj6s0.",
  "..04343066666s0.",
  "..03434066666s0.",
  "..00000066666s0.",
  ".......0ssssss0.",
  "........000000..",
  "................",
]);

// ---- Tavern props ----

/** A pewter tankard with a head of foam. */
defineSprite("tv_mug", [
  ".00000..",
  "0666660.",
  "0vuuut000",
  "0vuuut0.0",
  "0vutut0.0",
  "0vuuut000",
  "0uuttt0.",
  ".00000..",
]);

/** A stoneware cordial bottle. */
defineSprite("tv_bottle", [
  "..000..",
  "..0d0..",
  "..0j0..",
  ".0kjj0.",
  "0kjjjm0",
  "0jffjm0",
  "0jffjm0",
  "0jjjmm0",
  ".00000.",
]);

/** A small keg on its side, hoops in iron. */
defineSprite("tv_keg", [
  "..000000..",
  ".0dtdcct0.",
  "0edtdccbt0",
  "0ddtdccbt0",
  "0ddtdccbt0",
  "0cctcbbat0",
  ".0ctbbat0.",
  "..000000..",
]);

/** A hanging oil lantern; the glass is drawn lit by the scene. */
defineSprite("tv_lantern", [
  "...0...",
  "..000..",
  ".0ttt0.",
  "0vuuut0",
  ".0...0.",
  ".0...0.",
  ".0...0.",
  "0vuuut0",
  ".00000.",
]);
