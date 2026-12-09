// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Beachcombing: every day the tide leaves a few things on the sand below the
 * town. A tap picks one up: it brings a small gift of resources, and the
 * first of each kind goes into the keepsake collection (the logbook in the
 * menu shows it).
 *
 * Nothing is lost by staying away: finds wait on the sand, and the days
 * missed wash up too, up to MAX_DAYS of them and MAX_FINDS on the beach at
 * once. Spring tides, around new and full moon, leave one more and the rarer
 * things turn up more often. Everything a day brings follows from its date,
 * so it can't be rerolled. Some keepsakes only wash up in their season
 * (see seasons.ts).
 */
import { msg } from "../engine/i18n";
import { dayFromNumber, dayNumber, isDayKey, springTide } from "./days";
import { hash2, nextRandom, pick, type RngState } from "../engine/rng";
import { RESOURCE_IDS, type Bundle, type ResourceId } from "./resources";

type Rarity = 0 | 1 | 2;
export const RARITY_NAMES = [msg("Common"), msg("Uncommon"), msg("Rare")] as const;

export interface Keepsake {
  id: string;
  name: string;
  /** A line about it, shown when it is first found and in the logbook. */
  about: string;
  rarity: Rarity;
  /** What picking one up brings. */
  gift: Bundle;
  /** Only washes up in this season (see seasons.ts). */
  season?: string;
}

const GIFT = [5, 10, 20] as const;
const one = (r: ResourceId, rarity: Rarity): Bundle => ({ [r]: GIFT[rarity] });
const all = (n: number): Bundle => Object.fromEntries(RESOURCE_IDS.map((id) => [id, n])) as Bundle;

export const KEEPSAKES: Keepsake[] = [
  { id: "cockle", name: msg("Cockle shell"), about: msg("Ribbed like a little fan. Wenna says they sing if you listen."), rarity: 0, gift: one("fish", 0) },
  { id: "mussel", name: msg("Mussel shell"), about: msg("Blue-black outside, pearly within. Still hinged, just about."), rarity: 0, gift: one("fish", 0) },
  { id: "limpet", name: msg("Limpet"), about: msg("A tiny pointed hat. It held on to its rock for years."), rarity: 0, gift: one("goods", 0) },
  { id: "winkle", name: msg("Periwinkle"), about: msg("A snail shell in a little whorl, smooth from the sand."), rarity: 0, gift: one("fish", 0) },
  { id: "razor", name: msg("Razor shell"), about: msg("Long and straight, like the handle of an old knife."), rarity: 0, gift: one("goods", 0) },
  { id: "driftwood", name: msg("Driftwood"), about: msg("Silver-grey and light as cork. Hobb can always use a bit."), rarity: 0, gift: one("timber", 0) },
  { id: "glass_green", name: msg("Green sea glass"), about: msg("A bottle once. The sea took the edges off it."), rarity: 0, gift: one("goods", 0) },
  { id: "kelp", name: msg("Kelp"), about: msg("A slippery ribbon. Petra digs it into her beds."), rarity: 0, gift: one("herbs", 0) },
  { id: "rope", name: msg("Frayed rope"), about: msg("A length of tarred rope, salt-stiff. Good for patching."), rarity: 0, gift: one("cloth", 0) },
  { id: "nail", name: msg("Ship's nail"), about: msg("Square and rusty, from some old hull. Greta will melt it down."), rarity: 0, gift: one("iron", 0) },
  { id: "scallop", name: msg("Scallop"), about: msg("A pilgrim's shell, ribbed and blushing pink."), rarity: 1, gift: one("goods", 1) },
  { id: "whelk", name: msg("Whelk"), about: msg("A big twisting shell. Hold it up and you hear the sea."), rarity: 1, gift: one("fish", 1) },
  { id: "urchin", name: msg("Sea urchin"), about: msg("Its spines are long gone. A domed shell is left, dotted in rows."), rarity: 1, gift: one("tincture", 1) },
  { id: "starfish", name: msg("Starfish"), about: msg("Dried in the sun, five arms and one wink."), rarity: 1, gift: one("tincture", 1) },
  { id: "crab", name: msg("Crab shell"), about: msg("A crab grew out of this and left it behind, tidy as you like."), rarity: 1, gift: one("fish", 1) },
  { id: "glass_blue", name: msg("Blue sea glass"), about: msg("Cobalt blue, from a medicine bottle. Quenby wants it back."), rarity: 1, gift: one("goods", 1) },
  { id: "cuttlebone", name: msg("Cuttlebone"), about: msg("Chalky and light. The bakery's canary loves a nibble."), rarity: 1, gift: one("tincture", 1) },
  { id: "purse", name: msg("Mermaid's purse"), about: msg("A little egg case with curly corners. Something hatched from it."), rarity: 1, gift: one("herbs", 1) },
  { id: "seabean", name: msg("Sea bean"), about: msg("A seed that floated here from very far away. It may still grow."), rarity: 1, gift: one("fruit", 1) },
  { id: "cowrie", name: msg("Cowrie"), about: msg("Glossy as a teacup, and said to bring luck to whoever finds it."), rarity: 2, gift: one("goods", 2) },
  { id: "sanddollar", name: msg("Sand dollar"), about: msg("A flat white disc with a flower drawn on it. Not legal tender."), rarity: 2, gift: one("goods", 2) },
  { id: "amber", name: msg("Amber"), about: msg("Old tree sap, warm to the touch. There is a tiny fly inside."), rarity: 2, gift: one("tincture", 2) },
  { id: "coin", name: msg("Old coin"), about: msg("Worn smooth, with half a king on it. From a wreck, perhaps."), rarity: 2, gift: one("iron", 2) },
  { id: "ammonite", name: msg("Ammonite"), about: msg("A shell turned to stone, older than the cliffs it fell out of."), rarity: 2, gift: one("iron", 2) },
  { id: "pearl", name: msg("Pearl"), about: msg("Small, round and faintly pink. Wrapped in kelp, as if it was sent."), rarity: 2, gift: one("goods", 2) },
  { id: "bottle", name: msg("Message in a bottle"), about: msg("'Whoever finds this: the cove is lucky to have you.' No name."), rarity: 2, gift: all(5) },
  { id: "glass_pink", name: msg("Pink sea glass"), about: msg("Rose pink and rare. It turns up with the spring tides."), rarity: 1, gift: one("goods", 1), season: "spring" },
  { id: "feather", name: msg("Gull feather"), about: msg("Grey and white, dropped by a gull busy building a nest."), rarity: 1, gift: one("cloth", 1), season: "spring" },
  { id: "seapotato", name: msg("Sea potato"), about: msg("A heart-shaped urchin shell, thin as paper. Summer's gift."), rarity: 1, gift: one("tincture", 1), season: "summer" },
  { id: "toyboat", name: msg("Toy sailboat"), about: msg("Some child's summer boat, sailed off on its own. It made it here."), rarity: 2, gift: one("timber", 2), season: "summer" },
  { id: "conker", name: msg("Conker"), about: msg("Shiny as a new boot. It rolled down the stream and out to sea."), rarity: 1, gift: one("fruit", 1), season: "autumn" },
  { id: "float", name: msg("Glass float"), about: msg("A green glass ball from a fishing net, blown loose in an autumn gale."), rarity: 2, gift: one("fish", 2), season: "autumn" },
  { id: "glass_frost", name: msg("Frosted sea glass"), about: msg("White as the frost on the slipway. Only the winter sea makes it."), rarity: 1, gift: one("goods", 1), season: "winter" },
  { id: "mitten", name: msg("Lost mitten"), about: msg("Red wool, knitted with care. Granny Fenn says it's one of hers."), rarity: 1, gift: one("cloth", 1), season: "winter" },
];

export function getKeepsake(id: string): Keepsake | undefined {
  return KEEPSAKES.find((k) => k.id === id);
}

/** Days of finds the beach keeps for a player who stays away. */
export const MAX_DAYS = 3;
/** Finds on the sand at most. */
export const MAX_FINDS = 6;
/**
 * Where finds may lie: base-frame x of their centres, one spot every 12 px
 * along the beach, but none where the harbor office stands on the sand at
 * the head of the pier (town/layout.ts; town.test.ts checks).
 */
export const SPOTS: readonly number[] = Array.from({ length: 15 }, (_, i) => 6 + i * 12).filter((x) => x !== 90 && x !== 102);

export interface Find {
  id: string;
  /** Centre, base-frame x (one of SPOTS). */
  x: number;
  /** Rows down the sand from its top line of finds, 0-2. */
  y: number;
}

export interface BeachState {
  /** The last day whose tide has washed up, or "" before the first. */
  day: string;
  finds: Find[];
  /** How many of each keepsake have been picked up. */
  found: Record<string, number>;
}

export function newBeach(): BeachState {
  return { day: "", finds: [], found: {} };
}

export function parseBeach(raw: unknown): BeachState {
  const b = newBeach();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return b;
  const r = raw as Record<string, unknown>;
  b.day = isDayKey(r.day) ? r.day : "";
  if (Array.isArray(r.finds)) {
    for (const f of r.finds) {
      if (b.finds.length >= MAX_FINDS || typeof f !== "object" || f === null) continue;
      const { id, x, y } = f as Record<string, unknown>;
      if (typeof id !== "string" || !getKeepsake(id) || !SPOTS.includes(x as number)) continue;
      if (b.finds.some((o) => o.x === x)) continue;
      b.finds.push({ id, x: x as number, y: typeof y === "number" && y >= 0 && y <= 2 ? Math.floor(y) : 0 });
    }
  }
  if (typeof r.found === "object" && r.found !== null) {
    for (const [id, n] of Object.entries(r.found as Record<string, unknown>)) {
      if (getKeepsake(id) && typeof n === "number" && Number.isFinite(n) && n >= 1) b.found[id] = Math.floor(n);
    }
  }
  return b;
}

/** Finds one day's tide leaves: one more on a spring tide. */
export function findsOn(day: string): number {
  return springTide(day) ? 3 : 2;
}

/** Chances of a common, uncommon and rare find. */
function odds(spring: boolean): readonly [number, number, number] {
  return spring ? [0.55, 0.33, 0.12] : [0.7, 0.25, 0.05];
}

/** The keepsakes that can wash up in `season` (every season's own, and those of none). */
function pool(rarity: Rarity, season: string | undefined): Keepsake[] {
  return KEEPSAKES.filter((k) => k.rarity === rarity && (!k.season || k.season === season));
}

/** Lay one day's finds on the sand, as far as there is room. Returns how many. */
function layOut(b: BeachState, day: string, season?: (day: string) => string): number {
  const rng: RngState = { rngState: hash2(dayNumber(day), 0xbeac) };
  const spring = springTide(day);
  const [common, uncommon] = odds(spring);
  let n = 0;
  for (let k = findsOn(day); k > 0 && b.finds.length < MAX_FINDS; k--) {
    const free = SPOTS.filter((x) => !b.finds.some((f) => f.x === x));
    const r = nextRandom(rng);
    const rarity: Rarity = r < common ? 0 : r < common + uncommon ? 1 : 2;
    const kind = pick(rng, pool(rarity, season?.(day)));
    b.finds.push({ id: kind.id, x: pick(rng, free), y: Math.floor(nextRandom(rng) * 3) });
    n++;
  }
  return n;
}

/**
 * Let the tides up to `today` wash up: today's, and those of the days since
 * the last visit (at most MAX_DAYS in all). Returns how many finds came.
 * `season` names a day's season, for the seasonal keepsakes.
 */
export function washUp(b: BeachState, today: string, season?: (day: string) => string): number {
  if (!isDayKey(today)) return 0;
  const t = dayNumber(today);
  const last = isDayKey(b.day) ? dayNumber(b.day) : t - 1;
  // The same day, or the clock was turned back: nothing new.
  if (t <= last) return 0;
  let n = 0;
  for (let d = Math.max(last + 1, t - MAX_DAYS + 1); d <= t; d++) n += layOut(b, dayFromNumber(d), season);
  b.day = today;
  return n;
}

interface PickedUp {
  keepsake: Keepsake;
  /** The first of its kind: new in the collection. */
  first: boolean;
}

/** Take the find at spot `x` off the sand into the collection. The gift is the caller's to grant. */
export function pickUp(b: BeachState, x: number): PickedUp | null {
  const i = b.finds.findIndex((f) => f.x === x);
  if (i < 0) return null;
  const f = b.finds[i]!;
  b.finds.splice(i, 1);
  const keepsake = getKeepsake(f.id)!;
  const first = !b.found[f.id];
  b.found[f.id] = (b.found[f.id] ?? 0) + 1;
  return { keepsake, first };
}

/** Keepsakes in the collection so far. */
export function collected(b: BeachState): number {
  return KEEPSAKES.filter((k) => b.found[k.id]).length;
}
