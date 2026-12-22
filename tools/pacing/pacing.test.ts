// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The pacing run: every player profile at 0.5x, 1x and 2x the balanced rate,
 * from a fresh save to a finished town (every building at the last stage),
 * then on through the Cove Works. Too slow for `npm test`, so it only runs
 * when asked:
 *
 *   npm run pacing
 *
 * Prints a summary and writes everything to shots/pacing/pacing.json and
 * the tables to shots/pacing/pacing.md. With a play stats export
 * (tidemend-stats-*.csv, from the menu's PLAY STATS) in the project folder it
 * also compares the model with real play.
 */
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { BUILDINGS } from "../../src/core/buildings";
import { RESOURCE_IDS, type ResourceId } from "../../src/core/resources";
import { STAGES } from "../../src/core/stages";
import { PAY_FACTOR, TARGET_PER_MINUTE } from "../../src/trades/pay";
import { TRADE_IDS, models, type TradeModel } from "./model";
import { simulate, type Profile, type SimResult } from "./sim";

const SPEEDS = [0.5, 1, 2] as const;
const PAIRS: readonly (readonly [string, string])[] = [
  ["smithy", "market"], ["croft", "tavern"], ["garden", "clams"], ["workshop", "orchard"], ["sailloft", "bakery"],
  ["harbor", "lighthouse"], ["belltower", "cider"], ["nets", "tidemill"], ["apothecary", "croft"],
];

/** The building each profile has Auntie Marrow's gift mend: a favourite, or the Orchard unless it is the one avoided. */
function giftFor(p: Profile): string {
  const trade = p.kind === "pair" ? p.pair.find((t) => t !== "workshop")! : p.kind === "avoider" && p.avoid === "orchard" ? "garden" : "orchard";
  return BUILDINGS.find((b) => b.unlocksTrade === trade)!.id;
}

const h = (min: number | undefined) => (min === undefined ? "-" : (min / 60).toFixed(1));

interface Row {
  kind: string;
  time: string;
  version: string;
  trade: string;
  n: number;
  ms: number;
  base: Record<ResourceId, number>;
}

/** The newest play stats export in the project folder, if any. */
function readStats(): { file: string; rows: Row[] } | null {
  const file = readdirSync(".").filter((f) => /^tidemend-stats-.*\.csv$/.test(f)).sort().pop();
  if (!file) return null;
  const [head, ...lines] = readFileSync(file, "utf8").trim().split("\n");
  const cols = head!.split(",");
  const rows = lines.map((l) => {
    const v = l.split(",");
    const at = (k: string) => v[cols.indexOf(k)] ?? "";
    return {
      kind: at("kind"), time: at("time"), version: at("version"), trade: at("trade"), n: Number(at("payout")), ms: Number(at("active_ms")),
      base: Object.fromEntries(RESOURCE_IDS.map((id) => [id, Number(at(`base_${id}`)) || 0])) as Record<ResourceId, number>,
    };
  });
  return { file, rows };
}

/** How the stats export compares with the model: rates, what payouts are made of, and how fast the first trades opened. */
function compare(stats: { file: string; rows: Row[] }, m: Map<string, TradeModel>, balanced: SimResult): string {
  const pays = stats.rows.filter((r) => r.kind === "payout");
  const versions = [...new Set(pays.map((r) => r.version))].join(", ");
  const out: string[] = [];
  out.push(`### Real play: ${stats.file} (${pays.length} payouts, version ${versions})`, "");
  out.push("Base resources per active minute as played then; what that play would earn with today's PAY_FACTOR (same speed, same puzzles); share of the trade's own resources in its payouts, real vs the model at stage 1.", "");
  out.push("| Trade | Payouts | Active min | Then /min | Now /min (x PAY_FACTOR) | vs target | Own share real | Own share model |", "|---|---:|---:|---:|---:|---:|---:|---:|");
  for (const id of TRADE_IDS) {
    const r = pays.filter((p) => p.trade === id);
    if (!r.length) {
      out.push(`| ${id} | 0 | | | | | | |`);
      continue;
    }
    const min = r.reduce((s, p) => s + p.ms, 0) / 60000;
    const total = r.reduce((s, p) => s + RESOURCE_IDS.reduce((a, k) => a + p.base[k], 0), 0);
    const own = m.get(id)!.produces;
    const ownTotal = r.reduce((s, p) => s + own.reduce((a, k) => a + p.base[k], 0), 0);
    const now = (total / min) * (PAY_FACTOR[id] ?? 1);
    const modelOwn = own.reduce((a, k) => a + m.get(id)!.stages[0]!.share[k], 0);
    out.push(`| ${id} | ${r.length} | ${min.toFixed(1)} | ${(total / min).toFixed(1)} | ${now.toFixed(1)} | ${((now / TARGET_PER_MINUTE - 1) * 100).toFixed(0)}% | ${((ownTotal / total) * 100).toFixed(0)}% | ${(modelOwn * 100).toFixed(0)}% |`);
  }
  // The early game: active minutes of play (all trades) before each trade's first payout.
  out.push("", "Active minutes of play (all trades together) before each trade paid for the first time, real vs restored in the model (balanced, 1x). A trade's first payout comes a puzzle after its building is restored, so the real column runs a little late.", "");
  out.push("| Trade | Real active min | Model restored at min |", "|---|---:|---:|");
  let acc = 0;
  const first: Record<string, number> = {};
  for (const p of [...pays].sort((a, b) => a.time.localeCompare(b.time))) {
    acc += p.ms;
    first[p.trade] ??= acc / 60000;
  }
  for (const [id, t] of Object.entries(first).sort((a, b) => a[1] - b[1])) {
    const b = BUILDINGS.find((x) => x.unlocksTrade === id)!;
    out.push(`| ${id} | ${t.toFixed(0)} | ${balanced.timeline[b.id]![0] ?? "-"} |`);
  }
  const ws = pays.filter((p) => p.trade === "workshop").sort((a, b) => a.n - b.n);
  const rate = (rs: Row[]) => rs.reduce((s, p) => s + RESOURCE_IDS.reduce((a, k) => a + p.base[k], 0), 0) / (rs.reduce((s, p) => s + p.ms, 0) / 60000);
  out.push("", `Workshop, base per active minute: first 10 payouts ${rate(ws.slice(0, 10)).toFixed(1)}, payouts 11-40 ${rate(ws.slice(10, 40)).toFixed(1)}, last 40 ${rate(ws.slice(-40)).toFixed(1)} (the model uses ${TARGET_PER_MINUTE} from the first minute).`);
  return out.join("\n");
}

function tables(results: SimResult[], m: Map<string, TradeModel>): string {
  const out: string[] = [];
  out.push("## Payouts as dealt (model.ts)", "", "Mean payout of a fresh deal per stage, and the share of the trade's own resources in it.", "");
  out.push(`| Trade | ${Array.from({ length: STAGES }, (_, i) => `Stage ${i + 1}`).join(" | ")} |`, `|---|${"---:|".repeat(STAGES)}`);
  for (const t of m.values()) out.push(`| ${t.id} | ${t.stages.map((s) => `${s.size.toFixed(0)} (${(t.produces.reduce((a, r) => a + s.share[r], 0) * 100).toFixed(0)}%)`).join(" | ")} |`);
  out.push("", "## Summary", "", "Hours of active play. Town: every building restored and at stage 5. Works: the five Cove Works after that.", "");
  out.push("| Profile | Speed | Town done (h) | Works done (h) | Walls > 20 min | Longest wall (min) | Stalls a swap ended | Swaps (town) | Swaps (works) | Left at town done |", "|---|---:|---:|---:|---:|---:|---:|---:|---:|---|");
  for (const r of results) {
    const longest = Math.max(0, ...r.walls.map((w) => w.minutes));
    const left = RESOURCE_IDS.map((id) => `${id.slice(0, 3)} ${Math.round(r.left[id])}`).join(", ");
    out.push(`| ${r.profile} | ${r.speed}x | ${r.finished ? h(r.minutes) : `not by ${h(r.minutes)}`} | ${h(r.worksAt[r.worksAt.length - 1])} | ${r.walls.length} | ${longest} | ${r.stallsSwapped} | ${r.swaps.filter((x) => !x.works).length} | ${r.swaps.filter((x) => x.works).length} | ${left} |`);
  }
  out.push("", "## Timelines", "");
  for (const r of results.filter((x) => x.profile === "balanced" || x.profile === "greedy" || x.speed === 1)) {
    out.push(`### ${r.profile}, ${r.speed}x`, "", `| Building | Restored | ${Array.from({ length: STAGES - 1 }, (_, i) => `Stage ${i + 2}`).join(" | ")} |`, `|---|${"---:|".repeat(STAGES)}`);
    for (const b of BUILDINGS) out.push(`| ${b.id} | ${Array.from({ length: STAGES }, (_, i) => h(r.timeline[b.id]![i])).join(" | ")} |`);
    out.push("", `Works finished at (h): ${r.worksAt.map(h).join(", ") || "-"}. Extras over the run: ${Object.entries(r.extras).map(([k, v]) => `${k} ${Math.round(v)}`).join(", ")}.`, "");
  }
  out.push("## Walls (over 20 minutes with nothing new affordable)", "", "| Profile | Speed | At (h) | Minutes | Saving for | Held up by | Ended |", "|---|---:|---:|---:|---|---|---|");
  for (const r of results) for (const w of r.walls) out.push(`| ${r.profile} | ${r.speed}x | ${h(w.start)} | ${w.minutes} | ${w.target} | ${w.blocking} | ${w.ended} |`);
  for (const name of ["balanced", "greedy"]) {
    const b = results.find((r) => r.profile === name && r.speed === 1)!;
    const a = b.atTown!;
    out.push("", `## Resources until the town was finished (${name}, 1x)`, "");
    out.push("| Resource | Earned | Spent | Lost at exchange (net) | Left |", "|---|---:|---:|---:|---:|");
    for (const id of RESOURCE_IDS) out.push(`| ${id} | ${Math.round(a.earned[id])} | ${Math.round(a.spent[id])} | ${Math.round(a.swapLoss[id])} | ${Math.round(b.left[id])} |`);
  }
  return out.join("\n");
}

describe.runIf(process.env.PACING)("pacing", () => {
  it("plays every profile to a finished town", () => {
    const t0 = performance.now();
    const seeds = Number(process.env.PACING) > 1 ? Number(process.env.PACING) : 60;
    const m = models(seeds);
    const stats = readStats();
    // A fresh Workshop deal's orders are its smallest; count its mastery with the export's mean payout where there is one.
    const ws = stats?.rows.filter((r) => r.kind === "payout" && r.trade === "workshop") ?? [];
    const puzzleSize = ws.length ? { workshop: ws.reduce((s, p) => s + RESOURCE_IDS.reduce((a, k) => a + p.base[k], 0), 0) / ws.length } : undefined;
    const profiles: Profile[] = [
      { kind: "balanced" },
      { kind: "greedy" },
      ...TRADE_IDS.map((avoid) => ({ kind: "avoider", avoid }) as Profile),
      ...PAIRS.map((pair) => ({ kind: "pair", pair }) as Profile),
    ];
    const results: SimResult[] = [];
    for (const profile of profiles) for (const speed of SPEEDS) results.push(simulate({ profile, speed, models: m, puzzleSize, works: true, gift: giftFor(profile) }));
    const sensitivity = SPEEDS.map((speed) => ({ ...simulate({ profile: { kind: "balanced" }, speed, models: m, puzzleSize, works: true, stagePay: true, gift: "orchard" }), profile: "balanced, pay grows with stage" }));
    const balanced = results.find((r) => r.profile === "balanced" && r.speed === 1)!;
    const md = [
      `# Pacing run`, "",
      `${seeds} deals per trade and stage; ${TARGET_PER_MINUTE} resources a minute at 1x; 60 minutes of play a day; workshop mastery counted at ${puzzleSize ? puzzleSize.workshop.toFixed(1) : "its dealt"} per payout.`, "",
      tables([...results, ...sensitivity], m),
      "",
      stats ? compare(stats, m, balanced) : "No play stats export found.",
    ].join("\n");
    mkdirSync("shots/pacing", { recursive: true });
    writeFileSync("shots/pacing/pacing.md", md);
    writeFileSync("shots/pacing/pacing.json", JSON.stringify({ seeds, results, sensitivity }, null, 1));
    for (const r of [...results, ...sensitivity]) {
      console.log(`${r.profile.padEnd(32)} ${String(r.speed).padStart(3)}x town ${r.finished ? h(r.minutes).padStart(5) : "  no "} h  works ${h(r.worksAt[r.worksAt.length - 1]).padStart(6)} h  walls ${r.walls.length}  swaps ${r.swaps.filter((x) => !x.works).length}`);
    }
    console.log(`pacing: ${results.length + sensitivity.length} runs, ${((performance.now() - t0) / 1000).toFixed(0)} s; tables in shots/pacing/pacing.md`);
  });
});
