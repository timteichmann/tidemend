// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Picking a stage: every trade sets out a new puzzle for it when it is next opened, and keeps the rest. */
import { beforeAll, describe, expect, it } from "vitest";
import "../art/icons";
import { BUILDINGS } from "../core/buildings";
import { pinDay } from "../core/days";
import { Game } from "../core/game";
import { SaveManager } from "../core/saves";
import { setLevel } from "../core/stages";
import { newGameState } from "../core/state";
import { MemoryStore } from "../core/storage";
import type { Display } from "../engine/display";
import { SceneManager } from "../engine/scene";
import { Toasts } from "../engine/ui";
import { stubBrowser } from "../stubCanvas";
import { TownScene } from "../town/scene";
import { solveNet, type NetsState } from "./nets/logic";
import { TRADES, getTrade } from "./registry";
import { buildingOf } from "./stage";
import type { WorkshopState } from "./workshop/logic";

beforeAll(stubBrowser);

function setup(stage: number): Game {
  const display = { w: 180, h: 320, onResize: () => () => {} } as unknown as Display;
  const st = newGameState();
  st.seenIntro = true;
  st.seenGuides = TRADES.map((d) => d.id);
  st.restored = BUILDINGS.map((b) => b.id);
  for (const b of BUILDINGS) st.stages[b.id] = stage;
  return new Game(st, display, new SceneManager(), new Toasts(), new SaveManager(new MemoryStore(), 0),
    (g) => new TownScene(g), (g, id) => getTrade(id)?.createScene(g) ?? null);
}

type Saved = Record<string, unknown> & { stage: number };
const COUNTS = ["solved", "delivered", "brewed", "stocked", "baked", "mended"];
const PUZZLE = ["puzzle", "charter", "brew", "batch", "net", "tiles", "orders", "baskets"];
/** The part of a trade's state that is played: itself, or the Tavern's table on show. */
const played = (s: Saved): Saved => (typeof s.table === "string" ? (s[s.table] as Saved) : s);
const puzzleOf = (s: Saved) => structuredClone(PUZZLE.concat("deal").map((k) => (k === "tiles" && s.baskets ? null : played(s)[k])));

describe("picking a stage", () => {
  for (const { id } of TRADES) {
    it(`sets out a new puzzle in ${id}, and keeps its progress`, () => {
      const game = setup(5);
      const saved = () => game.state.trades[id] as Saved;
      game.openTrade(id);
      const count = COUNTS.find((k) => typeof played(saved())[k] === "number")!;
      played(saved())[count] = 40;
      const first = puzzleOf(saved());
      // Nothing picked, or the same stage in the end: the puzzle in progress stays.
      game.openTrade(id);
      expect(puzzleOf(saved())).toEqual(first);
      setLevel(game.state, buildingOf(id), 1);
      setLevel(game.state, buildingOf(id), 5);
      game.openTrade(id);
      expect(puzzleOf(saved())).toEqual(first);

      setLevel(game.state, buildingOf(id), 1);
      game.openTrade(id);
      expect(saved().stage).toBe(1);
      expect(played(saved()).stage).toBe(1);
      expect(played(saved())[count]).toBe(40);
      const easy = puzzleOf(saved());
      expect(easy).not.toEqual(first);
      // Once only.
      game.openTrade(id);
      expect(puzzleOf(saved())).toEqual(easy);
    });
  }

  it("leaves the puzzle in progress alone after an upgrade", () => {
    const game = setup(2);
    game.openTrade("garden");
    const first = puzzleOf(game.state.trades.garden as Saved);
    game.state.stages.garden = 3;
    game.openTrade("garden");
    expect(puzzleOf(game.state.trades.garden as Saved)).toEqual(first);
  });

  it("keeps the Workshop's items and gives it orders it can fill", () => {
    const game = setup(5);
    game.openTrade("workshop");
    const s = () => game.state.trades.workshop as WorkshopState;
    s().delivered = 40;
    s().cells[0] = { kind: "item", chain: "wood", level: 7 };
    setLevel(game.state, "workshop", 1);
    game.openTrade("workshop");
    expect(s().cells[0]).toEqual({ kind: "item", chain: "wood", level: 7 });
    for (const o of s().orders) for (const w of o.wants) expect(["wood", "iron", "cloth", "salvage"]).toContain(w.chain);
  });

  it("pays a puzzle that was left finished before setting out the new one", () => {
    const game = setup(3);
    game.openTrade("nets");
    const s = game.state.trades.nets as NetsState;
    s.paths = solveNet(s.net.size, s.net.ends).first!;
    game.goTown();
    setLevel(game.state, "netloft", 1);
    const before = game.state.resources.fish;
    game.openTrade("nets");
    expect(game.state.resources.fish).toBeGreaterThan(before);
    expect(game.state.trades.nets).toMatchObject({ mended: 1, stage: 1 });
  });

  it("sets the tide puzzle out anew too", () => {
    pinDay("2026-12-05");
    try {
      const game = setup(5);
      game.goTown();
      const tide = game.state.daily.tide;
      game.openTrade(tide.trade, true);
      const first = JSON.stringify(tide.puzzle);
      setLevel(game.state, buildingOf(tide.trade), 1);
      game.openTrade(tide.trade, true);
      expect((tide.puzzle as Saved).stage).toBe(1);
      expect(JSON.stringify(tide.puzzle)).not.toBe(first);
      expect(tide.solved).toBe(false);
    } finally {
      pinDay(null);
    }
  });
});
