// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { LighthouseScene } from "./scene";
import "./sprites";

export const lighthouse: TradeDef = {
  id: "lighthouse",
  name: "Lamp Room",
  kind: "Light beams",
  produces: ["iron"],
  icon: "lh_sign",
  createScene: (game) => new LighthouseScene(game),
};
