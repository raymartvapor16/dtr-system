import type {
  AttendanceEntry,
  DtrBatch,
  DtrPage,
  PayrollValidationReport,
  ValidationIssue,
} from '../types/dtr';
import { calculateWorkedHours, parseDtrTime } from './timeParser';

function formatReadableDate(isoDate: string, fallbackLabel: string): string {
  if (!isoDate) return fallbackLabel || 'Unknown Date';
  const m = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const months = [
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
  const monthName = months[parseInt(m[2], 10) - 1] ?? m[2];
  return `${monthName} ${parseInt(m[3], 10)}`;
}

/**
 * Checks newly scanned pages against existing batch pages to flag exact duplicate pages
 * (identical SHA-256 hash) without discarding the original document record.
 */
export function detectDuplicatePages(pages: DtrPage[]): DtrPage[] {
  const seenByHash = new Map<string, string>();
  return pages.map((page) => {
    const firstId = seenByHash.get(page.fileHash);
    if (firstId && firstId !== page.id) {
      return {
        ...page,
        isDuplicatePage: true,
        duplicateOfPageId: firstId,
      };
    }
    seenByHash.set(page.fileHash, page.id);
    return {
      ...page,
      isDuplicatePage: false,
      duplicateOfPageId: undefined,
    };
  });
}

/**
 * Runs comprehensive attendance validation across all entries in a batch (potentially spanning multiple pages).
 * Returns updated entries with populated `validationIssues`, `isDuplicateDate`, `totalHours`, and batch-level issues.
 */
export function validateAttendanceBatch(params: {
  batch: DtrBatch;
  pages: DtrPage[];
  entries: AttendanceEntry[];
  allBatches?: DtrBatch[];
}): { validatedEntries: AttendanceEntry[]; batchLevelIssues: ValidationIssue[] } {
  const { batch, pages, entries, allBatches = [] } = params;
  const batchLevelIssues: ValidationIssue[] = [];

  // 1. Check duplicate employee records for the same payroll period across batches
  if (batch.employeeName.trim()) {
    const dupBatch = allBatches.find(
      (b) =>
        b.id !== batch.id &&
        b.employeeName.trim().toLowerCase() === batch.employeeName.trim().toLowerCase() &&
        b.periodMonth === batch.periodMonth &&
        b.periodYear === batch.periodYear
    );
    if (dupBatch) {
      batchLevelIssues.push({
        id: `dup-emp-${batch.id}`,
        severity: 'error',
        code: 'DUPLICATE_EMPLOYEE',
        message: `Possible duplicate employee record: "${batch.employeeName}" already has another DTR batch for ${batch.payrollPeriodLabel}.`,
      });
    }
  }

  // 2. Check duplicate pages
  const duplicatePageIds = new Set<string>();
  for (const p of pages) {
    if (p.isDuplicatePage) {
      duplicatePageIds.add(p.id);
      batchLevelIssues.push({
        id: `dup-page-${p.id}`,
        severity: 'warning',
        code: 'DUPLICATE_PAGE',
        message: `Page ${p.pageNumber} (${p.originalFilename}) is an exact duplicate of an earlier page and has been excluded from double-counting.`,
      });
    }
  }

  // 3. Track dates across pages to catch duplicate dates & overlapping pages
  const seenDates = new Map<string, { entryId: string; pageId: string }>();
  const overlappingPagePairs = new Set<string>();

  const validatedEntries = entries.map((entry, idx) => {
    const issues: ValidationIssue[] = [];
    const dateLabel = formatReadableDate(entry.workDate, entry.rawDateLabel);
    const fromDuplicatePage = duplicatePageIds.has(entry.pageId);

    // Duplicate date check
    let isDuplicateDate = false;
    let isExcluded = entry.isExcluded;

    if (fromDuplicatePage) {
      isDuplicateDate = true;
      isExcluded = true;
    } else if (entry.workDate) {
      const prev = seenDates.get(entry.workDate);
      if (prev) {
        isDuplicateDate = true;
        // Automatically prevent counting the same attendance date twice
        if (!entry.isManuallyEdited) {
          isExcluded = true;
        }
        const isDifferentPage = prev.pageId !== entry.pageId;
        issues.push({
          id: `dup-date-${entry.id}`,
          severity: 'error',
          code: isDifferentPage ? 'OVERLAPPING_PAGES' : 'DUPLICATE_DATE',
          dateLabel,
          field: 'workDate',
          message: isDifferentPage
            ? `${dateLabel}: Overlapping attendance date found across multiple DTR pages. Duplicate excluded to prevent double-counting.`
            : `${dateLabel}: Possible duplicate attendance entry.`,
        });
        if (isDifferentPage) {
          overlappingPagePairs.add(`${prev.pageId}|${entry.pageId}`);
        }
      } else {
        seenDates.set(entry.workDate, { entryId: entry.id, pageId: entry.pageId });
      }
    }

    // Skip deep time checks for excluded duplicates or blank weekends
    const hasAnyPunch = Boolean(
      entry.amIn.trim() || entry.amOut.trim() || entry.pmIn.trim() || entry.pmOut.trim()
    );

    if (!isExcluded && (hasAnyPunch || !entry.isWeekendOrHoliday)) {
      const pAmIn = parseDtrTime(entry.amIn, 'am_in');
      const pAmOut = parseDtrTime(entry.amOut, 'am_out');
      const pPmIn = parseDtrTime(entry.pmIn, 'pm_in');
      const pPmOut = parseDtrTime(entry.pmOut, 'pm_out');

      // Invalid time format checks
      if (entry.amIn.trim() && !pAmIn.valid) {
        issues.push({
          id: `inv-amin-${entry.id}`,
          severity: 'error',
          code: 'INVALID_TIME_FORMAT',
          dateLabel,
          field: 'amIn',
          message: `${dateLabel}: Invalid morning Time In format ("${entry.amIn}").`,
        });
      }
      if (entry.amOut.trim() && !pAmOut.valid) {
        issues.push({
          id: `inv-amout-${entry.id}`,
          severity: 'error',
          code: 'INVALID_TIME_FORMAT',
          dateLabel,
          field: 'amOut',
          message: `${dateLabel}: Invalid morning Time Out format ("${entry.amOut}").`,
        });
      }
      if (entry.pmIn.trim() && !pPmIn.valid) {
        issues.push({
          id: `inv-pmin-${entry.id}`,
          severity: 'error',
          code: 'INVALID_TIME_FORMAT',
          dateLabel,
          field: 'pmIn',
          message: `${dateLabel}: Invalid afternoon Time In format ("${entry.pmIn}").`,
        });
      }
      if (entry.pmOut.trim() && !pPmOut.valid) {
        issues.push({
          id: `inv-pmout-${entry.id}`,
          severity: 'error',
          code: 'INVALID_TIME_FORMAT',
          dateLabel,
          field: 'pmOut',
          message: `${dateLabel}: Invalid afternoon Time Out format ("${entry.pmOut}").`,
        });
      }

      // Missing punch checks (only flag when the day has at least one punch — blank days might be absences/leaves)
      if (hasAnyPunch) {
        const isSingleShiftFormat =
          Boolean(entry.amIn.trim()) &&
          !entry.amOut.trim() &&
          !entry.pmIn.trim() &&
          Boolean(entry.pmOut.trim());

        if (!isSingleShiftFormat) {
          if (!entry.amIn.trim() && entry.amOut.trim()) {
            issues.push({
              id: `miss-amin-${entry.id}`,
              severity: 'error',
              code: 'MISSING_AM_IN',
              dateLabel,
              field: 'amIn',
              message: `${dateLabel}: Missing morning time-in.`,
            });
          }
          if (entry.amIn.trim() && !entry.amOut.trim() && (entry.pmIn.trim() || !entry.pmOut.trim())) {
            issues.push({
              id: `miss-amout-${entry.id}`,
              severity: 'error',
              code: 'MISSING_AM_OUT',
              dateLabel,
              field: 'amOut',
              message: `${dateLabel}: Missing morning time-out.`,
            });
          }
          if (!entry.pmIn.trim() && entry.pmOut.trim()) {
            issues.push({
              id: `miss-pmin-${entry.id}`,
              severity: 'error',
              code: 'MISSING_PM_IN',
              dateLabel,
              field: 'pmIn',
              message: `${dateLabel}: Missing afternoon time-in.`,
            });
          }
          if (entry.pmIn.trim() && !entry.pmOut.trim()) {
            issues.push({
              id: `miss-pmout-${entry.id}`,
              severity: 'error',
              code: 'MISSING_PM_OUT',
              dateLabel,
              field: 'pmOut',
              message: `${dateLabel}: Missing afternoon time-out.`,
            });
          }
        }
      }

      // Out earlier than In checks
      if (
        pAmIn.valid &&
        pAmOut.valid &&
        pAmIn.minutesFromMidnight !== null &&
        pAmOut.minutesFromMidnight !== null &&
        pAmOut.minutesFromMidnight <= pAmIn.minutesFromMidnight
      ) {
        issues.push({
          id: `order-am-${entry.id}`,
          severity: 'error',
          code: 'OUT_BEFORE_IN',
          dateLabel,
          field: 'amOut',
          message: `${dateLabel}: Morning Time Out (${entry.amOut}) is earlier than Time In (${entry.amIn}). Please verify this record.`,
        });
      }

      if (
        pPmIn.valid &&
        pPmOut.valid &&
        pPmIn.minutesFromMidnight !== null &&
        pPmOut.minutesFromMidnight !== null &&
        pPmOut.minutesFromMidnight <= pPmIn.minutesFromMidnight
      ) {
        issues.push({
          id: `order-pm-${entry.id}`,
          severity: 'error',
          code: 'OUT_BEFORE_IN',
          dateLabel,
          field: 'pmOut',
          message: `${dateLabel}: Time Out (${entry.pmOut}) is earlier than Time In (${entry.pmIn}). Please verify this record.`,
        });
      }

      if (
        pAmIn.valid &&
        !pAmOut.valid &&
        !pPmIn.valid &&
        pPmOut.valid &&
        pAmIn.minutesFromMidnight !== null &&
        pPmOut.minutesFromMidnight !== null &&
        pPmOut.minutesFromMidnight <= pAmIn.minutesFromMidnight
      ) {
        issues.push({
          id: `order-single-${entry.id}`,
          severity: 'error',
          code: 'OUT_BEFORE_IN',
          dateLabel,
          field: 'pmOut',
          message: `${dateLabel}: Time Out (${entry.pmOut}) is earlier than Time In (${entry.amIn}). Please verify this record.`,
        });
      }

      // Possible AM/PM recognition errors
      if (pAmIn.valid && pAmIn.minutesFromMidnight !== null && pAmIn.minutesFromMidnight >= 13 * 60) {
        issues.push({
          id: `ampm-amin-${entry.id}`,
          severity: 'warning',
          code: 'POSSIBLE_AM_PM_ERROR',
          dateLabel,
          field: 'amIn',
          message: `${dateLabel}: Morning Time In (${entry.amIn}) appears to be in the afternoon. Check AM/PM recognition.`,
        });
      }
      if (
        pPmOut.valid &&
        pPmOut.minutesFromMidnight !== null &&
        pPmOut.minutesFromMidnight < 12 * 60
      ) {
        issues.push({
          id: `ampm-pmout-${entry.id}`,
          severity: 'warning',
          code: 'POSSIBLE_AM_PM_ERROR',
          dateLabel,
          field: 'pmOut',
          message: `${dateLabel}: Afternoon Time Out (${entry.pmOut}) appears to be in the morning. Check AM/PM recognition.`,
        });
      }

      // Unusual working hour duration
      const calc = calculateWorkedHours(entry.amIn, entry.amOut, entry.pmIn, entry.pmOut);
      if (hasAnyPunch && calc.totalHours > 16) {
        issues.push({
          id: `dur-high-${entry.id}`,
          severity: 'warning',
          code: 'UNUSUAL_DURATION',
          dateLabel,
          message: `${dateLabel}: Unusual working duration (${calc.totalHours.toFixed(2)} hrs). Please verify.`,
        });
      } else if (hasAnyPunch && calc.totalHours > 0 && calc.totalHours < 1) {
        issues.push({
          id: `dur-low-${entry.id}`,
          severity: 'warning',
          code: 'UNUSUAL_DURATION',
          dateLabel,
          message: `${dateLabel}: Very short shift detected (${calc.totalHours.toFixed(2)} hrs). Please verify.`,
        });
      }

      // Low OCR confidence (if not yet manually edited)
      if (!entry.isManuallyEdited && entry.confidenceLevel === 'low' && hasAnyPunch) {
        issues.push({
          id: `low-conf-${entry.id}`,
          severity: 'warning',
          code: 'LOW_CONFIDENCE',
          dateLabel,
          message: `${dateLabel}: Low OCR confidence (${entry.confidenceScore}%). Manual verification required.`,
        });
      }

      // Date sequence check (out-of-order date compared to previous valid entry on same page)
      if (idx > 0 && entry.workDate) {
        const prevEntry = entries[idx - 1];
        if (
          prevEntry.pageId === entry.pageId &&
          prevEntry.workDate &&
          entry.workDate < prevEntry.workDate
        ) {
          issues.push({
            id: `seq-${entry.id}`,
            severity: 'warning',
            code: 'DATE_SEQUENCE_GAP',
            dateLabel,
            field: 'workDate',
            message: `${dateLabel}: Date appears out of sequence after ${formatReadableDate(prevEntry.workDate, prevEntry.rawDateLabel)}.`,
          });
        }
      }
    }

    const recalc = calculateWorkedHours(entry.amIn, entry.amOut, entry.pmIn, entry.pmOut);
    return {
      ...entry,
      totalHours: isExcluded ? 0 : recalc.totalHours,
      overtimeHours: entry.isManuallyEdited ? entry.overtimeHours : isExcluded ? 0 : recalc.computedOvertime,
      undertimeMinutes: isExcluded ? 0 : recalc.undertimeMinutes,
      isDuplicateDate,
      isExcluded,
      validationIssues: issues,
    };
  });

  if (overlappingPagePairs.size > 0) {
    batchLevelIssues.push({
      id: `overlap-summary-${batch.id}`,
      severity: 'warning',
      code: 'OVERLAPPING_PAGES',
      message: `Detected overlapping attendance dates across ${overlappingPagePairs.size} page pair(s). Duplicate dates were automatically excluded from payroll totals.`,
    });
  }

  return { validatedEntries, batchLevelIssues };
}

/**
 * Generates the Payroll Validation Report required before finalizing payroll.
 */
export function buildPayrollValidationReport(params: {
  batch: DtrBatch;
  pages: DtrPage[];
  entries: AttendanceEntry[];
  batchLevelIssues: ValidationIssue[];
  hourlyRate: number;
  overtimeMultiplier: number;
}): PayrollValidationReport {
  const { batch, pages, entries, batchLevelIssues, hourlyRate, overtimeMultiplier } = params;

  const allIssues: ValidationIssue[] = [...batchLevelIssues];
  let totalValidRecords = 0;
  let totalQuestionableRecords = 0;
  let totalDuplicateRecords = 0;
  let totalMissingEntries = 0;
  let totalRegularHours = 0;
  let totalOvertimeHours = 0;
  let totalUndertimeMinutes = 0;

  const distinctDates = new Set<string>();

  for (const e of entries) {
    if (e.workDate) distinctDates.add(e.workDate);
    if (e.isDuplicateDate) {
      totalDuplicateRecords++;
      continue;
    }
    if (e.isExcluded) continue;

    allIssues.push(...e.validationIssues);

    const hasMissing = e.validationIssues.some(
      (i) =>
        i.code === 'MISSING_AM_IN' ||
        i.code === 'MISSING_AM_OUT' ||
        i.code === 'MISSING_PM_IN' ||
        i.code === 'MISSING_PM_OUT'
    );
    if (hasMissing) totalMissingEntries++;

    const hasAnyPunch = Boolean(e.amIn || e.amOut || e.pmIn || e.pmOut);
    if (!hasAnyPunch) continue;

    const hasErrorsOrWarnings =
      e.validationIssues.length > 0 || (!e.isManuallyEdited && e.confidenceLevel === 'low');

    if (hasErrorsOrWarnings) {
      totalQuestionableRecords++;
    } else {
      totalValidRecords++;
    }

    const recalc = calculateWorkedHours(e.amIn, e.amOut, e.pmIn, e.pmOut);
    totalRegularHours += recalc.regularHours;
    totalOvertimeHours += e.overtimeHours;
    totalUndertimeMinutes += e.undertimeMinutes;
  }

  totalRegularHours = Math.round(totalRegularHours * 100) / 100;
  totalOvertimeHours = Math.round(totalOvertimeHours * 100) / 100;

  const grossRegularPay = Math.round(totalRegularHours * hourlyRate * 100) / 100;
  const grossOvertimePay = Math.round(totalOvertimeHours * hourlyRate * overtimeMultiplier * 100) / 100;
  const totalGrossPay = Math.round((grossRegularPay + grossOvertimePay) * 100) / 100;

  const hasUnresolvedErrors = allIssues.some((i) => i.severity === 'error' || i.severity === 'warning');

  return {
    batchId: batch.id,
    employeeName: batch.employeeName || 'Unnamed Employee',
    employeeCode: batch.employeeCode || '—',
    payrollPeriod: batch.payrollPeriodLabel,
    totalPagesScanned: pages.length,
    duplicatePagesDetected: pages.filter((p) => p.isDuplicatePage).length,
    totalAttendanceDatesDetected: distinctDates.size,
    totalValidRecords,
    totalQuestionableRecords,
    totalDuplicateRecords,
    totalMissingEntries,
    totalRegularHours,
    totalOvertimeHours,
    totalUndertimeMinutes,
    hourlyRate,
    overtimeMultiplier,
    grossRegularPay,
    grossOvertimePay,
    totalGrossPay,
    issues: allIssues,
    hasUnresolvedErrors,
  };
}
