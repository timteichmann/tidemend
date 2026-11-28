// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "./types";
import { apothecary } from "./apothecary";
import { market } from "./market";
import { workshop } from "./workshop";

export const TRADES: TradeDef[] = [
  workshop,
  { id: "orchard", name: "Orchard", kind: "Match 3", produces: ["fruit", "herbs"], icon: "res_fruit" },
  apothecary,
  market,
];

export function getTrade(id: string): TradeDef | undefined {
  return TRADES.find((t) => t.id === id);
}
