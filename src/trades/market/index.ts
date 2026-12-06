// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { MarketScene } from "./scene";

export const market: TradeDef = {
  id: "market",
  name: msg("Market Stall"),
  kind: msg("Tile matching"),
  produces: ["goods"],
  icon: "mk_sign",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "stocked")),
  intro: INTRO,
  createScene: (game) => new MarketScene(game),
};
