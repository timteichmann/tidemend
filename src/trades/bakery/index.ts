// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { BakeryScene } from "./scene";
import "./sprites";

export const bakery: TradeDef = {
  id: "bakery",
  name: "Bakery",
  kind: "Packing",
  produces: ["goods"],
  icon: "bk_sign",
  createScene: (game) => new BakeryScene(game),
};
