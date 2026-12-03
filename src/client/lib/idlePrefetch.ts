import { sort } from "remeda";
import { queryClient } from "@/client/tanstack-db/queryClient";
import { googleConnectionOptions } from "@/client/features/integrations/googleProviders";
import { projectsQueryOptions } from "@/client/features/projects/projectQueries";
import {
  aiResearchSetupQueryOptions,
  aiTrackerQueryOptions,
  aiTrendQueryOptions,
  aiVisibilityKey,
  DEFAULT_AI_TREND_DAYS,
} from "@/client/features/ai-visibility/shared";
import {
  getDashboardActivation,
  getDashboardEmergingQueries,
  getDashboardOverview,
} from "@/serverFunctions/dashboard";
import { getSearchPerformanceReport } from "@/serverFunctions/searchPerformance";
import {
  getLatestRankResults,
  getRankConfigTrend,
  getRankPositionMatrix,
  getRankTrackingConfigs,
  getRankTrackingConfigSummaries,
} from "@/serverFunctions/rank-tracking";
import { getAiVisibilityResults } from "@/serverFunctions/ai-visibility";

const bareDomain = (value: string) => value.replace(/^www\./, "").toLowerCase();

/**
 * Prefetches everything the Dashboard needs in parallel and chains the
 * dependent GSC summary + top rank tracker results without waiting for React
 * to mount child panels.
 */
export function prefetchDashboardData(projectId: string): void {
  if (typeof window === "undefined") return;

  void queryClient.prefetchQuery(projectsQueryOptions());
  void queryClient.prefetchQuery(googleConnectionOptions("gsc", projectId));
  void queryClient.prefetchQuery({
    queryKey: ["dashboardOverview", projectId],
    queryFn: () => getDashboardOverview({ data: { projectId } }),
  });

  // Start activation and rank-tracking summaries in parallel, then chain
  // dependent GSC summary, emerging queries, and top tracker results as soon
  // as their inputs land.
  const activationPromise = queryClient
    .fetchQuery({
      queryKey: ["dashboardActivation", projectId],
      queryFn: () => getDashboardActivation({ data: { projectId } }),
      staleTime: 30_000,
    })
    .then((activation) => {
      if (activation.gsc.connected) {
        const siteUrl = activation.gsc.siteUrl;
        void queryClient.prefetchQuery({
          queryKey: ["dashboardGscSummary", projectId, siteUrl, "last_28_days"],
          queryFn: () =>
            getSearchPerformanceReport({
              data: { projectId, dateRange: "last_28_days", summaryOnly: true },
            }),
          staleTime: 10 * 60_000,
        });
        void queryClient.prefetchQuery({
          queryKey: ["dashboardEmergingQueries", projectId, siteUrl],
          queryFn: () => getDashboardEmergingQueries({ data: { projectId } }),
          staleTime: 10 * 60_000,
        });
      }
      return activation.domain;
    })
    .catch(() => null);

  const summariesPromise = queryClient
    .fetchQuery({
      queryKey: ["rankTrackingConfigSummaries", projectId],
      queryFn: () => getRankTrackingConfigSummaries({ data: { projectId } }),
      staleTime: 5 * 60_000,
    })
    .catch(() => null);

  void Promise.all([activationPromise, summariesPromise]).then(
    ([domain, summaries]) => {
      if (!summaries) return;
      const active = summaries.filter((c) => c.isActive);
      if (!active.length) return;
      const own = domain
        ? active.find((c) => bareDomain(c.domain) === bareDomain(domain))
        : undefined;
      const chosen =
        own ??
        sort(active, (a, b) =>
          (b.lastRunCompletedAt ?? "").localeCompare(
            a.lastRunCompletedAt ?? "",
          ),
        )[0];
      if (!chosen) return;
      void queryClient.prefetchQuery({
        queryKey: ["rankTrackingResults", projectId, chosen.id, "7d"],
        queryFn: () =>
          getLatestRankResults({
            data: {
              projectId,
              configId: chosen.id,
              comparePeriod: "7d",
            },
          }),
      });
    },
  );
}

/**
 * Prefetches Prompt Tracking in a single parallel wave — including the latest
 * run's rows via `latestAnyRun: true`, eliminating the tracker -> results
 * waterfall entirely.
 */
export function prefetchAiVisibilityData(projectId: string): void {
  if (typeof window === "undefined") return;

  void queryClient.prefetchQuery(projectsQueryOptions());
  void queryClient.prefetchQuery(aiResearchSetupQueryOptions(projectId));
  void queryClient.prefetchQuery(aiTrackerQueryOptions(projectId));
  void queryClient.prefetchQuery(
    aiTrendQueryOptions(projectId, DEFAULT_AI_TREND_DAYS),
  );

  // If we already know the latest runId from cache and its rows are fresh,
  // skip the speculative latestAnyRun fetch.
  const cachedTracker = queryClient.getQueryData<{
    recentRuns?: Array<{ id: string }>;
  }>([...aiVisibilityKey(projectId), "tracker"]);
  const knownRunId = cachedTracker?.recentRuns?.[0]?.id;
  if (knownRunId) {
    const state = queryClient.getQueryState([
      ...aiVisibilityKey(projectId),
      "results",
      "all",
      knownRunId,
    ]);
    if (state?.dataUpdatedAt && Date.now() - state.dataUpdatedAt < 5 * 60_000) {
      return;
    }
  }

  void getAiVisibilityResults({
    data: { projectId, latestAnyRun: true, branded: "all" },
  })
    .then((result) => {
      if (result.runId) {
        queryClient.setQueryData(
          [...aiVisibilityKey(projectId), "results", "all", result.runId],
          result.rows,
        );
      }
    })
    .catch(() => {});
}

/**
 * Prefetches a Rank Tracking detail view's configs, results, matrix, and trend
 * in one parallel wave instead of waiting for `configs` to mount `TrackerPage`.
 */
export function prefetchRankTrackingDetailData(
  projectId: string,
  configId: string,
  options?: {
    comparePeriod?: "1d" | "7d" | "30d" | "90d";
    device?: "desktop" | "mobile";
  },
): void {
  if (typeof window === "undefined") return;

  const comparePeriod = options?.comparePeriod ?? "7d";
  const device = options?.device ?? "desktop";

  void queryClient.prefetchQuery({
    queryKey: ["rankTrackingConfigs", projectId],
    queryFn: () => getRankTrackingConfigs({ data: { projectId } }),
  });
  void queryClient.prefetchQuery({
    queryKey: ["rankTrackingResults", projectId, configId, comparePeriod],
    queryFn: () =>
      getLatestRankResults({
        data: { projectId, configId, comparePeriod },
      }),
  });
  void queryClient.prefetchQuery({
    queryKey: ["rankPositionMatrix", projectId, configId, device],
    queryFn: () =>
      getRankPositionMatrix({ data: { projectId, configId, device } }),
  });
  void queryClient.prefetchQuery({
    queryKey: ["rankConfigTrend", projectId, configId, device, 730],
    queryFn: () =>
      getRankConfigTrend({
        data: { projectId, configId, device, sinceDays: 730 },
      }),
  });
}

const warmedProjects = new Set<string>();

/**
 * After the current route settles, gently pre-warm sibling primary views
 * (Dashboard, Prompt Tracking, Rank Tracking) during browser idle time so tab
 * switching feels instantaneous without competing with the active page load.
 */
export function scheduleProjectIdlePrefetch(
  projectId: string | null | undefined,
): () => void {
  if (typeof window === "undefined" || !projectId) return () => {};
  if (warmedProjects.has(projectId)) return () => {};

  let idleId: number | null = null;
  const timerId = window.setTimeout(() => {
    const run = () => {
      warmedProjects.add(projectId);
      prefetchDashboardData(projectId);
      prefetchAiVisibilityData(projectId);
    };
    if (typeof window.requestIdleCallback === "function") {
      idleId = window.requestIdleCallback(run, { timeout: 3000 });
    } else {
      run();
    }
  }, 1400);

  return () => {
    window.clearTimeout(timerId);
    if (idleId !== null && typeof window.cancelIdleCallback === "function") {
      window.cancelIdleCallback(idleId);
    }
  };
}
