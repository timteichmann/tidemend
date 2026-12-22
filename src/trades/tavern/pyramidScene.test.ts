// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { beforeAll, expect, it } from "vitest";
import "../../art/icons";
import { Game } from "../../core/game";
import { SaveManager } from "../../core/saves";
import { newGameState } from "../../core/state";
import { MemoryStore } from "../../core/storage";
import type { Display } from "../../engine/display";
import { SceneManager } from "../../engine/scene";
import { Toasts } from "../../engine/ui";
import { stubBrowser } from "../../stubCanvas";
import { TownScene } from "../../town/scene";
import { board, coinState, newPyramid, partsOf, takes, WASTE, type PyramidState } from "./pyramid";
import { PyramidScene } from "./pyramidScene";
import "./sprites";

beforeAll(stubBrowser);

/** A fresh deal whose coin's card can be paired on the table right away, and that pair. */
function lostAtOnce(): { ps: PyramidState; pair: number[] } {
  for (let seed = 1; seed < 5000; seed++) {
    const ps = newPyramid(seed, 5);
    if (ps.deal.coin === undefined) continue;
    const m = takes(ps.deal, board(ps)).find((k) => partsOf(k).includes(ps.deal.coin!) && !partsOf(k).includes(WASTE) && coinState(ps.deal, [k]) === "lost");
    if (m !== undefined) return { ps, pair: partsOf(m) };
  }
  throw new Error("no such deal");
}

it("says so when the coin's card is paired on the table", () => {
  const { ps, pair } = lostAtOnce();
  const state = newGameState();
  state.trades.tavern = { table: "pyramid", pyramid: ps };
  const display = { w: 180, h: 320, onResize: () => () => {} } as unknown as Display;
  const game = new Game(state, display, new SceneManager(), new Toasts(), new SaveManager(new MemoryStore(), 0), (g) => new TownScene(g), () => null);
  const scene = new PyramidScene(game);
  scene.enter();
  const sc = scene as unknown as { tapCard(at: number): void; note: string };
  for (const at of pair) sc.tapCard(at);
  expect(sc.note).toBe("Paired on the table: the coin is gone");
});
