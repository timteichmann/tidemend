// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { ApothecaryScene } from "./scene";
import "./sprites";

export const apothecary: TradeDef = {
  id: "apothecary",
  name: "Apothecary",
  kind: "Sorting",
  produces: ["tincture"],
  icon: "ap_flask",
  createScene: (game) => new ApothecaryScene(game),
};
