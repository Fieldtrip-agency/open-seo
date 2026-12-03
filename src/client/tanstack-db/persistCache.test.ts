import { QueryClient } from "@tanstack/query-core";
import { describe, expect, it } from "vitest";
import {
  clearPersistedQueryCache,
  hydrateQueryClientFromStorage,
  isPersistableQueryKey,
  persistQueryClientSnapshot,
} from "./persistCache";

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  clear() {
    this.map.clear();
  }
  getItem(key: string) {
    return this.map.get(key) ?? null;
  }
  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }
  removeItem(key: string) {
    this.map.delete(key);
  }
  setItem(key: string, value: string) {
    this.map.set(key, value);
  }
}

describe("persistCache", () => {
  it("persists and hydrates whitelisted read queries with original updatedAt", () => {
    const storage = new MemoryStorage();
    const now = 1_700_000_000_000;

    const writer = new QueryClient();
    writer.setQueryData(
      ["dashboardOverview", "proj-1"],
      { audit: { id: "a1" } },
      { updatedAt: now - 30_000 },
    );
    writer.setQueryData(
      ["secret-unlisted", "proj-1"],
      { token: "nope" },
      { updatedAt: now },
    );

    const saved = persistQueryClientSnapshot(writer, storage, now);
    expect(saved).toBe(1);

    const reader = new QueryClient();
    const hydrated = hydrateQueryClientFromStorage(reader, storage, now);
    expect(hydrated).toBe(1);
    expect(reader.getQueryData(["dashboardOverview", "proj-1"])).toEqual({
      audit: { id: "a1" },
    });
    expect(
      reader.getQueryState(["dashboardOverview", "proj-1"])?.dataUpdatedAt,
    ).toBe(now - 30_000);
    expect(reader.getQueryData(["secret-unlisted", "proj-1"])).toBeUndefined();
  });

  it("drops entries older than 24h and recovers cleanly from corrupt JSON", () => {
    const storage = new MemoryStorage();
    const now = 1_700_000_000_000;
    const oldTime = now - 25 * 60 * 60 * 1000;

    const writer = new QueryClient();
    writer.setQueryData(["projects"], [{ id: "p1" }], { updatedAt: oldTime });
    expect(persistQueryClientSnapshot(writer, storage, now)).toBe(0);

    storage.setItem("openseo:rq-cache:v1", "{bad-json");
    const reader = new QueryClient();
    expect(hydrateQueryClientFromStorage(reader, storage, now)).toBe(0);
    expect(storage.getItem("openseo:rq-cache:v1")).toBeNull();
  });

  it("clears persisted storage cleanly on sign-out / org switch", () => {
    const storage = new MemoryStorage();
    const now = 1_700_000_000_000;
    const writer = new QueryClient();
    writer.setQueryData(["projects"], [{ id: "p1" }], { updatedAt: now });
    expect(persistQueryClientSnapshot(writer, storage, now)).toBe(1);

    clearPersistedQueryCache(storage);
    expect(storage.length).toBe(0);
    expect(isPersistableQueryKey(["aiVisibility", "p1", "tracker"])).toBe(true);
    expect(isPersistableQueryKey(["billingAccount"])).toBe(false);
  });
});
