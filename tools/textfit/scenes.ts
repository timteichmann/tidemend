// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Every scene the text fit check (tools/textfit.ts) looks at, and the data
 * states it looks at them in: normal play, and worst cases (the widest names
 * each trade deals, every counter at 9,999, 99,999 or 999,999, every
 * resource at once).
 *
 * A scene is a function that sets up a game and calls `shot` for each screen
 * it wants judged. Shared by the tests beside it: the sweep (`npm run textfit`,
 * see run.ts) and quick.test.ts (in `npm test`).
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import type { FakeCanvas } from "../fakeCanvas";
import { describeFinding, TextWatch, type Finding, type Size } from "../textfit";

/** A data state: what a fresh game is filled with before a scene opens. */
export interface Data {
  name: string;
  /** Every resource in the wallet (and every counter like it). */
  count: number;
  /** Swap every name and order in a trade's state for the widest it deals. */
  widest: boolean;
}

export const DATA: readonly Data[] = [
  { name: "normal", count: 120, widest: false },
  { name: "names", count: 120, widest: true },
  { name: "9999", count: 9999, widest: true },
  { name: "99999", count: 99999, widest: true },
  { name: "999999", count: 999999, widest: true },
];

/** The worst case the quick test uses. */
export const WORST: Data = DATA[DATA.length - 1]!;

type Kit = Awaited<ReturnType<typeof import("../shotkit")["shotKit"]>>;
type Stage = ReturnType<Kit["stage"]>;

export interface Ctx {
  /** A fresh game at the current size, filled with the data state. */
  setup(o?: { restored?: "none" | "all" | number }): Stage;
  /** Render and judge what is on screen; `extra` draws overlays (the guide, the menu) on top. */
  shot(s: Stage, label: string, extra?: (s: Stage) => void): void;
  /** Open a trade at `stage`, with the data state's widest names in it. */
  openTrade(s: Stage, id: string, stage: number, o?: { tide?: boolean; saved?: Record<string, unknown> }): void;
  data: Data;
}

export interface SceneDef {
  name: string;
  run(c: Ctx): Promise<void> | void;
}

// ---- the widest strings each trade deals ----

/** For each trade: key name -> every display string dealt under it. */
let dealt: Map<string, Map<string, Set<string>>> | null = null;
let tr: (s: string) => string = (s) => s;
let width: (s: string) => number = (s) => s.length;

/** Deal many puzzles of every trade and note the display strings under each key (once), and load what widen() needs. */
async function prepare(seeds: number): Promise<void> {
  const { t } = await import("../../src/engine/i18n");
  const { textWidth } = await import("../../src/engine/font");
  tr = (s) => t(s);
  width = (s) => textWidth(s);
  if (dealt) return;
  const { DE } = await import("../../src/lang/de");
  const { MAKERS } = await import("../pacing/model");
  dealt = new Map();
  const shown = (v: string) => v in DE;
  for (const [trade, makers] of Object.entries(MAKERS)) {
    const keys = new Map<string, Set<string>>();
    const walk = (o: unknown, depth: number) => {
      if (depth > 6 || typeof o !== "object" || o === null) return;
      for (const [k, v] of Object.entries(o)) {
        if (typeof v === "string" && shown(v)) {
          let set = keys.get(k);
          if (!set) keys.set(k, (set = new Set()));
          set.add(v);
        } else walk(v, depth + 1);
      }
    };
    for (const make of makers) for (let stage = 1; stage <= 5; stage++) for (let i = 0; i < seeds; i++) walk(make(i * 7919 + stage, stage), 0);
    dealt.set(trade, keys);
  }
}

/** Swap each dealt display string in `o` for the widest of its key, as shown in the current language. */
function widen(trade: string, o: unknown): void {
  const keys = dealt?.get(trade);
  if (!keys) return;
  const widest = new Map<string, string>();
  for (const [k, set] of keys) widest.set(k, [...set].reduce((a, b) => (width(tr(b)) > width(tr(a)) ? b : a)));
  const walk = (x: unknown, depth: number) => {
    if (depth > 6 || typeof x !== "object" || x === null) return;
    const r = x as Record<string, unknown>;
    for (const [k, v] of Object.entries(r)) {
      if (typeof v === "string" && widest.has(k) && keys.get(k)!.has(v)) r[k] = widest.get(k);
      else walk(v, depth + 1);
    }
  };
  walk(o, 0);
}

// ---- toasts ----

/** Every toast the game shows, with its blanks filled with the widest names and numbers. */
async function toastTexts(): Promise<string[]> {
  const { t } = await import("../../src/engine/i18n");
  const { textWidth } = await import("../../src/engine/font");
  const { BUILDINGS } = await import("../../src/core/buildings");
  const { WORKS } = await import("../../src/core/works");
  const { DECOR } = await import("../../src/core/decor");
  const { ANIMALS } = await import("../../src/core/animals");
  const { CHARACTERS } = await import("../../src/core/characters");
  const { TRADES } = await import("../../src/trades/registry");
  const widest = (names: string[]) => names.map((n) => t(n)).reduce((a, b) => (textWidth(b) > textWidth(a) ? b : a));
  const name = widest([...BUILDINGS, ...WORKS, ...DECOR, ...ANIMALS, ...CHARACTERS].map((x) => x.name));
  const fill: Record<string, string> = {
    name, trade: widest(TRADES.map((x) => x.name)), n: "99", stage: "5", stages: "5", tiers: "3", pct: "99",
    pay: "+999 timber, +999 ironwork",
  };
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const f of readdirSync(dir)) {
      const p = `${dir}/${f}`;
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith(".ts") && !p.endsWith(".test.ts")) files.push(p);
    }
  };
  walk("src");
  const out = new Set<string>();
  for (const f of files) {
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line.includes("toasts.show(")) continue;
      for (const m of line.matchAll(/\bt\("([^"]+)"|tn\([^,]+, "([^"]+)", "([^"]+)"/g)) {
        for (const s of [m[1], m[2], m[3]]) if (s) out.add(t(s, fill));
      }
    }
    // What a failed import says (shown as a toast).
    if (/core\/(files|saves)\.ts$/.test(f)) for (const m of readFileSync(f, "utf8").matchAll(/new Error\("([^"]+)"\)/g)) out.add(t(m[1]!));
  }
  return [...out];
}

// ---- the scenes ----

type Town = {
  setModal(m: unknown): void;
  layout(): void;
  board: { tab: string; wheel(dy: number): void; logbook: { tab: string; picked: string; friend: string | null; reset(): void }; animals: { pick: string | null } };
  decor: { open(): void; tapMap(s: string | null): void; pick: string | null };
};

const town = (s: Stage) => s.scenes.current as unknown as Town;

export async function scenes(): Promise<SceneDef[]> {
  const { BUILDINGS } = await import("../../src/core/buildings");
  const { WORKS } = await import("../../src/core/works");
  const { DECOR, DECOR_SPOTS } = await import("../../src/core/decor");
  const { KEEPSAKES } = await import("../../src/core/beach");
  const { STORIES, STORY_AT } = await import("../../src/core/favours");
  const { keeperOf } = await import("../../src/core/characters");
  const { TRADES } = await import("../../src/trades/registry");
  const { HEIRLOOMS } = await import("../../src/trades/heirlooms");
  const { NOT_TIDAL } = await import("../../src/core/tide");
  const { celebrateMastery } = await import("../../src/menu/mastery");
  const { MASTERY_TIERS, masteryAt } = await import("../../src/core/mastery");
  const toasts = await toastTexts();

  const list: SceneDef[] = [];
  const add = (name: string, run: SceneDef["run"]) => list.push({ name, run });

  // The town.
  add("town intro", (c) => {
    const s = c.setup({ restored: "none" });
    s.state.seenIntro = false;
    s.game.goTown();
    s.step(1);
    c.shot(s, "intro");
  });
  add("town derelict", (c) => {
    const s = c.setup({ restored: "none" });
    s.game.goTown();
    s.step(1);
    c.shot(s, "derelict");
  });
  add("town restored", (c) => {
    const s = c.setup({ restored: "all" });
    const st = s.state;
    st.works.done = WORKS.length;
    st.works.festivals = 3;
    st.decor.owned = DECOR.map((d) => d.id);
    DECOR_SPOTS.forEach((sp, i) => (st.decor.placed[sp.id] = DECOR[i % DECOR.length]!.id));
    s.game.goTown();
    s.step(1);
    c.shot(s, "restored");
  });
  add("town letter", (c) => {
    const s = c.setup({ restored: 4 });
    s.state.works.seenLetter = false;
    s.game.goTown();
    s.step(1);
    c.shot(s, "letter");
  });
  add("notice board", (c) => {
    const s = c.setup({ restored: 6 });
    const st = s.state;
    st.works.given = { ...st.works.given, timber: Math.min(st.resources.timber, 400), iron: 30 };
    s.game.goTown();
    s.step(1);
    const tw = town(s);
    for (const tab of ["works", "exchange"]) {
      tw.board.tab = tab;
      tw.setModal({ kind: "board" });
      c.shot(s, tab);
    }
    tw.board.tab = "animals";
    s.state.animals = ["dog", "ginger"];
    for (const pick of [null, "sheep", "hedgehog", "owl"]) {
      tw.board.animals.pick = pick;
      tw.setModal({ kind: "board" });
      c.shot(s, `animals ${pick ?? "list"}`);
    }
  });
  add("notice board festivals", (c) => {
    const s = c.setup({ restored: "all" });
    s.state.works.done = WORKS.length;
    s.state.works.festivals = c.data.count > 1000 ? 99 : 3;
    s.game.goTown();
    s.step(1);
    const tw = town(s);
    tw.board.tab = "works";
    tw.setModal({ kind: "board" });
    c.shot(s, "festival");
  });
  add("logbook", (c) => {
    const s = c.setup({ restored: 9 });
    const st = s.state;
    const big = c.data.count > 1000;
    KEEPSAKES.forEach((k, i) => { if (big || i % 3 !== 1) st.daily.beach.found[k.id] = big ? 999 : 1 + (i % 4); });
    st.daily.favours.hearts = big ? Object.fromEntries(BUILDINGS.map((b) => [keeperOf(b.id)?.id ?? "", 5])) : { posy: 3, hobb: 1, lowen: 5 };
    st.daily.tide.stamps = big ? 9999 : 13;
    HEIRLOOMS.forEach((h, i) => { if (big || i % 3 !== 2) st.heirlooms[h.id] = big ? 999 : 1 + (i % 2); });
    st.finds = big ? { golden: 9999, moonwater: 9999 } : { golden: 3, moonwater: 1 };
    st.catches = big ? { mackerel: 9999, dory: 9999, plaice: 9999, seahorse: 9999 } : { mackerel: 3, dory: 1, plaice: 2, seahorse: 1 };
    s.game.goTown();
    s.step(0.2);
    const tw = town(s);
    const log = tw.board.logbook;
    const show = (label: string) => {
      tw.setModal({ kind: "board" });
      c.shot(s, label);
    };
    tw.board.tab = "logbook";
    for (const k of KEEPSAKES) {
      log.tab = "keepsakes";
      log.picked = k.id;
      show(`keepsake ${k.id}`);
    }
    for (const tab of ["friends", "tides", "finds"]) {
      log.tab = tab;
      show(tab);
      tw.board.wheel(999);
      show(`${tab} scrolled`);
      tw.board.wheel(-999);
    }
    log.tab = "finds";
    for (const h of HEIRLOOMS) {
      (log as unknown as { pickedFind: unknown }).pickedFind = { kind: "heirloom", id: h.id };
      show(`heirloom ${h.id}`);
    }
    for (const id of Object.keys(st.catches)) {
      (log as unknown as { pickedFind: unknown }).pickedFind = { kind: "catch", id };
      show(`catch ${id}`);
    }
    for (const id of Object.keys(st.finds)) {
      (log as unknown as { pickedFind: unknown }).pickedFind = { kind: "find", id };
      show(`find ${id}`);
    }
    st.restored = BUILDINGS.map((b) => b.id);
    log.tab = "friends";
    for (const keeper of Object.keys(STORIES)) {
      st.daily.favours.hearts[keeper] = 5;
      log.friend = keeper;
      log.reset();
      show(`stories ${keeper}`);
      tw.board.wheel(999);
      show(`stories ${keeper} scrolled`);
    }
  });
  add("decorating", (c) => {
    const s = c.setup({ restored: "all" });
    s.state.decor.owned = DECOR.map((d) => d.id);
    s.state.decor.placed = { fold: "bench" };
    s.game.goTown();
    s.step(1);
    const tw = town(s);
    tw.decor.open();
    tw.setModal({ kind: "decor" });
    c.shot(s, "spots");
    for (const d of DECOR) {
      tw.decor.tapMap(DECOR_SPOTS[1]!.id);
      tw.decor.pick = d.id;
      tw.layout();
      c.shot(s, `tray ${d.id}`);
    }
    s.state.decor.owned = ["bench"];
    tw.decor.tapMap(DECOR_SPOTS[2]!.id);
    tw.decor.pick = DECOR[DECOR.length - 1]!.id;
    tw.layout();
    c.shot(s, "tray locked");
  });
  add("works finished", (c) => {
    const s = c.setup({ restored: "all" });
    s.game.goTown();
    s.step(1);
    const tw = town(s);
    for (const work of WORKS) {
      tw.setModal({ kind: "finished", f: { kind: "work", work } });
      c.shot(s, `work ${work.id}`);
    }
    tw.setModal({ kind: "finished", f: { kind: "festival", n: c.data.count > 1000 ? 99 : 1 } });
    c.shot(s, "festival");
  });
  add("keepsake found", (c) => {
    const s = c.setup({ restored: "all" });
    s.game.goTown();
    s.step(1);
    const tw = town(s);
    for (const [i, k] of KEEPSAKES.entries()) {
      tw.setModal({ kind: "keepsake", id: k.id, hint: i === 0 ? "The tide brings more every day." : null });
      c.shot(s, k.id);
    }
  });
  add("keeper stories", (c) => {
    const s = c.setup({ restored: "all" });
    s.game.goTown();
    s.step(1);
    const tw = town(s);
    for (const [keeper, texts] of Object.entries(STORIES)) {
      texts.forEach((text, i) => {
        tw.setModal({ kind: "story", keeper, hearts: STORY_AT[i], text });
        c.shot(s, `${keeper} ${i + 1}`);
      });
    }
  });
  add("building sheets", (c) => {
    for (const b of BUILDINGS) {
      // Derelict (or, for the Workshop, at its first stage).
      {
        const s = c.setup({ restored: "none" });
        s.game.goTown();
        s.step(0.2);
        town(s).setModal({ kind: "building", id: b.id });
        c.shot(s, `${b.id} derelict, gift`);
      }
      // ... and once the gift is used, with its recipes.
      if (!b.startsRestored) {
        const s = c.setup({ restored: "none" });
        s.state.restored.push(BUILDINGS.find((x) => !x.startsRestored && x !== b)!.id);
        s.game.goTown();
        s.step(0.2);
        town(s).setModal({ kind: "building", id: b.id });
        c.shot(s, `${b.id} derelict`);
      }
      for (const stage of [1, 5]) {
        const s = c.setup({ restored: "all" });
        const st = s.state;
        st.stages[b.id] = stage;
        const trade = b.unlocksTrade;
        if (trade && stage === 5) {
          st.mastery[trade] = masteryAt(trade)[MASTERY_TIERS - 1]!;
          if (!NOT_TIDAL.includes(trade)) st.daily.tide = { day: "2026-06-15", trade, solved: false, puzzle: null, stamps: 3 };
        }
        const keeper = keeperOf(b.id);
        if (keeper && stage === 1) {
          st.daily.favours.day = "2026-06-15";
          st.daily.favours.open = { keeper: keeper.id, want: "fish", n: c.data.count > 1000 ? 995 : 25, pay: { fruit: 20, herbs: 20 } };
        }
        s.game.goTown();
        s.step(0.2);
        town(s).setModal({ kind: "building", id: b.id });
        c.shot(s, `${b.id} stage ${stage}`);
      }
    }
  });
  add("menu over the town", (c) => {
    const s = c.setup({ restored: "all" });
    s.game.goTown();
    s.step(0.5);
    menuPages(c, s, "town");
  });
  add("toasts", (c) => {
    const s = c.setup({ restored: "all" });
    s.game.goTown();
    s.step(0.5);
    const tt = s.toasts as unknown as { show(t: string): void; items: unknown[] };
    for (const text of toasts) {
      // One at a time, each in full view.
      tt.items.length = 0;
      tt.show(text);
      s.toasts.update(0.4);
      c.shot(s, `toast "${text}"`);
    }
  });

  // The trades: stage 1 and 5, their introduction, the Tavern's tables, the tide puzzle, mastery.
  for (const trade of TRADES) {
    const tables = trade.id === "tavern" ? ["klondike", "tideturn", "pyramid", "squares"] : [null];
    for (const table of tables) {
      const label = table ? `${trade.id} ${table}` : trade.id;
      add(`trade ${label}`, (c) => {
        for (const stage of [1, 5]) {
          const s = c.setup({ restored: "all" });
          s.state.seenGuides = TRADES.map((t) => t.id).concat(TRADES.flatMap((t) => Object.keys(t.lessons ?? {}).map((k) => `${t.id}:${k}`)));
          c.openTrade(s, trade.id, stage, table ? { saved: { table } } : undefined);
          c.shot(s, `stage ${stage}`);
          if (stage === 5) menuPages(c, s, "trade");
        }
      });
      add(`intro ${label}`, (c) => {
        const s = c.setup({ restored: "all" });
        s.state.seenGuides = [];
        c.openTrade(s, trade.id, 1, table ? { saved: { table } } : undefined);
        if (table) s.game.tradeTopic = table;
        if (!s.game.guide.has(trade.id)) return;
        // The lesson's first word, typed out (every word's fit is checked in trades/registry.test.ts).
        s.game.guide.open(trade.id);
        for (let n = 0; n < 80; n++) {
          s.step(0.05);
          s.game.guide.update(0.05);
        }
        c.shot(s, "lesson", (x) => x.game.guide.draw(x.g));
      });
    }
    if (!NOT_TIDAL.includes(trade.id)) {
      add(`tide ${trade.id}`, (c) => {
        const s = c.setup({ restored: "all" });
        s.state.seenGuides = TRADES.map((t) => t.id);
        s.state.daily.tide = { day: "2026-06-15", trade: trade.id, solved: false, puzzle: null, stamps: 3 };
        c.openTrade(s, trade.id, 3, { tide: true });
        c.shot(s, "tide puzzle");
      });
    }
    add(`mastery ${trade.id}`, (c) => {
      for (let tier = 1; tier <= MASTERY_TIERS; tier++) {
        const s = c.setup({ restored: "all" });
        s.game.goTown();
        s.step(0.5);
        celebrateMastery(s.game, trade.id, tier);
        for (let k = 0; k < 120; k++) s.game.guide.update(0.05);
        const g = s.game.guide as unknown as { typed: number; layout(): void };
        g.typed = 9999;
        c.shot(s, `tier ${tier}`, (x) => x.game.guide.draw(x.g));
      }
    });
  }
  return list;
}

/** The menu's pages over whatever is open. */
function menuPages(c: Ctx, s: Stage, where: string): void {
  const menu = s.game.menu as unknown as { show(p: string): void; draw(g: unknown): void; open(): void };
  const stats = s.game.stats as unknown as { setTrade(id: string | null): void; payout(b: unknown, g: unknown): void };
  for (const p of ["menu", "settings", "confirmReset", "confirmImport", "confirmUnlock", "stage", "elsewhere", "unreadable", "about", "stats"]) {
    if (p === "stats") {
      for (const id of ["workshop", "orchard", "garden", "tavern", "lighthouse"]) {
        stats.setTrade(id);
        const n = Math.min(c.data.count, 99999);
        stats.payout({ timber: n, fish: n }, { timber: n, fish: n });
      }
      stats.setTrade(null);
    }
    menu.open();
    menu.show(p);
    c.shot(s, `${where} menu ${p}`, (x) => (x.game.menu as unknown as { draw(g: unknown): void }).draw(x.g));
  }
  (s.game.menu as unknown as { close(): void }).close();
}

/** Run every scene at one size, language and data state; return the findings. */
export async function runAll(
  kit: Kit,
  size: Size,
  lang: string,
  data: Data,
  only?: (name: string) => boolean,
  log?: (scene: string, shots: number) => void,
  onShot?: (canvas: FakeCanvas, scene: string, findings: Finding[]) => void,
  /** Puzzles dealt per trade and stage to find the widest names (fewer for a quick run). */
  seeds = 80,
): Promise<{ findings: Finding[]; shots: number; texts: number; baked: Set<string>; perScene: Record<string, number>; errors: string[] }> {
  const { getTrade } = await import("../../src/trades/registry");
  const { BUILDINGS } = await import("../../src/core/buildings");
  const { RESOURCE_IDS } = await import("../../src/core/resources");
  const { setLanguage } = await import("../../src/engine/i18n");
  const { caching } = await import("../../src/engine/bake");
  await import("../../src/lang");
  setLanguage(lang as "en" | "de");
  caching.on = false;
  const findings: Finding[] = [];
  const baked = new Set<string>();
  const perScene: Record<string, number> = {};
  const errors: string[] = [];
  let shots = 0;
  let texts = 0;
  let current = "";
  const seen = new Set<string>();
  const ctx: Ctx = {
    data,
    setup(o = {}) {
      const s = kit.stage({ w: size.w, h: size.h, dt: 0.05, tradeScene: (g, id) => getTrade(id)?.createScene(g) ?? null });
      const st = s.state;
      st.seenIntro = true;
      st.works.seenLetter = true;
      const r = o.restored ?? "all";
      st.restored = BUILDINGS.filter((b, i) => b.startsRestored || r === "all" || (typeof r === "number" && i < r)).map((b) => b.id);
      for (const id of st.restored) st.stages[id] ??= 1;
      for (const id of RESOURCE_IDS) st.resources[id] = data.count;
      if (data.count > 1000) for (const t of BUILDINGS) if (t.unlocksTrade) st.mastery[t.unlocksTrade] = data.count;
      return s;
    },
    shot(s, label, extra) {
      const watch = new TextWatch(s.canvas.getContext());
      watch.install();
      try {
        s.render();
        extra?.(s);
      } finally {
        watch.uninstall();
      }
      shots++;
      perScene[current] = (perScene[current] ?? 0) + 1;
      for (const b of watch.baked) baked.add(b);
      const found = watch.check(size.w, size.h, { scene: `${current}: ${label}`, lang, size: size.name, data: data.name });
      onShot?.(s.canvas, `${current}: ${label}`, found);
      for (const f of found) {
        // The same text failing the same way in the same scene counts once.
        const key = `${current}|${f.kind}|${f.text}|${f.otherText ?? ""}`;
        if (seen.has(key)) continue;
        seen.add(key);
        findings.push(f);
      }
      texts += watch.textsSeen;
    },
    openTrade(s, id, stage, o = {}) {
      const b = BUILDINGS.find((x) => x.unlocksTrade === id)!;
      s.state.stages[b.id] = stage;
      if (o.saved) s.state.trades[id] = { ...o.saved };
      s.game.openTrade(id, !!o.tide);
      s.step(1);
      if (data.widest && !o.tide) {
        const saved = s.state.trades[id];
        if (saved) {
          widen(id, saved);
          s.game.goTown();
          s.game.openTrade(id);
          s.step(1);
        }
      }
    },
  };
  await prepare(seeds);
  for (const sc of await scenes()) {
    if (only && !only(sc.name)) continue;
    current = sc.name;
    const before = shots;
    try {
      await sc.run(ctx);
    } catch (e) {
      errors.push(`${sc.name} [${lang} ${size.name} ${data.name}]: ${(e as Error).stack?.split("\n").slice(0, 3).join(" | ")}`);
    }
    log?.(sc.name, shots - before);
  }
  return { findings, shots, texts, baked, perScene, errors };
}

export { describeFinding };
export type { FakeCanvas };
