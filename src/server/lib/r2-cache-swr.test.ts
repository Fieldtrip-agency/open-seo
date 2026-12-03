import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { invalidateCachePrefix, readThroughSwr } from "./r2-cache";

const r2Store = new Map<
  string,
  { body: string; customMetadata?: Record<string, string> }
>();
const waitUntilPromises: Promise<unknown>[] = [];

vi.mock("cloudflare:workers", () => ({
  env: {
    R2: {
      get: async (key: string) => {
        const entry = r2Store.get(key);
        if (!entry) return null;
        return {
          text: async () => entry.body,
          customMetadata: entry.customMetadata,
        };
      },
      put: async (
        key: string,
        body: string,
        opts?: { customMetadata?: Record<string, string> },
      ) => {
        r2Store.set(key, { body, customMetadata: opts?.customMetadata });
      },
      delete: async (key: string) => {
        r2Store.delete(key);
      },
    },
  },
  waitUntil: (promise: Promise<unknown>) => {
    waitUntilPromises.push(promise);
  },
}));

const clicksSchema = z.object({ clicks: z.number() });

describe("readThroughSwr", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-01T00:00:00.000Z"));
    r2Store.clear();
    waitUntilPromises.length = 0;
    invalidateCachePrefix("dashboard:gsc:");
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("caches fresh values and returns stale values immediately while refreshing in background", async () => {
    const loader = vi
      .fn<() => Promise<{ clicks: number }>>()
      .mockResolvedValueOnce({ clicks: 10 })
      .mockResolvedValueOnce({ clicks: 42 });

    // Cold load
    const first = await readThroughSwr({
      key: "dashboard:gsc:proj-1:perf:test",
      freshTtlSeconds: 60,
      staleTtlSeconds: 300,
      schema: clicksSchema,
      load: loader,
    });
    expect(first).toEqual({ clicks: 10 });
    expect(loader).toHaveBeenCalledTimes(1);
    await Promise.all(waitUntilPromises.splice(0));

    // Fresh hit (30s later) — no loader call
    vi.advanceTimersByTime(30_000);
    const fresh = await readThroughSwr({
      key: "dashboard:gsc:proj-1:perf:test",
      freshTtlSeconds: 60,
      staleTtlSeconds: 300,
      schema: clicksSchema,
      load: loader,
    });
    expect(fresh).toEqual({ clicks: 10 });
    expect(loader).toHaveBeenCalledTimes(1);

    // Stale hit (90s later = 120s total, past 60s fresh, within 300s stale)
    vi.advanceTimersByTime(90_000);
    const stale = await readThroughSwr({
      key: "dashboard:gsc:proj-1:perf:test",
      freshTtlSeconds: 60,
      staleTtlSeconds: 300,
      schema: clicksSchema,
      load: loader,
    });
    expect(stale).toEqual({ clicks: 10 });
    expect(waitUntilPromises.length).toBeGreaterThan(0);
    await Promise.all(waitUntilPromises.splice(0));
    expect(loader).toHaveBeenCalledTimes(2);

    // Subsequent read sees refreshed value
    vi.advanceTimersByTime(5_000);
    const updated = await readThroughSwr({
      key: "dashboard:gsc:proj-1:perf:test",
      freshTtlSeconds: 60,
      staleTtlSeconds: 300,
      schema: clicksSchema,
      load: loader,
    });
    expect(updated).toEqual({ clicks: 42 });

    // Prefix invalidation clears L1 entries safely
    invalidateCachePrefix("dashboard:gsc:proj-1:");
  });
});
