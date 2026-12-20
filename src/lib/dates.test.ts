import { describe, expect, it } from 'vitest';

import { dayKey, formatDayLabel, msUntilNextDay } from '@/lib/dates';

// Local wall-clock times, so the assertions hold in whatever timezone the suite runs in.
const at = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  new Date(year, month - 1, day, hour, minute);

const NOW = at(2026, 12, 10, 9, 30); // Thursday, 10 Dec 2026

describe('formatDayLabel', () => {
  it('says Today for a message sent earlier today', () => {
    expect(formatDayLabel(at(2026, 12, 10, 0, 1).toISOString(), NOW, 'en-GB')).toBe('Today');
  });

  it('says Yesterday for a message sent just before midnight', () => {
    expect(formatDayLabel(at(2026, 12, 9, 23, 59).toISOString(), NOW, 'en-GB')).toBe('Yesterday');
  });

  it('shows the weekday and date for an older message this year', () => {
    expect(formatDayLabel(at(2026, 10, 28).toISOString(), NOW, 'en-GB')).toBe('Wed 28 Oct');
  });

  it('adds the year once the message is from an earlier year', () => {
    expect(formatDayLabel(at(2025, 10, 28).toISOString(), NOW, 'en-GB')).toBe('28 Oct 2025');
  });

  it('follows the locale for the words and their order', () => {
    expect(formatDayLabel(at(2026, 12, 9).toISOString(), NOW, 'hi')).toBe('कल');
    expect(formatDayLabel(at(2026, 10, 28).toISOString(), NOW, 'en-US')).toBe('Wed, Oct 28');
  });

  it('treats a message stamped ahead of the phone clock as today', () => {
    expect(formatDayLabel(at(2026, 12, 10, 9, 35).toISOString(), NOW, 'en-GB')).toBe('Today');
  });

  it('returns nothing for a timestamp it cannot read', () => {
    expect(formatDayLabel('not a date', NOW, 'en-GB')).toBe('');
  });
});

describe('dayKey', () => {
  it('groups messages by their local calendar day', () => {
    expect(dayKey(at(2026, 12, 10, 0, 1).toISOString())).toBe(dayKey(at(2026, 12, 10, 23, 59).toISOString()));
    expect(dayKey(at(2026, 12, 10, 0, 1).toISOString())).not.toBe(dayKey(at(2026, 12, 9, 23, 59).toISOString()));
  });
});

describe('msUntilNextDay', () => {
  it('counts down to the next local midnight', () => {
    expect(msUntilNextDay(at(2026, 12, 10, 23, 0))).toBe(60 * 60 * 1000);
  });
});
