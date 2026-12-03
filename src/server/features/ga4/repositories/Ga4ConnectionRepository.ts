import { and, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { ga4Connections } from "@/db/schema";
import { connectorIsMember } from "@/server/features/google/connectorIsMember";
import { singleflight, TtlLruCache } from "@/server/lib/isolate-cache";

const ga4ConnectionCache = new TtlLruCache<Ga4Connection | null>({
  maxEntries: 500,
  defaultTtlMs: 60_000,
});

export type Ga4Connection = typeof ga4Connections.$inferSelect;

/** The project's connection, while the member who made it is still in the
 *  organization (see connectorIsMember). */
async function getByProjectId(
  projectId: string,
): Promise<Ga4Connection | null> {
  const cached = ga4ConnectionCache.get(projectId);
  if (cached !== undefined) return cached;
  return singleflight(`ga4-conn:${projectId}`, async () => {
    const rows = await db
      .select()
      .from(ga4Connections)
      .where(
        and(
          eq(ga4Connections.projectId, projectId),
          await connectorIsMember(ga4Connections),
        ),
      )
      .limit(1);
    const result = rows[0] ?? null;
    ga4ConnectionCache.set(projectId, result);
    return result;
  });
}

async function upsert(input: {
  projectId: string;
  organizationId: string;
  propertyId: string;
  propertyDisplayName: string;
  propertyTimeZone: string;
  propertyCurrencyCode: string;
  connectedByUserId: string;
  ga4AccountId: string;
  connectedAccountEmail: string | null;
}): Promise<Ga4Connection> {
  const [row] = await db
    .insert(ga4Connections)
    .values({ id: crypto.randomUUID(), ...input })
    .onConflictDoUpdate({
      target: ga4Connections.projectId,
      set: {
        organizationId: input.organizationId,
        propertyId: input.propertyId,
        propertyDisplayName: input.propertyDisplayName,
        propertyTimeZone: input.propertyTimeZone,
        propertyCurrencyCode: input.propertyCurrencyCode,
        connectedByUserId: input.connectedByUserId,
        ga4AccountId: input.ga4AccountId,
        connectedAccountEmail: sql`case
          when ${ga4Connections.connectedByUserId} = ${input.connectedByUserId}
            and ${ga4Connections.ga4AccountId} = ${input.ga4AccountId}
          then coalesce(${input.connectedAccountEmail}, ${ga4Connections.connectedAccountEmail})
          else ${input.connectedAccountEmail}
        end`,
        updatedAt: sql`(current_timestamp)`,
      },
    })
    .returning();
  if (!row) throw new Error("Failed to upsert ga4_connection");
  ga4ConnectionCache.set(input.projectId, row);
  return row;
}

async function deleteByProjectId(projectId: string): Promise<void> {
  await db
    .delete(ga4Connections)
    .where(eq(ga4Connections.projectId, projectId));
  ga4ConnectionCache.delete(projectId);
}

export const Ga4ConnectionRepository = {
  getByProjectId,
  upsert,
  deleteByProjectId,
};
