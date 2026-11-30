// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { GardenScene } from "./scene";
import "./sprites";

export const garden: TradeDef = {
  id: "garden",
  name: "Kitchen Garden",
  kind: "Sudoku",
  produces: ["herbs"],
  icon: "gd_sign",
  createScene: (game) => new GardenScene(game),
};
