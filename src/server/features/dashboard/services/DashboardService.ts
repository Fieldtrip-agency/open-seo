import type { AuditStatus } from "@/shared/audit-status";
import { ProjectRepository } from "@/server/features/projects/repositories/ProjectRepository";
import { sort } from "remeda";
import { safeHostname } from "@/shared/safe-url";
import { ActivationRepository } from "@/server/features/activation/repositories/ActivationRepository";
import { AuditRepository } from "@/server/features/audit/repositories/AuditRepository";
import { getIssueTypePageCountsForAudit } from "@/server/features/audit/repositories/auditSummaryQueries";
import { Ga4ConnectionRepository } from "@/server/features/ga4/repositories/Ga4ConnectionRepository";
import { GscConnectionRepository } from "@/server/features/gsc/repositories/GscConnectionRepository";
import { ReportRepository } from "@/server/features/reports/repositories/ReportRepository";
import {
  isIsolateCacheEnabled,
  singleflight,
  TtlLruCache,
} from "@/server/lib/isolate-cache";

const ACTIVATION_CACHE_TTL_MS = 20_000;
const activationCache = new TtlLruCache<DashboardActivation>({
  maxEntries: 256,
  defaultTtlMs: ACTIVATION_CACHE_TTL_MS,
});

function invalidateActivationCache(organizationId?: string) {
  if (!organizationId) {
    activationCache.clear();
    return;
  }
  activationCache.deleteByPrefix(`${organizationId}:`);
}

export type DashboardActivation = {
  domain: string | null;
  ga4: {
    connected: boolean;
    propertyDisplayName: string | null;
    cardDismissedAt: string | null;
  };
  gsc: { connected: boolean; siteUrl: string | null };
  mcp: {
    authorizedAt: string | null;
    firstToolCallAt: string | null;
    // The agent cards above the checklist, separate from the agent step.
    cardDismissed: boolean;
  };
  // Workspace-wide: research, audits, and skill reports on any project count.
  competitorResearchedAt: string | null;
  keywordsResearchedAt: string | null;
  hasAudit: boolean;
  hasSkillReport: boolean;
  hasMultipleProjects: boolean;
  hasTeammate: boolean;
  dismissedSteps: string[];
};

export type DashboardAuditSummary = {
  id: string;
  status: AuditStatus;
  pagesCrawled: number;
  // The crawl's page limit; small sites finish below it.
  pagesTotal: number;
  currentPhase: string | null;
  lighthouseCompleted: number;
  lighthouseFailed: number;
  lighthouseTotal: number;
  startedAt: string;
  // Top issue types by severity then affected-page count, for the card's list.
  topIssues: {
    issueType: string;
    severity: "critical" | "warning" | "info";
    count: number;
  }[];
};

type DashboardOverview = { audit: DashboardAuditSummary | null };

async function loadActivation(input: {
  userId: string;
  projectId: string;
  organizationId: string;
  domain: string | null;
}): Promise<DashboardActivation> {
  const [
    ga4,
    gsc,
    orgActivation,
    projectActivation,
    projectCount,
    hasTeammate,
    dismissalKeys,
    research,
    hasAudit,
    hasSkillReport,
  ] = await Promise.all([
    Ga4ConnectionRepository.getByProjectId(input.projectId),
    GscConnectionRepository.getByProjectId(input.projectId),
    ActivationRepository.getOrganizationActivation(input.organizationId),
    ActivationRepository.getProjectActivation(input.projectId),
    ProjectRepository.countProjects(input.organizationId),
    ActivationRepository.hasTeammate(input.organizationId),
    ActivationRepository.getDismissalKeys(input.userId, input.organizationId),
    ActivationRepository.getWorkspaceResearch(input.organizationId),
    AuditRepository.hasAuditInOrganization(input.organizationId),
    ReportRepository.hasSkillReportInOrganization(input.organizationId),
  ]);
  const dismissals = ActivationRepository.buildDismissals(
    dismissalKeys,
    projectActivation,
  );

  return {
    domain: input.domain,
    hasMultipleProjects: projectCount > 1,
    hasTeammate,
    dismissedSteps: dismissals.skippedSteps,
    ga4: {
      connected: ga4 !== null,
      propertyDisplayName: ga4?.propertyDisplayName ?? null,
      cardDismissedAt: projectActivation?.ga4CardDismissedAt ?? null,
    },
    gsc: { connected: gsc !== null, siteUrl: gsc?.siteUrl ?? null },
    mcp: {
      authorizedAt: orgActivation?.firstMcpAuthorizedAt ?? null,
      firstToolCallAt: orgActivation?.firstMcpToolCallAt ?? null,
      cardDismissed: dismissals.agentCardDismissed,
    },
    competitorResearchedAt: research.competitorResearchedAt,
    keywordsResearchedAt: research.keywordResearchedAt,
    hasAudit,
    hasSkillReport,
  };
}

async function getActivation(input: {
  userId: string;
  projectId: string;
  organizationId: string;
  domain: string | null;
}): Promise<DashboardActivation> {
  const cacheKey = `${input.organizationId}:${input.userId}:${input.projectId}:${input.domain ?? ""}`;
  if (isIsolateCacheEnabled()) {
    const cached = activationCache.get(cacheKey);
    if (cached !== undefined) return cached;
  }
  return singleflight(`dashboard:activation:${cacheKey}`, async () => {
    const value = await loadActivation(input);
    if (isIsolateCacheEnabled()) {
      activationCache.set(cacheKey, value, ACTIVATION_CACHE_TTL_MS);
    }
    return value;
  });
}

async function getOverview(input: {
  projectId: string;
  domain: string | null;
}): Promise<DashboardOverview> {
  return { audit: await getAuditSummary(input.projectId, input.domain) };
}

async function getAuditSummary(
  projectId: string,
  domain: string | null,
): Promise<DashboardAuditSummary | null> {
  const hostname = domain ? safeHostname(`https://${domain}`) : null;
  if (!hostname) return null;

  const audits = await AuditRepository.getAuditsByProject(projectId);
  const audit = audits.find(
    (candidate) => safeHostname(candidate.startUrl) === hostname,
  );
  if (!audit) return null;

  const typeRows = await getIssueTypePageCountsForAudit(audit.id);

  const severityRank = { critical: 0, warning: 1, info: 2 };
  const sorted = sort(
    typeRows.map((row) => ({
      issueType: row.issueType,
      severity: row.severity,
      count: row.pages,
    })),
    (a, b) =>
      severityRank[a.severity] - severityRank[b.severity] || b.count - a.count,
  );

  return {
    id: audit.id,
    status: audit.status,
    pagesCrawled: audit.pagesCrawled,
    pagesTotal: audit.pagesTotal,
    currentPhase: audit.currentPhase,
    lighthouseCompleted: audit.lighthouseCompleted,
    lighthouseFailed: audit.lighthouseFailed,
    lighthouseTotal: audit.lighthouseTotal,
    startedAt: audit.startedAt,
    topIssues: sorted.slice(0, 3),
  };
}

async function setStepDismissed(
  input: Parameters<typeof ActivationRepository.setStepDismissed>[0],
) {
  await ActivationRepository.setStepDismissed(input);
  invalidateActivationCache(input.organizationId);
}

export const DashboardService = {
  setStepDismissed,
  invalidateActivationCache,
  getActivation,
  getOverview,
};
