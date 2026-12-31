import { describe, expect, it } from 'vitest';
import { formatDisplayDate, formatOrdinalMonthDay } from '../src/dateFormat';

describe('formatDisplayDate', () => {
  it('formats ISO dates in all supported layouts', () => {
    expect(formatDisplayDate('2026-12-31', 'DD/MM/YYYY')).toBe('31/12/2026');
    expect(formatDisplayDate('2026-12-31', 'MM/DD/YYYY')).toBe('12/31/2026');
    expect(formatDisplayDate('2026-12-31', 'YYYY-MM-DD')).toBe('2026-12-31');
    expect(formatDisplayDate('2026-12-31', 'D MMM YYYY')).toBe('31 Dec 2026');
    expect(formatDisplayDate('2026-12-31', 'MMM D, YYYY')).toBe('Dec 31, 2026');
  });

  it('defaults to NZ DD/MM/YYYY and handles leading zeros cleanly', () => {
    expect(formatDisplayDate('2027-02-09')).toBe('09/02/2027');
    expect(formatDisplayDate('2027-02-09', 'D MMM YYYY')).toBe('9 Feb 2027');
    expect(formatDisplayDate('2027-02-09', 'MMM D, YYYY')).toBe('Feb 9, 2027');
  });

  it('strips time components from ISO datetimes without timezone drift', () => {
    expect(formatDisplayDate('2026-12-31T23:59:00Z', 'DD/MM/YYYY')).toBe('31/12/2026');
    expect(formatDisplayDate('2026-12-31T00:00:00Z', 'MM/DD/YYYY')).toBe('12/31/2026');
  });

  it('returns empty string or original text for empty/invalid inputs', () => {
    expect(formatDisplayDate('')).toBe('');
    expect(formatDisplayDate(null)).toBe('');
    expect(formatDisplayDate(undefined)).toBe('');
    expect(formatDisplayDate('TBA')).toBe('TBA');
    expect(formatDisplayDate('2026-13-40')).toBe('2026-13-40');
  });
});

describe('formatOrdinalMonthDay', () => {
  it('formats ISO dates as ordinal day and full month name', () => {
    expect(formatOrdinalMonthDay('2026-12-23')).toBe('23rd December');
    expect(formatOrdinalMonthDay('2027-01-01')).toBe('1st January');
    expect(formatOrdinalMonthDay('2027-02-02')).toBe('2nd February');
    expect(formatOrdinalMonthDay('2027-03-03')).toBe('3rd March');
    expect(formatOrdinalMonthDay('2026-12-11')).toBe('11th December');
    expect(formatOrdinalMonthDay('2026-12-12')).toBe('12th December');
    expect(formatOrdinalMonthDay('2026-12-13')).toBe('13th December');
    expect(formatOrdinalMonthDay('2026-12-31')).toBe('31st December');
  });

  it('handles ISO datetimes and empty/invalid inputs', () => {
    expect(formatOrdinalMonthDay('2026-12-23T00:00:00Z')).toBe('23rd December');
    expect(formatOrdinalMonthDay('')).toBe('');
    expect(formatOrdinalMonthDay(null)).toBe('');
    expect(formatOrdinalMonthDay(undefined)).toBe('');
    expect(formatOrdinalMonthDay('TBA')).toBe('TBA');
    expect(formatOrdinalMonthDay('2026-13-40')).toBe('2026-13-40');
  });
});
