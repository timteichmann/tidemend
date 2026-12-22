// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The daily things: every keepsake (shots/keepsakes.png), the beach with
 * finds on it (daily_beach.png) and the card of a first find
 * (daily_keepsake.png), a keeper's favour on the building's sheet, its
 * badge in town and the story told at a heart (daily_favour*.png). Run with `SHOTS=1 npx vitest run tools/shots-daily.test.ts`.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("daily screenshots", () => {
  it("renders every keepsake", async () => {
    (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
    await import("../src/art/keepsakes");
    const { Gfx } = await import("../src/engine/gfx");
    const { KEEPSAKES } = await import("../src/core/beach");
    const { keepsakeSprite } = await import("../src/art/keepsakes");
    const cols = 9;
    const CW = 12;
    const canvas = new FakeCanvas();
    canvas.width = cols * CW;
    canvas.height = Math.ceil((KEEPSAKES.length + 1) / cols) * CW;
    const g = new Gfx(canvas.getContext() as never, canvas.width, canvas.height);
    g.rect(0, 0, canvas.width, canvas.height, "e");
    [...KEEPSAKES.map((k) => keepsakeSprite(k.id)), "ks_unknown"].forEach((n, i) => {
      g.sprite(n, (i % cols) * CW + 2, Math.floor(i / cols) * CW + 2);
    });
    save("keepsakes", canvas, 8);
  });

  it("renders the beach and a first find", async () => {
    const kit = await shotKit();
    const { BUILDINGS } = await import("../src/core/buildings");
    const { pinHour } = await import("../src/town/daylight");
    const { pinDay } = await import("../src/core/days");
    const { SPOTS } = await import("../src/core/beach");
    pinHour(12);
    pinDay("2026-06-15");
    const s = kit.stage({ dt: 0.05 });
    s.game.state.restored = BUILDINGS.map((b) => b.id);
    s.game.state.works.seenLetter = true;
    s.game.state.seenIntro = true;
    s.game.goTown();
    s.step(0.2);
    const ids = ["cockle", "driftwood", "scallop", "glass_blue", "starfish", "bottle"];
    s.game.state.daily.beach.finds = ids.map((id, i) => ({ id, x: SPOTS[1 + i * 2]!, y: i % 3 }));
    s.step(0.1);
    s.render();
    const crop = new FakeCanvas();
    crop.width = 180;
    crop.height = 70;
    crop.getContext().drawImage(s.canvas, 0, s.canvas.height - 150, 180, 70, 0, 0, 180, 70);
    save("daily_beach", crop, 4);
    const town = s.scenes.current as unknown as { pickUpFind(x: number): void };
    town.pickUpFind(SPOTS[11]!);
    s.step(0.1);
    s.render();
    save("daily_keepsake", s.canvas);
  });

  it("renders a favour, its badge and a story", async () => {
    const kit = await shotKit();
    const { BUILDINGS } = await import("../src/core/buildings");
    const { pinHour } = await import("../src/town/daylight");
    const { pinDay } = await import("../src/core/days");
    pinHour(12);
    pinDay("2026-06-15");
    const s = kit.stage({ dt: 0.05 });
    const st = s.game.state;
    st.restored = BUILDINGS.map((b) => b.id);
    st.works.seenLetter = true;
    st.seenIntro = true;
    st.daily.beach.day = "2026-06-15";
    st.daily.favours.day = "2026-06-15";
    st.daily.favours.hearts = { posy: 2 };
    st.daily.favours.open = { keeper: "posy", want: "fish", n: 25, pay: { fruit: 20, herbs: 20 } };
    st.resources.fish = 40;
    s.game.goTown();
    s.step(0.2);
    s.render();
    const crop = new FakeCanvas();
    crop.width = 180;
    crop.height = 90;
    crop.getContext().drawImage(s.canvas, 0, 80, 180, 90, 0, 0, 180, 90);
    save("daily_favour_badge", crop, 4);
    const town = s.scenes.current as unknown as { setModal(m: unknown): void; giveFavour(b: unknown): void };
    town.setModal({ kind: "building", id: "orchard" });
    s.render();
    save("daily_favour", s.canvas);
    town.giveFavour(BUILDINGS.find((b) => b.id === "orchard"));
    s.step(0.1);
    s.render();
    save("daily_favour_story", s.canvas);
  });

  it("renders the logbook", async () => {
    const kit = await shotKit();
    const { BUILDINGS } = await import("../src/core/buildings");
    const { KEEPSAKES } = await import("../src/core/beach");
    const s = kit.stage({ dt: 0.05 });
    const st = s.game.state;
    st.restored = BUILDINGS.slice(0, 9).map((b) => b.id);
    st.seenIntro = true;
    KEEPSAKES.forEach((k, i) => { if (i % 3 !== 1) st.daily.beach.found[k.id] = 1 + (i % 4); });
    st.daily.favours.hearts = { posy: 3, hobb: 1, lowen: 5 };
    s.game.goTown();
    s.step(0.1);
    st.works.seenLetter = true;
    const town = s.scenes.current as unknown as {
      setModal(m: unknown): void;
      board: { tab: string; wheel(dy: number): void; logbook: { picked: string; tab: string; friend: string | null; reset(): void } };
    };
    const log = town.board.logbook;
    const shot = (name: string) => {
      town.setModal({ kind: "board" });
      s.render();
      save(name, s.canvas);
    };
    town.board.tab = "logbook";
    log.picked = "scallop";
    shot("daily_logbook");
    log.tab = "friends";
    shot("daily_logbook_friends");
    st.daily.tide.stamps = 13;
    log.tab = "tides";
    shot("daily_logbook_tides");
    // The finds page: some heirlooms found, one picked, and what the open trades have counted.
    const { HEIRLOOMS } = await import("../src/trades/heirlooms");
    HEIRLOOMS.forEach((h, i) => { if (i % 3 !== 2) st.heirlooms[h.id] = 1 + (i % 2); });
    st.finds = { golden: 3, moonwater: 1 };
    log.tab = "finds";
    st.catches = { mackerel: 3, dory: 1, plaice: 2, seahorse: 1 };
    (log as unknown as { pickedFind: unknown }).pickedFind = { kind: "catch", id: "dory" };
    shot("daily_logbook_finds");
    town.board.wheel(999);
    shot("daily_logbook_finds_scrolled");
    log.tab = "friends";
    log.friend = "lowen";
    log.reset();
    shot("daily_logbook_stories");
    // Every keeper met: the list scrolls, here to its end.
    st.restored = BUILDINGS.map((b) => b.id);
    log.friend = null;
    shot("daily_logbook_friends_all");
    town.board.wheel(999);
    shot("daily_logbook_friends_scrolled");
  });

  it("renders the tide puzzle on its sheet and in its trade", async () => {
    const kit = await shotKit();
    const { BUILDINGS } = await import("../src/core/buildings");
    const { getTrade } = await import("../src/trades/registry");
    const { pinHour } = await import("../src/town/daylight");
    const { pinDay } = await import("../src/core/days");
    pinHour(12);
    pinDay("2026-06-15");
    const s = kit.stage({ dt: 0.05, tradeScene: (g, id) => getTrade(id)?.createScene(g) ?? null });
    const st = s.game.state;
    st.restored = BUILDINGS.map((b) => b.id);
    st.works.seenLetter = true;
    st.seenIntro = true;
    st.seenGuides = ["nets"];
    st.daily.tide = { day: "2026-06-15", trade: "nets", solved: false, puzzle: null, stamps: 3 };
    st.daily.favours.day = "2026-06-15";
    st.daily.favours.open = { keeper: "lowen", want: "fruit", n: 20, pay: { fish: 30 } };
    s.game.goTown();
    s.step(0.2);
    const town = s.scenes.current as unknown as { setModal(m: unknown): void };
    town.setModal({ kind: "building", id: "netloft" });
    s.render();
    save("daily_tide_sheet", s.canvas);
    s.game.openTrade("nets", true);
    s.step(1);
    s.render();
    save("daily_tide_trade", s.canvas);
  });

  it("renders the town through the seasons", async () => {
    const kit = await shotKit();
    const { BUILDINGS } = await import("../src/core/buildings");
    const { pinHour } = await import("../src/town/daylight");
    const { pinDay } = await import("../src/core/days");
    const days = (process.env.SEASON_DAYS ?? "2026-04-20,2026-07-20,2026-10-20,2026-01-20").split(",");
    const hour = Number(process.env.SEASON_HOUR ?? 12);
    pinHour(hour);
    const out = new FakeCanvas();
    out.width = 184 * days.length;
    const shots: FakeCanvas[] = [];
    for (const day of days) {
      pinDay(day);
      const s = kit.stage({ dt: 0.05 });
      s.game.state.restored = BUILDINGS.map((b) => b.id);
      s.game.state.works.seenLetter = true;
      s.game.state.seenIntro = true;
      s.game.goTown();
      // Long enough for the snow and leaves to fill the air.
      for (let k = 0; k < 40; k++) s.step(0.5);
      s.render();
      shots.push(s.canvas);
    }
    out.height = shots[0]!.height;
    shots.forEach((c, k) => out.getContext().drawImage(c, 0, 0, 180, c.height, k * 184, 0, 180, c.height));
    save(hour === 12 ? "daily_seasons" : `daily_seasons_${hour}`, out, 2);
    // The last one close up: the snow on the roofs and in the air.
    const crop = new FakeCanvas();
    crop.width = 180;
    crop.height = 120;
    crop.getContext().drawImage(shots[shots.length - 1]!, 0, 40, 180, 120, 0, 0, 180, 120);
    save(hour === 12 ? "daily_seasons_zoom" : `daily_seasons_zoom_${hour}`, crop, 4);
    pinDay(null);
  });
});
