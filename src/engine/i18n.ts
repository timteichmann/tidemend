// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Translations. Text is written in English in the source and passed through
 * `t()` where it is shown; the English is also the key into the other
 * languages' tables (src/lang/). Anything missing from a table shows in
 * English, so nothing ever goes blank. A test (i18n.test.ts) finds every
 * `t("...")` in the source and checks the German table has it.
 *
 * Placeholders in braces are filled in after translating, so a sentence can
 * put them where its own grammar wants: `t("{n} left", { n: 3 })`.
 *
 * Call `t()` when drawing or laying out, not when a module loads, so a
 * change of language in the menu shows at once.
 */

export const LANGUAGES = ["en", "de"] as const;
export type Language = (typeof LANGUAGES)[number];

/** Each language's name in itself, for the menu. */
export const LANGUAGE_NAMES: Record<Language, string> = { en: "English", de: "Deutsch" };

const STORAGE_KEY = "tidemend.language";

type Table = Readonly<Record<string, string>>;
const tables: Partial<Record<Language, Table>> = {};

let current: Language = load();

/** Register a language's table (src/lang/index.ts does this at start-up). */
export function addTable(lang: Language, table: Table): void {
  tables[lang] = { ...tables[lang], ...table };
}

export function language(): Language {
  return current;
}

export function setLanguage(lang: Language): void {
  current = lang;
  if (typeof document !== "undefined" && document.documentElement) document.documentElement.lang = lang;
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    // Private mode or storage full: the setting just won't stick.
  }
}

/** The next language in the menu's cycle. */
export function nextLanguage(lang: Language): Language {
  return LANGUAGES[(LANGUAGES.indexOf(lang) + 1) % LANGUAGES.length]!;
}

/**
 * `text` in the current language, with `{name}` placeholders filled in from
 * `params`. Where the same English means different things, a context before
 * `::` tells them apart for the translators and is never shown:
 * `t("weather::Clear")` is "Clear" in English.
 */
export function t(text: string, params?: Readonly<Record<string, string | number>>): string {
  const ctx = text.indexOf("::");
  const english = ctx >= 0 ? text.slice(ctx + 2) : text;
  const out = current === "en" ? english : (tables[current]?.[text] ?? english);
  if (!params) return out;
  return out.replace(/\{(\w+)\}/g, (m, k: string) => (k in params ? String(params[k]) : m));
}

/**
 * Marks English text kept in data (names, stories) for translation, and
 * returns it unchanged: it is translated with `t()` where it is shown. The
 * marker is what lets the test find it.
 */
export function msg(text: string): string {
  return text;
}

/**
 * A name used inside a sentence, like "+3 timber": English lowercases it,
 * German keeps its capital (nouns are capitalised there), translated either way.
 */
export function lower(text: string): string {
  return current === "en" ? text.toLowerCase() : t(text);
}

/** Pick the singular or plural sentence for `n`, translated, with `{n}` filled in. */
export function tn(n: number, one: string, other: string, params?: Readonly<Record<string, string | number>>): string {
  return t(n === 1 ? one : other, { n, ...params });
}

function load(): Language {
  if (typeof window === "undefined") return "en";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved && (LANGUAGES as readonly string[]).includes(saved)) return saved as Language;
    // No choice made yet: follow the browser.
    const want = (navigator.languages ?? [navigator.language]).map((l) => l.slice(0, 2).toLowerCase());
    for (const l of want) if ((LANGUAGES as readonly string[]).includes(l)) return l as Language;
  } catch {
    // Storage blocked: fall through to English.
  }
  return "en";
}
