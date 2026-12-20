// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { GardenScene } from "./scene";
import "./sprites";

export const garden: TradeDef = {
  id: "garden",
  name: msg("Kitchen Garden"),
  kind: msg("Sudoku"),
  produces: ["herbs"],
  icon: "gd_sign",
  lesson: LESSON,
  createScene: (game) => new GardenScene(game),
};
