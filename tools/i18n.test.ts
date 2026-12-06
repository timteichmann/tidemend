// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Every text marked for translation in the source (`t("...")`, `tn(n, "...",
 * "...")` and `msg("...")`) has its German, with the same placeholders, in
 * letters the pixel font can draw; and the German table has nothing that
 * the source no longer uses.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { GLYPH_ORDER } from "../src/engine/font";
import { DE } from "../src/lang/de";

const SRC = new URL("../src/", import.meta.url).pathname;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === "lang" ? [] : files(p);
    // (i18n.ts itself only shows the calls in its comments.)
    return p.endsWith(".ts") && !p.endsWith(".test.ts") && !p.endsWith("i18n.ts") ? [p] : [];
  });
}

/** A string literal: "..." with escapes, or `...` without ${}. */
const LIT = String.raw`"(?:[^"\\\n]|\\.)*"|\`[^\`$]*\``;
const CALL = new RegExp(String.raw`\b(?:t|msg)\(\s*(${LIT})`, "g");
const PLURAL = new RegExp(String.raw`\btn\([^,]+,\s*(${LIT})\s*,\s*(${LIT})`, "g");

function unquote(lit: string): string {
  if (lit.startsWith("`")) return lit.slice(1, -1);
  return JSON.parse(lit) as string;
}

/** Every marked text in the source, with where it was found. */
export function marked(): Map<string, string> {
  const out = new Map<string, string>();
  for (const f of files(SRC)) {
    const src = readFileSync(f, "utf8");
    for (const m of src.matchAll(CALL)) out.set(unquote(m[1]!), f);
    for (const m of src.matchAll(PLURAL)) {
      out.set(unquote(m[1]!), f);
      out.set(unquote(m[2]!), f);
    }
  }
  return out;
}

const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("German", () => {
  const texts = marked();

  it("has every text marked in the source", () => {
    const missing = [...texts].filter(([s]) => !(s in DE)).map(([s, f]) => `${f.slice(SRC.length)}: ${s}`);
    expect(missing).toEqual([]);
  });

  it("keeps the placeholders", () => {
    const wrong = Object.entries(DE).filter(([en, de]) => holes(en).join() !== holes(de).join()).map(([en]) => en);
    expect(wrong).toEqual([]);
  });

  it("only uses letters the font has", () => {
    const glyphs = new Set(GLYPH_ORDER);
    const bad = Object.values(DE).flatMap((de) => [...de.replace(/\{\w+\}/g, "")].filter((ch) => ch !== "\n" && !glyphs.has(ch)));
    expect([...new Set(bad)]).toEqual([]);
  });

  it("has nothing the source no longer uses", () => {
    expect(Object.keys(DE).filter((en) => !texts.has(en))).toEqual([]);
  });
});
