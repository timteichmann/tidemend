# Adding a trade

A trade is one self-contained puzzle mini-game. The town knows nothing about
how a trade plays; it only needs a `TradeDef` (see `src/trades/types.ts`).

1. **Create `src/trades/<id>/`** with:
   - `logic.ts`: the rules as plain functions on a serialisable state object,
     with no rendering. Keep RNG state inside it (`engine/rng.ts`) so saves
     resume exactly. Add a `parse<Trade>(raw)` that validates saved data,
     starting from `savedState(raw)` (`src/trades/saved.ts`).
   - `sprites.ts`: the trade's sprites as text maps (`defineSprite`), using
     palette keys from `src/engine/palette.ts` only.
   - `scene.ts`: a `TradeScene` (`src/trades/tradeScene.ts`) that draws
     with `Gfx` and handles pointer input. The base class holds the state
     (`this.s`), lays the screen out again on resize (`layout()`, which
     starts with `resetButtons()` for the top bar's "< TOWN", title tap and
     MENU), and saves (`persist()`); see `src/trades/topbar.ts` for the bar.
     `addPlayButtons(undo, restart, hint)` lays out the usual foot buttons,
     and `src/trades/card.ts` draws the order card (`cardPanel`, `cardAsk`,
     `cardPay`, `cardThanks`).
     Lay it out for any screen size, not just 180 x 320 (see "Canvas and
     palette" in `docs/art-style.md`), and check it with `npm run fit`.
     Build the screen as a room like the other trades: a textured backdrop
     in a `Layer`, cast shadows, and the status line on a dark foot (see
     "Trade screens" and "Interface" in `docs/art-style.md`).
     Call `persist()` after changes. Pay out through the scene's `Rewards`
     (`this.rewards`, `src/trades/rewards.ts`):
     `rewards.pay(bundle, x, y)` grants the bundle with Cove Works perks
     added (`src/core/works.ts`), flies its icons up to the top bar's
     counters and returns what was actually granted. Draw the bar with
     `rewards.drawTopBar(...)` so the counters wait for the icons.
     Scale everything the trade pays with `scalePay` or `payOf`
     (`src/trades/pay.ts`) when the order is set out (`orderReward` in
     `src/trades/orders.ts` does that for the usual order: the trade's own
     pay and now and then a trickle of another resource; `pickOther` picks
     who asks next), and give the trade
     a `PAY_FACTOR` there (start at 1, then set it from play stats so it
     earns about `TARGET_PER_MINUTE` like the others).
   - **Difficulty follows the building's stage** (1 to 5, `src/core/stages.ts`),
     not the number of puzzles played: puzzles only get harder, and pay
     more, when the player upgrades the building. Give the state an optional
     `stage`, let `new<Trade>(seed, stage)` and `parse<Trade>(raw, stage)` take
     it, and load the state in the scene's constructor with
     `loadTrade(game, "<id>", parse<Trade>, new<Trade>)` (`src/trades/stage.ts`),
     which sets it from the building's stage, or the easier one the player
     has picked. Then `dealAnew` (same file) takes the puzzle out of the saved
     state for `parse<Trade>` to set out a new one: keep it under one of the
     names in `PUZZLES` there. Export a `STAGE_AT` table and read the
     difficulty from `rampAt(STAGE_AT, s.stage)`, so the first stage is gentle
     and the last one is the hardest the trade gets.
   - `lesson.ts`: how to play, taught live by the keeper of the trade's
     building on a small practice board (`LESSON`, see `src/trades/lesson.ts`)
     the first time the trade is opened, and again from the "?" in the top
     bar (`src/menu/lessons.ts`). Say what the goal is, which gestures and
     buttons do what, and what it pays, in 3 to 12 steps.
     `src/trades/registry.test.ts` checks every step fits the dialog box
     (at most 6 lines on the narrowest screen), and
     `src/trades/lessons.test.ts` plays each lesson by its cues.
   - `index.ts`: exports the `TradeDef` (`id`, `name`, `kind`, `produces`,
     `icon`, `lesson`, `createScene`).
   - `logic.test.ts`: rules tests. Speed budgets only warn (`warnIfSlow` in
     `src/slow.ts`); a test must never fail because code is slow.
   - **Sweep:** add `tools/sweep/<id>.test.ts` (see `tools/sweep/kit.ts`):
     a sentence saying what a fair puzzle of the trade is, and a check that
     plays the answer through the trade's own moves. `npm run sweep` then
     deals hundreds of puzzles at every stage, and every tide puzzle up to
     the end of next year, and checks each one.
   - **Text fit:** add the trade's maker to `MAKERS` (as for pacing) so its
     widest names are dealt, and check `npm test`'s text fit test
     (`tools/textfit/quick.test.ts`). `npm run textfit` then judges the trade
     at every size, in both languages, with the widest names and biggest
     counts: no text past its box, the screen or other text, and none cut off.
   - **Hints:** if the trade has a Hint button, add `tools/hints/<id>.test.ts`
     (see `tools/hints/kit.ts`): what a good hint is, how a player follows
     it and a random legal move. `npm run hints` then follows hints from
     thousands of deals and mid-game positions: every hinted move must be
     legal and following hints alone must finish the puzzle.
   - **Pacing:** add the trade's `new...(seed, stage)` to `MAKERS` in
     `tools/pacing/model.ts`. `npm run pacing` then plays a fresh save to a
     finished town with the new trade in it, and with players who skip it.
   - **Sound:** add a theme for the trade's id to `THEMES` in
     `src/engine/composer.ts` (otherwise it plays the town's), and call
     `audio.sfx(...)` from the scene for its key moments: one soft sound per
     action, `"win"` for a solved puzzle, `"reward"` for a filled order.
   - **Critters:** keep a `Critters` (`src/art/critters.ts`) and play one
     when a tap (`isTap`) lands on bare scenery: water, grass, sand, wall or
     floor. Check it with `npm run taps -- <id> x,y ...`.
2. **Register it** in `src/trades/registry.ts`.
3. **Building:** add or reuse a building in `src/core/buildings.ts` with
   `unlocksTrade: "<id>"`, and place it with its art spec in
   `src/town/layout.ts`. Its mending recipes, scaled up, also pay for its
   upgrades, and its art is dressed up at every stage by
   `src/town/dressing.ts` (check new styles there and in `npm run shots`).
   Give the building a keeper in `src/core/characters.ts` and a look made
   of parts in `LOOKS` (`src/art/portraits.ts`, drawn small for the town and
   large by `src/art/bigPortraits.ts` for the lesson); check both in
   `shots/portraits.png` and `shots/portraits_big.png`, and the lesson
   in `shots/lesson_<id>.png`.
4. **Keep it optional.** Each trade should also pay out a small trickle of
   other trades' resources. `src/trades/registry.test.ts` checks that every
   building can still be restored when any single trade is skipped.
5. **Mastery:** give the trade its three milestone counts in `MASTERY_AT`
   (`src/core/mastery.ts`), set from play stats so each takes about 20
   minutes, an hour and three hours of active play, and a decoration its
   keeper makes at the second one in `DECOR` (`src/core/decor.ts`, with
   `trade: "<id>"`), drawn in `src/town/decorArt.ts` at most 14x15.
   `src/core/mastery.test.ts` checks every trade has both. A puzzle counts
   when it is paid with `finished` true (`Game.grant`, `Rewards.pay`), so pay
   extras and anything that is no finished puzzle with `finished` false.
6. Add the trade to the smoke test if it changes the town flow.

## Text and translations

Write text in English and pass it through `t()` (src/engine/i18n.ts) where
it is shown: `t("Nothing to undo")`, with placeholders for anything that
changes, `t("Batch {n}", { n })`, and `tn(n, one, other)` for plurals. Text
kept in data (names, orders, lessons) is marked with `msg("...")` and
translated with `t()` when drawn. Every marked text needs its German in
`src/lang/de/`; `tools/i18n.test.ts` lists anything missing, and
`tools/german.test.ts` fails if a German button label doesn't fit
(`SHOTS=1` also saves the German screens to `shots/de_*.png`).
