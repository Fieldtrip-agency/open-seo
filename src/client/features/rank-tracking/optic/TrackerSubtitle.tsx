import { NextTime } from "@/client/components/pine/NextTime";
import { parseDbTimestamp } from "@/client/lib/db-timestamp";
import type {
  RankTrackingConfig,
  RankTrackingRow,
} from "@/types/schemas/rank-tracking";
import { plural, summarize, type Device } from "./positions";

/**
 * The tracker in one factual sentence, under its name: "6 of 18 keywords rank
 * in the top 40 · next check in 2 days". Nothing until there are keywords.
 */
export function TrackerSubtitle({
  config,
  rows,
  device,
}: {
  config: RankTrackingConfig;
  rows: RankTrackingRow[];
  device: Device;
}) {
  if (rows.length === 0) return null;
  const summary = summarize(rows, device);
  const next =
    config.scheduleInterval !== "manual" && config.nextCheckAt ? (
      <NextTime
        at={parseDbTimestamp(config.nextCheckAt)}
        prefix={summary.checked ? "next check" : "first check"}
      />
    ) : null;
  return (
    <span className="pl-sub">
      {summary.checked ? (
        <>
          <b>
            {summary.ranking} of {summary.checked}
          </b>{" "}
          {summary.checked === 1 ? "keyword ranks" : "keywords rank"} in the top{" "}
          {config.serpDepth}
        </>
      ) : (
        <>{plural(summary.total, "keyword")}, not checked yet</>
      )}
      {next ? <> · {next}</> : null}
    </span>
  );
}
