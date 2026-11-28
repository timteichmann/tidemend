// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import type { TradeDef } from "./types";
import { apothecary } from "./apothecary";
import { market } from "./market";
import { orchard } from "./orchard";
import { workshop } from "./workshop";

export const TRADES: TradeDef[] = [
  workshop,
  orchard,
  apothecary,
  market,
];

export function getTrade(id: string): TradeDef | undefined {
  return TRADES.find((t) => t.id === id);
}
