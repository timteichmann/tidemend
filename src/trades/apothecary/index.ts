// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { ApothecaryScene } from "./scene";
import "./sprites";

export const apothecary: TradeDef = {
  id: "apothecary",
  name: msg("Apothecary"),
  kind: msg("Sorting"),
  produces: ["tincture"],
  icon: "ap_flask",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "brewed")),
  intro: INTRO,
  createScene: (game) => new ApothecaryScene(game),
};
