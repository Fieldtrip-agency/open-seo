import { NextTime } from "@/client/components/pine/NextTime";
import type { AiRun, AiTrackerState } from "@/shared/ai-visibility";
import { isRunPending } from "./shared";
import { DESCRIPTION, StatusLine } from "./TrackingParts";

const dayFormat = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
});

/**
 * Prompt Tracking in one factual sentence about timing: "Last checked Dec 3 ·
 * next run Fri, Dec 11". It deliberately carries no rate: the overview below
 * already shows the metrics for the chosen period, and a second percentage
 * computed another way would read as a contradiction. Before setup it is the
 * page description; while a run collects it is the schedule status line.
 */
export function TrackingSubtitle({
  state,
  run,
}: {
  state: AiTrackerState;
  run: AiRun | null;
}) {
  const tracker = state.tracker;
  if (!state.configured) return DESCRIPTION;
  if (!run || isRunPending(run))
    return <StatusLine run={run} tracker={tracker} />;
  const checkedAt = new Date(run.completedAt ?? run.createdAt);
  const day = dayFormat.format(checkedAt);
  // A run that collected nothing must not read as a fresh check: the
  // results below are from an earlier run.
  const runFailed = run.status === "failed";
  const failed =
    run.status === "partial" && run.failed > 0
      ? `${run.failed} ${run.failed === 1 ? "answer" : "answers"} failed`
      : null;
  return (
    <span className="pl-sub">
      {runFailed ? (
        <span>
          <span className="o-dot" data-tone="amber" aria-hidden />
          Last run failed <b>{day}</b>
        </span>
      ) : (
        <>
          Last checked <b>{day}</b>
        </>
      )}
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
