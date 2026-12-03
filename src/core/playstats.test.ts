// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { IDLE_MS, MAX_PAYOUTS, PlayStats, parsePayouts, parseStats, perMinute } from "./playstats";
import { MemoryStore } from "./storage";

/** Runs frames every 16 ms from `from` to `to`. */
function play(s: PlayStats, from: number, to: number, counting = true): void {
  for (let t = from; t <= to; t += 16) s.tick(t, counting);
}

describe("play stats", () => {
  it("counts active time only for the open trade", () => {
    const s = new PlayStats("1.0", () => 0);
    s.input(0);
    play(s, 0, 1600); // in the town
    s.setTrade("garden");
    play(s, 1600, 11600);
    expect(s.data.trades.garden!.ms).toBeCloseTo(10_000, -2);
    expect(s.data.trades.town).toBeUndefined();
  });

  it("pauses while not counting, after long frame gaps and when idle", () => {
    const s = new PlayStats();
    s.setTrade("croft");
    s.input(0);
    play(s, 0, 1000, false); // menu open
    expect(s.data.trades.croft).toBeUndefined();
    s.tick(5000, true); // woke up after sleeping: the gap is not counted
    expect(s.data.trades.croft).toBeUndefined();
    s.input(5000);
    play(s, 5000, 5000 + IDLE_MS + 30_000);
    // Only the first IDLE_MS after the last input count.
    expect(s.data.trades.croft!.ms).toBeCloseTo(IDLE_MS, -2);
  });

  it("gives each payout the active time since the previous one", () => {
    let clock = 1000;
    const s = new PlayStats("0.1.0", () => clock);
    s.setTrade("garden");
    s.input(0);
    play(s, 0, 3200);
    s.payout({ herbs: 5 }, { herbs: 6 });
    play(s, 3200, 4800);
    clock = 2000;
    s.payout({ herbs: 5 }, { herbs: 5, fish: 1 });
    const [a, b] = s.payouts;
    expect(a).toMatchObject({ trade: "garden", n: 1, version: "0.1.0", at: 1000, base: { herbs: 5 }, got: { herbs: 6 } });
    expect(a!.ms).toBeCloseTo(3200, -2);
    expect(b!.n).toBe(2);
    expect(b!.ms).toBeCloseTo(1600, -2);
    const t = s.data.trades.garden!;
    expect(t.openMs).toBe(0);
    expect(t.got).toEqual({ herbs: 11, fish: 1 });
    // 12 resources in 4.8 s = 150 per minute.
    expect(perMinute(t)).toBeCloseTo(150, -1);
  });

  it("keeps a puzzle's time across visits", () => {
    const s = new PlayStats();
    s.input(0);
    s.setTrade("nets");
    play(s, 0, 1600);
    s.setTrade(null);
    play(s, 1600, 3200);
    s.setTrade("nets");
    play(s, 3200, 4800);
    s.payout({ fish: 1 }, { fish: 1 });
    expect(s.payouts[0]!.ms).toBeCloseTo(3200, -2);
  });

  it("caps the payout log but not the totals", () => {
    const s = new PlayStats();
    s.setTrade("orchard");
    for (let k = 0; k < MAX_PAYOUTS + 5; k++) s.payout({ fruit: 1 }, { fruit: 1 });
    expect(s.payouts).toHaveLength(MAX_PAYOUTS);
    expect(s.payouts[0]!.n).toBe(6);
    expect(s.data.trades.orchard!.payouts).toBe(MAX_PAYOUTS + 5);
  });

  it("saves, loads and clears through the store", async () => {
    const store = new MemoryStore();
    const s = new PlayStats();
    await s.load(store);
    s.setTrade("bakery");
    s.input(0);
    play(s, 0, 800);
    s.payout({ goods: 2 }, { goods: 3 });
    play(s, 800, 1600);
    await s.flush();
    const again = new PlayStats();
    await again.load(store);
    expect(again.data).toEqual(s.data);
    expect(again.payouts).toEqual(s.payouts);
    await again.clear();
    const third = new PlayStats();
    await third.load(store);
    expect(third.data.trades).toEqual({});
    expect(third.payouts).toEqual([]);
  });

  it("repairs bad stored data", () => {
    const d = parseStats({ since: 5, trades: { a: { ms: 10, openMs: 99, payouts: 1.5, got: { fish: 2, bogus: 3, herbs: -1 } }, b: 7 } });
    expect(d).toEqual({ since: 5, trades: { a: { ms: 10, openMs: 10, payouts: 1, base: {}, got: { fish: 2 } } } });
    expect(parseStats("nope", 42)).toEqual({ since: 42, trades: {} });
    expect(parsePayouts([{ trade: 3 }, null, { trade: "x", ms: -1 }])).toEqual([
      { at: 0, version: "", trade: "x", n: 0, ms: 0, base: {}, got: {} },
    ]);
  });

  it("exports a CSV with payouts and unpaid time", () => {
    const s = new PlayStats("0.1.0", () => Date.UTC(2026, 11, 3, 12));
    s.setTrade("garden");
    s.input(0);
    play(s, 0, 1600);
    s.payout({ herbs: 5 }, { herbs: 6, fish: 1 });
    s.setTrade("tavern");
    play(s, 1600, 2400);
    const lines = s.toCsv().trim().split("\n");
    const head = lines[0]!.split(",");
    expect(head.slice(0, 8)).toEqual(["kind", "time", "version", "trade", "payout", "active_ms", "base_total", "granted_total"]);
    expect(head).toContain("granted_fish");
    const cell = (line: string, col: string) => line.split(",")[head.indexOf(col)];
    expect(lines).toHaveLength(3);
    expect(cell(lines[1]!, "kind")).toBe("payout");
    expect(cell(lines[1]!, "time")).toBe("2026-12-03T12:00:00.000Z");
    expect(cell(lines[1]!, "base_total")).toBe("5");
    expect(cell(lines[1]!, "granted_total")).toBe("7");
    expect(cell(lines[1]!, "granted_herbs")).toBe("6");
    expect(cell(lines[2]!, "kind")).toBe("open");
    expect(cell(lines[2]!, "trade")).toBe("tavern");
    expect(Number(cell(lines[2]!, "active_ms"))).toBeGreaterThan(700);
  });
});
