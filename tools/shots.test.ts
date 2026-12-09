// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshot tool: renders scenes with a software canvas into shots/*.png so
 * art can be reviewed without a browser. Run with `npm run shots`.
 * Filmstrips put several frames of an animation side by side.
 */
import { describe, it } from "vitest";
import { FakeCanvas } from "./fakeCanvas";
import { H, save, shotKit } from "./shotkit";

describe.runIf(process.env.SHOTS)("screenshots", () => {
  it("renders", async () => {
    const kit = await shotKit();
    const { BUILDINGS } = await import("../src/core/buildings");
    const { Gfx } = await import("../src/engine/gfx");
    const { getTrade } = await import("../src/trades/registry");
    const { newWorkshop, idx, genSpot, COLS, ROWS, CHAINS, MAX_LEVEL } = await import("../src/trades/workshop/logic");
    const { BOARD_Y } = await import("../src/trades/workshop/scene");
    const { allSprites } = await import("../src/engine/sprites");
    const { pinHour } = await import("../src/town/daylight");
    pinHour(12); // the town at noon unless a shot asks for another hour
    const { pinMoon } = await import("../src/town/sky");
    pinMoon(0.5); // and a full moon at night
    const { pinDay } = await import("../src/core/days");
    pinDay("2026-06-15"); // in summer, the town as it always looked

    const setup = (h = H) => kit.stage({ h, dt: 0.05, tradeScene: (g, id) => getTrade(id)?.createScene(g) ?? null });

    /** Render `n` frames `dt` apart side by side. */
    function strip(name: string, s: ReturnType<typeof setup>, n: number, dt: number, crop = { y: 0, h: s.canvas.height }) {
      const out = new FakeCanvas();
      out.width = (180 + 4) * n;
      out.height = crop.h;
      for (let k = 0; k < n; k++) {
        s.render();
        out.getContext().drawImage(s.canvas, 0, crop.y, 180, crop.h, k * 184, 0, 180, crop.h);
        s.step(dt);
      }
      save(name, out);
    }

    // Town: derelict and fully restored.
    {
      const s = setup();
      s.game.goTown();
      s.step(1);
      strip("town_derelict", s, 3, 0.7);
      const r = setup();
      r.game.state.restored = BUILDINGS.map((b) => b.id);
      r.game.goTown();
      r.step(1);
      strip("town_restored", r, 3, 0.7);
    }

    // Cove Works: the letter, the board's two tabs, and the town with every work and three festivals.
    {
      const { WORKS } = await import("../src/core/works");
      const s = setup();
      s.game.state.restored = BUILDINGS.slice(0, 4).map((b) => b.id);
      s.game.state.resources = { timber: 12, iron: 3, cloth: 7, fruit: 20, herbs: 0, tincture: 2, goods: 5, fish: 9 };
      s.game.state.works.given = { ...s.game.state.works.given, timber: 4, iron: 8, fish: 2 };
      s.game.goTown();
      s.step(1);
      s.render();
      save("works_letter", s.canvas);
      const town = s.scenes.current as unknown as { setModal(m: unknown): void; board: { tab: string } };
      s.game.state.works.seenLetter = true;
      town.setModal({ kind: "board" });
      s.render();
      save("works_board", s.canvas);
      town.board.tab = "exchange";
      town.setModal({ kind: "board" });
      s.render();
      save("works_exchange", s.canvas);
      // The Animals tab: a few come, the sheep waiting for the Wool Croft, the hedgehog to bring in.
      s.game.state.animals = ["dog", "ginger", "gulls", "owl"];
      const tab = town as unknown as { board: { tab: string; animals: { pick: string | null } }; layout(): void };
      tab.board.tab = "animals";
      town.setModal({ kind: "board" });
      s.render();
      save("animals_tab", s.canvas);
      tab.board.animals.pick = "sheep";
      tab.layout();
      s.render();
      save("animals_home", s.canvas);
      s.game.state.resources = { ...s.game.state.resources, fruit: 80, herbs: 80 };
      tab.board.animals.pick = "hedgehog";
      tab.layout();
      s.render();
      save("animals_buy", s.canvas);
      const r = setup();
      r.game.state.restored = BUILDINGS.map((b) => b.id);
      r.game.state.works.done = WORKS.length;
      r.game.state.works.festivals = 3;
      r.game.state.works.seenLetter = true;
      r.game.goTown();
      r.step(1);
      strip("town_works", r, 3, 0.7);
    }

    // The town through the day: dawn, dusk, night, and a derelict night.
    {
      const { WORKS } = await import("../src/core/works");
      for (const [name, hour, all] of [["town_dawn", 6.5, true], ["town_dusk", 20, true], ["town_night", 23, true], ["town_night_derelict", 23, false]] as const) {
        pinHour(hour);
        const r = setup();
        if (all) {
          r.game.state.restored = BUILDINGS.map((b) => b.id);
          r.game.state.works.done = WORKS.length;
          r.game.state.works.festivals = 3;
          r.game.state.works.seenLetter = true;
        }
        r.game.goTown();
        r.step(1);
        strip(name, r, 2, 0.7);
      }
      // The sky's top through a day and a night, then the moon through a month.
      const sky = (name: string, frames: [number, number][]) => {
        const rows = 64;
        const out = new FakeCanvas();
        out.width = (180 + 4) * frames.length;
        out.height = rows;
        frames.forEach(([hour, phase], k) => {
          pinHour(hour);
          pinMoon(phase);
          const r = setup();
          r.game.goTown();
          r.step(1);
          r.render();
          out.getContext().drawImage(r.canvas, 0, 0, 180, rows, k * 184, 0, 180, rows);
        });
        save(name, out);
      };
      sky("town_sky_day", [[6.6, 0.5], [7.5, 0.5], [9, 0.5], [11, 0.5], [13.25, 0.5], [16, 0.5], [18.5, 0.5], [19.7, 0.5]]);
      sky("town_sky_night", [[20.4, 0.5], [21.5, 0.5], [23, 0.5], [1.25, 0.5], [3.5, 0.5], [5, 0.5], [6, 0.5]]);
      sky("town_moon_phases", [0.03, 0.1, 0.2, 0.25, 0.35, 0.5, 0.65, 0.75, 0.85, 0.97].map((p) => [1.25, p] as [number, number]));
      pinHour(12);
      pinMoon(0.5);
    }

    // Decorations: every spot filled by day, at night and in winter; the tray while decorating, under
    // a spot and over a low one; a trade's mastery on its sheet; and a keeper's thanks at a milestone.
    {
      const { DECOR, DECOR_SPOTS } = await import("../src/core/decor");
      const decorated = (h = H) => {
        const r = setup(h);
        const st = r.game.state;
        st.restored = BUILDINGS.map((b) => b.id);
        st.works.seenLetter = true;
        st.decor.owned = DECOR.map((d) => d.id);
        DECOR_SPOTS.forEach((sp, i) => (st.decor.placed[sp.id] = DECOR[(i * 3) % DECOR.length]!.id));
        st.decor.placed.board = "lantern";
        st.decor.placed.market = "oven";
        r.game.goTown();
        r.step(1);
        r.render();
        return r;
      };
      save("decor_town", decorated(320).canvas);
      pinHour(23);
      save("decor_town_night", decorated().canvas);
      pinHour(12);
      pinDay("2026-01-15");
      save("decor_town_winter", decorated().canvas);
      pinDay("2026-06-15");

      const r = setup();
      const st = r.game.state;
      st.restored = BUILDINGS.map((b) => b.id);
      st.works.seenLetter = true;
      st.resources = { timber: 300, iron: 30, cloth: 50, fruit: 40, herbs: 200, tincture: 10, goods: 120, fish: 9 };
      st.decor.owned = ["bench", "anvil"];
      st.decor.placed = { fold: "bench" };
      st.mastery = { workshop: 20, orchard: 95 };
      r.game.goTown();
      r.step(1);
      const town = r.scenes.current as unknown as {
        setModal(m: unknown): void; layout(): void; decor: { open(): void; tapMap(s: string | null): void; pick: string | null };
      };
      town.decor.open();
      town.setModal({ kind: "decor" });
      r.render();
      save("decor_spots", r.canvas);
      town.decor.tapMap("smithy");
      town.decor.pick = "tub";
      town.layout();
      r.render();
      save("decor_tray", r.canvas);
      town.decor.tapMap("loft");
      town.decor.pick = "sawhorse";
      town.layout();
      r.render();
      save("decor_tray_locked", r.canvas);
      town.setModal({ kind: "building", id: "orchard" });
      r.render();
      save("mastery_sheet", r.canvas);

      const { celebrateMastery } = await import("../src/menu/mastery");
      const m = setup();
      m.game.state.restored = BUILDINGS.map((b) => b.id);
      m.game.state.works.seenLetter = true;
      m.game.goTown();
      m.step(1);
      celebrateMastery(m.game, "garden", 2);
      // The stage runs the scenes only: the guide, which tells the keeper's word, is stepped and drawn here.
      for (let k = 0; k < 120; k++) m.game.guide.update(0.05);
      m.render();
      m.game.guide.draw(m.g);
      save("mastery_note", m.canvas);
    }

    // Workshop: a fresh dusty board, then a busier one.
    {
      const s = setup();
      s.game.openTrade("workshop");
      s.step(0.8);
      s.render();
      save("workshop_new", s.canvas);
      const live = (s.scenes.current as unknown as { s: ReturnType<typeof newWorkshop> }).s;
      const CELL = 24;
      const bx = (180 - COLS * CELL) / 2;
      const by = BOARD_Y + Math.floor((H - 320) / 2);
      const center = (i: number) => ({ x: bx + (i % COLS) * CELL + 12, y: by + Math.floor(i / COLS) * CELL + 12 });

      // Merge the starter pair right under the dust: sheets come off.
      s.scenes.pointerDown(center(idx(2, 3)));
      s.scenes.pointerMove({ x: center(idx(2, 3)).x + 8, y: center(idx(2, 3)).y });
      s.scenes.pointerMove(center(idx(3, 3)));
      s.scenes.pointerUp(center(idx(3, 3)));
      strip("workshop_uncover", s, 6, 0.08, { y: by - 6, h: 120 });

      // A busier board in a later game.
      let k = 0;
      live.dust.fill(false);
      for (let y = 0; y < ROWS - 1; y++) for (let x = 0; x < COLS; x++) {
        if ((x + y * 3) % 5 === 0) { live.cells[idx(x, y)] = null; continue; }
        live.cells[idx(x, y)] = { kind: "item", chain: CHAINS[k % CHAINS.length]!, level: 1 + (k % MAX_LEVEL) };
        k++;
      }
      for (const i of [idx(0, 0), idx(1, 0), idx(2, 0), idx(3, 0), idx(0, 1)]) { live.cells[i] = null; live.dust[i] = true; }
      s.step(1);
      strip("workshop", s, 2, 0.4);

      // Merge two level-4 items and watch the burst.
      const a = idx(0, 5), b = idx(2, 5);
      live.cells[a] = { kind: "item", chain: "iron", level: 4 };
      live.cells[b] = { kind: "item", chain: "iron", level: 4 };
      s.step(1);
      s.scenes.pointerDown(center(a));
      s.scenes.pointerMove({ x: center(a).x + 10, y: center(a).y });
      s.scenes.pointerMove(center(b));
      s.render();
      save("workshop_drag", s.canvas);
      s.scenes.pointerUp(center(b));
      strip("workshop_merge", s, 6, 0.05, { y: by + 90, h: 100 });

      // Deliver a ready order.
      const order = live.orders[0]!;
      order.wants.forEach((w, n) => { live.cells[idx(n, 5)] = { kind: "item", chain: w.chain, level: w.level }; });
      s.step(1);
      s.scenes.pointerDown({ x: 30, y: 40 });
      s.scenes.pointerUp({ x: 30, y: 40 });
      strip("workshop_deliver", s, 8, 0.12);
    }

    // Workshop later on: all five generators, beach finds on the board, and the
    // Whittling Stump arriving with the fifth delivery.
    {
      const s = setup();
      const ws = newWorkshop(77);
      ws.dust.fill(false);
      ws.delivered = 22;
      s.game.state.stages.workshop = 4;
      s.game.state.trades.workshop = ws;
      s.game.openTrade("workshop");
      const live = (s.scenes.current as unknown as { s: ReturnType<typeof newWorkshop> }).s;
      const CELL = 24;
      const bx = (180 - COLS * CELL) / 2;
      const by = BOARD_Y + Math.floor((H - 320) / 2);
      const center = (i: number) => ({ x: bx + (i % COLS) * CELL + 12, y: by + Math.floor(i / COLS) * CELL + 12 });
      for (let l = 1; l <= 6; l++) live.cells[l - 1] = { kind: "item", chain: "beach", level: l };
      live.cells[idx(0, 2)] = { kind: "item", chain: "carving", level: 8 };
      live.cells[idx(1, 2)] = { kind: "item", chain: "brass", level: 7 };
      live.cells[idx(2, 2)] = { kind: "item", chain: "wood", level: 8 };
      live.cells[idx(3, 2)] = { kind: "item", chain: "rope", level: 7 };
      s.step(1);
      s.scenes.pointerDown(center(idx(4, 0)));
      s.scenes.pointerUp(center(idx(4, 0)));
      s.step(0.5);
      s.render();
      save("workshop_late", s.canvas);

      // The widest rewards an order can pay: every resource at once, in two digits.
      live.orders[0]!.reward = { timber: 35, iron: 13, cloth: 12, fruit: 2 };
      live.orders[1]!.reward = { timber: 21, iron: 1, goods: 2 };
      live.orders[2]!.reward = { cloth: 40, herbs: 2 };
      s.step(0.5);
      s.render();
      save("workshop_rewards", s.canvas);

      const u = setup();
      const w2 = newWorkshop(5);
      w2.delivered = 4;
      // Upgraded in town: the Whittling Stump arrives on opening, its spot taken.
      u.game.state.stages.workshop = 2;
      w2.cells[genSpot("carving")] = { kind: "item", chain: "wood", level: 2 };
      u.game.state.trades.workshop = w2;
      u.game.openTrade("workshop");
      const l2 = (u.scenes.current as unknown as { s: ReturnType<typeof newWorkshop> }).s;
      l2.orders[0]!.wants.forEach((w, n) => { l2.cells[idx(n, 4)] = { kind: "item", chain: w.chain, level: w.level }; });
      u.step(1);
      u.scenes.pointerDown({ x: 30, y: 40 });
      u.scenes.pointerUp({ x: 30, y: 40 });
      u.step(1.2);
      strip("workshop_unlock", u, 5, 0.12, { y: by + 100, h: 110 });
    }

    // Workshop flotsam: plain and banded crates, then a merge between them knocks both.
    {
      const s = setup();
      const ws = newWorkshop(31);
      ws.dust.fill(false);
      ws.delivered = 14;
      s.game.state.stages.workshop = 3;
      ws.cells[idx(1, 2)] = { kind: "flotsam", hits: 1 };
      ws.cells[idx(3, 2)] = { kind: "flotsam", hits: 2 };
      ws.cells[idx(4, 4)] = { kind: "flotsam", hits: 1 };
      ws.cells[idx(2, 2)] = { kind: "item", chain: "iron", level: 3 };
      ws.cells[idx(2, 0)] = { kind: "item", chain: "iron", level: 3 };
      s.game.state.trades.workshop = ws;
      s.game.openTrade("workshop");
      const CELL = 24;
      const bx = (180 - COLS * CELL) / 2;
      const by = BOARD_Y + Math.floor((H - 320) / 2);
      const center = (i: number) => ({ x: bx + (i % COLS) * CELL + 12, y: by + Math.floor(i / COLS) * CELL + 12 });
      s.step(1);
      s.scenes.pointerDown(center(idx(3, 2)));
      s.scenes.pointerUp(center(idx(3, 2)));
      s.step(0.3);
      s.render();
      save("workshop_flotsam", s.canvas);
      const from = center(idx(2, 0));
      const to = center(idx(2, 2));
      s.scenes.pointerDown(from);
      s.scenes.pointerMove({ x: from.x, y: from.y + 10 });
      s.scenes.pointerMove(to);
      s.scenes.pointerUp(to);
      strip("workshop_flotsam_knock", s, 6, 0.06, { y: by + 30, h: 80 });
    }

    // Workshop salvage: every piece on the board, an order that wants one, and a crate breaking into salvage.
    {
      const s = setup();
      const ws = newWorkshop(33);
      ws.dust.fill(false);
      ws.delivered = 22;
      s.game.state.stages.workshop = 4;
      for (let l = 1; l <= 5; l++) ws.cells[l - 1] = { kind: "item", chain: "salvage", level: l };
      ws.orders[1] = { id: 99, patron: "Tove", wants: [{ chain: "wood", level: 5 }, { chain: "salvage", level: 3 }], reward: { timber: 12, iron: 5, cloth: 5, herbs: 5 } };
      ws.cells[idx(1, 3)] = { kind: "flotsam", hits: 1, banded: true };
      ws.cells[idx(2, 3)] = { kind: "item", chain: "cloth", level: 2 };
      ws.cells[idx(2, 1)] = { kind: "item", chain: "cloth", level: 2 };
      s.game.state.trades.workshop = ws;
      s.game.openTrade("workshop");
      const CELL = 24;
      const bx = (180 - COLS * CELL) / 2;
      const by = BOARD_Y + Math.floor((H - 320) / 2);
      const center = (i: number) => ({ x: bx + (i % COLS) * CELL + 12, y: by + Math.floor(i / COLS) * CELL + 12 });
      s.step(1);
      s.scenes.pointerDown(center(idx(2, 0)));
      s.scenes.pointerUp(center(idx(2, 0)));
      s.step(0.3);
      s.render();
      save("workshop_salvage", s.canvas);
      const from = center(idx(2, 1));
      const to = center(idx(2, 3));
      s.scenes.pointerDown(from);
      s.scenes.pointerMove({ x: from.x, y: from.y + 10 });
      s.scenes.pointerMove(to);
      s.scenes.pointerUp(to);
      strip("workshop_salvage_crate", s, 6, 0.08, { y: by + 50, h: 80 });
    }

    // Workshop barnacles: stuck items, then a twin scrapes one clean.
    {
      const s = setup();
      const ws = newWorkshop(32);
      ws.dust.fill(false);
      ws.delivered = 14;
      s.game.state.stages.workshop = 3;
      ws.cells[idx(1, 2)] = { kind: "item", chain: "wood", level: 3, stuck: true };
      ws.cells[idx(3, 2)] = { kind: "item", chain: "cloth", level: 2, stuck: true };
      ws.cells[idx(4, 4)] = { kind: "item", chain: "iron", level: 4, stuck: true };
      ws.cells[idx(1, 0)] = { kind: "item", chain: "wood", level: 3 };
      s.game.state.trades.workshop = ws;
      s.game.openTrade("workshop");
      const CELL = 24;
      const bx = (180 - COLS * CELL) / 2;
      const by = BOARD_Y + Math.floor((H - 320) / 2);
      const center = (i: number) => ({ x: bx + (i % COLS) * CELL + 12, y: by + Math.floor(i / COLS) * CELL + 12 });
      s.step(1);
      s.scenes.pointerDown(center(idx(1, 2)));
      s.scenes.pointerUp(center(idx(1, 2)));
      s.step(0.3);
      s.render();
      save("workshop_barnacles", s.canvas);
      const from = center(idx(1, 0));
      const to = center(idx(1, 2));
      s.scenes.pointerDown(from);
      s.scenes.pointerMove({ x: from.x, y: from.y + 10 });
      s.scenes.pointerMove(to);
      s.scenes.pointerUp(to);
      strip("workshop_barnacles_scrape", s, 6, 0.06, { y: by + 30, h: 80 });
    }

    // Workshop items on board tiles, larger: one row per chain, generator last.
    {
      const { ALL_CHAINS, maxLevel } = await import("../src/trades/workshop/logic");
      const c = new FakeCanvas();
      c.width = 9 * 24;
      c.height = ALL_CHAINS.length * 24;
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.clear("b");
      ALL_CHAINS.forEach((ch, r) => {
        for (let l = 1; l <= maxLevel(ch); l++) {
          g.rect(l * 24 - 23, r * 24 + 1, 22, 22, (l + r) % 2 ? "f" : "e");
          g.sprite(`ws_${ch}_${l}`, l * 24 - 12, r * 24 + 12, { center: true });
        }
        if (ch === "beach" || ch === "salvage") return;
        g.rect(8 * 24 + 1, r * 24 + 1, 22, 22, "e");
        g.sprite(`ws_gen_${ch}`, 8 * 24 + 12, r * 24 + 12, { center: true });
      });
      save("items", c, 6);
    }

    // Every sprite on one sheet, at 1x on a light and a dark background.
    {
      const sprites = allSprites().filter((d) => d.w <= 48);
      const cols = 10, cw = 26, ch = 26;
      const rows = Math.ceil(sprites.length / cols);
      const c = new FakeCanvas();
      c.width = cols * cw;
      c.height = rows * ch * 2;
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.rect(0, 0, c.width, rows * ch, "f");
      g.rect(0, rows * ch, c.width, rows * ch, "1");
      sprites.forEach((d, i) => {
        const x = (i % cols) * cw + cw / 2, y = Math.floor(i / cols) * ch + ch / 2;
        g.sprite(d.name, x, y, { center: true });
        g.sprite(d.name, x, y + rows * ch, { center: true });
      });
      save("sprites", c);
    }

    // Town buildings on grass: derelict at the top, then every stage from just restored to the last.
    {
      const { PLACEMENTS, registerTownArt } = await import("../src/town/layout");
      const { buildingSprite } = await import("../src/town/buildingArt");
      const { STAGES } = await import("../src/core/stages");
      registerTownArt();
      const c = new FakeCanvas();
      const { depthOf } = await import("../src/town/depth");
      c.width = PLACEMENTS.reduce((s, p) => s + p.art.w + depthOf(p.art).x + 4, 4);
      c.height = (STAGES + 1) * 64;
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.rect(0, 0, c.width, c.height, "o");
      let x = 4;
      for (const p of PLACEMENTS) {
        const d = depthOf(p.art);
        for (let stage = 0; stage <= STAGES; stage++) g.sprite(buildingSprite(p.id, stage), x, 62 + stage * 64 - p.art.h - d.y);
        x += p.art.w + d.x + 4;
      }
      save("buildings", c, 4);
    }
    // Weather over the restored town: each kind at noon, rain at night, and a winter blizzard.
    {
      const { setWeatherChoice } = await import("../src/town/look");
      const { setSeasonChoice } = await import("../src/town/look");
      const shots: [string, "cloudy" | "rain" | "fog" | "storm", number, "calendar" | "winter"][] = [
        ["town_weather_cloudy", "cloudy", 12, "calendar"],
        ["town_weather_rain", "rain", 12, "calendar"],
        ["town_weather_fog", "fog", 8, "calendar"],
        ["town_weather_storm", "storm", 15, "calendar"],
        ["town_weather_rain_night", "rain", 23, "calendar"],
        ["town_weather_fog_night", "fog", 4, "calendar"],
        ["town_weather_blizzard", "storm", 12, "winter"],
      ];
      for (const [name, w, hour, season] of shots) {
        setWeatherChoice(w);
        setSeasonChoice(season);
        pinHour(hour);
        const r = setup();
        r.game.state.restored = BUILDINGS.map((b) => b.id);
        r.game.state.works.seenLetter = true;
        r.game.goTown();
        r.step(3);
        strip(name, r, 2, 0.4);
        // Up close: the middle lane and the houses on it.
        if (w === "rain" && hour === 12) strip(`${name}_lane`, r, 2, 0.4, { y: 150, h: 70 });
      }
      setWeatherChoice("clear");
      setSeasonChoice("calendar");
      pinHour(12);
    }

    // The harbour: a Saturday with the trader at the pier and the boats out fishing, boats putting out
    // at dawn, and moored with their lanterns at night.
    {
      const { WORKS } = await import("../src/core/works");
      pinDay("2026-06-20");
      const harbour = (hour: number, then?: number) => {
        pinHour(hour);
        const r = setup();
        r.game.state.restored = BUILDINGS.map((b) => b.id);
        r.game.state.works.done = WORKS.length;
        r.game.state.works.festivals = 1;
        r.game.state.works.seenLetter = true;
        r.game.goTown();
        r.step(1);
        if (then !== undefined) {
          pinHour(then);
          r.step(6);
        }
        return r;
      };
      strip("town_harbour_bay", harbour(12), 2, 0.6, { y: 210, h: 170 });
      strip("town_harbour_dawn", harbour(5.9, 6.8), 3, 1.5, { y: 210, h: 170 });
      strip("town_harbour_night", harbour(23), 1, 0.6, { y: 210, h: 170 });
      pinDay("2026-06-15");
      pinHour(12);
    }
  });
});
