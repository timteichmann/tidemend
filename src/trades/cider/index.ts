// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { CiderScene } from "./scene";
import "./sprites";

export const cider: TradeDef = {
  id: "cider",
  name: msg("Cider Press"),
  kind: msg("Crate pushing"),
  produces: ["fruit"],
  icon: "cp_sign",
  lesson: LESSON,
  createScene: (game) => new CiderScene(game),
};
