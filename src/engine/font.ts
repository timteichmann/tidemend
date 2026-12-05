// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tidemend's pixel font: upper and lower case with variable widths.
 * Capitals, digits and ascenders are 7 px tall, lowercase 5 px; g, j, p, q, y
 * and the comma reach 2 px below the baseline. Each glyph is a list of
 * rows from the top of the capitals, `#` for ink; trailing empty rows are
 * left out. Its width is the length of its rows, and one blank column
 * follows every glyph.
 */

/** Height of capitals and digits: the baseline sits this far below a text's y. */
export const CAP_H = 7;
/** Full glyph height including descenders. */
export const GLYPH_H = 9;
/** Distance between the tops of two wrapped lines. */
export const LINE_H = 10;

// Shorthand for lowercase glyphs without an ascender: two empty rows first.
const x = (rows: string) => {
  const blank = ".".repeat(rows.indexOf(" "));
  return `${blank} ${blank} ${rows}`;
};

const G: Record<string, string> = {
  A: ".##. #..# #..# #..# #### #..# #..#",
  B: "###. #..# #..# ###. #..# #..# ###.",
  C: ".### #... #... #... #... #... .###",
  D: "###. #..# #..# #..# #..# #..# ###.",
  E: "#### #... #... ###. #... #... ####",
  F: "#### #... #... ###. #... #... #...",
  G: ".### #... #... #.## #..# #..# .###",
  H: "#..# #..# #..# #### #..# #..# #..#",
  I: "### .#. .#. .#. .#. .#. ###",
  J: "...# ...# ...# ...# ...# #..# .##.",
  K: "#..# #..# #.#. ##.. #.#. #..# #..#",
  L: "#... #... #... #... #... #... ####",
  M: "#...# ##.## #.#.# #...# #...# #...# #...#",
  N: "#..# ##.# ##.# #.## #.## #..# #..#",
  O: ".##. #..# #..# #..# #..# #..# .##.",
  P: "###. #..# #..# ###. #... #... #...",
  Q: ".##. #..# #..# #..# #..# #..# .### ...#",
  R: "###. #..# #..# ###. #.#. #..# #..#",
  S: ".### #... #... .##. ...# ...# ###.",
  T: "##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..",
  U: "#..# #..# #..# #..# #..# #..# .##.",
  V: "#...# #...# #...# .#.#. .#.#. ..#.. ..#..",
  W: "#...# #...# #...# #.#.# #.#.# ##.## #...#",
  X: "#...# #...# .#.#. ..#.. .#.#. #...# #...#",
  Y: "#...# #...# .#.#. ..#.. ..#.. ..#.. ..#..",
  Z: "#### ...# ...# ..#. .#.. #... ####",

  a: x(".##. ...# .### #..# .###"),
  b: "#... #... ###. #..# #..# #..# ###.",
  c: x(".## #.. #.. #.. .##"),
  d: "...# ...# .### #..# #..# #..# .###",
  e: x(".##. #..# #### #... .###"),
  f: ".## #.. ### #.. #.. #.. #..",
  g: x(".### #..# #..# #..# .### ...# ###."),
  h: "#... #... ###. #..# #..# #..# #..#",
  i: "# . # # # # #",
  j: ".# .. .# .# .# .# .# .# #.",
  k: "#... #... #..# #.#. ##.. #.#. #..#",
  l: "#. #. #. #. #. #. .#",
  m: x("####. #.#.# #.#.# #.#.# #.#.#"),
  n: x("###. #..# #..# #..# #..#"),
  o: x(".##. #..# #..# #..# .##."),
  p: x("###. #..# #..# #..# ###. #... #..."),
  q: x(".### #..# #..# #..# .### ...# ...#"),
  r: x("#.## ##.. #... #... #..."),
  s: x(".### #... .##. ...# ###."),
  t: "... .#. ### .#. .#. .#. ..#",
  u: x("#..# #..# #..# #..# .###"),
  v: x("#...# #...# .#.#. .#.#. ..#.."),
  w: x("#...# #...# #.#.# #.#.# .#.#."),
  x: x("#...# .#.#. ..#.. .#.#. #...#"),
  y: x("#..# #..# #..# #..# .### ...# ###."),
  z: x("#### ...# .##. #... ####"),

  "0": ".##. #..# #..# #..# #..# #..# .##.",
  "1": ".#. ##. .#. .#. .#. .#. ###",
  "2": ".##. #..# ...# ..#. .#.. #... ####",
  "3": "###. ...# ...# .##. ...# ...# ###.",
  "4": "#..# #..# #..# #### ...# ...# ...#",
  "5": "#### #... #... ###. ...# ...# ###.",
  "6": ".##. #... #... ###. #..# #..# .##.",
  "7": "#### ...# ...# ..#. .#.. .#.. .#..",
  "8": ".##. #..# #..# .##. #..# #..# .##.",
  "9": ".##. #..# #..# .### ...# ...# .##.",

  ".": ". . . . . . #",
  ",": ".. .. .. .. .. .. .# #.",
  "!": "# # # # # . #",
  "?": ".##. #..# ...# ..#. .#.. .... .#..",
  ":": ". . . # . . #",
  "-": "... ... ... ... ###",
  "+": "... ... ... .#. ### .#.",
  "/": "..# ..# .#. .#. .#. #.. #..",
  "'": "# #",
  "(": ".# #. #. #. #. #. .#",
  ")": "#. .# .# .# .# .# #.",
  "%": "##..# ##.#. ...#. ..#.. .#... .#.## #..##",
  ">": "... ... #.. .#. ..# .#. #..",
  "<": "... ... ..# .#. #.. .#. ..#",
  "=": "... ... ... ### ... ###",
  "*": "... ... #.# .#. #.#",
  " ": "..",
};

export interface Glyph {
  /** Rows from the top, `#` for ink. */
  rows: string[];
  w: number;
}

const GLYPHS: Record<string, Glyph> = {};
for (const [ch, spec] of Object.entries(G)) {
  const rows = spec.split(" ");
  GLYPHS[ch] = { rows, w: rows[0]!.length };
}

/** Characters in a fixed order, used to lay out the atlas. */
export const GLYPH_ORDER = Object.keys(G);

export function glyph(ch: string): Glyph {
  return GLYPHS[ch] ?? GLYPHS["?"]!;
}

/** Horizontal step from one glyph to the next: its width and a blank column. */
export function advance(ch: string): number {
  return glyph(ch).w + 1;
}

export function textWidth(s: string): number {
  let w = 0;
  for (const ch of s) w += advance(ch);
  return Math.max(0, w - 1);
}

/** A count in at most 3 characters, for tight spots: 999, 12K, 3M. */
export function shortCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${Math.floor(n / 1000)}K`;
  return `${Math.min(999, Math.floor(n / 1e6))}M`;
}

/** Greedy word wrap; words wider than a line are broken where they overflow. */
export function wrapText(text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  const fits = (s: string) => textWidth(s) <= maxWidth;
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line.length === 0) line = word;
      else if (fits(line + " " + word)) line += " " + word;
      else {
        lines.push(line);
        line = word;
      }
      while (!fits(line)) {
        let n = line.length - 1;
        while (n > 1 && !fits(line.slice(0, n))) n--;
        lines.push(line.slice(0, n));
        line = line.slice(n);
      }
    }
    lines.push(line);
  }
  return lines;
}
