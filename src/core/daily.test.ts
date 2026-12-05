// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { MAX_DAYS, MAX_FINDS, KEEPSAKES, SPOTS, collected, findsOn, newBeach, parseBeach, pickUp, washUp } from "./beach";
import { dayFromNumber, dayKey, dayNumber, isDayKey, springTide } from "./days";
import {
  MAX_HEARTS, STORIES, STORY_AT, askText, canGive, giveFavour, newFavours, offerFavour, parseFavours, storiesOf,
  type OpenTrade,
} from "./favours";
import { CHARACTERS } from "./characters";
import { RESOURCE_IDS, emptyWallet } from "./resources";
import { newGameState, parseState } from "./state";
import { GLYPH_ORDER, wrapText } from "../engine/font";

/** Characters of `text` the pixel font can't draw. */
export function unprintable(text: string): string[] {
  return [...new Set([...text].filter((ch) => !GLYPH_ORDER.includes(ch)))];
}

describe("days", () => {
  it("counts days across months and years", () => {
    expect(dayKey(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
    expect(dayNumber("2026-03-01") - dayNumber("2026-02-28")).toBe(1);
    expect(dayNumber("2027-01-01") - dayNumber("2026-12-31")).toBe(1);
    expect(dayFromNumber(dayNumber("2024-02-29"))).toBe("2024-02-29");
    expect(isDayKey("2026-02-30")).toBe(false);
    expect(isDayKey("tomorrow")).toBe(false);
  });

  it("has spring tides around new and full moon only", () => {
    // New moon 2024-04-08, full moon 2024-04-23, first quarter 2024-04-15.
    expect(springTide("2024-04-08")).toBe(true);
    expect(springTide("2024-04-23")).toBe(true);
    expect(springTide("2024-04-15")).toBe(false);
    let spring = 0;
    for (let d = 0; d < 365; d++) if (springTide(dayFromNumber(dayNumber("2026-01-01") + d))) spring++;
    expect(spring).toBeGreaterThan(40);
    expect(spring).toBeLessThan(120);
  });
});

describe("beach", () => {
  it("has a keepsake of every rarity, each with a gift and a line that fits", () => {
    expect(new Set(KEEPSAKES.map((k) => k.id)).size).toBe(KEEPSAKES.length);
    for (const r of [0, 1, 2]) expect(KEEPSAKES.some((k) => k.rarity === r)).toBe(true);
    for (const k of KEEPSAKES) {
      expect(Object.keys(k.gift).length, k.id).toBeGreaterThan(0);
      expect(wrapText(k.about, 132).length, k.id).toBeLessThanOrEqual(3);
      expect(unprintable(k.name + k.about), k.id).toEqual([]);
    }
  });

  it("washes up a day's finds once, from the date alone", () => {
    const a = newBeach();
    expect(washUp(a, "2026-12-05")).toBe(findsOn("2026-12-05"));
    expect(washUp(a, "2026-12-05")).toBe(0);
    const b = newBeach();
    washUp(b, "2026-12-05");
    expect(b.finds).toEqual(a.finds);
    expect(new Set(a.finds.map((f) => f.x)).size).toBe(a.finds.length);
    for (const f of a.finds) expect(SPOTS).toContain(f.x);
  });

  it("keeps a few missed days, and never more than fit on the sand", () => {
    const b = newBeach();
    washUp(b, "2026-12-01");
    b.finds = [];
    const n = washUp(b, "2026-12-09");
    let want = 0;
    for (let d = 0; d < MAX_DAYS; d++) want += findsOn(dayFromNumber(dayNumber("2026-12-09") - d));
    expect(n).toBe(Math.min(MAX_FINDS, want));
    expect(washUp(b, "2026-12-20")).toBe(0);
    expect(b.finds.length).toBe(MAX_FINDS);
  });

  it("brings nothing when the clock goes back", () => {
    const b = newBeach();
    washUp(b, "2026-12-05");
    b.finds = [];
    expect(washUp(b, "2026-12-01")).toBe(0);
    expect(b.day).toBe("2026-12-05");
  });

  it("collects finds, the first of a kind as new", () => {
    const b = newBeach();
    washUp(b, "2026-12-05");
    const f = b.finds[0]!;
    const got = pickUp(b, f.x)!;
    expect(got.keepsake.id).toBe(f.id);
    expect(got.first).toBe(true);
    expect(collected(b)).toBe(1);
    expect(pickUp(b, f.x)).toBeNull();
    b.finds.push({ ...f });
    expect(pickUp(b, f.x)!.first).toBe(false);
    expect(b.found[f.id]).toBe(2);
  });

  it("finds rare things now and then", () => {
    const b = newBeach();
    const seen = new Set<number>();
    for (let d = 0; d < 200; d++) {
      b.finds = [];
      washUp(b, dayFromNumber(dayNumber("2026-01-01") + d));
      for (const f of b.finds) seen.add(KEEPSAKES.find((k) => k.id === f.id)!.rarity);
    }
    expect([...seen].sort()).toEqual([0, 1, 2]);
  });

  it("survives a save round trip and drops nonsense", () => {
    const s = newGameState();
    washUp(s.daily.beach, "2026-12-05");
    pickUp(s.daily.beach, s.daily.beach.finds[0]!.x);
    const back = parseState(JSON.parse(JSON.stringify(s)));
    expect(back.daily.beach).toEqual(s.daily.beach);
    const bad = parseBeach({ day: "soon", finds: [{ id: "unicorn", x: 6 }, { id: "cockle", x: 7 }, { id: "cockle", x: 6, y: 9 }], found: { cockle: -1, kelp: 2 } });
    expect(bad).toEqual({ day: "", finds: [{ id: "cockle", x: 6, y: 0 }], found: { kelp: 2 } });
  });
});

const trade = (building: string, produces: OpenTrade["produces"], stage = 1): OpenTrade => ({ building, produces, stage });
const TWO = [trade("workshop", ["timber", "iron", "cloth"]), trade("boardwalk", ["fish"])];

describe("favours", () => {
  it("start with a second trade, at most one a day and one at a time", () => {
    const s = newFavours();
    expect(offerFavour(s, "2026-12-05", TWO.slice(0, 1))).toBeNull();
    const f = offerFavour(s, "2026-12-05", TWO)!;
    expect(f).not.toBeNull();
    expect(offerFavour(s, "2026-12-06", TWO)).toBeNull();
    const w = emptyWallet();
    w[f.want] = f.n;
    expect(giveFavour(s, w, "2026-12-06")).not.toBeNull();
    expect(offerFavour(s, "2026-12-06", TWO)).toBeNull();
    expect(offerFavour(s, "2026-12-07", TWO)).not.toBeNull();
  });

  it("asks for what the keeper's own trade doesn't make, and pays back more in what it does", () => {
    for (let d = 0; d < 30; d++) {
      const s = newFavours();
      const f = offerFavour(s, dayFromNumber(dayNumber("2026-01-01") + d), TWO)!;
      const own = f.keeper === "hobb" ? TWO[0]! : TWO[1]!;
      expect(own.produces).not.toContain(f.want);
      const back = Object.entries(f.pay).reduce((a, [id, n]) => (expect(own.produces).toContain(id), a + n!), 0);
      expect(back).toBeGreaterThan(f.n);
    }
  });

  it("waits until it can be given, then pays and grows the friendship", () => {
    const s = newFavours();
    const f = offerFavour(s, "2026-12-05", TWO)!;
    const w = emptyWallet();
    w[f.want] = f.n - 1;
    expect(canGive(s, w)).toBe(false);
    expect(giveFavour(s, w, "2026-12-05")).toBeNull();
    w[f.want] = f.n;
    const g = giveFavour(s, w, "2026-12-09")!;
    expect(w[f.want]).toBe(0);
    for (const [id, n] of Object.entries(f.pay)) expect(w[id as keyof typeof w]).toBe(n);
    expect(g.hearts).toBe(1);
    expect(g.story).toBe(STORIES[f.keeper]![0]);
    expect(s.open).toBeNull();
  });

  it("asks someone else next, the least befriended first", () => {
    const s = newFavours();
    const w = emptyWallet();
    for (const id of RESOURCE_IDS) w[id] = 1e6;
    const who: string[] = [];
    for (let d = 0; d < 6; d++) {
      const f = offerFavour(s, dayFromNumber(dayNumber("2026-12-01") + d), TWO)!;
      who.push(f.keeper);
      giveFavour(s, w, dayFromNumber(dayNumber("2026-12-01") + d));
    }
    for (let i = 1; i < who.length; i++) expect(who[i]).not.toBe(who[i - 1]);
    expect(s.hearts).toEqual({ hobb: 3, lowen: 3 });
    expect(storiesOf(s, "hobb")).toEqual(STORIES.hobb!.slice(0, 2));
  });

  it("stops at full friendship, with every story told", () => {
    const s = newFavours();
    s.hearts.hobb = MAX_HEARTS;
    expect(storiesOf(s, "hobb").length).toBe(STORY_AT.length);
  });

  it("has three stories for every keeper, and asks that fit the sheet", () => {
    for (const c of CHARACTERS) {
      expect(STORIES[c.id], c.id).toHaveLength(3);
      for (const t of STORIES[c.id]!) expect(unprintable(t), t).toEqual([]);
    }
    for (const want of RESOURCE_IDS) {
      for (const c of CHARACTERS) {
        const text = `${c.name}: ${askText({ keeper: c.id, want, n: 35, pay: {} })}`;
        expect(wrapText(text, 180 - 44 - 6).length, text).toBeLessThanOrEqual(3);
        expect(unprintable(text), text).toEqual([]);
      }
    }
  });

  it("survives a save round trip", () => {
    const s = newGameState();
    offerFavour(s.daily.favours, "2026-12-05", TWO);
    s.daily.favours.hearts.posy = 4;
    expect(parseState(JSON.parse(JSON.stringify(s))).daily.favours).toEqual(s.daily.favours);
    expect(parseFavours({ open: { keeper: "nobody", want: "fish", n: 5 }, hearts: { hobb: 99 } }).hearts.hobb).toBe(MAX_HEARTS);
  });
});

describe("tide puzzle", () => {
  const OPEN = ["workshop", "orchard", "nets", "garden", "tavern"];

  it("picks a trade for the day from the date, never a running board", async () => {
    const { NOT_TIDAL, newTide, tideOn } = await import("./tide");
    const seen = new Set<string>();
    for (let d = 0; d < 60; d++) {
      const s = newTide();
      const day = dayFromNumber(dayNumber("2026-01-01") + d);
      expect(tideOn(s, day, OPEN)).toBe(true);
      expect(NOT_TIDAL).not.toContain(s.trade);
      seen.add(s.trade);
      const again = newTide();
      tideOn(again, day, OPEN);
      expect(again.trade).toBe(s.trade);
    }
    expect(seen.size).toBe(3);
  });

  it("keeps the day's trade, and waits for one when none can host it", async () => {
    const { newTide, tideOn } = await import("./tide");
    const s = newTide();
    tideOn(s, "2026-12-05", ["workshop"]);
    expect(s.trade).toBe("");
    expect(tideOn(s, "2026-12-05", ["workshop", "nets"])).toBe(true);
    expect(s.trade).toBe("nets");
    expect(tideOn(s, "2026-12-05", ["workshop", "nets", "garden", "tavern"])).toBe(false);
    expect(s.trade).toBe("nets");
  });

  it("is solved once, stamps the logbook, and comes back the next day", async () => {
    const { newTide, solveTide, tideOn, tideOpen } = await import("./tide");
    const s = newTide();
    tideOn(s, "2026-12-05", OPEN);
    s.puzzle = { some: "state" };
    expect(tideOpen(s, "2026-12-05", s.trade)).toBe(true);
    expect(solveTide(s)).toBe(true);
    expect(solveTide(s)).toBe(false);
    expect(s.stamps).toBe(1);
    expect(tideOpen(s, "2026-12-05", s.trade)).toBe(false);
    tideOn(s, "2026-12-06", OPEN);
    expect(s.solved).toBe(false);
    expect(s.puzzle).toBeNull();
    expect(s.stamps).toBe(1);
  });

  it("survives a save round trip", async () => {
    const { tideOn, solveTide } = await import("./tide");
    const s = newGameState();
    tideOn(s.daily.tide, "2026-12-05", OPEN);
    solveTide(s.daily.tide);
    expect(parseState(JSON.parse(JSON.stringify(s))).daily.tide).toEqual(s.daily.tide);
  });
});

describe("seasons", () => {
  it("follow the calendar", async () => {
    const { seasonOf } = await import("./seasons");
    expect(["2026-03-01", "2026-06-30", "2026-09-15", "2026-12-05", "2027-02-28"].map(seasonOf)).toEqual(["spring", "summer", "autumn", "winter", "winter"]);
  });

  it("bring their own keepsakes, and only then", async () => {
    const { SEASONS, seasonOf } = await import("./seasons");
    for (const season of SEASONS) expect(KEEPSAKES.filter((k) => k.season === season).length, season).toBeGreaterThanOrEqual(2);
    const seen = new Set<string>();
    const b = newBeach();
    for (let d = 0; d < 730; d++) {
      b.finds = [];
      const day = dayFromNumber(dayNumber("2026-01-01") + d);
      washUp(b, day, seasonOf);
      for (const f of b.finds) {
        const k = KEEPSAKES.find((k) => k.id === f.id)!;
        if (k.season) expect(k.season, `${k.id} on ${day}`).toBe(seasonOf(day));
        seen.add(f.id);
      }
    }
    expect(seen.size).toBe(KEEPSAKES.length);
  });
});
