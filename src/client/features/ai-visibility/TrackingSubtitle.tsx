import { useQuery } from "@tanstack/react-query";
import { NextTime } from "@/client/components/pine/NextTime";
import type { AiRun, AiTrackerState } from "@/shared/ai-visibility";
import {
  aiTrendQueryOptions,
  DEFAULT_AI_TREND_DAYS,
  isRunPending,
} from "./shared";
import { DESCRIPTION, StatusLine } from "./TrackingParts";

/**
 * Prompt Tracking in one factual sentence about the latest run: "Named in
 * 33% of answers in the latest run · next run Fri, Dec 11". The rate is the
 * run's own point on the trend (answers that name the brand over answers
 * collected, non-branded prompts), read from the overview's default trend
 * query, so it costs no extra request and does not follow the period picker.
 * Before setup it is the page description; while a run collects, or before a
 * finished run has a rate, it is the schedule status line.
 */
export function TrackingSubtitle({
  projectId,
  state,
  run,
}: {
  projectId: string;
  state: AiTrackerState;
  run: AiRun | null;
}) {
  const trend = useQuery({
    ...aiTrendQueryOptions(projectId, DEFAULT_AI_TREND_DAYS),
    enabled: state.configured,
  }).data;
  const tracker = state.tracker;
  if (!state.configured) return DESCRIPTION;
  // Only when the trend's newest point is the current run: a failed or
  // still-collecting run has no rate, and an older one isn't "the latest".
  const point = trend?.runs.at(-1);
  const latest = point?.runId === run?.id ? point?.mentionRate : null;
  if ((run && isRunPending(run)) || latest == null)
    return <StatusLine run={run} tracker={tracker} />;
  const failed =
    run?.status === "partial"
      ? `${run.failed} ${run.failed === 1 ? "answer" : "answers"} failed`
      : null;
  return (
    <span className="pl-sub">
      Named in <b>{Math.round(latest)}%</b> of answers in the latest run
      {tracker?.enabled && tracker.nextCheckAt ? (
        <>
          {" · "}
          <NextTime at={new Date(tracker.nextCheckAt)} prefix="next run" />
        </>
      ) : null}
      {failed ? (
        <>
          {" · "}
          <span>
            <span className="o-dot" data-tone="amber" aria-hidden />
            {failed}
          </span>
        </>
      ) : null}
    </span>
  );
}
