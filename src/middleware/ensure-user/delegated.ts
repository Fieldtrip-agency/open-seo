import { db } from "@/db";
import { user } from "@/db/schema";
import {
  ensureDelegatedOrganizationForUser,
  ensureSharedWorkspaceOrganization,
  SHARED_WORKSPACE_ORGANIZATION_ID,
} from "@/server/auth/delegated-organization";
import { singleflight, TtlLruCache } from "@/server/lib/isolate-cache";
import { eq } from "drizzle-orm";
import type { EnsuredUserContext } from "./types";

const LOCAL_ADMIN_USER_ID = "local-admin";
const LOCAL_ADMIN_EMAIL = "admin@localhost";

// Cache ensured delegated users & workspaces in isolate memory so warm
// Cloudflare Workers don't hit D1 on every single server function call.
const ensuredUserCache = new TtlLruCache<string>({
  maxEntries: 500,
  defaultTtlMs: 5 * 60_000,
});
const ensuredOrgCache = new TtlLruCache<string>({
  maxEntries: 200,
  defaultTtlMs: 15 * 60_000,
});

// Externally-authenticated users (Cloudflare Access, local_noauth) are stored
// in better-auth's `user` table just like hosted users — only the way we
// authenticate them differs (per-request, no better-auth session). Keeping a
// single user table means the OAuth `account` grant and every app table that
// references `user.id` resolve the same way in all auth modes.
function deriveUserName(email: string) {
  return email.split("@")[0] || "OpenSEO";
}

export async function ensureUserRecord(userId: string, userEmail: string) {
  const cachedEmail = ensuredUserCache.get(userId);
  if (cachedEmail === userEmail) {
    return cachedEmail;
  }

  return singleflight(`ensure-user:${userId}:${userEmail}`, async () => {
    const existing = await db.query.user.findFirst({
      columns: { email: true },
      where: eq(user.id, userId),
    });

    if (!existing) {
      // Concurrent first-load requests can all see "no row" and race to insert
      // the same id; onConflictDoNothing on the PK makes the losers no-ops instead
      // of failing. Scoped to the id so a genuine email-unique collision (two
      // distinct ids sharing an email) still surfaces loudly.
      await db
        .insert(user)
        .values({
          id: userId,
          name: deriveUserName(userEmail),
          email: userEmail,
          emailVerified: true,
        })
        .onConflictDoNothing({ target: user.id });

      ensuredUserCache.set(userId, userEmail);
      return userEmail;
    }

    if (existing.email !== userEmail) {
      await db
        .update(user)
        .set({ email: userEmail, name: deriveUserName(userEmail) })
        .where(eq(user.id, userId));

      ensuredUserCache.set(userId, userEmail);
      return userEmail;
    }

    ensuredUserCache.set(userId, existing.email);
    return existing.email;
  });
}

async function ensureCachedSharedWorkspaceOrganization(): Promise<string> {
  const cached = ensuredOrgCache.get(SHARED_WORKSPACE_ORGANIZATION_ID);
  if (cached) return cached;
  return singleflight("ensure-org:shared-workspace", async () => {
    const orgId = await ensureSharedWorkspaceOrganization();
    ensuredOrgCache.set(SHARED_WORKSPACE_ORGANIZATION_ID, orgId);
    return orgId;
  });
}

async function ensureCachedDelegatedOrganization(
  userId: string,
  email: string,
): Promise<string> {
  const cacheKey = `delegated:${userId}:${email}`;
  const cached = ensuredOrgCache.get(cacheKey);
  if (cached) return cached;
  return singleflight(`ensure-org:${cacheKey}`, async () => {
    const orgId = await ensureDelegatedOrganizationForUser(userId, email);
    ensuredOrgCache.set(cacheKey, orgId);
    return orgId;
  });
}

async function resolveDelegatedContext(
  userId: string,
  userEmail: string,
): Promise<EnsuredUserContext> {
  const [ensuredEmail, organizationId] = await Promise.all([
    ensureUserRecord(userId, userEmail),
    ensureCachedDelegatedOrganization(userId, userEmail),
  ]);

  return {
    userId,
    userEmail: ensuredEmail,
    // Delegated auth (Cloudflare Access / local) has no unverified state.
    emailVerified: true,
    organizationId,
    // Delegated orgs are one-implicit-user with no member rows; that user has
    // full control of their own workspace.
    role: "owner",
  };
}

// Cloudflare Access mode: everyone the Access policy lets in works in one
// shared workspace, keeping their own user identity. Per-user workspaces were
// the pre-shared-workspace behavior; workspace-merge.ts folds those in.
export async function resolveSharedWorkspaceContext(
  userId: string,
  userEmail: string,
): Promise<EnsuredUserContext> {
  const [ensuredEmail, organizationId] = await Promise.all([
    ensureUserRecord(userId, userEmail),
    ensureCachedSharedWorkspaceOrganization(),
  ]);

  return {
    userId,
    userEmail: ensuredEmail,
    emailVerified: true,
    organizationId,
    // The Access policy is the authorization boundary; everyone it admits has
    // full control of the shared workspace.
    role: "owner",
  };
}

export async function resolveLocalNoAuthContext(): Promise<EnsuredUserContext> {
  return resolveDelegatedContext(LOCAL_ADMIN_USER_ID, LOCAL_ADMIN_EMAIL);
}
