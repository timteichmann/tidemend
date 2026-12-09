// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Sums up the chunks of `npm run textfit` (shots/textfit/*.json): findings
 * by kind, by scene and by size, each distinct problem once with every
 * size, language and data state it shows in, and the coverage. Writes
 * everything to shots/textfit/findings.json. Plain node, no game code.
 */
import { readFileSync, readdirSync, writeFileSync } from "node:fs";

interface Finding { scene: string; lang: string; size: string; data: string; kind: string; text: string; px: number; otherText?: string; otherKind?: string }
interface Chunk { lang: string; chunk: string; runs: { size: string; data: string; shots: number; texts: number; perScene: Record<string, number> }[]; findings: Finding[]; errors: string[]; baked: string[] }

const dir = "shots/textfit";
const chunks: Chunk[] = readdirSync(dir).filter((f) => /^(en|de)-[a-z]\.json$/.test(f)).map((f) => JSON.parse(readFileSync(`${dir}/${f}`, "utf8")));
const findings = chunks.flatMap((c) => c.findings);
const runs = chunks.flatMap((c) => c.runs.map((r) => ({ ...r, lang: c.lang })));
const scenes = new Map<string, number>();
for (const r of runs) for (const [s, n] of Object.entries(r.perScene)) scenes.set(s, (scenes.get(s) ?? 0) + n);

// The same problem: the same scene (without the shot's label), kind and text.
const groups = new Map<string, { scene: string; kind: string; text: string; otherText?: string; maxPx: number; where: Set<string>; shots: Set<string> }>();
for (const f of findings) {
  const scene = f.scene.split(": ")[0]!;
  const key = `${scene}|${f.kind}|${f.text}|${f.otherText ?? ""}`;
  let g = groups.get(key);
  if (!g) groups.set(key, (g = { scene, kind: f.kind, text: f.text, otherText: f.otherText, maxPx: 0, where: new Set(), shots: new Set() }));
  g.maxPx = Math.max(g.maxPx, f.px);
  g.where.add(`${f.lang} ${f.size} ${f.data}`);
  g.shots.add(f.scene);
}
const count = (key: (f: Finding) => string) => {
  const m: Record<string, number> = {};
  for (const f of findings) m[key(f)] = (m[key(f)] ?? 0) + 1;
  return Object.fromEntries(Object.entries(m).sort((a, b) => b[1] - a[1]));
};
const out = {
  runs: runs.length,
  shots: runs.reduce((s, r) => s + r.shots, 0),
  texts: runs.reduce((s, r) => s + r.texts, 0),
  scenes: Object.fromEntries([...scenes].sort()),
  combos: runs.map((r) => `${r.lang} ${r.size} ${r.data}: ${r.shots} shots`),
  errors: chunks.flatMap((c) => c.errors),
  baked: [...new Set(chunks.flatMap((c) => c.baked))],
  byKind: count((f) => f.kind),
  byScene: count((f) => f.scene.split(": ")[0]!),
  bySize: count((f) => f.size),
  byLang: count((f) => f.lang),
  byData: count((f) => f.data),
  distinct: [...groups.values()].map((g) => ({ ...g, where: [...g.where].sort(), shots: [...g.shots].slice(0, 5) })).sort((a, b) => a.scene.localeCompare(b.scene) || a.kind.localeCompare(b.kind)),
};
writeFileSync(`${dir}/findings.json`, JSON.stringify(out, null, 1));
console.log(`${out.runs} runs, ${out.shots} shots, ${out.texts} texts judged, ${findings.length} findings, ${out.distinct.length} distinct, ${out.errors.length} errors`);
console.log("by kind", out.byKind);
console.log("by size", out.bySize, "by language", out.byLang, "by data", out.byData);
for (const g of out.distinct) console.log(`${g.scene} | ${g.kind} | "${g.text}"${g.otherText ? ` / "${g.otherText}"` : ""} | ${g.maxPx}px | ${g.where.length} combos: ${g.where.slice(0, 4).join("; ")}${g.where.length > 4 ? " ..." : ""}`);
for (const e of out.errors.slice(0, 20)) console.log(`ERROR ${e}`);
