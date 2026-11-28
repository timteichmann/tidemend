// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "../types";
import { NetsScene } from "./scene";
import "./sprites";

export const nets: TradeDef = {
  id: "nets",
  name: "Net Mender",
  kind: "Connect",
  produces: ["fish"],
  icon: "nt_sign",
  createScene: (game) => new NetsScene(game),
};
