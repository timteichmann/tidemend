// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Moving old saves over: temporary, every step here is meant to go again.
 *
 * Each step turns raw save data of the version before it into its own
 * version, renaming what was renamed. They run on the raw JSON, before
 * parseState (state.ts) checks anything, so the rest of the game only ever
 * knows the current format, and they never use the game's types, so no
 * later change has to keep them compiling.
 *
 * To phase a step out, delete it and its test (legacy.test.ts). Saves older
 * than the steps left still load: parseState drops what it doesn't know, as
 * it always does, so such a save just loses what that step would have
 * carried over. SAVE_VERSION stays the newest step's `to`.
 */

type Raw = Record<string, unknown>;

export interface Migration {
  /** The save version this step makes. */
  to: number;
  /** When it was added, to tell how old it is. */
  added: string;
  /** What it moves over, and why. */
  what: string;
  /** Change raw save data of version `to - 1` in place. */
  up(raw: Raw): void;
}

const isObj = (v: unknown): v is Raw => typeof v === "object" && v !== null && !Array.isArray(v);

/** Rename key `from` of object `o` to `to`, unless `to` is taken. */
function renameKey(o: unknown, from: string, to: string): void {
  if (!isObj(o) || !(from in o)) return;
  if (!(to in o)) o[to] = o[from];
  delete o[from];
}

/** Replace `from` by `to` in the array at key `key` of `o`, once. */
function renameIn(o: Raw, key: string, from: string, to: string): void {
  const a = o[key];
  if (!Array.isArray(a)) return;
  o[key] = [...new Set(a.map((v) => (v === from ? to : v)))];
}

export const MIGRATIONS: readonly Migration[] = [
  {
    to: 2,
    added: "2026-12-09",
    what: "The net mender's building boardwalk became netloft, when it moved into the old harbor house. The Stone Quay became the Cargo Dock (quay to cargo), stones and all: its finds, its decoration spot's name and its decoration too.",
    up(raw) {
      for (const [from, to] of [["boardwalk", "netloft"], ["quay", "cargo"]] as const) {
        renameIn(raw, "restored", from, to);
        renameKey(raw.stages, from, to);
      }
      renameIn(raw, "seenGuides", "quay", "cargo");
      renameKey(raw.mastery, "quay", "cargo");
      renameKey(raw.finds, "carving", "sealed");
      if (isObj(raw.decor)) {
        renameKey(raw.decor.placed, "quay", "market");
        renameIn(raw.decor, "owned", "birdbath", "crates");
        const placed = raw.decor.placed;
        if (isObj(placed)) for (const [spot, id] of Object.entries(placed)) if (id === "birdbath") placed[spot] = "crates";
      }
      // The order on the frame: the same numbers under the crates' names.
      renameKey(raw.trades, "quay", "cargo");
      const s = isObj(raw.trades) ? raw.trades.cargo : undefined;
      if (!isObj(s)) return;
      const crates = (cart: unknown) => {
        if (Array.isArray(cart)) for (const c of cart) renameKey(c, "carved", "sealed");
      };
      const position = (p: unknown) => {
        if (!isObj(p)) return;
        renameKey(p, "barrow", "cart");
        renameKey(p, "courses", "loads");
        renameKey(p, "carvedSet", "sealedSet");
        crates(p.cart);
      };
      position(s);
      if (Array.isArray(s.history)) s.history.forEach(position);
      if (isObj(s.puzzle)) {
        renameKey(s.puzzle, "startBarrow", "startCart");
        renameKey(s.puzzle, "carveAt", "sealAt");
        crates(s.puzzle.startCart);
      }
    },
  },
];

/** Bring raw save data of any older version up to date, in place. Call with a valid version only. */
export function migrate(raw: Raw): void {
  const from = typeof raw.version === "number" ? raw.version : 0;
  for (const m of MIGRATIONS) {
    if (m.to <= from) continue;
    m.up(raw);
    raw.version = m.to;
  }
}
