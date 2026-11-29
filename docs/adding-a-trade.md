# Adding a trade

A trade is one self-contained puzzle mini-game. The town knows nothing about
how a trade plays; it only needs a `TradeDef` (see `src/trades/types.ts`).

1. **Create `src/trades/<id>/`** with:
   - `logic.ts`: the rules as plain functions on a serialisable state object,
     with no rendering. Keep RNG state inside it (`engine/rng.ts`) so saves
     resume exactly. Add a `parse<Trade>(raw)` that validates saved data.
   - `sprites.ts`: the trade's sprites as text maps (`defineSprite`), using
     palette keys from `src/engine/palette.ts` only.
   - `scene.ts`: a `Scene` that draws with `Gfx` and handles pointer input.
     Use `src/trades/topbar.ts` for the top bar ("< TOWN", title, resource
     counters and the MENU button that opens the game menu over the scene).
     Lay it out for any screen size, not just 180 x 320 (see "Canvas and
     palette" in `docs/art-style.md`), and check it with `npm run fit`.
     Store state in `game.state.trades.<id>`, call `game.save()` after
     changes, and pay out with `game.grant(bundle)`. It returns the bundle
     actually granted, with Cove Works perks added (`src/core/works.ts`):
     show that one, not the bundle you passed in.
   - `index.ts`: exports the `TradeDef` (`id`, `name`, `kind`, `produces`,
     `icon`, `createScene`).
   - `logic.test.ts`: rules tests. Speed budgets only warn (`warnIfSlow` in
     `src/slow.ts`); a test must never fail because code is slow.
   - **Sound:** add a theme for the trade's id to `THEMES` in
     `src/engine/composer.ts` (otherwise it plays the town's), and call
     `audio.sfx(...)` from the scene for its key moments: one soft sound per
     action, `"win"` for a solved puzzle, `"reward"` for a filled order.
   - **Critters:** keep a `Critters` (`src/art/critters.ts`) and play one
     when a tap (`isTap`) lands on bare scenery: water, grass, sand, wall or
     floor. Check it with `npm run taps -- <id> x,y ...`.
2. **Register it** in `src/trades/registry.ts`, replacing the "coming soon"
   stub if there is one.
3. **Building:** add or reuse a building in `src/core/buildings.ts` with
   `unlocksTrade: "<id>"`, and place it with its art spec in
   `src/town/layout.ts`.
4. **Keep it optional.** Each trade should also pay out a small trickle of
   other trades' resources. `src/trades/registry.test.ts` checks that every
   building can still be restored when any single trade is skipped.
5. Add the trade to the smoke test if it changes the town flow.
