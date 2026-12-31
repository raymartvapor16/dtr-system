/**
 * Robust time & date parsing + official DTR schedule calculation helpers.
 * Matches Philippine CSC Form 48 & standard company DTR rules:
 * - Official schedule (default): AM 08:00–12:00 (4h), PM 13:00–17:00 (4h) = 8h regular/day
 * - Early arrival before 08:00 or early lunch return before 13:00 does NOT create fake OT
 * - Late arrival after 08:00 / 13:00 or early departure before 12:00 / 17:00 counts as Undertime (minutes)
 * - PM Departure at 12:00 AM / 00:00..04:59 is handled as overnight (next-day midnight+)
 * - Overtime counts time worked beyond 17:00 (with 15-min grace threshold so 17:01/17:02 isn't fake OT)
 */

export interface ParsedTimeResult {
  valid: boolean;
  /** Standardized 24-hour "HH:MM" string, or "" if invalid/empty */
  normalized24h: string;
  /** Display "h:MM AM/PM" string, or "" if invalid/empty */
  display12h: string;
  /** Total minutes from midnight (0..1439, or 1440+ for overnight pm_out), or null if invalid */
  minutesFromMidnight: number | null;
  /** True if AM/PM had to be inferred from column context (e.g. CSC Form 48 has no AM/PM suffix) */
  meridiemInferred: boolean;
  /** Warning reason if suspicious */
  warning?: string;
}

export type TimeColumnContext = 'am_in' | 'am_out' | 'pm_in' | 'pm_out' | 'generic';

export interface WorkScheduleConfig {
  /** Minutes from midnight, default 08:00 = 480 */
  amStartMin: number;
  /** Minutes from midnight, default 12:00 = 720 */
  amEndMin: number;
  /** Minutes from midnight, default 13:00 = 780 */
  pmStartMin: number;
  /** Minutes from midnight, default 17:00 = 1020 */
  pmEndMin: number;
  /** Minimum minutes past pmEndMin before Overtime starts counting (default 15 mins) */
  overtimeGraceMinutes: number;
}

export const DEFAULT_WORK_SCHEDULE: WorkScheduleConfig = {
  amStartMin: 8 * 60, // 08:00
  amEndMin: 12 * 60, // 12:00
  pmStartMin: 13 * 60, // 13:00
  pmEndMin: 17 * 60, // 17:00
  overtimeGraceMinutes: 15,
};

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

  if (Number.isNaN(hours) || Number.isNaN(minutes) || minutes < 0 || minutes > 59 || hours < 0 || hours > 24) {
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
  let isOvernightPmOut = false;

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
      if (hours === 12) {
        hours = 0;
        if (context === 'pm_out') isOvernightPmOut = true;
      } else if (context === 'pm_out' && hours >= 1 && hours <= 4) {
        // Overnight shift ending 1:00 AM - 4:59 AM
        isOvernightPmOut = true;
      }
    } else {
      if (hours < 12) hours += 12;
    }
  } else {
    if (hours === 24 && minutes === 0) {
      hours = 0;
      isOvernightPmOut = true;
    } else if (hours === 0 && context === 'pm_out') {
      isOvernightPmOut = true;
    } else if (hours >= 1 && hours <= 11) {
      if (context === 'pm_in' || context === 'pm_out') {
        hours += 12;
        meridiemInferred = true;
      } else if (context === 'am_out' && hours >= 1 && hours <= 3) {
        hours += 12;
        meridiemInferred = true;
      }
    }
  }

  const normalized24h = `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  const display12h = format24hTo12h(normalized24h);
  const minutesFromMidnight = (isOvernightPmOut ? hours + 24 : hours) * 60 + minutes;

  return {
    valid: true,
    normalized24h,
    display12h,
    minutesFromMidnight,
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
  // Matches "January, 2021", "Oct 2026", "01-15 Oct 2026", "December 2026"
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

  let m = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (m) {
    return buildIsoDate(parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10));
  }

  m = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (m) {
    let year = parseInt(m[3], 10);
    if (year < 100) year += 2000;
    const first = parseInt(m[1], 10);
    const second = parseInt(m[2], 10);
    if (first > 12 && second <= 12) {
      return buildIsoDate(year, second, first);
    }
    return buildIsoDate(year, first, second);
  }

  m = trimmed.match(
    /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*[.\s-]+(\d{1,2})(?:[,\s]+(\d{4}))?$/i
  );
  if (m) {
    const month = MONTH_NAMES[m[1].toLowerCase().slice(0, 3)] ?? fallbackMonth;
    const day = parseInt(m[2], 10);
    const year = m[3] ? parseInt(m[3], 10) : fallbackYear;
    return buildIsoDate(year, month, day);
  }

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

export interface DtrHoursCalculation {
  regularHours: number;
  computedOvertime: number;
  undertimeMinutes: number;
  /** Total credited hours = regularHours + computedOvertime */
  totalHours: number;
}

/**
 * Calculates Regular Hours, Undertime (minutes), and Overtime (hours) according to
 * official DTR / CSC Form 48 schedule rules:
 * - Official AM: 08:00 - 12:00 (240 mins)
 * - Official PM: 13:00 - 17:00 (240 mins)
 * - Arriving before 08:00 or returning before 13:00 clamps to official start (no fake OT)
 * - Late arrival (e.g. 08:07 -> 7 mins, 08:04 -> 4 mins) and early departure add to undertimeMinutes
 * - Leaving after 17:00 by >= overtimeGraceMinutes (15 mins) counts as Overtime (including overnight 12:00 AM)
 */
export function calculateWorkedHours(
  amIn: string,
  amOut: string,
  pmIn: string,
  pmOut: string,
  schedule: WorkScheduleConfig = DEFAULT_WORK_SCHEDULE
): DtrHoursCalculation {
  const pAmIn = parseDtrTime(amIn, 'am_in');
  const pAmOut = parseDtrTime(amOut, 'am_out');
  const pPmIn = parseDtrTime(pmIn, 'pm_in');
  const pPmOut = parseDtrTime(pmOut, 'pm_out');

  let regularMinutes = 0;
  let undertimeMinutes = 0;
  let overtimeMinutes = 0;

  const hasAmPair =
    pAmIn.valid && pAmOut.valid && pAmIn.minutesFromMidnight !== null && pAmOut.minutesFromMidnight !== null;
  const hasPmPair =
    pPmIn.valid && pPmOut.valid && pPmIn.minutesFromMidnight !== null && pPmOut.minutesFromMidnight !== null;

  if (hasAmPair) {
    const inMin = pAmIn.minutesFromMidnight!;
    const outMin = pAmOut.minutesFromMidnight!;
    if (outMin > inMin) {
      const effStart = Math.max(inMin, schedule.amStartMin);
      const effEnd = Math.min(outMin, schedule.amEndMin);
      const amReg = Math.max(0, effEnd - effStart);
      regularMinutes += amReg;

      const late = Math.max(0, inMin - schedule.amStartMin);
      const earlyOut = Math.max(0, schedule.amEndMin - outMin);
      undertimeMinutes += late + earlyOut;
    }
  }

  if (hasPmPair) {
    const inMin = pPmIn.minutesFromMidnight!;
    const outMin = pPmOut.minutesFromMidnight!;
    if (outMin > inMin) {
      const effStart = Math.max(inMin, schedule.pmStartMin);
      const effEnd = Math.min(outMin, schedule.pmEndMin);
      const pmReg = Math.max(0, effEnd - effStart);
      regularMinutes += pmReg;

      const late = Math.max(0, inMin - schedule.pmStartMin);
      const earlyOut = Math.max(0, schedule.pmEndMin - outMin);
      undertimeMinutes += late + earlyOut;

      const rawOt = Math.max(0, outMin - schedule.pmEndMin);
      if (rawOt >= schedule.overtimeGraceMinutes) {
        overtimeMinutes += rawOt;
      }
    }
  }

  // Handle single-shift DTRs (only AM In + PM Out populated, e.g. 8:00 AM to 5:00 PM)
  if (
    !hasAmPair &&
    !hasPmPair &&
    pAmIn.valid &&
    !pAmOut.valid &&
    !pPmIn.valid &&
    pPmOut.valid &&
    pAmIn.minutesFromMidnight !== null &&
    pPmOut.minutesFromMidnight !== null
  ) {
    const inMin = pAmIn.minutesFromMidnight;
    const outMin = pPmOut.minutesFromMidnight;
    if (outMin > inMin) {
      const late = Math.max(0, inMin - schedule.amStartMin);
      const earlyOut = Math.max(0, schedule.pmEndMin - outMin);
      undertimeMinutes += late + earlyOut;

      const effStart = Math.max(inMin, schedule.amStartMin);
      const effEnd = Math.min(outMin, schedule.pmEndMin);
      let span = Math.max(0, effEnd - effStart);
      // Deduct standard 60-min lunch break if shift spans lunch
      if (effStart < schedule.amEndMin && effEnd > schedule.pmStartMin) {
        span = Math.max(0, span - (schedule.pmStartMin - schedule.amEndMin));
      }
      regularMinutes += span;

      const rawOt = Math.max(0, outMin - schedule.pmEndMin);
      if (rawOt >= schedule.overtimeGraceMinutes) {
        overtimeMinutes += rawOt;
      }
    }
  }

  const regularHours = Math.round((regularMinutes / 60) * 100) / 100;
  const computedOvertime = Math.round((overtimeMinutes / 60) * 100) / 100;
  const totalHours = Math.round((regularHours + computedOvertime) * 100) / 100;

  return {
    regularHours,
    computedOvertime,
    undertimeMinutes,
    totalHours,
  };
}
