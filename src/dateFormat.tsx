import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { DateFormat } from './types';

export const DATE_FORMAT_OPTIONS: Array<{ value: DateFormat; label: string }> = [
  { value: 'DD/MM/YYYY', label: 'DD/MM/YYYY — NZ / UK / AU (31/12/2026)' },
  { value: 'MM/DD/YYYY', label: 'MM/DD/YYYY — US (12/31/2026)' },
  { value: 'YYYY-MM-DD', label: 'YYYY-MM-DD — ISO (2026-12-31)' },
  { value: 'D MMM YYYY', label: 'D MMM YYYY — Short NZ / UK (31 Dec 2026)' },
  { value: 'MMM D, YYYY', label: 'MMM D, YYYY — Short US (Dec 31, 2026)' },
];

const SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL_MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function ordinalSuffix(day: number): string {
  const mod100 = day % 100;
  if (mod100 >= 11 && mod100 <= 13) return 'th';
  switch (day % 10) {
    case 1:
      return 'st';
    case 2:
      return 'nd';
    case 3:
      return 'rd';
    default:
      return 'th';
  }
}

function parseOrdinalMonthDayParts(iso: string | null | undefined): { day: number; suffix: string; month: string } | null {
  if (!iso) return null;
  const trimmed = iso.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!match) return null;
  const monthIdx = Number(match[2]) - 1;
  const dayNum = Number(match[3]);
  if (monthIdx < 0 || monthIdx > 11 || dayNum < 1 || dayNum > 31) return null;
  return {
    day: dayNum,
    suffix: ordinalSuffix(dayNum),
    month: FULL_MONTHS[monthIdx],
  };
}

export function formatOrdinalMonthDay(iso: string | null | undefined): string {
  const parts = parseOrdinalMonthDayParts(iso);
  if (!parts) return iso ? iso.trim() : '';
  return `${parts.day}${parts.suffix} ${parts.month}`;
}

export function OrdinalDate({ iso }: { iso: string | null | undefined }) {
  const parts = parseOrdinalMonthDayParts(iso);
  if (!parts) return <>{iso ? iso.trim() : ''}</>;
  return (
    <>
      {parts.day}
      <sup className="text-[0.65em] font-semibold align-super ml-[0.03em]">{parts.suffix}</sup>{' '}
      {parts.month}
    </>
  );
}

export function formatDisplayDate(iso: string | null | undefined, format: DateFormat = 'DD/MM/YYYY'): string {
  if (!iso) return '';
  const trimmed = iso.trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(trimmed);
  if (!match) return trimmed;
  const [, yyyy, mm, dd] = match;
  const monthIdx = Number(mm) - 1;
  const dayNum = Number(dd);
  if (monthIdx < 0 || monthIdx > 11 || dayNum < 1 || dayNum > 31) return trimmed;

  switch (format) {
    case 'MM/DD/YYYY':
      return `${mm}/${dd}/${yyyy}`;
    case 'YYYY-MM-DD':
      return `${yyyy}-${mm}-${dd}`;
    case 'D MMM YYYY':
      return `${dayNum} ${SHORT_MONTHS[monthIdx]} ${yyyy}`;
    case 'MMM D, YYYY':
      return `${SHORT_MONTHS[monthIdx]} ${dayNum}, ${yyyy}`;
    case 'DD/MM/YYYY':
    default:
      return `${dd}/${mm}/${yyyy}`;
  }
}

export function formatDisplayDateRange(
  startIso: string | null | undefined,
  endIso: string | null | undefined,
  format: DateFormat = 'DD/MM/YYYY',
): string {
  const start = formatDisplayDate(startIso, format);
  if (!startIso || !endIso) return start;
  const startDay = startIso.trim().slice(0, 10);
  const endDay = endIso.trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(startDay) && /^\d{4}-\d{2}-\d{2}$/.test(endDay) && endDay > startDay) {
    return `${start} – ${formatDisplayDate(endDay, format)}`;
  }
  return start;
}

interface DateFormatContextValue {
  format: DateFormat;
  formatDate: (iso: string | null | undefined) => string;
  formatDateRange: (startIso: string | null | undefined, endIso?: string | null) => string;
}

const DateFormatContext = createContext<DateFormatContextValue>({
  format: 'DD/MM/YYYY',
  formatDate: (iso) => formatDisplayDate(iso, 'DD/MM/YYYY'),
  formatDateRange: (startIso, endIso) => formatDisplayDateRange(startIso, endIso, 'DD/MM/YYYY'),
});

export function DateFormatProvider({
  format = 'DD/MM/YYYY',
  children,
}: {
  format?: DateFormat;
  children: ReactNode;
}) {
  const value = useMemo<DateFormatContextValue>(
    () => ({
      format,
      formatDate: (iso) => formatDisplayDate(iso, format),
      formatDateRange: (startIso, endIso) => formatDisplayDateRange(startIso, endIso, format),
    }),
    [format],
  );
  return <DateFormatContext.Provider value={value}>{children}</DateFormatContext.Provider>;
}

export function useDateFormat(): DateFormatContextValue {
  return useContext(DateFormatContext);
}
