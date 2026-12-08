// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Town resources. Each trade mainly produces some of them; see trades/registry.ts. */
import { msg } from "../engine/i18n";
export const RESOURCE_IDS = ["timber", "iron", "cloth", "fruit", "herbs", "tincture", "goods", "fish"] as const;
export type ResourceId = (typeof RESOURCE_IDS)[number];

interface ResourceDef {
  id: ResourceId;
  name: string;
  /** Sprite name of the 7x7 icon. */
  icon: string;
}

export const RESOURCES: Record<ResourceId, ResourceDef> = {
  timber: { id: "timber", name: msg("Timber"), icon: "res_timber" },
  iron: { id: "iron", name: msg("Ironwork"), icon: "res_iron" },
  cloth: { id: "cloth", name: msg("Canvas"), icon: "res_cloth" },
  fruit: { id: "fruit", name: msg("Fruit"), icon: "res_fruit" },
  herbs: { id: "herbs", name: msg("Herbs"), icon: "res_herbs" },
  tincture: { id: "tincture", name: msg("Tinctures"), icon: "res_tincture" },
  goods: { id: "goods", name: msg("Goods"), icon: "res_goods" },
  fish: { id: "fish", name: msg("Fish"), icon: "res_fish" },
};

/** Every trade but the workshop pays this many times its base amounts. */
export const REWARD_SCALE = 5;

export type Bundle = Partial<Record<ResourceId, number>>;
export type Wallet = Record<ResourceId, number>;

export function emptyWallet(): Wallet {
  return Object.fromEntries(RESOURCE_IDS.map((id) => [id, 0])) as Wallet;
}

export function isResourceId(s: string): s is ResourceId {
  return (RESOURCE_IDS as readonly string[]).includes(s);
}

/** A bundle from saved data: whole positive amounts of known resources, each at most `max` (by default the most a scaled trade reward can be). */
export function parseBundle(v: unknown, max = 60 * REWARD_SCALE): Bundle {
  const out: Bundle = {};
  if (typeof v !== "object" || v === null) return out;
  for (const id of RESOURCE_IDS) {
    const n = (v as Record<string, unknown>)[id];
    if (typeof n === "number" && Number.isFinite(n) && n > 0) out[id] = Math.min(max, Math.floor(n));
  }
  return out;
}
