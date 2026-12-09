// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * The townsfolk who keep the cove's buildings. Each building's keeper
 * introduces its trade the first time it is opened (see guide/guide.ts) and
 * greets the player on the building's sheet in town. Their portraits are
 * drawn in art/portraits.ts.
 */
import { msg } from "../engine/i18n";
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
  { id: "marrow", name: msg("Auntie Marrow"), role: msg("Harbor keeper"), home: "harbor" },
  { id: "hobb", name: msg("Old Hobb"), role: msg("Carpenter"), home: "workshop" },
  { id: "lowen", name: msg("Lowen"), role: msg("Net mender"), home: "boardwalk" },
  { id: "posy", name: msg("Posy"), role: msg("Orchard keeper"), home: "orchard" },
  { id: "quenby", name: msg("Quenby"), role: msg("role::Apothecary"), home: "apothecary" },
  { id: "dot", name: msg("Dot"), role: msg("Stallholder"), home: "market" },
  { id: "tilly", name: msg("Tilly"), role: msg("Baker"), home: "bakery" },
  { id: "merryn", name: msg("Merryn"), role: msg("Sailmaker"), home: "sailloft" },
  { id: "fenn", name: msg("Granny Fenn"), role: msg("Knitter"), home: "croft" },
  { id: "petra", name: msg("Petra"), role: msg("Gardener"), home: "garden" },
  { id: "barnaby", name: msg("Barnaby"), role: msg("Innkeeper"), home: "tavern" },
  { id: "oswin", name: msg("Oswin"), role: msg("Lamp keeper"), home: "lighthouse" },
  { id: "greta", name: msg("Greta"), role: msg("Smith"), home: "smithy" },
  { id: "linnet", name: msg("Linnet"), role: msg("Bell ringer"), home: "belltower" },
  { id: "wenna", name: msg("Wenna"), role: msg("Clam digger"), home: "clams" },
  { id: "jory", name: msg("Jory"), role: msg("Cider maker"), home: "cider" },
  { id: "ansel", name: msg("Ansel"), role: msg("Sawyer"), home: "tidemill" },
  { id: "rowan", name: msg("Rowan"), role: msg("Mooring master"), home: "moorings" },
  { id: "bryn", name: msg("Bryn"), role: msg("Stonemason"), home: "quay" },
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
