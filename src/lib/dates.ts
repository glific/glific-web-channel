// Day labels for the separators between messages, as WhatsApp shows them: "Today", "Yesterday",
// then the weekday and date, with the year only once it is not the current one. Native Intl in the
// viewer's own locale, so the labels and their order follow the phone's language.

const MS_PER_DAY = 86_400_000;

const startOfDay = (date: Date): Date => new Date(date.getFullYear(), date.getMonth(), date.getDate());

const parse = (iso: string): Date | null => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
};

// The local calendar day a message belongs to; two messages share a separator when these match.
export const dayKey = (iso: string): string => {
  const date = parse(iso);
  return date ? `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}` : '';
};

const capitalise = (text: string): string => text.charAt(0).toLocaleUpperCase() + text.slice(1);

export const formatDayLabel = (iso: string, now: Date = new Date(), locale?: string): string => {
  const date = parse(iso);
  if (!date) return '';

  // Rounded, because a day that crosses a daylight-saving change is 23 or 25 hours long.
  const daysAgo = Math.round((startOfDay(now).getTime() - startOfDay(date).getTime()) / MS_PER_DAY);

  // A message stamped slightly ahead of the phone's clock still belongs to today.
  if (daysAgo <= 1) {
    const relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    return capitalise(relative.format(-Math.max(daysAgo, 0), 'day'));
  }

  const sameYear = date.getFullYear() === now.getFullYear();
  const format = new Intl.DateTimeFormat(
    locale,
    sameYear
      ? { weekday: 'short', day: 'numeric', month: 'short' }
      : { day: 'numeric', month: 'short', year: 'numeric' }
  );
  return format.format(date);
};

// Milliseconds from `now` until the next local midnight, when "Today" has to become "Yesterday".
export const msUntilNextDay = (now: Date = new Date()): number => {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime();
};
