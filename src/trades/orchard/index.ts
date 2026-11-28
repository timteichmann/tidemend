// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { OrchardScene } from "./scene";

export const orchard: TradeDef = {
  id: "orchard",
  name: "Orchard",
  kind: "Match 3",
  produces: ["fruit", "herbs"],
  icon: "or_apple",
  createScene: (game) => new OrchardScene(game),
};
