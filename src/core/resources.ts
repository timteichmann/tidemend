// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/** Town resources. Each trade mainly produces some of them; see trades/registry.ts. */
export const RESOURCE_IDS = ["timber", "iron", "cloth", "fruit", "herbs", "tincture", "goods", "fish"] as const;
export type ResourceId = (typeof RESOURCE_IDS)[number];

export interface ResourceDef {
  id: ResourceId;
  name: string;
  /** Sprite name of the 7x7 icon. */
  icon: string;
}

export const RESOURCES: Record<ResourceId, ResourceDef> = {
  timber: { id: "timber", name: "Timber", icon: "res_timber" },
  iron: { id: "iron", name: "Ironwork", icon: "res_iron" },
  cloth: { id: "cloth", name: "Canvas", icon: "res_cloth" },
  fruit: { id: "fruit", name: "Fruit", icon: "res_fruit" },
  herbs: { id: "herbs", name: "Herbs", icon: "res_herbs" },
  tincture: { id: "tincture", name: "Tinctures", icon: "res_tincture" },
  goods: { id: "goods", name: "Goods", icon: "res_goods" },
  fish: { id: "fish", name: "Fish", icon: "res_fish" },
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
