// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { lower } from "../engine/i18n";
import { RESOURCES, RESOURCE_IDS, type Bundle, type ResourceId, type Wallet } from "./resources";

export function entries(b: Bundle): [ResourceId, number][] {
  return RESOURCE_IDS.filter((id) => (b[id] ?? 0) > 0).map((id) => [id, b[id]!]);
}

export function canAfford(w: Wallet, cost: Bundle): boolean {
  // A plain loop: the town asks this for every building on every frame.
  for (const id of RESOURCE_IDS) {
    const n = cost[id] ?? 0;
    if (n > 0 && w[id] < n) return false;
  }
  return true;
}

export function spend(w: Wallet, cost: Bundle): boolean {
  if (!canAfford(w, cost)) return false;
  for (const [id, n] of entries(cost)) w[id] -= n;
  return true;
}

export function grant(w: Wallet, b: Bundle): void {
  for (const [id, n] of entries(b)) w[id] += n;
}

export function addBundle(into: Bundle, b: Bundle): Bundle {
  for (const [id, n] of entries(b)) into[id] = (into[id] ?? 0) + n;
  return into;
}

/** A bundle in words: "+50 timber, +50 ironwork". */
export function bundleText(b: Bundle): string {
  return entries(b).map(([id, n]) => `+${n} ${lower(RESOURCES[id].name)}`).join(", ");
}

export function bundleSize(b: Bundle): number {
  return entries(b).reduce((s, [, n]) => s + n, 0);
}
