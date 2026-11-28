# Tidemend

A cozy pixel-art puzzle collection. Merge, match-3, sorting and tile-matching
games bring a quiet harbor town's trades back to life, one craft at a time.

Open source and mobile-first, with no ads, no energy timers and no
pay-to-win. Progress is saved locally in your browser, and you can export or
import it whenever you like. No account needed.

## Trades

| Trade        | Puzzle type         | Produces                       |
|--------------|---------------------|--------------------------------|
| Workshop     | Merge 2             | Furniture, boat and building parts |
| Orchard      | Match 3             | Fruit, flowers, herbs          |
| Apothecary   | Liquid / ball sort  | Tinctures and potions          |
| Market Stall | Tile matching       | Goods and trinkets             |

Restored buildings unlock new trades, characters and items. Every building can
be reached through more than one combination of trades, so you never have to
play a game you don't enjoy.

## Repository layout

- `src/`: game source (TypeScript)
- `assets/`: exported assets used by the game
- `assets/branding/`: logo files (**not** covered by the AGPL, see below)
- `assets-src/`: editable asset sources (e.g. `.aseprite`, DAW projects, stems)

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License
Tidemend's code and assets (graphics, music and sound) are licensed under the
GNU Affero General Public License v3.0 (AGPL-3.0). See LICENSE.

The AGPL does not grant rights to the Tidemend name or logo. The logo files in
`assets/branding/` are excluded from this license; all rights reserved.
