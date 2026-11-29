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
import { DECK, rankOf, suitOf, type Card } from "./logic";

/** Card size in pixels; rows of the table overlap by half a card. */
export const CW = 17;
export const CH = 24;

export interface Suit {
  name: string;
  /** Colour of the rank numeral, the only sign of the suit on a covered card. */
  ink: PaletteKey;
  /** 9x9 emblem in the middle of the card. */
  emblem: readonly string[];
}

/** Two warm suits and two cool ones, so the colour alone already sorts them in pairs. */
export const SUITS: readonly Suit[] = [
  {
    name: "Shells",
    ink: "i",
    emblem: [
      "..00000..",
      ".0k6kik0.",
      "0kikikij0",
      "0kikikij0",
      ".0kikij0.",
      "..0kij0..",
      ".0kiiij0.",
      ".0000000.",
    ],
  },
  {
    name: "Anchors",
    ink: "1",
    emblem: [
      "...000...",
      "...0v0...",
      ".0000u00.",
      ".0vuuut0.",
      "..00u00..",
      "00.0u0.00",
      "0u00u00t0",
      ".0uuutt0.",
      "..00000..",
    ],
  },
  {
    name: "Fish",
    ink: "3",
    emblem: [
      "..0000..00",
      ".055440030",
      "0505444330",
      "0544443300",
      ".033330030",
      "..0000..00",
    ],
  },
  {
    name: "Lanterns",
    ink: "h",
    emblem: [
      "...000...",
      "..0fgh0..",
      ".0000000.",
      ".0f66gh0.",
      ".0fgggh0.",
      ".0gghhh0.",
      ".0000000.",
      "..0ghh0..",
      "...000...",
    ],
  },
];

export const RANK_LABELS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"] as const;

/**
 * Bold card numerals, nine pixels tall with two-pixel strokes. Only the rank
 * matters in play, so it fills the top strip that stays visible on covered
 * cards; the suit shows in its colour.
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
/** First row below the numeral strip, where the suit emblem goes. */
const BODY = 3 + NUMERAL_H;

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

/** Stamps a rank in the bold numerals, centred on the paper (columns 1 to CW - 3). */
function stampRank(grid: Grid, label: string, y0: number, c: PaletteKey): void {
  const glyphs = [...label].map((ch) => NUMERALS[ch]!);
  const w = glyphs.reduce((n, g) => n + g[0]!.length, glyphs.length - 1);
  let x0 = 1 + Math.floor((CW - 3 - w) / 2);
  for (const g of glyphs) {
    g.forEach((row, y) => [...row].forEach((ch, x) => ch === "#" && (grid[(y0 + y) * CW + x0 + x] = c)));
    x0 += g[0]!.length + 1;
  }
}

export const cardSprite = (c: Card): string => `tv_card_${c}`;

function buildCards(): void {
  const blank = parseSprite("tv_blank", BLANK);
  SUITS.forEach((suit, si) => {
    const emblem = defineSprite(`tv_emblem_${si}`, suit.emblem);
    for (let rank = 1; rank <= 13; rank++) {
      const grid: Grid = [...blank.px];
      const label = RANK_LABELS[rank - 1]!;
      // The numeral fills the top strip, the part a covering card leaves visible.
      stampRank(grid, label, 2, suit.ink);
      if (rank > 10) {
        // Court cards sit in a lamplit frame, so they stand out from the numbers.
        for (let y = BODY - 1; y <= CH - 3; y++) {
          for (let x = 2; x <= CW - 4; x++) grid[y * CW + x] = y === BODY - 1 || y === CH - 3 || x === 2 || x === CW - 4 ? "g" : "f";
        }
      }
      stamp(grid, emblem, Math.floor((CW - 1 - emblem.w) / 2), BODY + Math.floor((CH - 3 - BODY - emblem.h) / 2));
      defineSpriteFromGrid(cardSprite(si * 13 + rank - 1), CW, CH, grid);
    }
  });

  // The back: sea-blue cloth with a lattice and a small brass anchor.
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
  for (let y = 9; y <= 15; y++) for (let x = 5; x <= 11; x++) back[y * CW + x] = "3";
  stamp(back, parseSprite("tv_back_anchor", ["..g..", ".fgh.", "..g..", "g.g.h", ".ghh."]), 6, 10);
  defineSpriteFromGrid("tv_back", CW, CH, back);
}
buildCards();

/** Every card has a sprite. */
export const ALL_CARDS: readonly Card[] = Array.from({ length: DECK }, (_, c) => c);
export const labelOf = (c: Card): string => `${RANK_LABELS[rankOf(c) - 1]} of ${SUITS[suitOf(c)]!.name}`;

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
