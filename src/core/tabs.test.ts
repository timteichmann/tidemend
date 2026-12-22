// SPDX-FileCopyrightText: 2026 Tim Teichmann
// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it, vi } from "vitest";
import { MemoryStore } from "./storage";
import { GatedStore, claimGame } from "./tabs";

// Node has BroadcastChannel; its locks (Node 24) are left out for this small stand-in.
class Locks {
  private holder: { reject(e: Error): void } | null = null;
  private waiting: (() => void)[] = [];
  request(_: string, o: LockOptions, fn: () => Promise<void>): Promise<void> {
    return new Promise((resolve, reject) => {
      const run = () => {
        const me = { reject };
        this.holder = me;
        void fn().then(() => {
          if (this.holder === me) {
            this.holder = null;
            this.waiting.shift()?.();
          }
          resolve();
        });
      };
      if (o.steal) {
        this.holder?.reject(new Error("stolen"));
        run();
      } else if (!this.holder) run();
      else {
        this.waiting.push(run);
        o.signal?.addEventListener("abort", () => {
          this.waiting = this.waiting.filter((w) => w !== run);
          reject(new Error("aborted"));
        });
      }
    });
  }
}

describe("one tab at a time", () => {
  it("lets the playing tab save before the next one loads", async () => {
    vi.stubGlobal("navigator", { locks: new Locks() });
    const log: string[] = [];
    await claimGame({ save: async () => void log.push("a saves"), lost: () => log.push("a lost") }, 1e6);
    await claimGame({ save: async () => {}, lost: () => log.push("b lost") }, 1e6);
    log.push("b plays");
    expect(log).toEqual(["a saves", "a lost", "b plays"]);
    vi.unstubAllGlobals();
  });

  it("takes the game from a tab that doesn't answer", async () => {
    vi.stubGlobal("navigator", { locks: new Locks() });
    const lost = vi.fn();
    await claimGame({ save: () => new Promise(() => {}), lost }, 1e6);
    await claimGame({ save: async () => {}, lost: () => {} }, 10);
    expect(lost).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });

  it("writes nothing once the gate is shut", async () => {
    const store = new MemoryStore();
    const gate = new GatedStore(store);
    await gate.set("a", "1");
    gate.open = false;
    await gate.set("a", "2");
    expect(await gate.get("a")).toBe("1");
  });
});
