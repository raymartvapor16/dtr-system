/**
 * Robust time & date parsing helpers for DTR documents.
 * Handles 12-hour ("8:00 AM", "5:35 PM", "6:40"), 24-hour ("17:35", "08:05"),
 * and common OCR character confusions (e.g. "8.00", "12;03", "6:4O").
 * Never silently fabricates a time when the input is unreadable.
 */

export interface ParsedTimeResult {
  valid: boolean;
  /** Standardized 24-hour "HH:MM" string, or "" if invalid/empty */
  normalized24h: string;
  /** Display "h:MM AM/PM" string, or "" if invalid/empty */
  display12h: string;
  /** Total minutes from midnight (0..1439), or null if invalid */
  minutesFromMidnight: number | null;
  /** True if AM/PM had to be inferred from column context (e.g. CSC Form 48 has no AM/PM suffix) */
  meridiemInferred: boolean;
  /** Warning reason if suspicious */
  warning?: string;
}

export type TimeColumnContext = 'am_in' | 'am_out' | 'pm_in' | 'pm_out' | 'generic';

const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export function getMonthName(month: number): string {
  const names = [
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
  return names[Math.max(0, Math.min(11, month - 1))] ?? 'January';
}

export function cleanOcrTimeString(raw: string): string {
  return raw
    .trim()
    .replace(/[Oo]/g, (m, offset, str) => {
      // Only fix O->0 when adjacent to digits or colon
      const prev = str[offset - 1] ?? '';
      const next = str[offset + 1] ?? '';
      return /[\d:;.]/.test(prev) || /[\d:;.]/.test(next) ? '0' : m;
    })
    .replace(/[|lI]/g, (m, offset, str) => {
      const prev = str[offset - 1] ?? '';
      const next = str[offset + 1] ?? '';
      return /[\d:;.]/.test(prev) || /[\d:;.]/.test(next) ? '1' : m;
    })
    .replace(/[;,.]/g, ':')
    .replace(/\s+/g, ' ');
}

export function parseDtrTime(
  rawInput: string,
  context: TimeColumnContext = 'generic'
): ParsedTimeResult {
  const trimmed = (rawInput ?? '').trim();
  if (!trimmed || /^[-_—–./]+$/.test(trimmed)) {
    return {
      valid: false,
      normalized24h: '',
      display12h: '',
      minutesFromMidnight: null,
      meridiemInferred: false,
    };
  }

  const cleaned = cleanOcrTimeString(trimmed);
  // Match "HH:MM" or "H:MM" with optional ":SS" and optional "AM"/"PM"
  const match = cleaned.match(/^(\d{1,2})\s*:\s*(\d{2})(?::\d{2})?\s*(AM|PM|A\.?M\.?|P\.?M\.?)?$/i);
  if (!match) {
    return {
      valid: false,
      normalized24h: '',
      display12h: '',
      minutesFromMidnight: null,
      meridiemInferred: false,
      warning: `Unrecognized time format "${trimmed}"`,
    };
  }

  let hours = parseInt(match[1], 10);
  const minutes = parseInt(match[2], 10);
  const meridiemRaw = match[3]?.replace(/\./g, '').toUpperCase();

  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes < 0 || minutes > 59 || hours < 0 || hours > 23) {
    return {
      valid: false,
      normalized24h: '',
      display12h: '',
      minutesFromMidnight: null,
      meridiemInferred: false,
      warning: `Out-of-range time "${trimmed}"`,
    };
  }

  let meridiemInferred = false;

  if (meridiemRaw === 'AM' || meridiemRaw === 'PM') {
    if (hours > 12) {
      return {
        valid: false,
        normalized24h: '',
        display12h: '',
        minutesFromMidnight: null,
        meridiemInferred: false,
        warning: `Invalid 12-hour time "${trimmed}"`,
      };
    }
    if (meridiemRaw === 'AM') {
      if (hours === 12) hours = 0;
    } else {
      if (hours < 12) hours += 12;
    }
  } else {
    // No AM/PM suffix: infer carefully from column context (very common on CSC Form 48 like "6:40 | 12:03 | 12:58 | 5:35")
    if (hours >= 1 && hours <= 11) {
      if (context === 'pm_in' || context === 'pm_out') {
        hours += 12;
        meridiemInferred = true;
      } else if (context === 'am_out' && hours >= 1 && hours <= 3) {
        // Rare: AM departure at 1:00 PM written in AM Out column
        hours += 12;
        meridiemInferred = true;
      }
    }
  }

  const normalized24h = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  const display12h = format24hTo12h(normalized24h);

  return {
    valid: true,
    normalized24h,
    display12h,
    minutesFromMidnight: hours * 60 + minutes,
    meridiemInferred,
  };
}

export function format24hTo12h(hhmm: string): string {
  const m = hhmm.match(/^(\d{2}):(\d{2})$/);
  if (!m) return hhmm;
  const h = parseInt(m[1], 10);
  const min = m[2];
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${min} ${suffix}`;
}

export function parseMonthYearFromText(text: string): { month: number; year: number } | null {
  const lower = text.toLowerCase();
  const regex =
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|sept|oct|nov|dec)[.,\s-]+(\d{4})\b/i;
  const match = lower.match(regex);
  if (match) {
    const month = MONTH_NAMES[match[1].toLowerCase()];
    const year = parseInt(match[2], 10);
    if (month && year >= 1990 && year <= 2100) {
      return { month, year };
    }
  }
  const isoMatch = text.match(/\b(20\d{2})[-/](0?[1-9]|1[0-2])\b/);
  if (isoMatch) {
    return { month: parseInt(isoMatch[2], 10), year: parseInt(isoMatch[1], 10) };
  }
  return null;
}

export function parseWorkDate(
  rawLabel: string,
  fallbackMonth: number,
  fallbackYear: number
): { isoDate: string; dayOfWeek: string; valid: boolean } {
  const trimmed = rawLabel.trim();
  if (!trimmed) return { isoDate: '', dayOfWeek: '', valid: false };

  // 1. YYYY-MM-DD or YYYY/MM/DD
  let m = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    return buildIsoDate(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10));
  }

  // 2. MM/DD/YYYY or MM-DD-YYYY
  m = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (m) {
    let year = parseInt(m[3], 10);
    if (year < 100) year += 2000;
    const first = parseInt(m[1], 10);
    const second = parseInt(m[2], 10);
    // If first > 12, treat as DD/MM/YYYY
    if (first > 12 && second <= 12) {
      return buildIsoDate(year, second, first);
    }
    return buildIsoDate(year, first, second);
  }

  // 3. "Dec 1", "Jan 15, 2021", "15-Jan-2021"
  m = trimmed.match(
    /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[.\s-]+(\d{1,2})(?:[,\s]+(\d{4}))?$/i
  );
  if (m) {
    const month = MONTH_NAMES[m[1].toLowerCase().slice(0, 3)] ?? fallbackMonth;
    const day = parseInt(m[2], 10);
    const year = m[3] ? parseInt(m[3], 10) : fallbackYear;
    return buildIsoDate(year, month, day);
  }

  // 4. Plain day number "1".."31" (standard on CSC Form 48 & bundy cards)
  m = trimmed.match(/^(\d{1,2})$/);
  if (m) {
    const day = parseInt(m[1], 10);
    if (day >= 1 && day <= 31) {
      return buildIsoDate(fallbackYear, fallbackMonth, day);
    }
  }

  return { isoDate: '', dayOfWeek: '', valid: false };
}

function buildIsoDate(
  year: number,
  month: number,
  day: number
): { isoDate: string; dayOfWeek: string; valid: boolean } {
  const dt = new Date(Date.UTC(year, month - 1, day));
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getUTCFullYear() !== year ||
    dt.getUTCMonth() !== month - 1 ||
    dt.getUTCDate() !== day
  ) {
    return { isoDate: '', dayOfWeek: '', valid: false };
  }
  const isoDate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  const days = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  return { isoDate, dayOfWeek: days[dt.getUTCDay()], valid: true };
}

export function calculateWorkedHours(
  amIn: string,
  amOut: string,
  pmIn: string,
  pmOut: string
): { totalHours: number; regularHours: number; computedOvertime: number } {
  const pAmIn = parseDtrTime(amIn, 'am_in');
  const pAmOut = parseDtrTime(amOut, 'am_out');
  const pPmIn = parseDtrTime(pmIn, 'pm_in');
  const pPmOut = parseDtrTime(pmOut, 'pm_out');

  let totalMinutes = 0;

  if (pAmIn.valid && pAmOut.valid && pAmIn.minutesFromMidnight !== null && pAmOut.minutesFromMidnight !== null) {
    const diff = pAmOut.minutesFromMidnight - pAmIn.minutesFromMidnight;
    if (diff > 0) totalMinutes += diff;
  }

  if (pPmIn.valid && pPmOut.valid && pPmIn.minutesFromMidnight !== null && pPmOut.minutesFromMidnight !== null) {
    const diff = pPmOut.minutesFromMidnight - pPmIn.minutesFromMidnight;
    if (diff > 0) totalMinutes += diff;
  }

  // Handle single-shift DTRs (only AM In + PM Out populated, e.g. 8:00 AM to 5:00 PM)
  if (
    totalMinutes === 0 &&
    pAmIn.valid &&
    !pAmOut.valid &&
    !pPmIn.valid &&
    pPmOut.valid &&
    pAmIn.minutesFromMidnight !== null &&
    pPmOut.minutesFromMidnight !== null
  ) {
    let diff = pPmOut.minutesFromMidnight - pAmIn.minutesFromMidnight;
    // Deduct 1 hour unpaid lunch if shift > 5 hours
    if (diff > 300) diff -= 60;
    if (diff > 0) totalMinutes += diff;
  }

  const totalHours = Math.round((totalMinutes / 60) * 100) / 100;
  const regularHours = Math.min(8, totalHours);
  const computedOvertime = Math.max(0, Math.round((totalHours - 8) * 100) / 100);
  return { totalHours, regularHours, computedOvertime };
}
