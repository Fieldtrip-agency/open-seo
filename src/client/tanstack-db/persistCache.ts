import { sort } from "remeda";
import type { QueryClient, QueryKey } from "@tanstack/query-core";

const STORAGE_KEY = "openseo:rq-cache:v1";
const CACHE_VERSION = 1;
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_ENTRY_BYTES = 250_000;
const MAX_TOTAL_BYTES = 1_500_000;
const SAVE_DEBOUNCE_MS = 400;

/**
 * Read-only query key prefixes that are safe to hydrate synchronously from
 * localStorage so reloads and returning tabs render real data on frame 1
 * instead of blank skeletons.
 */
const PERSISTABLE_PREFIXES = new Set<string>([
  "projects",
  "organization-context",
  "seoApiKeyStatus",
  "workspaceMergeStatus",
  "scheduledRankChecksPaused",
  "gscConnection",
  "ga4Connection",
  "dashboardActivation",
  "dashboardOverview",
  "dashboardGscSummary",
  "dashboardGscReport",
  "dashboardGscKeywords",
  "dashboardEmergingQueries",
  "dashboardBacklinks",
  "dashboardLinkActivity",
  "dashboardGa4Report",
  "aiVisibility",
  "rankTrackingConfigs",
  "rankTrackingConfigSummaries",
  "rankTrackingResults",
  "rankPositionMatrix",
  "rankConfigTrend",
  "searchPerformance",
  "searchPerformanceTable",
  "searchPerformanceChanges",
  "audit-history",
  "savedKeywords",
]);

interface PersistedEntry {
  queryKey: QueryKey;
  data: unknown;
  dataUpdatedAt: number;
}

interface PersistedEnvelope {
  v: number;
  entries: PersistedEntry[];
}

function getStorage(): Storage | null {
  try {
    if (typeof window === "undefined" || !window.localStorage) return null;
    return window.localStorage;
  } catch {
    return null;
  }
}

export function isPersistableQueryKey(queryKey: QueryKey): boolean {
  const head = queryKey[0];
  return typeof head === "string" && PERSISTABLE_PREFIXES.has(head);
}

/**
 * Synchronously seeds `queryClient` from localStorage before React's first
 * render. Preserving `dataUpdatedAt` ensures TanStack Query treats fresh
 * entries as instant 0ms hits and stale entries as instant paint + background
 * revalidation.
 */
export function hydrateQueryClientFromStorage(
  queryClient: QueryClient,
  storage: Storage | null = getStorage(),
  now: number = Date.now(),
): number {
  if (!storage) return 0;
  try {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Partial<PersistedEnvelope> | null;
    if (
      !parsed ||
      parsed.v !== CACHE_VERSION ||
      !Array.isArray(parsed.entries)
    ) {
      storage.removeItem(STORAGE_KEY);
      return 0;
    }

    let hydrated = 0;
    for (const entry of parsed.entries) {
      if (
        !entry ||
        !Array.isArray(entry.queryKey) ||
        typeof entry.dataUpdatedAt !== "number" ||
        entry.data === undefined ||
        now - entry.dataUpdatedAt > MAX_AGE_MS ||
        !isPersistableQueryKey(entry.queryKey)
      ) {
        continue;
      }
      queryClient.setQueryData(entry.queryKey, entry.data, {
        updatedAt: entry.dataUpdatedAt,
      });
      hydrated += 1;
    }
    return hydrated;
  } catch {
    try {
      storage.removeItem(STORAGE_KEY);
    } catch {
      // Ignore storage errors (private mode / quota).
    }
    return 0;
  }
}

export function persistQueryClientSnapshot(
  queryClient: QueryClient,
  storage: Storage | null = getStorage(),
  now: number = Date.now(),
): number {
  if (!storage) return 0;
  const candidates = sort(
    queryClient
      .getQueryCache()
      .getAll()
      .filter(
        (q) =>
          q.state.status === "success" &&
          q.state.data !== undefined &&
          q.state.dataUpdatedAt > 0 &&
          now - q.state.dataUpdatedAt <= MAX_AGE_MS &&
          isPersistableQueryKey(q.queryKey),
      ),
    (a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt,
  );

  const entries: PersistedEntry[] = [];
  let totalBytes = 32;

  for (const query of candidates) {
    const candidate: PersistedEntry = {
      queryKey: query.queryKey,
      data: query.state.data,
      dataUpdatedAt: query.state.dataUpdatedAt,
    };
    let serialized: string;
    try {
      serialized = JSON.stringify(candidate);
    } catch {
      continue;
    }
    const bytes = serialized.length;
    if (bytes > MAX_ENTRY_BYTES) continue;
    if (totalBytes + bytes > MAX_TOTAL_BYTES) continue;
    entries.push(candidate);
    totalBytes += bytes + 1;
  }

  try {
    const payload = JSON.stringify({
      v: CACHE_VERSION,
      entries,
    } satisfies PersistedEnvelope);
    storage.setItem(STORAGE_KEY, payload);
    return entries.length;
  } catch {
    // Quota exceeded or disabled storage — keep the app running silently.
    return 0;
  }
}

export function clearPersistedQueryCache(
  storage: Storage | null = getStorage(),
): void {
  if (!storage) return;
  try {
    storage.removeItem(STORAGE_KEY);
  } catch {
    // Ignore storage errors.
  }
}

export function attachQueryClientPersistence(
  queryClient: QueryClient,
): () => void {
  const storage = getStorage();
  if (!storage) return () => {};

  hydrateQueryClientFromStorage(queryClient, storage);

  let timer: ReturnType<typeof setTimeout> | null = null;
  let idleHandle: number | null = null;

  const flush = () => {
    timer = null;
    idleHandle = null;
    persistQueryClientSnapshot(queryClient, storage);
  };

  const scheduleSave = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (typeof window.requestIdleCallback === "function") {
        idleHandle = window.requestIdleCallback(flush, { timeout: 1500 });
      } else {
        flush();
      }
    }, SAVE_DEBOUNCE_MS);
  };

  const unsubscribe = queryClient.getQueryCache().subscribe((event) => {
    if (
      event.type === "updated" &&
      event.query.state.status === "success" &&
      isPersistableQueryKey(event.query.queryKey)
    ) {
      scheduleSave();
    } else if (
      event.type === "removed" &&
      isPersistableQueryKey(event.query.queryKey)
    ) {
      scheduleSave();
    }
  });

  const handlePageHide = () => {
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
      persistQueryClientSnapshot(queryClient, storage);
    }
  };
  window.addEventListener("pagehide", handlePageHide);

  return () => {
    unsubscribe();
    window.removeEventListener("pagehide", handlePageHide);
    if (timer !== null) clearTimeout(timer);
    if (
      idleHandle !== null &&
      typeof window.cancelIdleCallback === "function"
    ) {
      window.cancelIdleCallback(idleHandle);
    }
  };
}
