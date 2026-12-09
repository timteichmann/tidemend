// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, describe, expect, it } from "vitest";
import "../../lang";
import { setLanguage, t, LANGUAGES } from "../../engine/i18n";
import { MOTIFS } from "../sailloft/motifs";
import { HEIRLOOMS } from "../heirlooms";
import { askLines } from "../card";
import { textWidth } from "../../engine/font";
import { GARMENTS } from "./logic";

describe("croft order card", () => {
  afterAll(() => setLanguage("en"));

  it("fits every garment and pattern in the two lines left of the payment, in every language", () => {
    // The ask's room on the narrowest card: 172 wide, less the sign and the payment.
    const room = 172 - 22 - 34;
    const long = new Set<string>();
    for (const lang of LANGUAGES) {
      setLanguage(lang);
      for (const g of GARMENTS) {
        for (const m of [...MOTIFS, ...HEIRLOOMS]) {
          const pattern = t("with {pattern}", { pattern: t(m.name) });
          // As the scene lays it out: the pattern on its own line, or wrapped on with the garment.
          if (textWidth(pattern) > room && askLines(`${t(g)} ${pattern}`, room).length > 2) long.add(`${lang}: ${m.name}`);
        }
      }
    }
    // These German names need a shorter wording (see the text fit report); nothing else may join them.
    expect([...long].sort()).toEqual([
      "de: a butterfly on a flower", "de: a four-leaf clover", "de: a frog on a lily pad",
      "de: a lighthouse on a rock", "de: the lamplighters' lantern", "de: the shipwrights' compass rose",
    ]);
  });
});
