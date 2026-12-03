// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { BellTowerScene } from "./scene";
import "./sprites";

export const belltower: TradeDef = {
  id: "belltower",
  name: "Bell Tower",
  kind: "Code breaking",
  produces: ["goods"],
  icon: "bt_sign",
  createScene: (game) => new BellTowerScene(game),
};
