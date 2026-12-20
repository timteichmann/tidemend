// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { LESSON } from "./lesson";
import { SailloftScene } from "./scene";
import "./sprites";

export const sailloft: TradeDef = {
  id: "sailloft",
  name: msg("Sail Loft"),
  kind: msg("Nonogram"),
  produces: ["cloth"],
  icon: "sl_sign",
  lesson: LESSON,
  createScene: (game) => new SailloftScene(game),
};
