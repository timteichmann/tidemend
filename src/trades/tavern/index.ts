// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { TavernScene } from "./scene";
import "./sprites";

export const tavern: TradeDef = {
  id: "tavern",
  name: "Tavern",
  kind: "Solitaire",
  produces: ["tincture"],
  icon: "tv_sign",
  createScene: (game) => new TavernScene(game),
};
