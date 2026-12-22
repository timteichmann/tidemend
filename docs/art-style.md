# Art style

Rules that keep Tidemend's pixel art consistent. Follow them for new trades,
items and scenery.

## Canvas and palette

- The game is designed at 180 x 320 px and scales by whole pixels only. Never
  draw at fractional positions; `Gfx` rounds everything.
- The logical screen grows to fill the display: up to 240 px wide and as tall
  as the screen (`src/engine/display.ts`). Draw backgrounds across the whole
  width (`g.w`, or `g.left` to `g.right` inside `g.content`) and centre the
  180 px design with `contentX(w)`, either by laying out from it or by
  drawing inside `g.content(ox, ...)`. Spread out to use extra height rather
  than leaving it empty. `npm run fit` screenshots every scene on common
  phones, an iPad and a desktop window.
- Draw with the 32 colours in `src/engine/palette.ts`. Tones between two of
  them come only from `tone` (and the kits below, which use it), never from a
  hex value picked by hand.
- **Derelict, not grey:** unrestored buildings keep their colours but look
  worn down: caved-in roofs with bare rafters, boarded doors and windows,
  missing boards, faded paint, ivy and weeds (`src/town/buildingArt.ts`).
  The unrestored town shows dry weeds and blowing leaves; restoring brings
  flowers, butterflies and boats.

## Sprites

- **Finish:** `src/engine/finish.ts` lights every sprite as it is painted: the
  ink line takes on the colour it borders, a warm rim top left, cool shade
  bottom right, contact shade under inner lines, softened corners. So draw
  sprites in plain palette tones and leave these out. Names ending in
  `_shadow`, `_lit` or `_snow` stay flat.
- **Outline:** ink (`0`) around every object. Inner detail lines use the darkest
  tone of the material, not ink.
- **Light:** from the top left. Each material has three tones, highlight, base
  and shadow, for example:
  - wood `e d c b`
  - iron `v u t`
  - cloth `6 s r`
  - brass `f g h`
  - leaves `p o n`
- **Workshop chains:** each generator and its items share one colour, so a
  request shows at a glance which generator makes it: wood brown `e d c b`,
  iron grey `v u t`, cloth rose `k j` (with `6`), carving painted blue
  `5 4 3 2`, brass gold `f g h`, rope green `q p o n`. Small accents (a flame,
  a beak) are fine; a whole item in another chain's colour is not. Beach finds
  are never ordered and stay varied.
- **Sizes:** items are 16x16, generators 18x18, resource icons 7x7. Items sit on
  the bottom rows so a ground shadow fits underneath.
- **Shading ramps:** `LIGHT` and `DARK` in `src/engine/palette.ts` give each
  colour its neighbour one step lighter or darker. Procedural art (buildings,
  scenery) shades with them instead of picking colours by hand.
- **Clean bands, little dither:** shade in solid bands of one ramp step. Where
  two large areas meet (sky, sea), break the edge into short dashes rather than
  a checkerboard, which reads as noise at this size.
- **Wide surfaces:** never one flat colour. `src/engine/shade.ts` has `toneMap`
  (any surface lit by a function), `water`, `turf`, `face` (light across a
  board, cloth or stone), `hollow` (a sunk square) and `glow` (lamps and
  windows, cheap every frame). All but `glow` belong in a `Layer` or `Stamps`:
  they are far too slow to run every frame. In a stamp, work the light out
  from the stamp's own corner, not from the screen.
- **Shadows:** cast by code, never drawn into sprites, in the violet night blue
  `SHADOW` (`rectA` and `ellipse` in `0` use it) at 20-30% opacity. They fall back and to the right, away from the light: buildings use
  a sheared silhouette (`bld_<id>_shadow`, see `castShadow` in
  `src/town/buildingArt.ts`), trees and small things an ellipse shifted right,
  panels and boards a strip below and to the right. Add a thin contact shadow
  where something stands on the ground.
- Check new art with `npm run shots`. It renders the scenes, an item sheet and
  all sprites into `shots/`.

## Trade screens

Every trade's screen is a place in the town, built the same way as the town
itself: solid materials, light from the top left, and shadows down and to the
right.

- **A backdrop with texture:** walls, floors and ground are never one flat
  colour. Paint them once into a `Layer` and give them texture from the
  material's ramp:
  - **Boards and planks:** each board a slightly different tone, dark gaps
    between them, a few lit grain streaks, knots drawn long along the grain
    (round knots read as holes), and nails in pairs at the joists.
    `boards` (`src/trades/boards.ts`) paints them so, in one of its wood
    ranges; `floorboards` is the dark floor under a status line.
  - **Stone and brick:** bevelled blocks, lit along the top and left edges,
    shaded along the bottom and right. Vary them with soot, weed, chips or
    the odd darker block.
  - **Ground:** soft patches of the next tone, tufts, pebbles and windfalls.
- **Light and shade across the room:** gather shade at the top under a roof
  or awning and near the floor, and let a lamp, window or hearth warm one
  side. `src/trades/backdrop.ts` has the kit: `lightMap` lays stepped
  washes over the painted room (walls, beams and props together) from a
  light-level function built with `falloff`; on bricks, tiles or planks
  answer per block (`blockAt`) or per plank row so the steps follow the
  joints. `ceilingShade`, `floorShade`, `edgeShade`, `lightPool`,
  `sunbeam`, `boardShadow` and `footShadow` cover the rest. Paint the light
  map into a Layer over an opaque base.
- **Paint the material plain, then light it strongly:** the wood or stone in
  its own even tones first, then a wide range over it, from violet dusk in
  the corners to amber or pale sun (`LAMPLIGHT` and `DAYLIGHT` in
  `boards.ts`, or a range of the screen's own). A screen whose light can't be
  seen looks flat however good its texture. Show where it comes from: a lamp
  or hearth, a window's panes lying across a wall or bench (`panes`), leaves
  overhead (`dapple`), sun or moon on the water.
- **Clutter that belongs there:** fill the room the board leaves with props
  of the trade (shared ones in `src/trades/props.ts`), placed from the
  board's actual rectangle and keyed into the Layer, each with its shadow.
- **Seeded detail:** texture comes from `hash2` (`src/engine/rng.ts`) on the
  position, never from `Math.random`, so a layer paints the same pixels every
  time (`tools/layers.test.ts` checks this).
- **Things stand in the room:** boards, trays, frames and furniture cast a
  shadow down and to the right in ink at 20-30%. Pieces sit in sunk hollows
  or slots: shaded along the top and left walls, lit along the bottom and
  right lips.
- **A dark foot:** the bottom 36-38 px (a `FOOT` constant) is a dark strip in
  the room's material (floorboards, a counter, flagstones, tarred timbers, a
  night beach). The status line sits on it at `g.h - FOOT + 9` in `"f"` with
  an ink shadow, so it reads on any background. Keep busy detail such as
  joints and nails out from behind the text. The workshop and the orchard,
  which have an info panel instead of buttons, give it a taller foot
  (`FOOT_H`) at the bottom of the screen.
- **Calm the background:** the board is what the player looks at. Keep
  texture low in contrast, and thin it out if a screenshot looks busy;
  stripes, dotted rows and blotches are the usual culprits.
- **Use the height:** on tall screens, fill the extra room with scenery that
  belongs there (apple trees above the orchard's tray, the smithy's chimney
  breast) instead of stretching the board.

## Interface

The interface shares one kit, so the menu, dialogs, sheets and cards look
like they belong to the same game:

- **Panels:** `g.panel` is bevelled when it has a highlight: lit along the
  top and left, one step darker along the bottom and right. Pass `hi`
  as null for flat frames and pressed buttons.
- **Shadows:** `g.shadow(x, y, w, h, alpha)` casts a rounded panel's shadow
  2 px down and right. Draw it before the panel, under every card, button,
  toast and dialog that floats over the scene.
- **Paper:** dialogs and menu pages use `drawPaper` (`src/engine/ui.ts`): a
  cream panel with its shadow and a thin rule just inside the edge. Divide
  it with `drawRule`, an engraved line, and put rows in `drawSunk` trays.
- **Bars:** the top bars of town and trades use `drawBar`, night blue and lit
  along the top edge, with the resource counters in a sunk `drawWell`
  (`src/trades/topbar.ts`). Every trade's title is gold (`"g"`), like the
  town's name; only a tide puzzle's title is foam (`"5"`), so it stands out.
- **Order cards:** a bevelled cream panel (green to say thanks) with
  `g.shadow` under it while it rests.
- `npm run shots` renders the menu, top bars, cards and a payout into
  `shots/ui_*.png` (`tools/shots-ui.test.ts`).

### Text

- **The font** (`src/engine/font.ts`) has upper and lower case with
  variable widths: capitals and digits are `CAP_H` (7) px tall, lowercase
  5 px, and descenders hang 2 px below the baseline. Measure with
  `textWidth`, never by counting characters.
- **Spacing:** wrapped lines are `LINE_H` (10) px apart. Centre text on its
  capitals (`CAP_H`), and leave the 2 px under it free of borders so
  descenders don't touch them. Tight order cards may step 9 px.
- **Case:** write labels, hints and toasts in sentence case ("Give all",
  "Nothing to undo") and names in title case ("Bell Tower"). Use
  `capitalize` for a name that starts a line ("the Kestrel").
- **Small numerals:** labels on small game pieces (bells, spools, clue
  cells) use `{ small: true }`, compact 3x5 digits.

## Motion

- Everything outdoors moves with one wind: `wind()` and `sway()` in
  `src/engine/fx.ts`. Use `sway(time, x)` so neighbours move together like a
  passing gust.
- Give repeating motion a random phase, so things never move in lockstep.
- **Feedback:** squash and stretch (`wobble`) on landing and merging, short
  white flashes, particles in the material's colours, and small screen shakes
  only for big moments. Shake with `shakeOffset` (`src/engine/fx.ts`): it
  draws without randomness and follows the player's MOTION setting, since a
  shake moves the whole view.
- **Rewards:** `Rewards` flies the icons up to the top bar; where they land
  the counter glows warm and throws a few sparks, and the next stage's pip
  twinkles once its upgrade can be paid.
- Animation is visual only. The rules change instantly; scenes hide or delay
  what they show until the animation catches up. Never let animation state
  affect saves or game logic.
- **Calm background:** ambient motion is gentle and unhurried. Things stand
  still at rest and lean only in gusts; flickers stay around four changes a
  second; sparkles, smoke and glints are occasional. Responses to the player
  can be lively.
- Background animation steps on the 15 Hz calm clock (`CalmClock` in
  `src/engine/fx.ts`): drive a scene's `time` from it, move ambient things by
  its step, and mark ambient particles `calm: true`. Bursts from player
  actions keep the full frame rate.
- The player's **MOTION** setting (Normal, Reduced, Off; `src/engine/motion.ts`)
  slows the calm clock to half speed or stops it in the trades, and halves or
  stops screen shakes, for players who get motion sick. So all idle motion in a trade must run on the calm
  clock: anything driven by `dt` or wall time instead keeps moving when the
  player has turned motion off. The town is exempt and keeps moving: its
  clocks are `new CalmClock(true)` and `new Particles(true)` (steady).
- The town's weather is on the calm clock too: rain, snow, clouds and fog
  step 15 times a second, and its slow changes (easing in, drying) go on
  calm steps. `npm run redraws` shows which scenes keep waking.
- Spawn rates are per second (`chance(dt * rate)`), never per frame, so fast
  screens don't get more.
- **Tap critters:** a tap on bare scenery that hits nothing else gets a
  little animal from `src/art/critters.ts`: a dolphin or fish in water, a hare
  in grass, a gull in the sky, a crab on sand or rocks, a bird from a tree, a
  mouse on a floor or table, a spider down a wall. Match the critter to what
  was tapped, and draw them behind boards and trays, not over them.
- **Town pets:** the dog and cats in `src/town/pets.ts` live on the lanes
  and the beach, drawn between the buildings by the row their feet stand
  on. Give them new errands as small action queues (walk, pose, leap,
  fade; `Animal` in `src/town/animal.ts`). The pets also own what they
  meet: the croft's hens (`hens.ts`), the market gull and the harbour
  cat's sparrow.
- **Wild animals:** the ducks, the seal on the clam flats and the night's
  bats, owl, hedgehog and fireflies (`src/town/wildlife.ts`) come and go on
  their own, on the same action queues. Something in the air or on a
  building sets `airborne` (no shadow) or `front` (sorted in front of the
  building it stands on); swimmers set `swim`. Particles go through
  `TownFrame.y`, like the animals. Ambient animals stay silent: only a tap
  (and the rooster at dawn) makes them call.
- `tools/shots-pets.test.ts` renders every pose (shots/pets.png and
  wildlife.png), the town with the pets about and a play session.

## Drawing cheaply

Phones share their CPU between drawing and the music, so:

- Paint static parts (walls, floors, empty boards) once with a `Layer`
  (`src/engine/layer.ts`) instead of every frame. Draw translucent parts that
  fall on live content outside the layer.
- Frames that would look exactly like the last one are skipped
  (`src/engine/recorder.ts`). That relies on two rules: `draw()` has no side
  effects (no randomness, no spawning, no state changes), and an offscreen
  canvas is never repainted in place once drawn (make a new one).
- `tools/layers.test.ts` and `tools/recorder.test.ts` check both pixel for
  pixel; `npm run perf` profiles the real game at phone speed.
