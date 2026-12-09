// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { msg } from "../../engine/i18n";
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { LighthouseScene } from "./scene";
import "./sprites";

export const lighthouse: TradeDef = {
  id: "lighthouse",
  name: msg("Lamp Room"),
  kind: msg("Light beams"),
  produces: ["iron"],
  icon: "lh_sign",
  intro: INTRO,
  createScene: (game) => new LighthouseScene(game),
};
