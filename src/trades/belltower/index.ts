// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { BellTowerScene } from "./scene";
import "./sprites";

export const belltower: TradeDef = {
  id: "belltower",
  name: msg("Bell Tower"),
  kind: msg("Code breaking"),
  produces: ["goods"],
  icon: "bt_sign",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "solved")),
  intro: INTRO,
  createScene: (game) => new BellTowerScene(game),
};
