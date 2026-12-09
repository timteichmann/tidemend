// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { BellTowerScene } from "./scene";
import "./sprites";

export const belltower: TradeDef = {
  id: "belltower",
  name: msg("Bell Tower"),
  kind: msg("Code breaking"),
  produces: ["goods"],
  icon: "bt_sign",
  intro: INTRO,
  createScene: (game) => new BellTowerScene(game),
};
