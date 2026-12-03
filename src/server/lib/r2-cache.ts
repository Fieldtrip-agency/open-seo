import { env, waitUntil } from "cloudflare:workers";
import { sortBy } from "remeda";
import type { z } from "zod";
import { describeError } from "@/server/lib/errors";
import {
  isIsolateCacheEnabled,
  singleflight,
  TtlLruCache,
} from "@/server/lib/isolate-cache";

/**
 * Cache TTL constants in seconds.
 */
export const CACHE_TTL = {
  /** Related keyword research results */
  researchResult: 86400,
} as const;

const CACHE_PREFIX = "dataforseo-cache/";
const EDGE_CACHE_ORIGIN = "https://r2-cache.openseo.internal/";
const MAX_L1_BYTES = 256 * 1024;
const DEFAULT_L1_TTL_MS = 60_000;

export const AI_SEARCH_PROMPT_CACHE_NAMESPACE = "ai-search:prompt-response";

type CachedEnvelope = {
  data: unknown;
  expiresAtMs: number | null;
};

// L1 in-isolate LRU: sub-millisecond reads for hot responses without hitting R2.
const l1Cache = new TtlLruCache<CachedEnvelope>({
  maxEntries: 200,
  defaultTtlMs: DEFAULT_L1_TTL_MS,
});

function getEdgeCache(): Cache | null {
  if (!isIsolateCacheEnabled()) return null;
  try {
    const cfCaches = caches as unknown as { default?: Cache };
    return cfCaches?.default ?? null;
  } catch {
    return null;
  }
}

function isPrefixErasableKey(key: string): boolean {
  // User-scoped Google caches are wiped by prefix on disconnect/erasure; keep
  // them in L1 (prefix-erasable) + R2 (prefix-erasable) rather than edge Cache.
  return key.startsWith("dashboard:gsc:") || key.startsWith("dashboard:ga4:");
}

function edgeCacheRequest(key: string): Request {
  return new Request(`${EDGE_CACHE_ORIGIN}${encodeURIComponent(key)}`);
}

/** Full R2 object-key prefix for a cache namespace, for prefix listing. */
export function cacheObjectPrefix(namespace: string): string {
  return `${CACHE_PREFIX}${namespace}:`;
}

/** Drop in-isolate L1 cache entries matching a cache key prefix. */
export function invalidateCachePrefix(prefix: string): void {
  l1Cache.deleteByPrefix(prefix);
}

/**
 * Build a deterministic cache key from an endpoint slug and input params.
 * Uses a SHA-256 digest for stability across runtimes.
 */
export async function buildCacheKey(
  prefix: string,
  params: Record<string, unknown>,
): Promise<string> {
  const raw = JSON.stringify(
    Object.fromEntries(sortBy(Object.entries(params), ([key]) => key)),
  );

  return `${prefix}:${await sha256Hex(raw)}`;
}

async function readEdgeCache(key: string): Promise<CachedEnvelope | null> {
  if (isPrefixErasableKey(key)) return null;
  const edgeCache = getEdgeCache();
  if (!edgeCache) return null;
  try {
    const hit = await edgeCache.match(edgeCacheRequest(key));
    if (!hit) return null;
    const expiresHeader = hit.headers.get("x-openseo-expires-at");
    const expiresAtMs = expiresHeader ? Number(expiresHeader) : null;
    if (expiresAtMs && expiresAtMs < Date.now()) return null;
    const data: unknown = await hit.json();
    return { data, expiresAtMs };
  } catch {
    return null;
  }
}

function writeEdgeCache(key: string, body: string, expiresAtMs: number): void {
  if (isPrefixErasableKey(key)) return;
  const edgeCache = getEdgeCache();
  if (!edgeCache) return;
  const remainingSeconds = Math.floor((expiresAtMs - Date.now()) / 1000);
  if (remainingSeconds <= 5) return;
  // Cap edge TTL at 1 hour so deploys/refreshes stay bounded.
  const maxAge = Math.min(remainingSeconds, 3600);
  const response = new Response(body, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": `public, max-age=${maxAge}`,
      "x-openseo-expires-at": String(expiresAtMs),
    },
  });
  try {
    const putPromise = edgeCache
      .put(edgeCacheRequest(key), response)
      .catch(() => undefined);
    if (typeof waitUntil === "function") {
      waitUntil(putPromise);
    }
  } catch {
    // Ignore edge cache write failures outside request context
  }
}

/**
 * Get a cached JSON value (L1 isolate -> L2 Edge Cache -> L3 R2). Returns null
 * on miss or expiry, and when R2 is failing, so the caller fetches live instead
 * of failing the user's action. Callers should validate the shape with Zod
 * before trusting it — schema drift between writes and reads is otherwise silent.
 */
export async function getCached(key: string): Promise<unknown> {
  const l1 = l1Cache.get(key);
  if (l1) {
    if (l1.expiresAtMs === null || l1.expiresAtMs >= Date.now()) {
      return l1.data;
    }
    l1Cache.delete(key);
  }

  const l2 = await readEdgeCache(key);
  if (l2) {
    const remaining = l2.expiresAtMs
      ? Math.min(DEFAULT_L1_TTL_MS, l2.expiresAtMs - Date.now())
      : DEFAULT_L1_TTL_MS;
    if (remaining > 0) l1Cache.set(key, l2, remaining);
    return l2.data;
  }

  if (!env?.R2) return null;
  try {
    const obj = await env.R2.get(`${CACHE_PREFIX}${key}`);
    if (!obj) return null;

    const expiresAt = obj.customMetadata?.expiresAt;
    const expiresAtMs = expiresAt ? Date.parse(expiresAt) : null;
    if (expiresAtMs !== null && expiresAtMs < Date.now()) return null;

    const body = await obj.text();
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      return null;
    }

    if (body.length <= MAX_L1_BYTES) {
      const remaining =
        expiresAtMs !== null
          ? Math.min(DEFAULT_L1_TTL_MS, expiresAtMs - Date.now())
          : DEFAULT_L1_TTL_MS;
      if (remaining > 0) {
        l1Cache.set(key, { data: parsed, expiresAtMs }, remaining);
      }
    }
    if (expiresAtMs !== null) {
      writeEdgeCache(key, body, expiresAtMs);
    }
    return parsed;
  } catch (error) {
    console.error(`r2-cache.read failed (${key}): ${describeError(error)}`);
    return null;
  }
}

/**
 * getCached for entries whose miss would buy paid work again (read receipts)
 * or tell the caller something false (a saved result "expired"): an R2
 * failure throws instead of reading as a miss. Always reads R2 directly.
 */
export async function getCachedStrict(key: string): Promise<unknown> {
  const obj = await env.R2.get(`${CACHE_PREFIX}${key}`);
  if (!obj) return null;

  const expiresAt = obj.customMetadata?.expiresAt;
  if (expiresAt && Date.parse(expiresAt) < Date.now()) return null;

  const body = await obj.text();
  try {
    return JSON.parse(body);
  } catch {
    return null;
  }
}

/**
 * Store a JSON value in R2 with a soft TTL via custom metadata, and warm L1/L2.
 */
function runInBackground(promise: Promise<unknown>): void {
  try {
    if (typeof waitUntil === "function") {
      waitUntil(promise);
      return;
    }
  } catch {
    // Outside a Cloudflare request context or partial test mock.
  }
  void promise;
}

export async function setCached<T>(
  key: string,
  data: T,
  ttlSeconds: number,
  metadata: Record<string, string> = {},
): Promise<void> {
  const body = JSON.stringify(data);
  const expiresAtMs = Date.now() + ttlSeconds * 1000;

  // Populate L1 immediately so subsequent requests in this isolate hit RAM
  // even while the R2 PUT is still completing in waitUntil().
  if (ttlSeconds <= 0) {
    l1Cache.delete(key);
  } else if (body.length <= MAX_L1_BYTES) {
    l1Cache.set(
      key,
      { data, expiresAtMs },
      Math.min(DEFAULT_L1_TTL_MS, ttlSeconds * 1000),
    );
  }

  if (!env?.R2) return;
  await env.R2.put(`${CACHE_PREFIX}${key}`, body, {
    httpMetadata: { contentType: "application/json" },
    customMetadata: {
      ...metadata,
      expiresAt: new Date(expiresAtMs).toISOString(),
    },
  });

  if (ttlSeconds > 0) {
    writeEdgeCache(key, body, expiresAtMs);
  }
}

type SwrEntry<T> = {
  value: T;
  fetchedAtMs: number;
};

/**
 * Stale-While-Revalidate cache over L1 isolate -> L2 Edge -> L3 R2, with
 * singleflight coalescing and background refresh via `waitUntil()`.
 *
 * - Fresh hit (age < freshTtlSeconds): returned immediately (~0-15ms).
 * - Stale hit (freshTtlSeconds <= age < staleTtlSeconds): stale value returned
 *   immediately and refreshed in the background via `waitUntil()`.
 * - Cold miss: loaded once across concurrent callers via `singleflight()`.
 */
export async function readThroughSwr<T>(input: {
  key: string;
  freshTtlSeconds: number;
  staleTtlSeconds: number;
  schema: z.ZodType<T>;
  load: () => Promise<T>;
  shouldCache?: (value: T) => boolean;
}): Promise<T> {
  const now = Date.now();
  const raw = await getCached(input.key);
  let cached: SwrEntry<T> | null = null;
  if (
    raw &&
    typeof raw === "object" &&
    "fetchedAtMs" in raw &&
    "value" in raw &&
    typeof (raw as { fetchedAtMs: unknown }).fetchedAtMs === "number"
  ) {
    const parsed = input.schema.safeParse((raw as { value: unknown }).value);
    if (parsed.success) {
      cached = {
        value: parsed.data,
        fetchedAtMs: (raw as { fetchedAtMs: number }).fetchedAtMs,
      };
    }
  }

  if (cached) {
    const ageMs = now - cached.fetchedAtMs;
    if (ageMs < input.freshTtlSeconds * 1000) {
      return cached.value;
    }
    if (ageMs < input.staleTtlSeconds * 1000) {
      const refresh = singleflight(`swr:${input.key}`, async () => {
        try {
          const fresh = await input.load();
          if (input.shouldCache?.(fresh) ?? true) {
            await setCached(
              input.key,
              { value: fresh, fetchedAtMs: Date.now() },
              input.staleTtlSeconds,
            ).catch((error) => {
              console.error(`r2-cache.swr-write failed (${input.key}):`, error);
            });
          }
          return fresh;
        } catch (error) {
          console.error(`r2-cache.swr-refresh failed (${input.key}):`, error);
          return cached.value;
        }
      });
      runInBackground(refresh.catch(() => undefined));
      return cached.value;
    }
  }

  return singleflight(`swr:${input.key}`, async () => {
    const value = await input.load();
    if (input.shouldCache?.(value) ?? true) {
      const write = setCached(
        input.key,
        { value, fetchedAtMs: Date.now() },
        input.staleTtlSeconds,
      ).catch((error) => {
        console.error(`r2-cache.swr-write failed (${input.key}):`, error);
      });
      // Don't hold up the user's response waiting for the R2 PUT to finish.
      runInBackground(write);
    }
    return value;
  });
}

/**
 * Compute a deterministic SHA-256 digest for cache keys.
 */
async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );

  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
