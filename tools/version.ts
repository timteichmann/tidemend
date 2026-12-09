// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The version of the next GitHub Pages release. package.json holds the major
 * and minor version (x.y); the patch number z counts up by itself: every
 * deploy is tagged "vx.y.z" (see .github/workflows/pages.yml), and the next
 * one takes the highest z among the tags of the same x.y, plus one. Bumping
 * x or y in package.json starts the count again at its z.
 *
 * `node tools/version.ts` prints the next version, reading the repo's tags.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

export function nextVersion(base: string, tags: readonly string[]): string {
  const m = /^(\d+)\.(\d+)\.(\d+)$/.exec(base);
  if (!m) throw new Error(`package.json version "${base}" is not x.y.z`);
  const [, major, minor, patch] = m;
  let z = Number(patch);
  for (const tag of tags) {
    const t = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag.trim());
    if (t && t[1] === major && t[2] === minor) z = Math.max(z, Number(t[3]) + 1);
  }
  return `${major}.${minor}.${z}`;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
  // No shell: it would expand v* to vite.config.ts, and no tag would match.
  const tags = execFileSync("git", ["tag", "--list", "v*"], { encoding: "utf8" }).split("\n");
  console.log(nextVersion(pkg.version, tags));
}
