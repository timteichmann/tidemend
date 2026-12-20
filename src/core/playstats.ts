// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Play statistics for balancing rewards: how long each trade is actively
 * played and what it pays out. Everything stays on the device; the player can
 * export it as CSV from the menu (PLAY STATS).
 *
 * Only active time counts: a trade is open, the page is visible, the menu is
 * closed and the last input is less than IDLE_MS ago. Each payout records the
 * active time since that trade's previous payout, so for trades that pay once
 * per puzzle it is the time spent on that puzzle, even across several visits.
 */
import { addBundle, bundleSize } from "./economy";
import { migrateStats } from "./legacy";
import { RESOURCE_IDS, isResourceId, type Bundle } from "./resources";
import type { KeyValueStore } from "./storage";

/** A pause longer than this stops the clock (the first IDLE_MS of it still count). */
export const IDLE_MS = 60_000;
/** Frame gaps longer than this mean the page was asleep or throttled: not counted. */
const MAX_GAP_MS = 1000;
/** Oldest payouts are dropped beyond this; the per-trade totals keep everything. */
export const MAX_PAYOUTS = 3000;
/** Totals are saved at most this often while playing (payouts save right away). */
const SAVE_EVERY_MS = 15_000;

const TOTALS_KEY = "playstats";
const LOG_KEY = "playstats-log";

interface Payout {
  /** Wall-clock time of the payout (ms since epoch). */
  at: number;
  version: string;
  trade: string;
  /** 1 for the trade's first payout, then counting up. */
  n: number;
  /** Active time since the trade's previous payout. */
  ms: number;
  /** The trade's reward before Cove Works perks. */
  base: Bundle;
  /** What was actually granted, perks included. */
  got: Bundle;
}

export interface TradeTotals {
  /** All active time, including `openMs`. */
  ms: number;
  /** Active time since the last payout, not paid for yet. */
  openMs: number;
  payouts: number;
  base: Bundle;
  got: Bundle;
}

interface StatsData {
  /** When recording started (ms since epoch). */
  since: number;
  trades: Record<string, TradeTotals>;
}

function emptyStats(now = Date.now()): StatsData {
  return { since: now, trades: {} };
}

/** Granted resources per active minute (all resources counted alike), or 0 without time. */
export function perMinute(t: TradeTotals): number {
  return t.ms > 0 ? bundleSize(t.got) / (t.ms / 60_000) : 0;
}

export class PlayStats {
  data: StatsData;
  payouts: Payout[] = [];
  /** The trade being played, or null in the town. */
  trade: string | null = null;

  private lastTick: number | null = null;
  private lastInput = -Infinity;
  private lastSave = 0;
  private dirty = false;
  private store: KeyValueStore | null = null;

  constructor(
    private version = "",
    private wallClock: () => number = Date.now,
  ) {
    this.data = emptyStats(wallClock());
  }

  /** Reads saved stats and keeps saving to `store` from now on. */
  async load(store: KeyValueStore): Promise<void> {
    this.store = store;
    try {
      const totals: unknown = JSON.parse((await store.get(TOTALS_KEY)) ?? "null");
      const log: unknown = JSON.parse((await store.get(LOG_KEY)) ?? "null");
      migrateStats(totals, log);
      this.data = parseStats(totals, this.wallClock());
      this.payouts = parsePayouts(log);
    } catch (e) {
      console.warn("Could not read play stats, starting fresh", e);
      this.data = emptyStats(this.wallClock());
      this.payouts = [];
    }
  }

  setTrade(id: string | null): void {
    this.trade = id;
  }

  /** Any player input; `now` is a monotonic clock in ms (performance.now()). */
  input(now: number): void {
    this.lastInput = now;
  }

  /** Call every frame. `counting` is false while the menu is open or the page is hidden. */
  tick(now: number, counting: boolean): void {
    const last = this.lastTick;
    this.lastTick = now;
    if (last === null || !counting || !this.trade) return;
    const gap = now - last;
    if (gap <= 0 || gap > MAX_GAP_MS) return;
    const add = Math.min(now, this.lastInput + IDLE_MS) - last;
    if (add <= 0) return;
    const t = this.totals(this.trade);
    t.ms += add;
    t.openMs += add;
    this.dirty = true;
    if (now - this.lastSave >= SAVE_EVERY_MS) {
      this.lastSave = now;
      void this.saveTotals();
    }
  }

  /** Records a trade's payout: `base` is its own reward, `got` what was granted. */
  payout(base: Bundle, got: Bundle): void {
    const trade = this.trade ?? "unknown";
    const t = this.totals(trade);
    t.payouts++;
    t.base = addBundle(t.base, base);
    t.got = addBundle(t.got, got);
    this.payouts.push({
      at: this.wallClock(), version: this.version, trade, n: t.payouts, ms: Math.round(t.openMs),
      base: { ...base }, got: { ...got },
    });
    t.openMs = 0;
    if (this.payouts.length > MAX_PAYOUTS) this.payouts.splice(0, this.payouts.length - MAX_PAYOUTS);
    void this.saveAll();
  }

  /** Saves pending active time; call when the page is hidden or closed. */
  async flush(): Promise<void> {
    if (this.dirty) await this.saveTotals();
  }

  async clear(): Promise<void> {
    this.data = emptyStats(this.wallClock());
    this.payouts = [];
    await this.saveAll();
  }

  toCsv(): string {
    return statsCsv(this.data, this.payouts);
  }

  private totals(trade: string): TradeTotals {
    return (this.data.trades[trade] ??= { ms: 0, openMs: 0, payouts: 0, base: {}, got: {} });
  }

  private async saveTotals(): Promise<void> {
    this.dirty = false;
    await this.store?.set(TOTALS_KEY, JSON.stringify(this.data));
  }

  private async saveAll(): Promise<void> {
    await this.saveTotals();
    await this.store?.set(LOG_KEY, JSON.stringify(this.payouts));
  }
}

// ---- export ----

/**
 * One row per payout, then one "open" row per trade with active time not
 * paid for yet. Reward per active minute of a trade is
 * sum(granted_total) / sum(active_ms) * 60000 over its rows.
 */
function statsCsv(data: StatsData, payouts: readonly Payout[]): string {
  const head = [
    "kind", "time", "version", "trade", "payout", "active_ms", "base_total", "granted_total",
    ...RESOURCE_IDS.map((id) => `base_${id}`), ...RESOURCE_IDS.map((id) => `granted_${id}`),
  ];
  const row = (kind: string, at: number, version: string, trade: string, n: string, ms: number, base: Bundle, got: Bundle) => [
    kind, new Date(at).toISOString(), version, trade, n, String(Math.round(ms)),
    String(bundleSize(base)), String(bundleSize(got)),
    ...RESOURCE_IDS.map((id) => String(base[id] ?? 0)), ...RESOURCE_IDS.map((id) => String(got[id] ?? 0)),
  ];
  const lines = [head];
  for (const p of payouts) lines.push(row("payout", p.at, p.version, p.trade, String(p.n), p.ms, p.base, p.got));
  const last = payouts.length ? payouts[payouts.length - 1]!.at : data.since;
  for (const [trade, t] of Object.entries(data.trades)) {
    if (t.openMs >= 1) lines.push(row("open", last, "", trade, "", t.openMs, {}, {}));
  }
  return lines.map((cells) => cells.map(csvCell).join(",")).join("\n") + "\n";
}

function csvCell(s: string): string {
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// ---- parsing untrusted stored data ----

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
}

function bundle(v: unknown): Bundle {
  const out: Bundle = {};
  if (!isObj(v)) return out;
  for (const [id, n] of Object.entries(v)) if (isResourceId(id) && num(n) > 0) out[id] = Math.floor(num(n));
  return out;
}

export function parseStats(raw: unknown, now = Date.now()): StatsData {
  if (!isObj(raw)) return emptyStats(now);
  const trades: Record<string, TradeTotals> = {};
  if (isObj(raw.trades)) {
    for (const [id, t] of Object.entries(raw.trades)) {
      if (!isObj(t)) continue;
      const ms = num(t.ms);
      trades[id] = { ms, openMs: Math.min(ms, num(t.openMs)), payouts: Math.floor(num(t.payouts)), base: bundle(t.base), got: bundle(t.got) };
    }
  }
  return { since: num(raw.since) || now, trades };
}

export function parsePayouts(raw: unknown): Payout[] {
  if (!Array.isArray(raw)) return [];
  const out: Payout[] = [];
  for (const p of raw) {
    if (!isObj(p) || typeof p.trade !== "string") continue;
    out.push({
      at: num(p.at), version: typeof p.version === "string" ? p.version : "", trade: p.trade,
      n: Math.floor(num(p.n)), ms: num(p.ms), base: bundle(p.base), got: bundle(p.got),
    });
  }
  return out.slice(-MAX_PAYOUTS);
}
