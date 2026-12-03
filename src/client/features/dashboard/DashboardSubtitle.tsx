import { AuditStatus } from "@/shared/audit-status";
import type {
  DashboardActivation,
  DashboardAuditSummary,
} from "@/server/features/dashboard/services/DashboardService";
import { formatDay } from "./parts";

/**
 * The project in one factual sentence, from what the dashboard already
 * loaded: "Search Console is connected · the last site audit crawled 50 pages
 * on Dec 2".
 */
export function DashboardSubtitle({
  activation,
  audit,
}: {
  activation: DashboardActivation;
  audit: DashboardAuditSummary | null;
}) {
  return (
    <span className="pl-sub">
      {activation.gsc.connected
        ? "Search Console is connected"
        : "Search Console isn't connected yet"}
      {audit?.status === AuditStatus.Running ? (
        <>
          {" · "}a site audit is running,{" "}
          <b>
            {audit.pagesCrawled} of {audit.pagesTotal} pages
          </b>{" "}
          so far
        </>
      ) : audit?.status === AuditStatus.Completed ? (
        <>
          {" · "}the last site audit crawled{" "}
          <b>
            {audit.pagesCrawled} {audit.pagesCrawled === 1 ? "page" : "pages"}
          </b>{" "}
          on {formatDay(audit.startedAt)}
        </>
      ) : activation.domain ? null : (
        <>{" · "}add your website to audit it and track who links to it</>
      )}
    </span>
  );
}
