// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { MarketScene } from "./scene";

export const market: TradeDef = {
  id: "market",
  name: msg("Market Stall"),
  kind: msg("Tile matching"),
  produces: ["goods"],
  icon: "mk_sign",
  lesson: LESSON,
  createScene: (game) => new MarketScene(game),
};
