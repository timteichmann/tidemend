// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { CroftScene } from "./scene";
import "./sprites";

export const croft: TradeDef = {
  id: "croft",
  name: "Wool Croft",
  kind: "Unravelling",
  produces: ["cloth"],
  icon: "cr_sign",
  createScene: (game) => new CroftScene(game),
};
