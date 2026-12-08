// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from "vitest";
import { nextVersion } from "./version.ts";

describe("nextVersion", () => {
  it("starts at package.json's version when nothing is tagged yet", () => {
    expect(nextVersion("0.1.0", [])).toBe("0.1.0");
  });

  it("counts up from the highest release of the same x.y", () => {
    expect(nextVersion("0.1.0", ["v0.1.0", "v0.1.9", "v0.1.10", "v0.1.2"])).toBe("0.1.11");
  });

  it("starts again when package.json moves to a new x.y", () => {
    expect(nextVersion("0.2.0", ["v0.1.0", "v0.1.7", "v1.2.3"])).toBe("0.2.0");
    expect(nextVersion("0.2.0", ["v0.1.7", "v0.2.0", "v0.2.1"])).toBe("0.2.2");
  });

  it("ignores tags that are not releases", () => {
    expect(nextVersion("0.1.0", ["v0.1.4-beta", "0.1.8", "release", "v0.1.1"])).toBe("0.1.2");
  });

  it("rejects a package.json version that is not x.y.z", () => {
    expect(() => nextVersion("0.1", [])).toThrow(/not x\.y\.z/);
  });
});
