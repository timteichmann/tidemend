// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { HarborScene } from "./scene";
import "./sprites";

export const harbor: TradeDef = {
  id: "harbor",
  name: "Harbor",
  kind: "Sliding blocks",
  produces: ["timber"],
  icon: "hb_anchor",
  createScene: (game) => new HarborScene(game),
};
