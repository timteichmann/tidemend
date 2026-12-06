// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { newGameState, parseState } from "../core/state";
import { TRADES } from "./registry";
import { FINDS, findCount, recordFind } from "./finds";

describe("finds", () => {
  it("each belong to a trade, once", () => {
    expect(new Set(FINDS.map((f) => f.id)).size).toBe(FINDS.length);
    for (const f of FINDS) expect(TRADES.some((t) => t.id === f.trade), f.trade).toBe(true);
  });

  it("are counted with the game, apart from any trade's puzzle, and saved", () => {
    const game = { state: newGameState() };
    expect(findCount(game, "pearl")).toBe(0);
    recordFind(game, "pearl");
    recordFind(game, "golden", 2);
    // A trade's puzzle state starting over (as the tide puzzle's does each day) leaves them be.
    game.state.trades.clams = undefined;
    expect(findCount(game, "pearl")).toBe(1);
    const back = parseState(JSON.parse(JSON.stringify(game.state)));
    expect(back.finds).toEqual({ pearl: 1, golden: 2 });
  });
});
