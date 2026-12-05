// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { INTRO } from "./intro";
import { TideMillScene } from "./scene";
import "./sprites";

export const tidemill: TradeDef = {
  id: "tidemill",
  name: "Tide Mill",
  kind: "Flume turning",
  produces: ["timber"],
  icon: "tm_sign",
  intro: INTRO,
  createScene: (game) => new TideMillScene(game),
};
