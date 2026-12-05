// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The townsfolk who keep the cove's buildings. Each building's keeper
 * introduces its trade the first time it is opened (see guide/guide.ts) and
 * greets the player on the building's sheet in town. Their portraits are
 * drawn in art/portraits.ts.
 */
import { BUILDINGS } from "./buildings";

export interface Character {
  id: string;
  /** As shown on the name plate. */
  name: string;
  /** A few words under the name. */
  role: string;
  /** The building they keep, if any. */
  home?: string;
}

export const CHARACTERS: Character[] = [
  { id: "marrow", name: "Auntie Marrow", role: "Harbor keeper", home: "harbor" },
  { id: "hobb", name: "Old Hobb", role: "Carpenter", home: "workshop" },
  { id: "lowen", name: "Lowen", role: "Net mender", home: "boardwalk" },
  { id: "posy", name: "Posy", role: "Orchard keeper", home: "orchard" },
  { id: "quenby", name: "Quenby", role: "Apothecary", home: "apothecary" },
  { id: "dot", name: "Dot", role: "Stallholder", home: "market" },
  { id: "tilly", name: "Tilly", role: "Baker", home: "bakery" },
  { id: "merryn", name: "Merryn", role: "Sailmaker", home: "sailloft" },
  { id: "fenn", name: "Granny Fenn", role: "Knitter", home: "croft" },
  { id: "petra", name: "Petra", role: "Gardener", home: "garden" },
  { id: "barnaby", name: "Barnaby", role: "Innkeeper", home: "tavern" },
  { id: "oswin", name: "Oswin", role: "Lamp keeper", home: "lighthouse" },
  { id: "greta", name: "Greta", role: "Smith", home: "smithy" },
  { id: "linnet", name: "Linnet", role: "Bell ringer", home: "belltower" },
  { id: "wenna", name: "Wenna", role: "Clam digger", home: "clams" },
  { id: "jory", name: "Jory", role: "Cider maker", home: "cider" },
  { id: "ansel", name: "Ansel", role: "Sawyer", home: "tidemill" },
];

export function getCharacter(id: string): Character {
  const c = CHARACTERS.find((c) => c.id === id);
  if (!c) throw new Error(`Unknown character "${id}"`);
  return c;
}

/** The keeper of a building, if it has one. */
export function keeperOf(buildingId: string): Character | undefined {
  return CHARACTERS.find((c) => c.home === buildingId);
}

/** The keeper of the building that unlocks a trade: the one who introduces it. */
export function hostOf(tradeId: string): Character | undefined {
  const b = BUILDINGS.find((b) => b.unlocksTrade === tradeId);
  return b ? keeperOf(b.id) : undefined;
}
