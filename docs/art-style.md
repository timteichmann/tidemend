# Art style

Rules that keep Tidemend's pixel art consistent. Follow them for new trades,
items and scenery.

## Canvas and palette

- The game renders at 180 px wide and scales by whole pixels only. Never draw
  at fractional positions; `Gfx` rounds everything.
- Use only the 32 colours in `src/engine/palette.ts`. Derelict things use the
  same art through the `DERELICT` mapping, so don't draw grey versions by hand.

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
- **Shadows:** cast by code (`Gfx.ellipse` in ink at about 20% opacity), not
  drawn into sprites.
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
