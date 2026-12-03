/** Within this many calendar days a scheduled time counts as imminent. */
const SOON_DAYS = 2;

const DAY_MS = 86_400_000;

/**
 * A scheduled time: "next check in 2 days". Imminent times (today,
 * tomorrow, in 2 days) are the one place pine is used as text; later ones
 * read as a plain date ("next check Thu, Dec 10") and past ones as "next
 * check was due Dec 1", both neutral.
 */
export function NextTime({ at, prefix }: { at: Date; prefix: string }) {
  if (Number.isNaN(at.getTime())) return null;
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const day = new Date(at);
  day.setHours(0, 0, 0, 0);
  const days = Math.round((day.getTime() - today.getTime()) / DAY_MS);
  const soon = days >= 0 && days <= SOON_DAYS;
  const date = at.toLocaleDateString([], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  // A time already past is not imminent: say so plainly, without pine.
  const when =
    days < 0
      ? `was due ${at.toLocaleDateString([], { month: "short", day: "numeric" })}`
      : days === 0
        ? "today"
        : days === 1
          ? "tomorrow"
          : soon
            ? `in ${days} days`
            : date;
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
