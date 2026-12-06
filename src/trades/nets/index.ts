// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { NetsScene } from "./scene";
import "./sprites";

export const nets: TradeDef = {
  id: "nets",
  name: msg("Net Mender"),
  kind: msg("Connect"),
  produces: ["fish"],
  icon: "nt_sign",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "mended")),
  intro: INTRO,
  createScene: (game) => new NetsScene(game),
};
