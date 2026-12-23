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

  // German: umlauts with their dots at the top of the capitals, and the sharp s.
  ä: "#..# .... .##. ...# .### #..# .###",
  ö: "#..# .... .##. #..# #..# #..# .##.",
  ü: "#..# .... #..# #..# #..# #..# .###",
  Ä: "#..# .##. #..# #..# #### #..# #..#",
  Ö: "#..# .##. #..# #..# #..# #..# .##.",
  Ü: "#..# .... #..# #..# #..# #..# .##.",
  ß: ".##. #..# #..# #.#. #..# #..# #.#.",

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

/**
 * Compact 3x5 numerals for labels on small game pieces (bells, clue cells),
 * where the full-size digits would not fit. Other characters fall back to
 * the normal glyphs.
 */
const SMALL: Record<string, string> = {
  "0": "### #.# #.# #.# ###", "1": ".#. ##. .#. .#. ###", "2": "##. ..# .#. #.. ###",
  "3": "##. ..# .#. ..# ##.", "4": "#.# #.# ### ..# ..#", "5": "### #.. ##. ..# ##.",
  "6": ".## #.. ### #.# ###", "7": "### ..# .#. .#. .#.", "8": "### #.# ### #.# ###",
  "9": "### #.# ### ..# ##.", " ": "..",
};
/** Height of the compact numerals. */
export const SMALL_H = 5;

interface Glyph {
  /** Rows from the top, `#` for ink. */
  rows: string[];
  w: number;
}

const GLYPHS: Record<string, Glyph> = {};
for (const [ch, spec] of Object.entries(G)) {
  const rows = spec.split(" ");
  GLYPHS[ch] = { rows, w: rows[0]!.length };
}

const SMALL_GLYPHS: Record<string, Glyph> = {};
for (const [ch, spec] of Object.entries(SMALL)) {
  const rows = spec.split(" ");
  SMALL_GLYPHS[ch] = { rows, w: rows[0]!.length };
}

/** Characters in a fixed order, used to lay out the atlas. */
export const GLYPH_ORDER = Object.keys(G);
/** The compact numerals, in atlas order. */
export const SMALL_ORDER = Object.keys(SMALL);

export function glyph(ch: string, small = false): Glyph {
  return (small ? SMALL_GLYPHS[ch] : undefined) ?? GLYPHS[ch] ?? GLYPHS["?"]!;
}

/** Horizontal step from one glyph to the next: its width and a blank column. */
function advance(ch: string, small = false): number {
  return glyph(ch, small).w + 1;
}

/** Width of `s` in pixels; `small` measures the compact numerals. */
export function textWidth(s: string, small = false): number {
  let w = 0;
  for (const ch of s) w += advance(ch, small);
  return Math.max(0, w - 1);
}

/** `s` with its first letter in capitals, for a name that starts a line: "the Kestrel" > "The Kestrel". */
export function capitalize(s: string): string {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** A count for tight spots: 999, 12K, 123K, 3M. `tight` keeps it to 3 characters: .1M for 123K. */
export function shortCount(n: number, tight = false): string {
  if (n < 1000) return String(n);
  if (tight && n >= 1e5 && n < 1e6) return `.${Math.floor(n / 1e5)}M`;
  if (n < 1e6) return `${Math.floor(n / 1000)}K`;
  return `${Math.min(999, Math.floor(n / 1e6))}M`;
}

/** For tools and tests only (tools/textfit.ts): told of wrapped text cut short by upTo. Null in the game. */
export const cutWatch: { on: ((lines: readonly string[], n: number) => void) | null } = { on: null };

/** The first `n` of wrapped `lines`, as many as have room. Tools hear of any cut off. */
export function upTo(lines: readonly string[], n: number): string[] {
  if (lines.length > n) cutWatch.on?.(lines, n);
  return lines.slice(0, n);
}

/** Wrapped text by width and text (see wrapText). */
const wrapped = new Map<string, readonly string[]>();

/**
 * Greedy word wrap; words wider than a line are broken where they overflow.
 * Cards and panels ask for the same text every frame, so the lines are kept,
 * frozen, as every caller shares them.
 */
export function wrapText(text: string, maxWidth: number): string[] {
  const key = `${maxWidth}|${text}`;
  let lines = wrapped.get(key);
  if (!lines) {
    if (wrapped.size >= 256) wrapped.clear();
    lines = Object.freeze(wrapLines(text, maxWidth));
    wrapped.set(key, lines);
  }
  return lines as string[];
}

function wrapLines(text: string, maxWidth: number): string[] {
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
