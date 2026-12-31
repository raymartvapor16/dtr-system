import { beforeEach, describe, expect, it } from 'vitest';
import { sqliteEngine } from '../db/sqliteEngine';
import { dtrRepository } from '../db/repository';
import { analyzeDtrDocument, mapHeaderLabelToCanonical } from '../services/layoutAnalyzer';
import {
  buildPayrollValidationReport,
  detectDuplicatePages,
  validateAttendanceBatch,
} from '../services/attendanceValidator';
import { calculateWorkedHours, parseDtrTime } from '../services/timeParser';
import type { CanonicalColumnKey, DtrBatch, DtrPage, OcrResult } from '../types/dtr';
import { DEFAULT_PREPROCESSING } from '../services/imagePreprocessor';

describe('Universal DTR Scanner — Embedded SQLite, Layout Analyzer & Validator', () => {
  beforeEach(async () => {
    await sqliteEngine.resetForTests();
  });

  it('initializes embedded SQLite database, seeds templates, and exports valid SQLite3 binary', async () => {
    const templates = await dtrRepository.listTemplates();
    expect(templates.length).toBeGreaterThanOrEqual(3);
    expect(templates.some((t) => t.formatType === 'csc_form_48')).toBe(true);

    const bytes = await sqliteEngine.exportDatabaseBytes();
    const magic = new TextDecoder().decode(bytes.slice(0, 15));
    expect(magic).toBe('SQLite format 3');
  });

  it('parses 12h, 24h, and CSC Form 48 context-inferred times without fabricating invalid inputs', () => {
    expect(parseDtrTime('6:40', 'am_in').display12h).toBe('6:40 AM');
    expect(parseDtrTime('5:35', 'pm_out').display12h).toBe('5:35 PM');
    expect(parseDtrTime('17:45', 'pm_out').display12h).toBe('5:45 PM');
    expect(parseDtrTime('Unclear', 'am_in').valid).toBe(false);

    const hrs = calculateWorkedHours('8:00 AM', '12:00 PM', '1:00 PM', '6:00 PM');
    expect(hrs.totalHours).toBe(9);
    expect(hrs.regularHours).toBe(8);
    expect(hrs.computedOvertime).toBe(1);
  });

  it('adaptively maps repeated CSC Form 48 Arrival/Departure headers and flags unknown headers', () => {
    const seen = new Set<CanonicalColumnKey>();
    const c1 = mapHeaderLabelToCanonical('Arrival', 1, seen);
    seen.add(c1.mappedTo);
    const c2 = mapHeaderLabelToCanonical('Departure', 2, seen);
    seen.add(c2.mappedTo);
    const c3 = mapHeaderLabelToCanonical('Arrival', 3, seen);
    seen.add(c3.mappedTo);
    const c4 = mapHeaderLabelToCanonical('Departure', 4, seen);
    seen.add(c4.mappedTo);
    const unknown = mapHeaderLabelToCanonical('WeirdCustomCode', 5, seen);

    expect(c1.mappedTo).toBe('am_in');
    expect(c2.mappedTo).toBe('am_out');
    expect(c3.mappedTo).toBe('pm_in');
    expect(c4.mappedTo).toBe('pm_out');
    expect(unknown.needsManualMapping).toBe(true);
  });

  it('extracts Excel/Biometric structured tables with dynamic header detection', async () => {
    const templates = await dtrRepository.listTemplates();
    const ocrResult: OcrResult = {
      engineName: 'native_excel_parser',
      fullText: 'BIOMETRIC ATTENDANCE LOG\nEmployee Name: Maria Santos\nDate\tClock In\tBreak Out\tBreak In\tClock Out\tOT',
      words: [],
      averageConfidence: 100,
      processingTimeMs: 5,
      structuredRows: [
        ['BIOMETRIC ATTENDANCE LOG', '', '', '', '', ''],
        ['Employee Name: Maria Santos', 'Employee ID: BIO-77', '', '', '', ''],
        ['Date', 'Clock In', 'Break Out', 'Break In', 'Clock Out', 'OT'],
        ['2026-12-01', '08:00', '12:00', '13:00', '17:00', '0'],
        ['2026-12-02', '08:00', '12:00', '13:00', '18:30', '1.5'],
      ],
    };

    const analyzed = analyzeDtrDocument({
      batchId: 'b1',
      pageId: 'p1',
      ocrResult,
      isTwoUp: false,
      savedTemplates: templates,
    });

    expect(analyzed.documentType).toBe('excel_export');
    expect(analyzed.employeeName).toBe('Maria Santos');
    expect(analyzed.entries).toHaveLength(2);
    expect(analyzed.entries[0].workDate).toBe('2026-12-01');
    expect(analyzed.entries[1].overtimeHours).toBe(1.5);
  });

  it('detects missing punches, time-out earlier than time-in, overlapping pages, and blocks unconfirmed payroll', () => {
    const now = new Date().toISOString();
    const batch: DtrBatch = {
      id: 'b-val',
      employeeId: 'E1',
      employeeName: 'Juan Dela Cruz',
      employeeCode: 'E1',
      payrollPeriodLabel: 'December 2026',
      periodMonth: 12,
      periodYear: 2026,
      status: 'in_review',
      totalPages: 2,
      createdAt: now,
      updatedAt: now,
    };

    const pages: DtrPage[] = detectDuplicatePages([
      {
        id: 'p1',
        batchId: 'b-val',
        pageNumber: 1,
        detectedPageLabel: 'Page 1 of 2',
        originalFilename: 'page1.jpg',
        mimeType: 'image/jpeg',
        fileHash: 'hash-1',
        originalDataUrl: '',
        processedDataUrl: '',
        width: 800,
        height: 1200,
        documentType: 'csc_form_48',
        isTwoUp: true,
        isDuplicatePage: false,
        ocrEngineUsed: 'tesseract_local',
        averageConfidence: 88,
        detectedColumns: [],
        preprocessingConfig: DEFAULT_PREPROCESSING,
        rawTextPreview: '',
        createdAt: now,
      },
      {
        id: 'p2',
        batchId: 'b-val',
        pageNumber: 2,
        detectedPageLabel: 'Page 2 of 2',
        originalFilename: 'page2.jpg',
        mimeType: 'image/jpeg',
        fileHash: 'hash-2',
        originalDataUrl: '',
        processedDataUrl: '',
        width: 800,
        height: 1200,
        documentType: 'csc_form_48',
        isTwoUp: true,
        isDuplicatePage: false,
        ocrEngineUsed: 'tesseract_local',
        averageConfidence: 88,
        detectedColumns: [],
        preprocessingConfig: DEFAULT_PREPROCESSING,
        rawTextPreview: '',
        createdAt: now,
      },
    ]);

    const { validatedEntries, batchLevelIssues } = validateAttendanceBatch({
      batch,
      pages,
      entries: [
        {
          id: 'e1',
          batchId: 'b-val',
          pageId: 'p1',
          workDate: '2026-12-05',
          rawDateLabel: 'Dec 5',
          dayOfWeek: 'Saturday',
          amIn: '8:00 AM',
          amOut: '12:00 PM',
          pmIn: '5:00 PM',
          pmOut: '1:00 PM', // Error: out before in
          overtimeHours: 0,
          undertimeMinutes: 0,
          totalHours: 0,
          confidenceLevel: 'high',
          confidenceScore: 90,
          fieldConfidences: {},
          boundingBoxes: {},
          isWeekendOrHoliday: false,
          isDuplicateDate: false,
          isManuallyEdited: false,
          isExcluded: false,
          validationIssues: [],
          notes: '',
        },
        {
          id: 'e2',
          batchId: 'b-val',
          pageId: 'p1',
          workDate: '2026-12-08',
          rawDateLabel: 'Dec 8',
          dayOfWeek: 'Tuesday',
          amIn: '', // Error: missing morning time-in
          amOut: '12:00 PM',
          pmIn: '1:00 PM',
          pmOut: '5:00 PM',
          overtimeHours: 0,
          undertimeMinutes: 0,
          totalHours: 0,
          confidenceLevel: 'low',
          confidenceScore: 45,
          fieldConfidences: {},
          boundingBoxes: {},
          isWeekendOrHoliday: false,
          isDuplicateDate: false,
          isManuallyEdited: false,
          isExcluded: false,
          validationIssues: [],
          notes: '',
        },
        {
          id: 'e3',
          batchId: 'b-val',
          pageId: 'p1',
          workDate: '2026-12-10',
          rawDateLabel: 'Dec 10',
          dayOfWeek: 'Thursday',
          amIn: '8:00 AM',
          amOut: '12:00 PM',
          pmIn: '1:00 PM',
          pmOut: '5:00 PM',
          overtimeHours: 0,
          undertimeMinutes: 0,
          totalHours: 8,
          confidenceLevel: 'high',
          confidenceScore: 96,
          fieldConfidences: {},
          boundingBoxes: {},
          isWeekendOrHoliday: false,
          isDuplicateDate: false,
          isManuallyEdited: false,
          isExcluded: false,
          validationIssues: [],
          notes: '',
        },
        {
          id: 'e4',
          batchId: 'b-val',
          pageId: 'p2',
          workDate: '2026-12-10', // Overlapping date from Page 2
          rawDateLabel: 'Dec 10',
          dayOfWeek: 'Thursday',
          amIn: '8:00 AM',
          amOut: '12:00 PM',
          pmIn: '1:00 PM',
          pmOut: '5:00 PM',
          overtimeHours: 0,
          undertimeMinutes: 0,
          totalHours: 8,
          confidenceLevel: 'high',
          confidenceScore: 96,
          fieldConfidences: {},
          boundingBoxes: {},
          isWeekendOrHoliday: false,
          isDuplicateDate: false,
          isManuallyEdited: false,
          isExcluded: false,
          validationIssues: [],
          notes: '',
        },
      ],
    });

    expect(validatedEntries[0].validationIssues.some((i) => i.code === 'OUT_BEFORE_IN')).toBe(true);
    expect(validatedEntries[1].validationIssues.some((i) => i.code === 'MISSING_AM_IN')).toBe(true);
    expect(validatedEntries[3].isDuplicateDate).toBe(true);
    expect(validatedEntries[3].isExcluded).toBe(true);
    expect(validatedEntries[3].totalHours).toBe(0);

    const report = buildPayrollValidationReport({
      batch,
      pages,
      entries: validatedEntries,
      batchLevelIssues,
      hourlyRate: 100,
      overtimeMultiplier: 1.25,
    });

    expect(report.totalPagesScanned).toBe(2);
    expect(report.totalDuplicateRecords).toBe(1);
    expect(report.totalMissingEntries).toBe(1);
    expect(report.hasUnresolvedErrors).toBe(true);
  });

  it('matches real CSC Form 48 (Oct 1-15 2026): 13 days, 11 mins undertime, no fake early-arrival OT, and 12:00 AM overnight OT', () => {
    const rows = [
      { day: 1, amIn: '07:28', amOut: '12:03', pmIn: '12:48', pmOut: '17:00', expectedUt: 0, expectedOt: 0 },
      { day: 2, amIn: '07:24', amOut: '12:13', pmIn: '12:34', pmOut: '17:02', expectedUt: 0, expectedOt: 0 },
      { day: 3, amIn: '08:07', amOut: '12:01', pmIn: '12:24', pmOut: '17:00', expectedUt: 7, expectedOt: 0 },
      // Day 4 Sunday
      { day: 5, amIn: '07:15', amOut: '12:00', pmIn: '12:28', pmOut: '12:00 AM', expectedUt: 0, expectedOt: 7 },
      { day: 6, amIn: '07:41', amOut: '12:00', pmIn: '12:33', pmOut: '20:01', expectedUt: 0, expectedOt: 3.02 },
      { day: 7, amIn: '07:17', amOut: '12:12', pmIn: '12:30', pmOut: '20:00', expectedUt: 0, expectedOt: 3 },
      { day: 8, amIn: '07:21', amOut: '12:02', pmIn: '12:52', pmOut: '17:00', expectedUt: 0, expectedOt: 0 },
      { day: 9, amIn: '07:27', amOut: '12:01', pmIn: '12:25', pmOut: '17:07', expectedUt: 0, expectedOt: 0 },
      { day: 10, amIn: '08:04', amOut: '12:04', pmIn: '12:25', pmOut: '17:02', expectedUt: 4, expectedOt: 0 },
      // Day 11 Sunday
      { day: 12, amIn: '07:35', amOut: '12:05', pmIn: '12:34', pmOut: '19:38', expectedUt: 0, expectedOt: 2.63 },
      { day: 13, amIn: '07:17', amOut: '12:03', pmIn: '12:44', pmOut: '20:00', expectedUt: 0, expectedOt: 3 },
      { day: 14, amIn: '07:21', amOut: '12:03', pmIn: '12:32', pmOut: '20:00', expectedUt: 0, expectedOt: 3 },
      { day: 15, amIn: '07:10', amOut: '12:00', pmIn: '12:37', pmOut: '17:01', expectedUt: 0, expectedOt: 0 },
    ];

    let totalUndertime = 0;
    let totalRegular = 0;
    let totalOt = 0;

    for (const r of rows) {
      const calc = calculateWorkedHours(r.amIn, r.amOut, r.pmIn, r.pmOut);
      expect(calc.undertimeMinutes).toBe(r.expectedUt);
      expect(calc.computedOvertime).toBe(r.expectedOt);
      totalUndertime += calc.undertimeMinutes;
      totalRegular += calc.regularHours;
      totalOt += calc.computedOvertime;
    }

    expect(rows.length).toBe(13);
    expect(totalUndertime).toBe(11);
    expect(Math.round(totalRegular * 100) / 100).toBe(103.81);
    expect(Math.round(totalOt * 100) / 100).toBe(21.65);
  });

  it('extracts all 15 rows (13 workdays + 2 Sundays) from real grid-removed Tesseract OCR output of user CSC Form 48 photo', async () => {
    const templates = await dtrRepository.listTemplates();
    const realTesseractText = `
Civil Service Form No.48
DAILY TIME RECORD
VAPOR, RAYMART E.
Employee
for the month of: 01-15 Oct 2026
DAY AM PM Under
Arrival Departure Arrival Departure time
~ 4 07:28 12:03 12:48 17:00
— 5 o7:26 12:13 12:36 17:02
— 3 08:07 12:01 12:26 17:00 7
6 sunday
s 07:15 | 12:00 12:28 12:00 AM
6 07:41 12:00 12:33 20:01
— 4 @7:17 12:12 12:30 20:00
~ g 07:21 12:02 12:52 17:00
© ¢ o7:27 12:01 12:25 17:07
~ 40 08:04 |12:04 |12:25 |17:02 4
on sunday
— 12 07:35 12:05 | 12:36 | 19:38
© 43 07:17 12:03 12:46 20:00
— 44 07:21 12:03 12:32 20:00
~ 35 07:10 |12:00 [12:37 [17:01
TOTAL: 13days 11mins
`;

    const analyzed = analyzeDtrDocument({
      batchId: 'b-real',
      pageId: 'p-real',
      ocrResult: {
        engineName: 'tesseract_local',
        fullText: realTesseractText,
        words: [],
        averageConfidence: 78,
        processingTimeMs: 900,
      },
      isTwoUp: true,
      savedTemplates: templates,
    });

    expect(analyzed.documentType).toBe('csc_form_48');
    expect(analyzed.employeeName).toBe('VAPOR, RAYMART E.');
    expect(analyzed.detectedMonth).toBe(10);
    expect(analyzed.detectedYear).toBe(2026);
    expect(analyzed.entries.length).toBe(15);
    expect(analyzed.entries[0].workDate).toBe('2026-10-01');
    expect(analyzed.entries[2].workDate).toBe('2026-10-03');
    expect(analyzed.entries[2].undertimeMinutes).toBe(7);
    expect(analyzed.entries[3].isWeekendOrHoliday).toBe(true);
    expect(analyzed.entries[4].overtimeHours).toBe(7);
    expect(analyzed.entries[14].workDate).toBe('2026-10-15');
  });
});
