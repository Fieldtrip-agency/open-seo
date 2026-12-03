import { describe, expect, it, vi } from "vitest";
import { singleflight, TtlLruCache } from "./isolate-cache";

describe("TtlLruCache", () => {
  it("stores, expires, evicts LRU, and supports prefix deletion", () => {
    vi.useFakeTimers();
    try {
      const cache = new TtlLruCache<string>({
        maxEntries: 2,
        defaultTtlMs: 1000,
        bypassTestGuard: true,
      });
      cache.set("a:1", "one");
      cache.set("a:2", "two");
      expect(cache.get("a:1")).toBe("one");
      // Evicts least-recently-used ("a:2")
      cache.set("b:1", "three");
      expect(cache.get("a:2")).toBeUndefined();
      expect(cache.get("a:1")).toBe("one");
      expect(cache.get("b:1")).toBe("three");

      cache.deleteByPrefix("a:");
      expect(cache.get("a:1")).toBeUndefined();
      expect(cache.get("b:1")).toBe("three");

      vi.advanceTimersByTime(1001);
      expect(cache.get("b:1")).toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("singleflight", () => {
  it("coalesces concurrent calls and allows subsequent calls after completion", async () => {
    let calls = 0;
    let release!: (v: string) => void;
    const loader = () => {
      calls += 1;
      return new Promise<string>((resolve) => {
        release = resolve;
      });
    };

    const p1 = singleflight("k", loader);
    const p2 = singleflight("k", loader);
    expect(calls).toBe(1);
    release("ok");
    expect(await Promise.all([p1, p2])).toEqual(["ok", "ok"]);

    const p3 = singleflight("k", async () => {
      calls += 1;
      return "next";
    });
    expect(await p3).toBe("next");
    expect(calls).toBe(2);
  });
});
