// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { countOf } from "../saved";
import { stageReached } from "../stage";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { STAGE_AT } from "./logic";
import { SailloftScene } from "./scene";
import "./sprites";

export const sailloft: TradeDef = {
  id: "sailloft",
  name: "Sail Loft",
  kind: "Nonogram",
  produces: ["cloth"],
  icon: "sl_sign",
  legacyStage: (raw) => stageReached(STAGE_AT, countOf(raw, "solved")),
  intro: INTRO,
  createScene: (game) => new SailloftScene(game),
};
