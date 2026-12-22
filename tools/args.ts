// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** The tools' command line: `--name value`. */

export function textArg(name: string, def: string): string {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1]! : def;
}

export function numArg(name: string, def: number): number {
  return Number(textArg(name, String(def)));
}
