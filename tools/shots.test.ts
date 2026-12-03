// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Screenshot tool: renders scenes with a software canvas into shots/*.png so
 * art can be reviewed without a browser. Run with `npm run shots`.
 * Filmstrips put several frames of an animation side by side.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { FakeCanvas, toPng } from "./fakeCanvas";

const OUT = new URL("../shots/", import.meta.url);

describe.runIf(process.env.SHOTS)("screenshots", () => {
  it("renders", async () => {
    (globalThis as Record<string, unknown>).__APP_VERSION__ = "dev";
    (globalThis as Record<string, unknown>).document = { createElement: () => new FakeCanvas() };
    mkdirSync(OUT, { recursive: true });

    await import("../src/art/icons");
    const { Game } = await import("../src/core/game");
    const { SaveManager } = await import("../src/core/saves");
    const { newGameState } = await import("../src/core/state");
    const { BUILDINGS } = await import("../src/core/buildings");
    const { MemoryStore } = await import("../src/core/storage");
    const { Gfx } = await import("../src/engine/gfx");
    const { SceneManager } = await import("../src/engine/scene");
    const { Toasts } = await import("../src/engine/ui");
    const { TownScene } = await import("../src/town/scene");
    const { getTrade } = await import("../src/trades/registry");
    const { newWorkshop, idx, genSpot, COLS, ROWS, CHAINS, MAX_LEVEL } = await import("../src/trades/workshop/logic");
    const { allSprites } = await import("../src/engine/sprites");
    const { pinHour } = await import("../src/town/daylight");
    pinHour(12); // the town at noon unless a shot asks for another hour

    const H = Number(process.env.SHOT_H ?? 380);

    function setup(h = H) {
      const display = { w: 180, h, onResize: () => () => {} };
      const scenes = new SceneManager();
      const toasts = new Toasts();
      const state = newGameState();
      state.seenIntro = true;
      const game = new Game(state, display as never, scenes, toasts, new SaveManager(new MemoryStore(), 0),
        (g) => new TownScene(g), (g, id) => getTrade(id)?.createScene?.(g) ?? null);
      const canvas = new FakeCanvas();
      canvas.width = 180;
      canvas.height = h;
      const g = new Gfx(canvas.getContext() as never, 180, h);
      const step = (t: number) => {
        for (let n = 0; n < Math.round(t / 0.05); n++) { scenes.update(0.05); toasts.update(0.05); }
      };
      const render = () => { scenes.draw(g); toasts.draw(g); };
      return { game, scenes, canvas, step, render };
    }

    function save(name: string, c: FakeCanvas) {
      writeFileSync(new URL(`${name}.png`, OUT), toPng(c, 3));
    }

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
      pinHour(12);
    }

    // Workshop: a fresh dusty board, then a busier one.
    {
      const s = setup();
      s.game.openTrade("workshop");
      s.step(0.8);
      s.render();
      save("workshop_new", s.canvas);
      const live = (s.scenes.current as unknown as { ws: ReturnType<typeof newWorkshop> }).ws;
      const CELL = 24;
      const bx = (180 - COLS * CELL) / 2;
      const by = 76 + Math.floor((H - 320) / 2);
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
      const live = (s.scenes.current as unknown as { ws: ReturnType<typeof newWorkshop> }).ws;
      const CELL = 24;
      const bx = (180 - COLS * CELL) / 2;
      const by = 76 + Math.floor((H - 320) / 2);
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

      const u = setup();
      const w2 = newWorkshop(5);
      w2.delivered = 4;
      // Upgraded in town: the Whittling Stump arrives on opening, its spot taken.
      u.game.state.stages.workshop = 2;
      w2.cells[genSpot("carving")] = { kind: "item", chain: "wood", level: 2 };
      u.game.state.trades.workshop = w2;
      u.game.openTrade("workshop");
      const l2 = (u.scenes.current as unknown as { ws: ReturnType<typeof newWorkshop> }).ws;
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
      const by = 76 + Math.floor((H - 320) / 2);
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
      const by = 76 + Math.floor((H - 320) / 2);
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
        if (ch === "beach") return;
        g.rect(8 * 24 + 1, r * 24 + 1, 22, 22, "e");
        g.sprite(`ws_gen_${ch}`, 8 * 24 + 12, r * 24 + 12, { center: true });
      });
      writeFileSync(new URL("items.png", OUT), toPng(c, 6));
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
      c.width = PLACEMENTS.reduce((s, p) => s + p.art.w + 4, 4);
      c.height = (STAGES + 1) * 64;
      const g = new Gfx(c.getContext() as never, c.width, c.height);
      g.rect(0, 0, c.width, c.height, "o");
      let x = 4;
      for (const p of PLACEMENTS) {
        for (let stage = 0; stage <= STAGES; stage++) g.sprite(buildingSprite(p.id, stage), x, 62 + stage * 64 - p.art.h);
        x += p.art.w + 4;
      }
      writeFileSync(new URL("buildings.png", OUT), toPng(c, 4));
    }
  });
});
