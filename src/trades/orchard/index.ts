// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { OrchardScene } from "./scene";

export const orchard: TradeDef = {
  id: "orchard",
  name: msg("Orchard"),
  kind: msg("Match 3"),
  produces: ["fruit", "herbs"],
  icon: "or_apple",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "delivered")),
  intro: INTRO,
  createScene: (game) => new OrchardScene(game),
};
