// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { CiderScene } from "./scene";
import "./sprites";

export const cider: TradeDef = {
  id: "cider",
  name: "Cider Press",
  kind: "Crate pushing",
  produces: ["fruit"],
  icon: "cp_sign",
  intro: INTRO,
  createScene: (game) => new CiderScene(game),
};
