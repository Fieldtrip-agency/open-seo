import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { gscConnections } from "@/db/schema";
import { connectorIsMember } from "@/server/features/google/connectorIsMember";
import { singleflight, TtlLruCache } from "@/server/lib/isolate-cache";

const gscConnectionCache = new TtlLruCache<GscConnection | null>({
  maxEntries: 500,
  defaultTtlMs: 60_000,
});

export type GscConnection = typeof gscConnections.$inferSelect;

/** The project's connection, while the member who made it is still in the
 *  organization (see connectorIsMember). */
async function getByProjectId(
  projectId: string,
): Promise<GscConnection | null> {
  const cached = gscConnectionCache.get(projectId);
  if (cached !== undefined) return cached;
  return singleflight(`gsc-conn:${projectId}`, async () => {
    const rows = await db
      .select()
      .from(gscConnections)
      .where(
        and(
          eq(gscConnections.projectId, projectId),
          await connectorIsMember(gscConnections),
        ),
      )
      .limit(1);
    const result = rows[0] ?? null;
    gscConnectionCache.set(projectId, result);
    return result;
  });
}

async function upsert(input: {
  projectId: string;
  organizationId: string;
  siteUrl: string;
  connectedByUserId: string;
  gscAccountId: string;
  connectedAccountEmail: string | null;
}): Promise<GscConnection> {
  const [row] = await db
    .insert(gscConnections)
    .values({ id: crypto.randomUUID(), ...input })
    .onConflictDoUpdate({
      target: gscConnections.projectId,
      set: {
        siteUrl: input.siteUrl,
        organizationId: input.organizationId,
        connectedByUserId: input.connectedByUserId,
        gscAccountId: input.gscAccountId,
        connectedAccountEmail: sql`case
          when ${gscConnections.connectedByUserId} = ${input.connectedByUserId}
            and ${gscConnections.gscAccountId} = ${input.gscAccountId}
          then coalesce(${input.connectedAccountEmail}, ${gscConnections.connectedAccountEmail})
          else ${input.connectedAccountEmail}
        end`,
        updatedAt: sql`(current_timestamp)`,
      },
    })
    .returning();
  if (!row) {
    throw new Error("Failed to upsert gsc_connection");
  }
  gscConnectionCache.set(input.projectId, row);
  return row;
}

async function deleteByProjectId(projectId: string): Promise<void> {
  await db
    .delete(gscConnections)
    .where(eq(gscConnections.projectId, projectId));
  gscConnectionCache.delete(projectId);
}

export const GscConnectionRepository = {
  getByProjectId,
  upsert,
  deleteByProjectId,
};
