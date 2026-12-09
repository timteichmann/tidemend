// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { CroftScene } from "./scene";
import "./sprites";

export const croft: TradeDef = {
  id: "croft",
  name: msg("Wool Croft"),
  kind: msg("Unravelling"),
  produces: ["cloth"],
  icon: "cr_sign",
  intro: INTRO,
  createScene: (game) => new CroftScene(game),
};
