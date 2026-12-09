// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Keepers' favours: now and then a keeper asks for a bit of something their
 * own trade doesn't make, and pays it back half again over in what it does.
 * Every favour done earns a heart of their friendship, and at some hearts
 * they tell a little more about themselves.
 *
 * At most one favour a day, and one open at a time. An open favour simply
 * waits, however long it takes: there is no deadline and nothing to lose.
 * Favours start once a second trade is open, so the player has something to
 * bring that the keeper lacks.
 */
import { lower, msg, t } from "../engine/i18n";
import { CHARACTERS, keeperOf } from "./characters";
import { dayNumber, isDayKey } from "./days";
import { grant } from "./economy";
import { RESOURCES, isResourceId, parseBundle, type Bundle, type ResourceId, type Wallet } from "./resources";
import { hash2, pick, type RngState } from "../engine/rng";

/** Hearts of friendship a keeper can reach. */
export const MAX_HEARTS = 5;
/** Hearts at which a keeper tells one of their stories. */
export const STORY_AT: readonly number[] = [1, 3, 5];
/** A favour pays back this much times what it asks, in the keeper's own goods. */
const PAYBACK = 1.5;

interface Favour {
  keeper: string;
  want: ResourceId;
  n: number;
  pay: Bundle;
}

export interface FavoursState {
  open: Favour | null;
  /** The last day a favour was asked or done: the next comes on a later day. */
  day: string;
  /** Hearts of each keeper's friendship. */
  hearts: Record<string, number>;
  /** Favours done in all. */
  done: number;
  /** Whose favour was the last, so the next comes from someone else. */
  last: string;
}

export function newFavours(): FavoursState {
  return { open: null, day: "", hearts: {}, done: 0, last: "" };
}

const KEEPERS = new Set(CHARACTERS.map((c) => c.id));

export function parseFavours(raw: unknown): FavoursState {
  const s = newFavours();
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) return s;
  const r = raw as Record<string, unknown>;
  s.day = isDayKey(r.day) ? r.day : "";
  s.last = typeof r.last === "string" && KEEPERS.has(r.last) ? r.last : "";
  s.done = typeof r.done === "number" && Number.isFinite(r.done) && r.done > 0 ? Math.floor(r.done) : 0;
  if (typeof r.hearts === "object" && r.hearts !== null) {
    for (const [id, n] of Object.entries(r.hearts as Record<string, unknown>)) {
      if (KEEPERS.has(id) && typeof n === "number" && n >= 1) s.hearts[id] = Math.min(MAX_HEARTS, Math.floor(n));
    }
  }
  const o = r.open as Record<string, unknown> | null | undefined;
  if (o && typeof o === "object" && typeof o.keeper === "string" && KEEPERS.has(o.keeper) && typeof o.want === "string" &&
    isResourceId(o.want) && typeof o.n === "number" && o.n >= 1) {
    s.open = { keeper: o.keeper, want: o.want, n: Math.min(1000, Math.floor(o.n)), pay: parseBundle(o.pay, 1000) };
  }
  return s;
}

/** An open trade as favours see it: whose it is, what it makes and how far its building is upgraded. */
export interface OpenTrade {
  building: string;
  produces: readonly ResourceId[];
  stage: number;
}

const round5 = (n: number) => Math.max(5, Math.round(n / 5) * 5);

/** What a keeper might ask for: what the other open trades make and theirs doesn't. */
function wants(own: OpenTrade, trades: readonly OpenTrade[]): ResourceId[] {
  const out = new Set<ResourceId>();
  for (const t of trades) for (const id of t.produces) if (!own.produces.includes(id)) out.add(id);
  return [...out];
}

/** How much a favour asks for `want`: more where the trades making it are upgraded further. */
function askFor(want: ResourceId, trades: readonly OpenTrade[]): number {
  const stage = Math.max(1, ...trades.filter((t) => t.produces.includes(want)).map((t) => t.stage));
  return 5 * (2 + stage);
}

/** The payback for `n` asked, in the keeper's own goods, shared between them. */
function payFor(n: number, own: readonly ResourceId[]): Bundle {
  const each = round5((n * PAYBACK) / own.length);
  return Object.fromEntries(own.map((id) => [id, each])) as Bundle;
}

/**
 * Ask a new favour on `day` if one is due: none is open, none was asked or
 * done today, and a second trade is open. `trades` are the open trades.
 * Returns the new favour, or null.
 */
export function offerFavour(s: FavoursState, day: string, trades: readonly OpenTrade[]): Favour | null {
  if (s.open || s.day === day || !isDayKey(day) || trades.length < 2) return null;
  const rng: RngState = { rngState: hash2(dayNumber(day), 0xfa70) };
  const asks = trades.filter((t) => keeperOf(t.building) && wants(t, trades).length > 0);
  const others = asks.filter((t) => keeperOf(t.building)!.id !== s.last);
  const can = others.length ? others : asks;
  if (!can.length) return null;
  // The keepers least befriended so far are asked first, so everyone gets a turn.
  const fewest = Math.min(...can.map((t) => s.hearts[keeperOf(t.building)!.id] ?? 0));
  const own = pick(rng, can.filter((t) => (s.hearts[keeperOf(t.building)!.id] ?? 0) === fewest));
  const want = pick(rng, wants(own, trades));
  const n = askFor(want, trades);
  s.open = { keeper: keeperOf(own.building)!.id, want, n, pay: payFor(n, own.produces) };
  s.last = s.open.keeper;
  s.day = day;
  return s.open;
}

export function canGive(s: FavoursState, wallet: Wallet): boolean {
  return !!s.open && wallet[s.open.want] >= s.open.n;
}

interface Given {
  favour: Favour;
  hearts: number;
  /** The keeper's story for the hearts just reached, if there is one. */
  story: string | null;
}

/** Do the open favour, if the wallet holds enough: pay it, take the payback, and grow the friendship. */
export function giveFavour(s: FavoursState, wallet: Wallet, day: string): Given | null {
  const f = s.open;
  if (!f || !canGive(s, wallet)) return null;
  wallet[f.want] -= f.n;
  grant(wallet, f.pay);
  const before = s.hearts[f.keeper] ?? 0;
  const hearts = Math.min(MAX_HEARTS, before + 1);
  s.hearts[f.keeper] = hearts;
  s.open = null;
  s.day = day;
  s.done++;
  const k = STORY_AT.indexOf(hearts);
  const story = hearts > before && k >= 0 ? STORIES[f.keeper]?.[k] ?? null : null;
  return { favour: f, hearts, story };
}

/** The stories a keeper has told so far. */
export function storiesOf(s: FavoursState, keeper: string): string[] {
  const hearts = s.hearts[keeper] ?? 0;
  return (STORIES[keeper] ?? []).filter((_, i) => hearts >= STORY_AT[i]!);
}

/** Why a keeper wants a resource, short enough for the building's sheet. */
const REASONS: Record<ResourceId, string> = {
  timber: msg("My shelf's given way."),
  iron: msg("My hinges have rusted."),
  cloth: msg("My awning's torn again."),
  fruit: msg("I've promised a pie."),
  herbs: msg("I've a scratchy throat."),
  tincture: msg("My back aches in the damp."),
  goods: msg("It's my sister's birthday."),
  fish: msg("The cats are giving me looks."),
};

/** The favour as the keeper asks it. */
export function askText(f: Favour): string {
  return t("Could you spare {n} {what}? {why}", { n: f.n, what: lower(RESOURCES[f.want].name), why: t(REASONS[f.want]) });
}

/** What each keeper tells at STORY_AT hearts. */
export const STORIES: Record<string, readonly [string, string, string]> = {
  marrow: [
    msg("I kept the harbor when ships came in by the dozen. Every ledger is soup now, but I remember them all."),
    msg("My brother sailed the Tidemend before she was laid up. He'd laugh to see us fussing over the old girl."),
    msg("Between you and me, I wrote those letters hoping someone would answer. You did. Thank you, dear."),
  ],
  hobb: [
    msg("Fifty years at that bench. My first job was a stool. I still have it. It still wobbles."),
    msg("I taught half the cove to plane a board. Merryn was the best of them. Don't tell her I said so."),
    msg("I'd meant to shut the workshop for good. Then you turned up asking for planks. Funny how things go."),
  ],
  lowen: [
    msg("My grandad said a good net is mostly holes, tied together with patience."),
    msg("On calm nights I row out past the point, just to look back at the lights. There are more every week."),
    msg("I've knotted you a little net bracelet, for luck. Don't let it get wet. Well, it will. That's fine."),
  ],
  posy: [
    msg("Every tree in the orchard has a name. That one's Gerald. He sulks in a dry summer."),
    msg("I planted the youngest tree the day the bakery went cold. Now it fruits, and the oven's warm again."),
    msg("Come and see the blossom with me in spring. The whole hill goes pink. Bring a blanket."),
  ],
  quenby: [
    msg("Most of my remedies are mint and a kind word. The kind word does the heavy lifting."),
    msg("My mother kept the shop before me. Her labels were all in code. I'm still cracking it."),
    msg("I've named a tonic after you. It's for tiredness. It mostly tastes of honey, which helps."),
  ],
  dot: [
    msg("I'll sell anything twice, love. Once to someone who needs it, once to someone who thinks they do."),
    msg("I came here on a cart with one crate of buttons, and never left. Best bargain I ever made."),
    msg("There's a button jar under the counter with your name on it. Take one whenever you like."),
  ],
  tilly: [
    msg("I'm up at four for the bread. The gulls are the only ones awake, and they're no help at all."),
    msg("The note on the door said back soon. I meant it. It took a while, that's all."),
    msg("The first loaf out of the oven each morning is yours from now on. Don't argue. It's decided."),
  ],
  merryn: [
    msg("A sail is just a big patient kite. Treat it kindly and it'll take you anywhere."),
    msg("Old Hobb taught me to plane wood before I ever held a needle. I was terrible at it."),
    msg("When the Tidemend sails again, there'll be a stitch of mine in every sail. And one of yours."),
  ],
  fenn: [
    msg("I've unravelled more jumpers than I've knitted, dear. Wool remembers every shape it's been."),
    msg("Forty winters I've knitted Oswin a scarf. He pretends he doesn't wear them."),
    msg("Here, a pair of socks. Odd ones, on purpose. Matching socks are for people in a hurry."),
  ],
  petra: [
    msg("One of each herb in every row. Plants like a bit of order, same as people."),
    msg("I talk to the seedlings, mostly about the weather. They're very polite listeners."),
    msg("I've saved you a corner bed. Plant whatever you like. Even nettles. I won't judge. Much."),
  ],
  barnaby: [
    msg("Best seat in the house is by the fire, second from the left. The draught misses it."),
    msg("The card game left on the table when we shut? I finished it the night we reopened. I lost."),
    msg("Your mug's on the hook by the door now. Everyone who belongs here has one."),
  ],
  oswin: [
    msg("I count the boats home every night. Lately there are more to count. I don't mind."),
    msg("Granny Fenn's scarves keep me warm up there. Don't tell her. She'd be unbearable."),
    msg("On clear nights the beam sweeps past your window. That's on purpose. Sleep well."),
  ],
  greta: [
    msg("Iron's honest. Hit it right and it does as it's told. Hit it wrong and it tells you."),
    msg("My first chain was for the harbor bell. Forty years, and it's never slipped a link."),
    msg("I made you a little hook shaped like a gull. For your keys, or your coat, or a gull."),
  ],
  linnet: [
    msg("Each bell has a voice. The big one's grumpy. The little one won't stop gossiping."),
    msg("I found the old peal pencilled in the margin of a hymn book. It took me a year to read it."),
    msg("I've written a new peal. It's called Pellbury Mended. You'll hear it on Sundays."),
  ],
  wenna: [
    msg("Read the sand, not the sky. The sky tells fibs. The sand never does."),
    msg("My hut has stood on that sandbar through eleven storms. I rebuilt the door every time."),
    msg("If you find a cowrie on the beach, keep it. That's how I knew I'd stay here."),
  ],
  jory: [
    msg("Cider's just apples with patience. Mine have more patience than most."),
    msg("Posy names the trees, and I name the barrels. We've had words about it."),
    msg("There's a barrel in the back with your name chalked on it. Ready next autumn. Worth the wait."),
  ],
  ansel: [
    msg("The sea fills my pond twice a day and asks nothing back. Best partner I ever had."),
    msg("My gran ran this mill. She could tell the hour by the sound of the wheels. I'm still learning."),
    msg("I cut you a board from the old pier post, smooth as a pebble. Hang it by your door for luck."),
  ],
  rowan: [
    msg("Every skipper swears their boat needs the best berth. Every skipper is wrong, and I tell them so."),
    msg("I used to sail the fruit barge myself. Then I found I liked tying boats up more than untying them."),
    msg("I've painted a buoy with your name on it. It's the one that bobs the most cheerfully."),
  ],
  bryn: [
    msg("Stone's patient. It waited a thousand years in the cliff for me. I can wait for the mortar to set."),
    msg("My father built the old quay. When it fell, he said: good, now you can build a better one."),
    msg("I've cut your initials into a stone low on the quay wall. Only the crabs will see it. That's how it should be."),
  ],
};
