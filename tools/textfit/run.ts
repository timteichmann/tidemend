// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * One chunk of the full text fit run (`npm run textfit`): every scene in one
 * language at a few sizes, in every data state, written to
 * shots/textfit/<lang>-<chunk>.json. The chunks run side by side, one test
 * file each; tools/textfit/report.ts then sums them up.
 *
 * TEXTFIT_DATA=normal,999999 or TEXTFIT_ONLY=<part of a scene name> narrow a run down.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { describeFinding, sizes, type Finding } from "../textfit";
import { shotKit } from "../shotkit";
import { DATA, runAll } from "./scenes";

export function chunk(lang: string, name: string, sizeNames: readonly string[]): void {
  describe.runIf(process.env.TEXTFIT)(`text fit ${lang} ${name}`, () => {
    it("judges every scene", async () => {
      const kit = await shotKit();
      const all = await sizes();
      const wanted = process.env.TEXTFIT_DATA?.split(",");
      const only = process.env.TEXTFIT_ONLY;
      const runs: { size: string; data: string; shots: number; texts: number; perScene: Record<string, number> }[] = [];
      const findings: Finding[] = [];
      const errors: string[] = [];
      const baked = new Set<string>();
      for (const size of all.filter((s) => sizeNames.includes(s.name))) {
        for (const data of DATA.filter((d) => !wanted || wanted.includes(d.name))) {
          const r = await runAll(kit, size, lang, data, only ? (n) => n.includes(only) : undefined);
          runs.push({ size: size.name, data: data.name, shots: r.shots, texts: r.texts, perScene: r.perScene });
          findings.push(...r.findings);
          errors.push(...r.errors);
          for (const b of r.baked) baked.add(b);
          console.log(`${lang} ${size.name} (${size.w}x${size.h}) ${data.name}: ${r.shots} shots, ${r.texts} texts, ${r.findings.length} findings`);
        }
      }
      mkdirSync("shots/textfit", { recursive: true });
      writeFileSync(`shots/textfit/${lang}-${name}.json`, JSON.stringify({ lang, chunk: name, runs, findings, errors, baked: [...baked] }, null, 1));
      for (const e of errors) console.log(`ERROR ${e}`);
      for (const f of findings.slice(0, 40)) console.log(describeFinding(f));
    }, 3_600_000);
  });
}

/** The sizes of each chunk. */
export const CHUNKS: Record<string, readonly string[]> = {
  a: ["design", "small", "pixel"],
  b: ["iphone", "promax", "tall"],
  c: ["ipad", "desktop", "max"],
};
