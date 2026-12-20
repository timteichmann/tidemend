// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { BakeryScene } from "./scene";
import "./sprites";

export const bakery: TradeDef = {
  id: "bakery",
  name: msg("Bakery"),
  kind: msg("Packing"),
  produces: ["goods"],
  icon: "bk_sign",
  lesson: LESSON,
  createScene: (game) => new BakeryScene(game),
};
