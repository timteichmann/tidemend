// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tidemend's 3x5 pixel font. Each glyph is 15 bits, read row by row
 * (3 columns per row, 5 rows). Lowercase letters render as uppercase.
 */
export const GLYPH_W = 3;
export const GLYPH_H = 5;
export const ADVANCE = 4;
export const LINE_H = 7;

const G: Record<string, string> = {
  A: "010101111101101", B: "110101110101110", C: "011100100100011",
  D: "110101101101110", E: "111100110100111", F: "111100110100100",
  G: "011100101101011", H: "101101111101101", I: "111010010010111",
  J: "001001001101010", K: "101101110101101", L: "100100100100111",
  M: "101111111101101", N: "110101101101101", O: "010101101101010",
  P: "110101110100100", Q: "010101101110011", R: "110101110101101",
  S: "011100010001110", T: "111010010010010", U: "101101101101111",
  V: "101101101101010", W: "101101111111101", X: "101101010101101",
  Y: "101101010010010", Z: "111001010100111",
  "0": "111101101101111", "1": "010110010010111", "2": "110001010100111",
  "3": "110001010001110", "4": "101101111001001", "5": "111100110001110",
  "6": "011100111101111", "7": "111001010010010", "8": "111101111101111",
  "9": "111101111001110",
  ".": "000000000000010", ",": "000000000010100", "!": "010010010000010",
  "?": "110001010000010", ":": "000010000010000", "-": "000000111000000",
  "+": "000010111010000", "/": "001001010100100", "'": "010010000000000",
  "(": "001010010010001", ")": "100010010010100", "%": "101001010100101",
  ">": "100010001010100", "<": "001010100010001", "=": "000111000111000",
  "*": "000101010101000", " ": "000000000000000",
};

/** Characters in a fixed order, used as atlas columns. */
export const GLYPH_ORDER = Object.keys(G);

export function glyphBits(ch: string): string {
  return G[ch.toUpperCase()] ?? G["?"]!;
}

export function textWidth(s: string): number {
  return s.length === 0 ? 0 : s.length * ADVANCE - 1;
}

/** A count in at most 3 characters, for tight spots: 999, 12K, 3M. */
export function shortCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1e6) return `${Math.floor(n / 1000)}K`;
  return `${Math.min(999, Math.floor(n / 1e6))}M`;
}

/** Greedy word wrap for the fixed-width font. */
export function wrapText(text: string, maxWidth: number): string[] {
  const maxChars = Math.max(1, Math.floor((maxWidth + 1) / ADVANCE));
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(/\s+/).filter(Boolean)) {
      if (line.length === 0) line = word;
      else if (line.length + 1 + word.length <= maxChars) line += " " + word;
      else {
        lines.push(line);
        line = word;
      }
      while (line.length > maxChars) {
        lines.push(line.slice(0, maxChars));
        line = line.slice(maxChars);
      }
    }
    lines.push(line);
  }
  return lines;
}
