// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { ApothecaryScene } from "./scene";
import "./sprites";

export const apothecary: TradeDef = {
  id: "apothecary",
  name: msg("Apothecary"),
  kind: msg("Sorting"),
  produces: ["tincture"],
  icon: "ap_flask",
  lesson: LESSON,
  createScene: (game) => new ApothecaryScene(game),
};
