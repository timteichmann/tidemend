// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Headless smoke test: runs the real scenes against a stub canvas and plays
 * through intro -> workshop -> deliveries -> restoring a building.
 */
import { beforeAll, describe, expect, it } from "vitest";
import "./art/icons";
import { Game } from "./core/game";
import { SaveManager } from "./core/saves";
import { newGameState } from "./core/state";
import { MemoryStore } from "./core/storage";
import type { Display } from "./engine/display";
import { FULL_VOLUME, audio } from "./engine/audio";
import { Gfx } from "./engine/gfx";
import { SceneManager } from "./engine/scene";
import { Toasts } from "./engine/ui";
import { RESOURCE_IDS } from "./core/resources";
import { CARGO_EACH, WORKS } from "./core/works";
import { TownFrame } from "./town/layout";
import { BOARD_SHEET_H } from "./town/board";
import { TownScene } from "./town/scene";
import { BOARD, SHIP } from "./town/works";
import { TRADES, getTrade } from "./trades/registry";
import { KlondikeScene } from "./trades/tavern/klondikeScene";
import { PyramidScene } from "./trades/tavern/pyramidScene";
import { TavernScene } from "./trades/tavern/scene";
import { SquaresScene } from "./trades/tavern/squaresScene";
import { COLS, ROWS, findOrderItems, idx, type WorkshopState } from "./trades/workshop/logic";
import { BOARD_Y, FOOT_H, WorkshopScene } from "./trades/workshop/scene";
import { stubBrowser, stubCtx } from "./stubCanvas";

beforeAll(stubBrowser);

function setup(h = 320) {
  const display = { w: 180, h, onResize: () => () => {} } as unknown as Display;
  const scenes = new SceneManager();
  const toasts = new Toasts();
  const game = new Game(newGameState(), display, scenes, toasts, new SaveManager(new MemoryStore(), 0),
    (g) => new TownScene(g), (g, id) => getTrade(id)?.createScene(g) ?? null);
  const g = new Gfx(stubCtx(), 180, h);
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) {
      scenes.update(0.1);
      game.guide.update(0.1);
      toasts.update(0.1);
      scenes.draw(g);
      game.guide.draw(g);
      game.menu.draw(g);
      toasts.draw(g);
    }
  };
  // Input goes through the menu, as in main.ts.
  const input = game.menu;
  const tap = (x: number, y: number) => {
    input.pointerDown({ x, y });
    input.pointerUp({ x, y });
    frame();
  };
  const drag = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    input.pointerDown(a);
    input.pointerMove({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    input.pointerMove(b);
    frame();
    input.pointerUp(b);
    frame();
  };
  const menuButtons = () => (game.menu as unknown as { ui: { buttons: { label: string; x: number; y: number }[] } }).ui.buttons;
  const tapLabel = (label: string) => {
    const btn = menuButtons().find((b) => b.label === label);
    expect(btn, label).toBeDefined();
    tap(btn!.x + 4, btn!.y + 4);
  };
  const guideButtons = () => (game.guide as unknown as { ui: { buttons: { label: string; x: number; y: number }[] } }).ui.buttons;
  const tapGuide = (label: string) => {
    const btn = guideButtons().find((b) => b.label === label);
    expect(btn, label).toBeDefined();
    tap(btn!.x + 4, btn!.y + 4);
  };
  const tapTown = (label: string) => {
    const btn = (scenes.current as unknown as { ui: { buttons: { label: string; x: number; y: number }[] } }).ui.buttons.find((b) => b.label === label);
    expect(btn, label).toBeDefined();
    tap(btn!.x + 4, btn!.y + 4);
  };
  return { game, scenes, toasts, frame, tap, drag, menuButtons, tapLabel, guideButtons, tapGuide, tapTown };
}

describe("smoke", () => {
  for (const h of [320, 480]) {
    it(`plays from intro to a restored building (h=${h})`, () => {
      const { game, scenes, frame, tap, drag, menuButtons, tapLabel, tapTown } = setup(h);
      game.goTown();
      frame(3);
      expect(scenes.current).toBeInstanceOf(TownScene);

      tapTown("Let's begin");
      expect(game.state.seenIntro).toBe(true);

      const f = new TownFrame(180, h);
      tap(84, f.y(140)); // Workshop building
      frame(5);
      expect(scenes.current).toBeInstanceOf(WorkshopScene);

      // Old Hobb teaches the workshop the first time, on a practice bench; Skip ends it.
      const lessons = game.guide.lessons;
      expect(lessons.active).toBe(true);
      expect(game.practice).toBe(true);
      const skip = () => {
        const b = (lessons as unknown as { ui: { buttons: { label: string; x: number; y: number }[] } }).ui.buttons.find((k) => k.label === "Skip")!;
        tap(b.x + 4, b.y + 4);
      };
      skip();
      expect(lessons.active).toBe(false);
      expect(game.state.seenGuides).toEqual(["workshop"]);
      frame(5);
      expect(scenes.current).toBeInstanceOf(WorkshopScene);
      // ... and again on request, from the "?" left of MENU.
      tap(180 - 46 + 6, 8); // ?
      expect(lessons.active).toBe(true);
      skip();
      expect(lessons.active).toBe(false);
      frame(5);
      // The menu takes all input while open.
      tap(180 - 31 + 14, 8); // MENU
      tap(20, 8); // would be < TOWN, but the menu is in the way
      tapLabel("Close");
      expect(scenes.current).toBeInstanceOf(WorkshopScene);
      frame(3);

      const ws = game.state.trades.workshop as WorkshopState;
      const CELL = 24;
      const bx = Math.floor((180 - COLS * CELL) / 2);
      const by = Math.min(BOARD_Y + Math.floor((h - 320) / 2), h - FOOT_H - 2 - ROWS * CELL);
      const center = (i: number) => ({ x: bx + (i % COLS) * CELL + 12, y: by + Math.floor(i / COLS) * CELL + 12 });

      // Starter pair merges by dragging, and pulls a dust sheet off.
      drag(center(idx(2, 3)), center(idx(3, 3)));
      expect(ws.cells[idx(3, 3)]).toMatchObject({ level: 2 });
      expect(ws.dust[idx(3, 2)]).toBe(false);

      // Tap a generator to spawn.
      const gen = ws.cells.findIndex((c) => c?.kind === "gen");
      const before = ws.cells.filter(Boolean).length;
      tap(center(gen).x, center(gen).y);
      expect(ws.cells.filter(Boolean).length).toBe(before + 1);

      // Drag an item into the crate.
      const item = ws.cells.findIndex((c) => c?.kind === "item");
      drag(center(item), { x: bx + 15, y: h - FOOT_H + 6 + 14 });
      expect(ws.cells[item]).toBeNull();

      // Cheat items onto the board and deliver orders through the UI.
      for (let n = 0; n < 40 && (game.state.resources.timber < 8 || game.state.resources.iron < 3); n++) {
        const o = ws.orders[0]!;
        if (!findOrderItems(ws, o)) {
          o.wants.forEach((w, k) => (ws.cells[idx(k, 5)] = { kind: "item", chain: w.chain, level: w.level }));
        }
        tap(4 + 28, 19 + 26);
      }
      expect(ws.delivered).toBeGreaterThan(0);

      tap(10, 8); // < TOWN
      frame(5);
      expect(scenes.current).toBeInstanceOf(TownScene);

      tap(114, f.y(200)); // the net loft, in the old harbor house
      const sheetY = h - 136;
      const wallet = { ...game.state.resources };
      tap(180 - 42 + 18, sheetY + 61 + 6); // Mend, with Auntie Marrow's gift
      expect(game.state.restored).toContain("netloft");
      expect(game.state.resources).toEqual(wallet);
      frame(20);

      // Menu opens and closes; about renders.
      tap(180 - 10, sheetY - 18 + 9); // X closes the building sheet, now with a band for the trade's mastery
      tap(180 - 31 + 14, 7); // MENU
      audio.setMusic(FULL_VOLUME);
      tapLabel("Settings");
      tapLabel("Music: Full"); // turns it off first
      tapLabel("Music: Off"); // then steps up, menu stays open
      expect(audio.settings.music).toBe(1);
      for (const v of ["Low", "Medium", "High"]) tapLabel(`Music: ${v}`);
      expect(audio.settings.music).toBe(FULL_VOLUME);
      tapLabel("Back");
      tapLabel("About");
      frame(2);
      expect(menuButtons().map((b) => b.label)).toEqual(["Source code", "Back"]);
      tapLabel("Back");
      tapLabel("Close");
      frame(2);
      expect(game.menu.isOpen).toBe(false);
      expect(scenes.current).toBeInstanceOf(TownScene);
    });
  }

  it("unlocks everything from the menu once confirmed, and lets the stage be picked", () => {
    const { game, frame, tap, tapLabel, menuButtons, scenes } = setup(320);
    const st = game.state;
    st.seenIntro = true;
    st.works.seenLetter = true;
    st.seenGuides = TRADES.map((d) => d.id);
    game.goTown();
    frame(2);
    game.menu.open();
    tapLabel("Unlock all");
    tapLabel("Not now");
    expect(st.restored).toEqual(["workshop"]);
    expect(st.unlockedAll).toBe(0);
    tapLabel("Unlock all");
    tapLabel("Unlock");
    expect(st.unlockedAll).toBeGreaterThan(0);
    expect(game.menu.isOpen).toBe(false);
    expect(scenes.current).toBeInstanceOf(TownScene);
    for (const d of TRADES) {
      game.openTrade(d.id);
      frame();
      expect((st.trades[d.id] as { stage: number }).stage, d.id).toBe(1);
    }
    // Nothing is left to unlock.
    game.menu.open();
    expect(menuButtons().map((b) => b.label)).not.toContain("Unlock all");
    tapLabel("Close");

    // A tap on the trade's title: pick a stage, and only the button sets it.
    game.openTrade("garden");
    frame(5);
    tap(70, 8);
    tapLabel("4");
    tapLabel("Close");
    expect((st.trades.garden as { stage: number }).stage).toBe(1);
    tap(70, 8);
    tapLabel("4");
    tapLabel("New puzzle");
    expect(game.menu.isOpen).toBe(false);
    expect((st.trades.garden as { stage: number }).stage).toBe(4);
    expect(st.stages.garden).toBe(5);
  });

  it("unlocks the real town, not a lesson's copy of it", () => {
    const { game, frame } = setup(320);
    const real = game.state;
    game.openTrade("workshop");
    frame();
    expect(game.practice).toBe(true);
    game.unlockAll();
    expect(game.practice).toBe(false);
    expect(game.state).toBe(real);
    expect(real.unlockedAll).toBeGreaterThan(0);
    expect(real.restored.length).toBeGreaterThan(10);
  });

  it("shrinks < Town to < while the Workshop's title needs the room", () => {
    const { game, frame, tap, scenes } = setup(320);
    game.state.seenGuides = TRADES.map((d) => d.id);
    game.openTrade("workshop");
    frame(5);
    const town = () => (scenes.current as unknown as { ui: { buttons: { x: number; label: string }[] } }).ui.buttons.find((b) => b.x === 3)!.label;
    expect(town()).toBe("< Town");
    Object.assign(game.state.resources, { timber: 999999, iron: 999999, cloth: 999999 });
    frame();
    expect(town()).toBe("<");
    tap(26, 8); // the title now, no longer < Town
    expect(game.menu.isOpen).toBe(true);
    game.menu.close();
    Object.assign(game.state.resources, { timber: 9, iron: 9, cloth: 9 });
    frame();
    expect(town()).toBe("< Town");
    Object.assign(game.state.resources, { timber: 999, iron: 999, cloth: 999 });
    frame();
    tap(9, 8);
    frame(5);
    expect(scenes.current).toBeInstanceOf(TownScene);
  });

  it("mends the second building for resources", () => {
    const { game, frame, tap, tapTown } = setup(320);
    const st = game.state;
    st.seenIntro = true;
    st.restored.push("orchard");
    game.goTown();
    frame(3);
    tap(114, new TownFrame(180, 320).y(200)); // the net loft
    tapTown("Mend"); // can't be paid for yet
    expect(st.restored).not.toContain("netloft");
    st.resources.timber = 9;
    st.resources.iron = 3;
    tap(180 - 10, 320 - 136 + 9); // X, and open it again for the new wallet
    tap(114, new TownFrame(180, 320).y(200));
    tapTown("Mend");
    expect(st.restored).toContain("netloft");
    expect(st.resources).toMatchObject({ timber: 1, iron: 0 });
  });

  {
    const h = 320;
    it("unlocks Cove Works, swaps at the exchange, builds a work and takes the ship's crate", () => {
      const { game, scenes, frame, tap, tapTown } = setup(h);
      const st = game.state;
      st.seenIntro = true;
      st.restored.push("netloft", "orchard", "apothecary");
      game.goTown();
      frame(3);
      const f = new TownFrame(180, h);
      const sheetY = h - BOARD_SHEET_H;
      const town = () => scenes.current as unknown as { modal: { kind: string } };
      expect(town().modal.kind).toBe("letter");
      tapTown("To the board");
      expect(st.works.seenLetter).toBe(true);
      expect(town().modal.kind).toBe("board");

      // Exchange: 10 timber (first GIVE icon) for 1 fish (preselected GET).
      st.resources.timber = 35;
      tap(110, sheetY + 9); // EXCHANGE tab
      tap(90, sheetY + 156 + 6); // x10
      expect(st.resources).toMatchObject({ timber: 5, fish: 3 });

      // Pay the breakwater in two goes; it is built when the last bit is in.
      for (const id of RESOURCE_IDS) st.resources[id] = 4;
      tap(70, sheetY + 9); // WORKS tab
      tap(90, sheetY + 170 + 6); // Give all
      expect(st.works.given.timber).toBe(4);
      expect(st.works.done).toBe(0);
      for (const id of RESOURCE_IDS) st.resources[id] = 5000;
      tap(70, sheetY + 9); // (re-lays out the sheet for the new wallet)
      tap(90, sheetY + 170 + 6);
      expect(st.works.done).toBe(1);
      expect(town().modal.kind).toBe("none");
      frame(20);
      expect(town().modal.kind).toBe("finished");
      tap(90, h / 2 + 40); // LOVELY
      expect(town().modal.kind).toBe("none");

      // Tapping the board opens it again, on the work while it can be paid off; the ship is not there yet.
      tap(BOARD.x + 6, f.y(BOARD.y) + 6);
      expect(town().modal.kind).toBe("board");
      expect((scenes.current as unknown as { board: { tab: string } }).board.tab).toBe("works");
      tap(90, 30);
      // Otherwise the board opens on its first page, the logbook.
      for (const id of RESOURCE_IDS) st.resources[id] = 0;
      tap(BOARD.x + 6, f.y(BOARD.y) + 6);
      expect((scenes.current as unknown as { board: { tab: string } }).board.tab).toBe("logbook");
      tap(90, 30); // tapping the map above the sheet closes it
      expect(town().modal.kind).toBe("none");

      st.works.done = WORKS.length;
      const before = st.resources.goods;
      tap(SHIP.x + 20, f.y(SHIP.y) + 20);
      expect(st.resources.goods).toBe(before + CARGO_EACH);
      tap(SHIP.x + 20, f.y(SHIP.y) + 20);
      expect(st.resources.goods).toBe(before + CARGO_EACH);
      frame(40);
    });
  }

  it("switches the Tavern's tables, keeping each deal, with each table's own introduction", () => {
    const { game, scenes, frame, tap, tapGuide } = setup(320);
    // A table's introduction, a lesson or told: shown, and put away.
    const teaching = () => game.guide.isOpen || game.guide.lessons.active;
    const dismiss = () => {
      const skip = (game.guide.lessons as unknown as { ui: { buttons: { label: string; x: number; y: number; w: number; h: number }[] } }).ui.buttons.find((b) => b.label === "Skip");
      if (game.guide.lessons.active && skip) tap(skip.x + skip.w / 2, skip.y + skip.h / 2);
      else tapGuide("X");
      frame(5);
    };
    game.openTrade("tavern");
    frame(15);
    expect(teaching()).toBe(true);
    dismiss();
    // The signs: Klondike, Tideturn, Pyramid, Squares.
    const tapSign = (k: number) => {
      const b = (scenes.current as unknown as { signBoxes(): { x: number; y: number; w: number; h: number }[] }).signBoxes()[k]!;
      tap(b.x + b.w / 2, b.y + b.h / 2);
    };
    const house = () => game.state.trades.tavern as { table: string; klondike?: { deal: unknown }; tideturn?: { deal: unknown }; pyramid?: { deal: unknown }; squares?: unknown };
    expect(scenes.current).toBeInstanceOf(KlondikeScene);
    const klondikeDeal = house().klondike!.deal;
    tapSign(2);
    frame(5);
    expect(scenes.current).toBeInstanceOf(PyramidScene);
    expect(house().table).toBe("pyramid");
    expect(teaching()).toBe(true);
    dismiss();
    expect(game.state.seenGuides).toEqual(["tavern", "tavern:pyramid"]);
    tapSign(1);
    frame(5);
    expect(scenes.current).toBeInstanceOf(TavernScene);
    dismiss();
    expect(game.state.seenGuides).toEqual(["tavern", "tavern:pyramid", "tavern:tideturn"]);
    tapSign(3);
    frame(5);
    expect(scenes.current).toBeInstanceOf(SquaresScene);
    dismiss();
    tapSign(0);
    frame(5);
    expect(teaching()).toBe(false);
    expect(house().klondike!.deal).toEqual(klondikeDeal);
    // Back in town and in again: the Tavern opens on the table left last.
    tapSign(2);
    frame(5);
    game.goTown();
    frame(5);
    game.openTrade("tavern");
    frame(5);
    expect(scenes.current).toBeInstanceOf(PyramidScene);
    expect(teaching()).toBe(false);
  });

  for (const trade of TRADES) {
    for (const h of [320, 640]) {
      it(`opens, plays and leaves the ${trade.id} trade (h=${h})`, () => {
        const { game, scenes, frame, tap, drag } = setup(h);
        // Every part's lesson seen (a stray tap on a Tavern sign would start its own).
        game.state.seenGuides.push(trade.id, ...Object.keys(trade.lessons ?? {}).map((k) => `${trade.id}:${k}`));
        game.openTrade(trade.id);
        frame(15);
        expect(game.guide.isOpen).toBe(false);
        // Tap and drag around the whole screen; nothing may throw.
        for (let y = 20; y < h; y += 13) {
          for (let x = 8; x < 180; x += 21) tap(x, y);
          drag({ x: 20, y }, { x: 42, y });
          frame(3);
        }
        frame(40);
        expect(game.state.trades[trade.id]).toBeDefined();
        tap(20, 8); // < TOWN
        frame(5);
        expect(scenes.current).toBeInstanceOf(TownScene);
      });
    }
  }

  {
    const h = 320;
    it("upgrades a building from its sheet, and the trade plays at the new stage", () => {
      const { game, scenes, frame, tap } = setup(h);
      const st = game.state;
      st.seenIntro = true;
      game.goTown();
      frame(3);
      const f = new TownFrame(180, h);
      // The sheet, with the band for the trade's mastery.
      const sheetY = h - 136 - 18;
      const town = () => scenes.current as unknown as { modal: { kind: string } };

      // Nothing to pay with: a tap opens the trade.
      tap(84, f.y(140));
      frame(5);
      expect(scenes.current).toBeInstanceOf(WorkshopScene);
      game.goTown();
      frame(10);

      // A long press opens the sheet instead.
      game.menu.pointerDown({ x: 84, y: f.y(140) });
      frame(6);
      game.menu.pointerUp({ x: 84, y: f.y(140) });
      expect(town().modal.kind).toBe("building");
      tap(180 - 10, sheetY + 9); // X
      expect(town().modal.kind).toBe("none");

      // With the upgrade affordable, a tap opens the sheet; UPGRADE pays and raises the stage.
      for (const id of RESOURCE_IDS) st.resources[id] = 1000;
      tap(84, f.y(140));
      expect(town().modal.kind).toBe("building");
      // Closed, it stays closed: the tap that opened it is no long press still being held.
      tap(180 - 10, sheetY + 9); // X
      frame(10);
      expect(town().modal.kind).toBe("none");
      tap(84, f.y(140));
      expect(town().modal.kind).toBe("building");
      tap(180 - 46 + 20, sheetY + 18 + 69 + 6); // Upgrade (first recipe), below the mastery band
      expect(st.stages.workshop).toBe(2);
      expect(st.resources.timber).toBe(1000 - 4 * 5);
      frame(5);

      // Open Workshop: the trade now plays at stage 2.
      tap(90, h - 23 + 7);
      frame(5);
      expect(scenes.current).toBeInstanceOf(WorkshopScene);
      expect((st.trades.workshop as WorkshopState).stage).toBe(2);
    });
  }

  it("plays the tide puzzle in its own slot, for double pay once", async () => {
    const { pinDay } = await import("./core/days");
    pinDay("2026-12-05");
    try {
      const { game, frame, scenes } = setup();
      const st = game.state;
      st.seenIntro = true;
      // The lesson seen already: not this test's business.
      st.seenGuides.push("nets");
      st.restored.push("netloft");
      st.stages.netloft = 1;
      game.goTown();
      frame(2);
      const tide = st.daily.tide;
      expect(tide.trade).toBe("nets");
      game.openTrade("nets");
      frame(2);
      const own = JSON.stringify(st.trades.nets);
      game.goTown();
      game.openTrade("nets", true);
      frame(2);
      expect(scenes.current).not.toBeInstanceOf(TownScene);
      expect(tide.puzzle).not.toBeNull();
      expect(JSON.stringify(st.trades.nets)).toBe(own);
      const first = JSON.stringify(tide.puzzle);
      // Played again, from scratch, the day lays out the same net.
      tide.puzzle = null;
      game.goTown();
      game.openTrade("nets", true);
      expect(JSON.stringify(tide.puzzle)).toBe(first);
      const fish = st.resources.fish;
      expect(game.grant({ fish: 10 }).fish).toBe(20);
      expect(game.grant({ fish: 10 }).fish).toBe(10);
      expect(st.resources.fish).toBe(fish + 30);
      expect(tide.solved).toBe(true);
      expect(tide.stamps).toBe(1);
      expect(JSON.stringify(st.trades.nets)).toBe(own);
    } finally {
      pinDay(null);
    }
  });

  it("counts finished puzzles towards mastery, and the keeper thanks the player at each milestone", async () => {
    const { MASTERY_AT, MASTERY_GIFT } = await import("./core/mastery");
    const { game, frame, guideButtons, tapGuide } = setup();
    const st = game.state;
    st.seenIntro = true;
    st.seenGuides.push("workshop");
    game.openTrade("workshop");
    frame(2);
    const at = MASTERY_AT.workshop!;
    // Extras are no finished puzzle.
    game.grant({ goods: 5 }, false);
    expect(st.mastery.workshop ?? 0).toBe(0);
    for (let n = 1; n < at[0]; n++) game.grant({ goods: 5 });
    const before = st.resources.timber;
    expect(st.mastery.workshop).toBe(at[0] - 1);
    game.grant({ goods: 5 });
    // The gift comes at once; the keeper's word a moment later.
    expect(st.resources.timber - before).toBeGreaterThan(0);
    expect(guideButtons().length).toBe(0);
    frame(30);
    expect(game.guide.isOpen).toBe(true);
    tapGuide("Lovely");
    expect(game.guide.isOpen).toBe(false);
    expect(st.seenGuides).not.toContain("@note");
    for (let n = at[0]; n < at[1]; n++) game.grant({ goods: 5 });
    expect(st.decor.owned).toEqual(["sawhorse"]);
    frame(30);
    tapGuide("Next");
    tapGuide("Lovely");
    const gifts = MASTERY_GIFT[0] + MASTERY_GIFT[1];
    expect(st.resources.timber + st.resources.iron + st.resources.cloth).toBeGreaterThanOrEqual(gifts);
  });

  it("decorates the town: picks a spot, buys a bench and puts it up, moves it, takes it down", async () => {
    const { DECOR_SPOTS } = await import("./core/decor");
    const { spotBox } = await import("./town/decor");
    const { game, frame, tap, tapTown } = setup();
    const st = game.state;
    st.seenIntro = true;
    game.goTown();
    frame(10);
    const town = () => scenes(game);
    const labels = () => town().ui.buttons.map((b) => b.label);
    // Nothing to decorate before the notice board is up.
    expect(labels()).not.toContain("Decorate");
    st.restored.push("orchard", "apothecary", "market");
    st.works.seenLetter = true;
    game.goTown();
    frame(10);
    tapTown("Decorate");
    expect(labels()).toContain("Done");
    const f = new TownFrame(180, 320);
    const at = (id: string) => {
      const b = spotBox(f, DECOR_SPOTS.find((s) => s.id === id)!);
      return { x: f.ox + b.x + b.w / 2, y: b.y + b.h / 2 };
    };
    let p = at("smithy");
    tap(p.x, p.y);
    expect(labels()).toContain("X");
    // Too dear yet.
    // The bench is the first cell of the tray (which docks above a spot low on the screen).
    const bench = () => {
      const cell = town().ui.buttons.find((b) => b.label === "" && b.w === 20)!;
      tap(cell.x + 5, cell.y + 5);
    };
    bench();
    const buy = () => town().ui.buttons.find((b) => b.label === "Buy");
    expect(buy()?.enabled).toBe(false);
    st.resources.timber = 500;
    st.resources.iron = 500;
    game.goTown();
    frame(10);
    tapTown("Decorate");
    tap(p.x, p.y);
    bench();
    tapTown("Buy");
    expect(st.decor.owned).toEqual(["bench"]);
    expect(st.decor.placed).toEqual({ smithy: "bench" });
    expect(st.resources.timber).toBe(380);
    // Moved to another spot.
    tapTown("X");
    p = at("market");
    tap(p.x, p.y);
    bench();
    tapTown("Put up");
    expect(st.decor.placed).toEqual({ market: "bench" });
    tapTown("Take down");
    expect(st.decor.placed).toEqual({});
    expect(st.decor.owned).toEqual(["bench"]);
    tapTown("X");
    tapTown("Done");
    expect(labels()).toContain("Decorate");
  });

  it("keeps the dog away until it is brought in at the board's Animals tab", () => {
    const { game, frame, tap, tapTown } = setup();
    const st = game.state;
    st.seenIntro = true;
    st.works.seenLetter = true;
    st.restored.push("orchard", "apothecary", "market");
    game.goTown();
    frame(10);
    const town = game.scenes.current as unknown as { pets: { dog: { hidden: boolean; x: number }; dogAway: boolean }; board: { tab: string }; setModal(m: unknown): void };
    expect(town.pets.dog.hidden).toBe(true);
    expect(town.pets.dogAway).toBe(true);
    town.board.tab = "animals";
    town.setModal({ kind: "board" });
    const cells = scenes(game).ui.buttons.filter((b) => b.label === "" && b.w === 26);
    expect(cells.length).toBe(18);
    // The dog is the first.
    tap(cells[0]!.x + 5, cells[0]!.y + 5);
    st.resources.timber = 100;
    st.resources.goods = 100;
    town.setModal({ kind: "board" });
    tapTown("Bring in");
    expect(st.animals).toEqual(["dog"]);
    expect(st.resources.goods).toBe(40);
    tapTown("X");
    frame(1);
    // In it trots along the lane from the edge of the map. (Not `hidden`: its
    // first whim may be to wander straight back off for a while.)
    expect(town.pets.dogAway).toBe(false);
  });
});
function scenes(game: Game) {
  return game.scenes.current as unknown as { ui: { buttons: { label: string; x: number; y: number; w: number; enabled: boolean }[] } };
}
