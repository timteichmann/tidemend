// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { WorkshopScene } from "./scene";

export const workshop: TradeDef = {
  id: "workshop",
  name: msg("Workshop"),
  kind: msg("Merge"),
  produces: ["timber", "iron", "cloth"],
  icon: "ws_wood_3",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "delivered")),
  intro: INTRO,
  createScene: (game) => new WorkshopScene(game),
};
