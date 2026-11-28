// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { SailloftScene } from "./scene";
import "./sprites";

export const sailloft: TradeDef = {
  id: "sailloft",
  name: "Sail Loft",
  kind: "Nonogram",
  produces: ["cloth"],
  icon: "sl_sign",
  createScene: (game) => new SailloftScene(game),
};
