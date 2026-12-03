import { useQuery } from "@tanstack/react-query";
import { NextTime } from "@/client/components/pine/NextTime";
import {
  aiBrandLabel,
  type AiRun,
  type AiTrackerState,
} from "@/shared/ai-visibility";
import {
  aiTrendQueryOptions,
  DEFAULT_AI_TREND_DAYS,
  isRunPending,
} from "./shared";
import { DESCRIPTION, StatusLine } from "./TrackingParts";

/**
 * Prompt Tracking in one factual sentence: "inBeat Agency is named in 33% of
 * AI answers over the last 28 days · next run in 2 days". Reads the overview's
 * default trend, so it costs no extra request. Before setup it is the page
 * description; while a run collects, or before there is a rate to state, it is
 * the schedule status line.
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
  const mentions = trend?.mentions.current;
  if ((run && isRunPending(run)) || mentions == null)
    return <StatusLine run={run} tracker={tracker} />;
  const own = state.brands.find((brand) => brand.own);
  const failed =
    run?.status === "failed"
      ? "the last run failed"
      : run?.status === "partial"
        ? `${run.failed} ${run.failed === 1 ? "answer" : "answers"} failed in the last run`
        : null;
  return (
    <span className="pl-sub">
      {own ? aiBrandLabel(own) : "Your brand"} is named in{" "}
      <b>{Math.round(mentions)}%</b> of AI answers over the last{" "}
      {DEFAULT_AI_TREND_DAYS} days
      {tracker?.enabled && tracker.nextCheckAt ? (
        <>
          {" · "}
          <NextTime at={new Date(tracker.nextCheckAt)} prefix="next run" />
        </>
      ) : null}
      {failed ? (
        <>
          {" · "}
          <span className="pl-warn">{failed}</span>
        </>
      ) : null}
    </span>
  );
}
