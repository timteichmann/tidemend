// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, describe, expect, it } from "vitest";
import "../../lang";
import { setLanguage, t, LANGUAGES } from "../../engine/i18n";
import { MOTIFS } from "../sailloft/motifs";
import { HEIRLOOMS } from "../heirlooms";
import { textWidth, wrapText } from "../../engine/font";
import { tradeFrame } from "../frame";
import { GARMENTS, PATRONS } from "./logic";
import { orderLines } from "./scene";

describe("croft order card", () => {
  afterAll(() => setLanguage("en"));

  it("fits every order in the three lines left of the payment, in every language", () => {
    // The room on the narrowest card: 172 wide, less the sign and the payment.
    const room = 172 - 22 - 34;
    const long = new Set<string>();
    for (const lang of LANGUAGES) {
      setLanguage(lang);
      for (const m of [...MOTIFS, ...HEIRLOOMS]) {
        for (const g of GARMENTS) {
          for (const who of PATRONS) {
            const lines = orderLines(who, g, m.name, room);
            // The name is drawn over the first line's start, so it has to be whole there.
            const whole = lines[0]!.startsWith(t("{name}'s old", { name: who }));
            if (lines.length > 3 || !whole || lines.some((l) => textWidth(l) > room)) long.add(`${lang}: ${lines.join(" / ")}`);
          }
        }
      }
    }
    expect([...long]).toEqual([]);
  });

  it("fits every garment and pattern in three lines on the side column's card, in every language", () => {
    // The smallest screen on its side has the narrowest side card; the scene wraps the ask to its width less 10.
    const room = tradeFrame(320, 180).card.w - 10;
    const long: string[] = [];
    for (const lang of LANGUAGES) {
      setLanguage(lang);
      for (const g of GARMENTS) {
        for (const m of [...MOTIFS, ...HEIRLOOMS]) {
          const ask = `${t(g)} ${t("with {pattern}", { pattern: t(m.name) })}`;
          if (wrapText(ask, room).length > 3) long.push(`${lang}: ${ask}`);
        }
      }
    }
    expect(long).toEqual([]);
  });
});
