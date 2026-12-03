/** Within this many calendar days a scheduled time counts as imminent. */
const SOON_DAYS = 2;

const DAY_MS = 86_400_000;

/**
 * A scheduled time that is coming up: "next check in 2 days". Imminent times
 * (today, tomorrow, in 2 days) are the one place pine is used as text;
 * later ones read as a plain date ("next check Thu, Dec 10").
 */
export function NextTime({ at, prefix }: { at: Date; prefix: string }) {
  if (Number.isNaN(at.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  const days = Math.round((day.getTime() - today.getTime()) / DAY_MS);
  // A time already past is a check that is due and about to run.
  const soon = days <= SOON_DAYS;
  const when =
    days < 0
      ? "soon"
      : days === 0
        ? "today"
        : days === 1
          ? "tomorrow"
          : soon
            ? `in ${days} days`
            : at.toLocaleDateString([], {
                weekday: "short",
                month: "short",
                day: "numeric",
              });
  return (
    <span
      className={soon ? "pl-soon" : undefined}
      title={at.toLocaleString([], {
        weekday: "long",
        month: "long",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      })}
    >
      {prefix} {when}
    </span>
  );
}
