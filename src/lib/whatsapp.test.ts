import { describe, expect, it } from 'vitest';

import { formatDateSeparator, getLocalDayKey } from './whatsapp';

const options = {
  locale: 'en-US',
  timeZone: 'UTC',
  now: new Date('2026-01-07T12:00:00Z'),
};

describe('date separators', () => {
  it('uses relative labels for today and yesterday', () => {
    expect(formatDateSeparator('2026-01-07T01:00:00Z', options)).toBe('today');
    expect(formatDateSeparator('2026-01-06T23:00:00Z', options)).toBe('yesterday');
  });

  it('uses a weekday for recent days in the current week', () => {
    expect(formatDateSeparator('2026-01-05T10:00:00Z', options)).toBe('Monday, Jan 5');
  });

  it('uses a month and day in the current year, and includes the year for older messages', () => {
    expect(formatDateSeparator('2026-01-01T10:00:00Z', options)).toBe('January 1');
    expect(formatDateSeparator('2025-12-31T10:00:00Z', options)).toBe('December 31, 2025');
  });

  it('compares local calendar days across a timezone boundary', () => {
    const timezone = { locale: 'en-US', timeZone: 'America/Los_Angeles', now: new Date('2026-01-02T08:00:00Z') };
    expect(getLocalDayKey('2026-01-02T00:30:00Z', timezone)).toBe('2026-01-01');
    expect(formatDateSeparator('2026-01-02T00:30:00Z', timezone)).toBe('yesterday');
  });

  it('keeps day keys numeric for non-Latin display locales', () => {
    const persian = { locale: 'fa-IR', timeZone: 'Asia/Tehran' };
    expect(getLocalDayKey('2026-01-07T12:00:00Z', persian)).toBe('2026-01-07');
  });

  it('returns an empty label for invalid timestamps', () => {
    expect(getLocalDayKey('not-a-date', options)).toBe('');
    expect(formatDateSeparator('not-a-date', options)).toBe('');
  });
});
