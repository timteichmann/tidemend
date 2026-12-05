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
- Use only the 32 colours in `src/engine/palette.ts`.
- **Derelict, not grey:** unrestored buildings keep their colours but look
  worn down: caved-in roofs with bare rafters, boarded doors and windows,
  missing boards, faded paint, ivy and weeds (`src/town/buildingArt.ts`).
  The unrestored town shows dry weeds and blowing leaves; restoring brings
  flowers, butterflies and boats.

## Sprites

- **Outline:** ink (`0`) around every object. Inner detail lines use the darkest
  tone of the material, not ink.
- **Light:** from the top left. Each material has three tones, highlight, base
  and shadow, for example:
  - wood `e d c b`
  - iron `v u t`
  - cloth `6 s r`
  - brass `f g h`
  - leaves `p o n`
- **Sizes:** items are 16x16, generators 18x18, resource icons 7x7. Items sit on
  the bottom rows so a ground shadow fits underneath.
- **Shading ramps:** `LIGHT` and `DARK` in `src/engine/palette.ts` give each
  colour its neighbour one step lighter or darker. Procedural art (buildings,
  scenery) shades with them instead of picking colours by hand.
- **Clean bands, little dither:** shade in solid bands of one ramp step. Where
  two large areas meet (sky, sea), break the edge into short dashes rather than
  a checkerboard, which reads as noise at this size.
- **Shadows:** cast by code, never drawn into sprites, in ink at 20-30%
  opacity. They fall back and to the right, away from the light: buildings use
  a sheared silhouette (`bld_<id>_shadow`, see `castShadow` in
  `src/town/buildingArt.ts`), trees and small things an ellipse shifted right,
  panels and boards a strip below and to the right. Add a thin contact shadow
  where something stands on the ground.
- Check new art with `npm run shots`. It renders the scenes, an item sheet and
  all sprites into `shots/`.

## Motion

- Everything outdoors moves with one wind: `wind()` and `sway()` in
  `src/engine/fx.ts`. Use `sway(time, x)` so neighbours move together like a
  passing gust.
- Give repeating motion a random phase, so things never move in lockstep.
- **Feedback:** squash and stretch (`wobble`) on landing and merging, short
  white flashes, particles in the material's colours, and small screen shakes
  only for big moments.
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
  slows the calm clock to half speed or stops it in the trades, for players
  who get motion sick. So all idle motion in a trade must run on the calm
  clock: anything driven by `dt` or wall time instead keeps moving when the
  player has turned motion off. The town is exempt and keeps moving: its
  clocks are `new CalmClock(true)` and `new Particles(true)` (steady).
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
  fade). `tools/shots-pets.test.ts` renders their poses and a play session.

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
