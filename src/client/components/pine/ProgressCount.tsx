import { cssVars } from "@/client/components/optic";

/** Above this many steps, dots get too small to count, so a ring shows instead. */
const MAX_DOTS = 8;

/**
 * How far along something is: one dot per step (a ring past eight steps),
 * always with "X of Y" beside it, so the marks are never the only signal.
 */
export function ProgressCount({
  done,
  total,
  label,
}: {
  done: number;
  total: number;
  /** Follows the count: "2 of 5 done". */
  label?: string;
}) {
  const of = Math.max(0, total);
  const count = Math.min(Math.max(0, done), of);
  return (
    <span className="pl-progress">
      {of <= MAX_DOTS ? (
        <span className="pl-progress-dots" aria-hidden>
          {Array.from({ length: of }, (_, index) => (
            <i key={index} data-done={index < count ? "" : undefined} />
          ))}
        </span>
      ) : (
        <svg
          className="pl-progress-ring"
          viewBox="0 0 16 16"
          aria-hidden
          style={cssVars({ "--p": String(of ? count / of : 0) })}
        >
          <circle cx="8" cy="8" r="6.5" pathLength="100" />
          <circle cx="8" cy="8" r="6.5" pathLength="100" data-done="" />
        </svg>
      )}
      <span className="pl-progress-text o-tnum">
        {count} of {of}
        {label ? ` ${label}` : null}
      </span>
    </span>
  );
}
