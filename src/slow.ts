// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Speed budgets for tests. Slow code never fails a test (CI machines vary
 * too much); it only prints a warning, shown as an annotation on GitHub
 * Actions.
 */
export function warnIfSlow(what: string, ms: number, budgetMs: number): void {
  if (ms <= budgetMs) return;
  const msg = `${what} took ${Math.round(ms)} ms (budget ${budgetMs} ms)`;
  const env = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env;
  if (env?.GITHUB_ACTIONS) console.log(`::warning title=Slow code::${msg}`);
  else console.warn(`SLOW: ${msg}`);
}
