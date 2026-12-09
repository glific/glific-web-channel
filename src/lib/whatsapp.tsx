import type { ReactNode } from 'react';

// Minimal, XSS-safe WhatsApp-markup renderer — a self-contained replacement for the
// staff app's `WhatsAppToJsx`. Builds React nodes (never dangerouslySetInnerHTML), so
// message bodies can never inject markup. Supports the common WhatsApp styles:
//   *bold*  _italic_  ~strikethrough~  ```monospace```  and http(s) autolinking,
// plus newline -> <br/>. Nesting is intentionally shallow (one style level) to keep the
// parser small; that covers the vast majority of real messages.
const TOKEN = /(```[\s\S]+?```|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~|https?:\/\/[^\s]+)/g;

const renderLine = (line: string, keyPrefix: string): ReactNode[] => {
  const parts = line.split(TOKEN);
  return parts.map((part, i) => {
    const key = `${keyPrefix}-${i}`;
    if (!part) return null;
    if (part.startsWith('```') && part.endsWith('```')) {
      return (
        <code key={key} className="rounded bg-black/10 px-1 font-mono text-[0.85em] dark:bg-white/10">
          {part.slice(3, -3)}
        </code>
      );
    }
    if (part.startsWith('*') && part.endsWith('*')) {
      return (
        <strong key={key} className="font-semibold">
          {part.slice(1, -1)}
        </strong>
      );
    }
    if (part.startsWith('_') && part.endsWith('_')) {
      return (
        <em key={key} className="italic">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (part.startsWith('~') && part.endsWith('~')) {
      return (
        <span key={key} className="line-through">
          {part.slice(1, -1)}
        </span>
      );
    }
    if (/^https?:\/\//.test(part)) {
      return (
        <a
          key={key}
          href={part}
          target="_blank"
          rel="noopener noreferrer"
          className="underline underline-offset-2"
        >
          {part}
        </a>
      );
    }
    return <span key={key}>{part}</span>;
  });
};

// Render a WhatsApp-formatted message body as safe React nodes.
export const whatsappToJsx = (body: string): ReactNode => {
  const lines = (body ?? '').split('\n');
  return lines.map((line, i) => (
    // eslint-disable-next-line react/no-array-index-key
    <span key={`line-${i}`}>
      {renderLine(line, `l${i}`)}
      {i < lines.length - 1 ? <br /> : null}
    </span>
  ));
};

// Short local time (HH:mm) for a message timestamp — native Intl, no dayjs dependency.
const timeFormatter = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });

export const formatShortTime = (isoOrDate: string): string => {
  const d = new Date(isoOrDate);
  if (Number.isNaN(d.getTime())) return '';
  return timeFormatter.format(d);
};

type DateSeparatorOptions = {
  now?: Date;
  locale?: string;
  timeZone?: string;
};

type CalendarDate = { year: number; month: number; day: number };

const calendarDate = (date: Date, timeZone: string | undefined): CalendarDate => {
  // Keep calendar extraction parse-safe even when the display locale uses a
  // non-Latin numbering system (for example fa-IR or bn-BD).
  const parts = new Intl.DateTimeFormat('en-CA-u-ca-gregory-nu-latn', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const value = (type: 'year' | 'month' | 'day') => Number(parts.find((part) => part.type === type)?.value);
  return { year: value('year'), month: value('month'), day: value('day') };
};

const calendarDayNumber = (value: CalendarDate): number => Date.UTC(value.year, value.month - 1, value.day) / 86_400_000;

const weekStart = (value: CalendarDate): number => {
  const dayNumber = calendarDayNumber(value);
  return dayNumber - ((dayNumber + 4) % 7); // Date.UTC(1970-01-01) was a Thursday; Sunday is zero.
};

/** Local-calendar day key used to decide where a conversation date separator belongs. */
export const getLocalDayKey = (isoOrDate: string, options: Pick<DateSeparatorOptions, 'locale' | 'timeZone'> = {}): string => {
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return '';
  const value = calendarDate(date, options.timeZone);
  return `${value.year}-${String(value.month).padStart(2, '0')}-${String(value.day).padStart(2, '0')}`;
};

/** Human-readable local date label for a conversation separator. */
export const formatDateSeparator = (isoOrDate: string, options: DateSeparatorOptions = {}): string => {
  const date = new Date(isoOrDate);
  if (Number.isNaN(date.getTime())) return '';

  const { now = new Date(), locale, timeZone } = options;
  const targetCalendar = calendarDate(date, timeZone);
  const nowCalendar = calendarDate(now, timeZone);
  const difference = calendarDayNumber(nowCalendar) - calendarDayNumber(targetCalendar);

  if (difference === 0 || difference === 1) {
    return new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }).format(-difference, 'day');
  }

  const sameYear = targetCalendar.year === nowCalendar.year;
  const sameWeek = weekStart(targetCalendar) === weekStart(nowCalendar);
  if (sameYear && sameWeek) {
    return new Intl.DateTimeFormat(locale, { timeZone, weekday: 'long', month: 'short', day: 'numeric' }).format(date);
  }

  return new Intl.DateTimeFormat(locale, {
    timeZone,
    month: 'long',
    day: 'numeric',
    ...(sameYear ? {} : { year: 'numeric' }),
  }).format(date);
};
