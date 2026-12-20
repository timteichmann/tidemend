// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { BellTowerScene } from "./scene";
import "./sprites";

export const belltower: TradeDef = {
  id: "belltower",
  name: msg("Bell Tower"),
  kind: msg("Code breaking"),
  produces: ["goods"],
  icon: "bt_sign",
  lesson: LESSON,
  createScene: (game) => new BellTowerScene(game),
};
