// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { MarketScene } from "./scene";

export const market: TradeDef = {
  id: "market",
  name: "Market Stall",
  kind: "Tile matching",
  produces: ["goods"],
  icon: "mk_sign",
  createScene: (game) => new MarketScene(game),
};
