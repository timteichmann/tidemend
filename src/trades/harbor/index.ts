// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { HarborScene } from "./scene";
import "./sprites";

export const harbor: TradeDef = {
  id: "harbor",
  name: msg("Harbor"),
  kind: msg("Sliding blocks"),
  produces: ["timber"],
  icon: "hb_anchor",
  intro: INTRO,
  createScene: (game) => new HarborScene(game),
};
