// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { CroftScene } from "./scene";
import "./sprites";

export const croft: TradeDef = {
  id: "croft",
  name: msg("Wool Croft"),
  kind: msg("Unravelling"),
  produces: ["cloth"],
  icon: "cr_sign",
  lesson: LESSON,
  createScene: (game) => new CroftScene(game),
};
