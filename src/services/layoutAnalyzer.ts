import type {
  AttendanceEntry,
  BoundingBox,
  CanonicalColumnKey,
  ConfidenceLevel,
  DetectedColumn,
  DtrFormatType,
  DtrTemplate,
  FieldBoundingBoxMap,
  FieldConfidenceMap,
  OcrResult,
  OcrWord,
} from '../types/dtr';
import {
  calculateWorkedHours,
  getMonthName,
  parseDtrTime,
  parseMonthYearFromText,
  parseWorkDate,
} from './timeParser';

export interface AnalyzedDocumentResult {
  documentType: DtrFormatType;
  matchedTemplate?: DtrTemplate;
  employeeName: string;
  employeeCode: string;
  detectedMonth: number;
  detectedYear: number;
  payrollPeriodLabel: string;
  detectedPageLabel: string;
  detectedColumns: DetectedColumn[];
  needsManualColumnMapping: boolean;
  entries: AttendanceEntry[];
}

interface SemanticRule {
  key: CanonicalColumnKey;
  patterns: RegExp[];
  baseConfidence: number;
}

const SEMANTIC_COLUMN_RULES: SemanticRule[] = [
  { key: 'date', patterns: [/^date$/i, /work\s*date/i, /att.*date/i, /log\s*date/i, /petsa/i], baseConfidence: 96 },
  { key: 'day', patterns: [/^day$/i, /^day\s*no/i, /^dy$/i], baseConfidence: 94 },
  {
    key: 'am_in',
    patterns: [
      /am[\s_-]*in/i,
      /morning[\s_-]*in/i,
      /am[\s_-]*arr/i,
      /^time[\s_-]*in$/i,
      /^clock[\s_-]*in$/i,
      /^in[\s_-]*1$/i,
      /^log[\s_-]*in$/i,
      /^in$/i,
    ],
    baseConfidence: 95,
  },
  {
    key: 'am_out',
    patterns: [
      /am[\s_-]*out/i,
      /morning[\s_-]*out/i,
      /am[\s_-]*dep/i,
      /lunch[\s_-]*out/i,
      /break[\s_-]*out/i,
      /^out[\s_-]*1$/i,
    ],
    baseConfidence: 95,
  },
  {
    key: 'pm_in',
    patterns: [
      /pm[\s_-]*in/i,
      /afternoon[\s_-]*in/i,
      /pm[\s_-]*arr/i,
      /lunch[\s_-]*in/i,
      /break[\s_-]*in/i,
      /^in[\s_-]*2$/i,
    ],
    baseConfidence: 95,
  },
  {
    key: 'pm_out',
    patterns: [
      /pm[\s_-]*out/i,
      /afternoon[\s_-]*out/i,
      /pm[\s_-]*dep/i,
      /^time[\s_-]*out$/i,
      /^clock[\s_-]*out$/i,
      /^out[\s_-]*2$/i,
      /^log[\s_-]*out$/i,
      /^out$/i,
    ],
    baseConfidence: 95,
  },
  { key: 'overtime', patterns: [/over[\s_-]*time/i, /^ot$/i, /ot[\s_-]*hrs/i, /ot[\s_-]*hours/i], baseConfidence: 94 },
  { key: 'undertime_hours', patterns: [/under[\s_-]*time.*h/i, /^hours$/i, /^hrs$/i], baseConfidence: 82 },
  {
    key: 'undertime_minutes',
    patterns: [/under[\s_-]*time.*m/i, /^under[\s_-]*time$/i, /^under$/i, /^min/i, /^minutes$/i],
    baseConfidence: 86,
  },
  { key: 'total_hours', patterns: [/total[\s_-]*h/i, /worked[\s_-]*h/i, /reg.*hours/i, /duration/i], baseConfidence: 94 },
  { key: 'remarks', patterns: [/remark/i, /note/i, /status/i, /comment/i], baseConfidence: 90 },
];

export function mapHeaderLabelToCanonical(
  rawHeader: string,
  columnIndex: number,
  alreadyMapped: Set<CanonicalColumnKey>,
  template?: DtrTemplate
): { mappedTo: CanonicalColumnKey; confidence: number; needsManualMapping: boolean } {
  const clean = rawHeader.trim();
  if (!clean) {
    return { mappedTo: 'ignore', confidence: 30, needsManualMapping: true };
  }

  // 1. Check saved template exact/fuzzy match first
  if (template) {
    for (const [tplLabel, canonical] of Object.entries(template.columnMapping)) {
      if (tplLabel.toLowerCase() === clean.toLowerCase()) {
        return { mappedTo: canonical, confidence: 97, needsManualMapping: false };
      }
    }
  }

  // 2. Special handling for CSC Form 48 repeated "Arrival" / "Departure" sub-headers
  if (/^arr(ival)?\.?$/i.test(clean)) {
    if (!alreadyMapped.has('am_in')) {
      return { mappedTo: 'am_in', confidence: 92, needsManualMapping: false };
    }
    return { mappedTo: 'pm_in', confidence: 92, needsManualMapping: false };
  }
  if (/^dep(arture)?\.?$/i.test(clean)) {
    if (!alreadyMapped.has('am_out')) {
      return { mappedTo: 'am_out', confidence: 92, needsManualMapping: false };
    }
    return { mappedTo: 'pm_out', confidence: 92, needsManualMapping: false };
  }

  // 3. Semantic dictionary rules
  for (const rule of SEMANTIC_COLUMN_RULES) {
    if (rule.patterns.some((p) => p.test(clean))) {
      // If "Time In" appears a second time, map to pm_in
      if (rule.key === 'am_in' && alreadyMapped.has('am_in') && !alreadyMapped.has('pm_in')) {
        return { mappedTo: 'pm_in', confidence: 88, needsManualMapping: false };
      }
      if (rule.key === 'pm_out' && !alreadyMapped.has('am_out') && columnIndex <= 2) {
        // Early "Out" column in a 4-punch table might be am_out
        return { mappedTo: 'am_out', confidence: 76, needsManualMapping: false };
      }
      return { mappedTo: rule.key, confidence: rule.baseConfidence, needsManualMapping: false };
    }
  }

  // 4. Unknown column — explicitly flag for user manual mapping!
  return { mappedTo: 'ignore', confidence: 40, needsManualMapping: true };
}

export function detectDocumentType(
  fullText: string,
  ocrEngineName: string,
  avgConfidence: number,
  isTwoUp: boolean
): DtrFormatType {
  const upper = fullText.toUpperCase();
  if (ocrEngineName === 'native_excel_parser') return 'excel_export';
  if (
    upper.includes('CSC FORM') ||
    (upper.includes('DAILY TIME RECORD') && (upper.includes('ARRIVAL') || upper.includes('UNDERTIME'))) ||
    isTwoUp
  ) {
    return 'csc_form_48';
  }
  if (upper.includes('BIOMETRIC') || upper.includes('ZKTECO') || upper.includes('FINGER') || upper.includes('DEVICE')) {
    return 'biometric_report';
  }
  if (upper.includes('BUNDY') || upper.includes('TIME CARD') || upper.includes('PUNCH')) {
    return 'bundy_clock';
  }
  if (avgConfidence < 65) return 'handwritten';
  if (upper.includes('TIME SHEET') || upper.includes('ATTENDANCE REPORT') || upper.includes('EMPLOYEE')) {
    return 'private_form';
  }
  return 'computer_generated';
}

export function matchSavedTemplate(
  fullText: string,
  docType: DtrFormatType,
  templates: DtrTemplate[]
): DtrTemplate | undefined {
  const upper = fullText.toUpperCase();
  let bestTpl: DtrTemplate | undefined;
  let bestScore = 0;

  for (const tpl of templates) {
    let score = 0;
    if (tpl.formatType === docType) score += 30;
    for (const sig of tpl.headerSignatures) {
      if (sig && upper.includes(sig.toUpperCase())) {
        score += 20;
      }
    }
    if (score >= 50 && score > bestScore) {
      bestScore = score;
      bestTpl = tpl;
    }
  }
  return bestTpl;
}

function extractMetadata(fullText: string): {
  employeeName: string;
  employeeCode: string;
  month: number;
  year: number;
  pageLabel: string;
} {
  const now = new Date();
  let employeeName = '';
  let employeeCode = '';
  let pageLabel = '';

  const nameMatch = fullText.match(
    /(?:Employee\s*Name|Emp\.?\s*Name|Full\s*Name|Name)\s*[:\-]\s*([A-Za-z][A-Za-z ,.'-]{2,45})/i
  );
  if (nameMatch) {
    const candidate = nameMatch[1].trim().replace(/\s+/g, ' ');
    if (!/^(for the month|official|regular|day|date|arrival)/i.test(candidate)) {
      employeeName = candidate;
    }
  }

  // CSC Form 48 style: employee name appears on the line directly ABOVE "Employee" or "(Name)"
  if (!employeeName) {
    const lines = fullText.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    for (let i = 1; i < Math.min(lines.length, 12); i++) {
      if (/^(Employee|\(Name\)|Name)$/i.test(lines[i])) {
        const prev = lines[i - 1].replace(/[—–_=]+/g, '').trim();
        if (prev.length >= 4 && /[A-Za-z]{2,}/.test(prev) && !/DAILY TIME RECORD|CSC|CIVIL SERVICE/i.test(prev)) {
          employeeName = prev;
          break;
        }
      }
    }
  }

  const idMatch = fullText.match(/(?:Employee\s*ID|Emp\.?\s*ID|ID\s*No\.?|Badge\s*No\.?)\s*[:\-#]?\s*([A-Za-z0-9-]{2,20})/i);
  if (idMatch) {
    employeeCode = idMatch[1].trim();
  }

  const pageMatch = fullText.match(/\bPage\s*(\d+)\s*(?:of|\/)\s*(\d+)\b/i);
  if (pageMatch) {
    pageLabel = `Page ${pageMatch[1]} of ${pageMatch[2]}`;
  }

  const parsedMY = parseMonthYearFromText(fullText);
  return {
    employeeName,
    employeeCode,
    month: parsedMY?.month ?? now.getMonth() + 1,
    year: parsedMY?.year ?? now.getFullYear(),
    pageLabel,
  };
}

export function scoreToConfidenceLevel(score: number): ConfidenceLevel {
  if (score >= 82) return 'high';
  if (score >= 60) return 'medium';
  return 'low';
}

function uid(prefix: string): string {
  return `${prefix}-${Math.random().toString(36).slice(2, 9)}-${Date.now().toString(36)}`;
}

/**
 * Main Universal DTR Document Analyzer.
 * Supports:
 * 1. Structured table rows (Excel / CSV)
 * 2. Spatial OCR word clouds with bounding boxes (Scanned images, photos, PDFs, CSC Form 48, handwritten forms)
 * 3. User-supplied manual column overrides (re-extracts cleanly without re-running OCR!)
 */
export function analyzeDtrDocument(params: {
  batchId: string;
  pageId: string;
  ocrResult: OcrResult;
  isTwoUp: boolean;
  savedTemplates: DtrTemplate[];
  manualColumnOverrides?: DetectedColumn[];
  overrideMonth?: number;
  overrideYear?: number;
}): AnalyzedDocumentResult {
  const { batchId, pageId, ocrResult, isTwoUp, savedTemplates, manualColumnOverrides } = params;
  const meta = extractMetadata(ocrResult.fullText);
  const month = params.overrideMonth ?? meta.month;
  const year = params.overrideYear ?? meta.year;
  const payrollPeriodLabel = `${getMonthName(month)} ${year}`;

  const docType = detectDocumentType(
    ocrResult.fullText,
    ocrResult.engineName,
    ocrResult.averageConfidence,
    isTwoUp
  );
  const matchedTemplate = matchSavedTemplate(ocrResult.fullText, docType, savedTemplates);

  // Branch A: Structured rows (Excel / CSV)
  if (ocrResult.structuredRows && ocrResult.structuredRows.length > 0) {
    return analyzeStructuredTable({
      batchId,
      pageId,
      rows: ocrResult.structuredRows,
      words: ocrResult.words,
      docType,
      matchedTemplate,
      meta: { ...meta, month, year },
      payrollPeriodLabel,
      manualColumnOverrides,
    });
  }

  // Branch B: Spatial OCR Word Cloud (Images / Scanned PDFs / CSC Form 48 / Handwritten)
  return analyzeSpatialOcrWords({
    batchId,
    pageId,
    words: ocrResult.words,
    fullText: ocrResult.fullText,
    docType,
    matchedTemplate,
    meta: { ...meta, month, year },
    payrollPeriodLabel,
    manualColumnOverrides,
  });
}

function analyzeStructuredTable(args: {
  batchId: string;
  pageId: string;
  rows: string[][];
  words: OcrWord[];
  docType: DtrFormatType;
  matchedTemplate?: DtrTemplate;
  meta: { employeeName: string; employeeCode: string; month: number; year: number; pageLabel: string };
  payrollPeriodLabel: string;
  manualColumnOverrides?: DetectedColumn[];
}): AnalyzedDocumentResult {
  const { batchId, pageId, rows, docType, matchedTemplate, meta, payrollPeriodLabel, manualColumnOverrides } = args;

  // Locate header row by finding the row with the highest count of recognizable DTR header keywords
  let headerRowIdx = 0;
  let bestHeaderScore = -1;
  let detectedEmployeeName = meta.employeeName;
  let detectedEmployeeCode = meta.employeeCode;

  for (let r = 0; r < Math.min(rows.length, 15); r++) {
    const row = rows[r];
    const joined = row.join(' ');
    if (!detectedEmployeeName) {
      const nm = joined.match(/(?:Employee\s*Name|Name)\s*[:\-]?\s*([A-Za-z][A-Za-z ,.'-]{2,40})/i);
      if (nm) detectedEmployeeName = nm[1].trim();
    }
    if (!detectedEmployeeCode) {
      const idm = joined.match(/(?:Employee\s*ID|Emp\s*ID|ID\s*No)\s*[:\-#]?\s*([A-Za-z0-9-]{2,20})/i);
      if (idm) detectedEmployeeCode = idm[1].trim();
    }

    let score = 0;
    const seen = new Set<CanonicalColumnKey>();
    row.forEach((cell, idx) => {
      const mapped = mapHeaderLabelToCanonical(cell, idx, seen, matchedTemplate);
      if (mapped.mappedTo !== 'ignore') {
        score += mapped.confidence;
        seen.add(mapped.mappedTo);
      }
    });
    if (score > bestHeaderScore) {
      bestHeaderScore = score;
      headerRowIdx = r;
    }
  }

  const headerRow = rows[headerRowIdx] ?? [];
  const detectedColumns: DetectedColumn[] = manualColumnOverrides
    ? manualColumnOverrides
    : (() => {
        const seen = new Set<CanonicalColumnKey>();
        return headerRow.map((rawHeader, idx) => {
          const res = mapHeaderLabelToCanonical(rawHeader, idx, seen, matchedTemplate);
          if (res.mappedTo !== 'ignore') seen.add(res.mappedTo);
          return {
            index: idx,
            rawHeader: rawHeader || `Column ${idx + 1}`,
            mappedTo: res.mappedTo,
            confidence: res.confidence,
            needsManualMapping: res.needsManualMapping,
          };
        });
      })();

  const entries: AttendanceEntry[] = [];
  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row.some((c) => c.trim().length > 0)) continue;
    const joinedUpper = row.join(' ').toUpperCase();
    if (/^(TOTAL|SUMMARY|CERTIFY|VERIFIED|SIGNATURE)/.test(joinedUpper.trim())) continue;

    let rawDate = '';
    let amInRaw = '';
    let amOutRaw = '';
    let pmInRaw = '';
    let pmOutRaw = '';
    let otRaw = '';
    let utHoursRaw = '';
    let utMinRaw = '';
    let remarksRaw = '';

    detectedColumns.forEach((col) => {
      const val = (row[col.index] ?? '').trim();
      if (!val) return;
      switch (col.mappedTo) {
        case 'date':
        case 'day':
          if (!rawDate) rawDate = val;
          break;
        case 'am_in':
          amInRaw = val;
          break;
        case 'am_out':
          amOutRaw = val;
          break;
        case 'pm_in':
          pmInRaw = val;
          break;
        case 'pm_out':
          pmOutRaw = val;
          break;
        case 'overtime':
          otRaw = val;
          break;
        case 'undertime_hours':
          utHoursRaw = val;
          break;
        case 'undertime_minutes':
          utMinRaw = val;
          break;
        case 'remarks':
          remarksRaw = val;
          break;
        default:
          break;
      }
    });

    const parsedDate = parseWorkDate(rawDate, meta.month, meta.year);
    const isWeekendRow = /\b(saturday|sunday|holiday|rest\s*day|absent|leave)\b/i.test(joinedUpper);

    if (!parsedDate.valid && !amInRaw && !pmOutRaw) continue;

    const pAmIn = parseDtrTime(amInRaw, 'am_in');
    const pAmOut = parseDtrTime(amOutRaw, 'am_out');
    const pPmIn = parseDtrTime(pmInRaw, 'pm_in');
    const pPmOut = parseDtrTime(pmOutRaw, 'pm_out');

    const amIn = pAmIn.valid ? pAmIn.display12h : amInRaw;
    const amOut = pAmOut.valid ? pAmOut.display12h : amOutRaw;
    const pmIn = pPmIn.valid ? pPmIn.display12h : pmInRaw;
    const pmOut = pPmOut.valid ? pPmOut.display12h : pmOutRaw;

    const hours = calculateWorkedHours(amIn, amOut, pmIn, pmOut);
    const otParsed = parseFloat(otRaw);
    const overtimeHours = !Number.isNaN(otParsed) ? otParsed : hours.computedOvertime;
    const explicitUndertime =
      (parseInt(utHoursRaw, 10) || 0) * 60 + (parseInt(utMinRaw, 10) || 0);
    const undertimeMinutes = explicitUndertime > 0 ? explicitUndertime : hours.undertimeMinutes;

    const anyInvalidTime =
      (amInRaw && !pAmIn.valid) ||
      (amOutRaw && !pAmOut.valid) ||
      (pmInRaw && !pPmIn.valid) ||
      (pmOutRaw && !pPmOut.valid);

    const score = anyInvalidTime ? 55 : parsedDate.valid ? 98 : 65;

    entries.push({
      id: uid('att'),
      batchId,
      pageId,
      workDate: parsedDate.isoDate,
      rawDateLabel: rawDate,
      dayOfWeek: parsedDate.dayOfWeek,
      amIn,
      amOut,
      pmIn,
      pmOut,
      overtimeHours,
      undertimeMinutes,
      totalHours: hours.totalHours,
      confidenceLevel: scoreToConfidenceLevel(score),
      confidenceScore: score,
      fieldConfidences: {
        workDate: parsedDate.valid ? 100 : 40,
        amIn: amInRaw ? (pAmIn.valid ? 100 : 45) : 100,
        amOut: amOutRaw ? (pAmOut.valid ? 100 : 45) : 100,
        pmIn: pmInRaw ? (pPmIn.valid ? 100 : 45) : 100,
        pmOut: pmOutRaw ? (pPmOut.valid ? 100 : 45) : 100,
      },
      boundingBoxes: {},
      isWeekendOrHoliday: isWeekendRow || parsedDate.dayOfWeek === 'Saturday' || parsedDate.dayOfWeek === 'Sunday',
      isDuplicateDate: false,
      isManuallyEdited: false,
      isExcluded: false,
      validationIssues: [],
      notes: remarksRaw,
    });
  }

  return {
    documentType: docType,
    matchedTemplate,
    employeeName: detectedEmployeeName,
    employeeCode: detectedEmployeeCode,
    detectedMonth: meta.month,
    detectedYear: meta.year,
    payrollPeriodLabel,
    detectedPageLabel: meta.pageLabel,
    detectedColumns,
    needsManualColumnMapping: detectedColumns.some((c) => c.needsManualMapping),
    entries,
  };
}

interface WordLine {
  yCenter: number;
  yMin: number;
  yMax: number;
  words: OcrWord[];
}

function groupWordsIntoLines(words: OcrWord[]): WordLine[] {
  const sorted = [...words].sort((a, b) => a.bbox.y - b.bbox.y);
  const lines: WordLine[] = [];

  for (const w of sorted) {
    const wCenter = w.bbox.y + w.bbox.height / 2;
    const tol = Math.max(0.009, w.bbox.height * 0.65);

    let matchedLine: WordLine | undefined;
    for (let i = lines.length - 1; i >= Math.max(0, lines.length - 5); i--) {
      if (Math.abs(lines[i].yCenter - wCenter) <= tol) {
        matchedLine = lines[i];
        break;
      }
    }

    if (matchedLine) {
      matchedLine.words.push(w);
      matchedLine.yMin = Math.min(matchedLine.yMin, w.bbox.y);
      matchedLine.yMax = Math.max(matchedLine.yMax, w.bbox.y + w.bbox.height);
      matchedLine.yCenter = (matchedLine.yMin + matchedLine.yMax) / 2;
    } else {
      lines.push({
        yCenter: wCenter,
        yMin: w.bbox.y,
        yMax: w.bbox.y + w.bbox.height,
        words: [w],
      });
    }
  }

  for (const line of lines) {
    line.words.sort((a, b) => a.bbox.x - b.bbox.x);
  }
  return lines;
}

function mergeBoundingBoxes(words: OcrWord[]): BoundingBox | undefined {
  if (words.length === 0) return undefined;
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const w of words) {
    minX = Math.min(minX, w.bbox.x);
    minY = Math.min(minY, w.bbox.y);
    maxX = Math.max(maxX, w.bbox.x + w.bbox.width);
    maxY = Math.max(maxY, w.bbox.y + w.bbox.height);
  }
  return {
    x: minX,
    y: minY,
    width: Math.max(0.01, maxX - minX),
    height: Math.max(0.008, maxY - minY),
  };
}

function analyzeSpatialOcrWords(args: {
  batchId: string;
  pageId: string;
  words: OcrWord[];
  fullText: string;
  docType: DtrFormatType;
  matchedTemplate?: DtrTemplate;
  meta: { employeeName: string; employeeCode: string; month: number; year: number; pageLabel: string };
  payrollPeriodLabel: string;
  manualColumnOverrides?: DetectedColumn[];
}): AnalyzedDocumentResult {
  const { batchId, pageId, words, docType, matchedTemplate, meta, payrollPeriodLabel, manualColumnOverrides } = args;
  const lines = groupWordsIntoLines(words);

  // Step 1: Detect the table header line (e.g., "Day | Arrival | Departure | Arrival | Departure | Hours | Min.")
  let headerLineIdx = -1;
  let bestScore = 0;

  for (let i = 0; i < Math.min(lines.length, 25); i++) {
    const lineText = lines[i].words.map((w) => w.text).join(' ');
    const matches = lineText.match(
      /\b(day|date|arrival|departure|am|pm|in|out|time|overtime|undertime|hours|min|minutes|total)\b/gi
    );
    const score = matches ? matches.length : 0;
    if (score >= 2 && score >= bestScore) {
      bestScore = score;
      headerLineIdx = i;
    }
  }

  // Step 2: Build column X-ranges from header words (or CSC Form 48 / generic defaults)
  let detectedColumns: DetectedColumn[] = [];

  if (manualColumnOverrides && manualColumnOverrides.length > 0) {
    detectedColumns = manualColumnOverrides;
  } else if (headerLineIdx >= 0) {
    const headerWords = lines[headerLineIdx].words;
    const seen = new Set<CanonicalColumnKey>();
    detectedColumns = headerWords.map((w, idx) => {
      const mapped = mapHeaderLabelToCanonical(w.text, idx, seen, matchedTemplate);
      if (mapped.mappedTo !== 'ignore') seen.add(mapped.mappedTo);
      const nextWord = headerWords[idx + 1];
      const prevWord = headerWords[idx - 1];
      const xStart = prevWord
        ? (prevWord.bbox.x + prevWord.bbox.width + w.bbox.x) / 2
        : 0;
      const xEnd = nextWord
        ? (w.bbox.x + w.bbox.width + nextWord.bbox.x) / 2
        : 1;
      return {
        index: idx,
        rawHeader: w.text,
        mappedTo: mapped.mappedTo,
        confidence: mapped.confidence,
        needsManualMapping: mapped.needsManualMapping,
        xStart,
        xEnd,
      };
    });
  } else {
    // Fallback adaptive column bands for CSC Form 48 / standard 4-punch forms
    detectedColumns = [
      { index: 0, rawHeader: 'Day / Date', mappedTo: 'day', confidence: 75, needsManualMapping: false, xStart: 0.0, xEnd: 0.14 },
      { index: 1, rawHeader: 'AM In', mappedTo: 'am_in', confidence: 72, needsManualMapping: false, xStart: 0.14, xEnd: 0.31 },
      { index: 2, rawHeader: 'AM Out', mappedTo: 'am_out', confidence: 72, needsManualMapping: false, xStart: 0.31, xEnd: 0.48 },
      { index: 3, rawHeader: 'PM In', mappedTo: 'pm_in', confidence: 72, needsManualMapping: false, xStart: 0.48, xEnd: 0.65 },
      { index: 4, rawHeader: 'PM Out', mappedTo: 'pm_out', confidence: 72, needsManualMapping: false, xStart: 0.65, xEnd: 0.82 },
      { index: 5, rawHeader: 'Overtime / Undertime', mappedTo: 'overtime', confidence: 60, needsManualMapping: true, xStart: 0.82, xEnd: 1.0 },
    ];
  }

  // Step 3: Extract attendance rows below the header line
  const startLine = headerLineIdx >= 0 ? headerLineIdx + 1 : 0;
  const entries: AttendanceEntry[] = [];

  for (let i = startLine; i < lines.length; i++) {
    const line = lines[i];
    const lineText = line.words.map((w) => w.text).join(' ').trim();
    if (!lineText) continue;

    // Stop when reaching footer certification text (e.g. "I CERTIFY on my honor...", "TOTAL", "VERIFIED")
    if (/\b(I\s*CERTIFY|CERTIFY\s*ON\s*MY\s*HONOR|VERIFIED\s*AS\s*TO|SIGNATURE|IN\s*CHARGE)\b/i.test(lineText)) {
      break;
    }
    if (/^TOTAL\b/i.test(lineText)) continue;

    const bucketWords = new Map<CanonicalColumnKey, OcrWord[]>();
    for (const w of line.words) {
      const xCenter = w.bbox.x + w.bbox.width / 2;
      const col = detectedColumns.find(
        (c) => xCenter >= (c.xStart ?? 0) && xCenter <= (c.xEnd ?? 1)
      );
      if (col && col.mappedTo !== 'ignore') {
        const arr = bucketWords.get(col.mappedTo) ?? [];
        arr.push(w);
        bucketWords.set(col.mappedTo, arr);
      }
    }

    // Fallback: if column headers weren't aligned cleanly, try regex extraction from the line tokens
    let dateWords = bucketWords.get('date') ?? bucketWords.get('day') ?? [];
    if (dateWords.length === 0 && line.words.length > 0) {
      const first = line.words[0];
      if (/^(\d{1,2}|\d{4}[-/]\d{1,2}[-/]\d{1,2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4})$/.test(first.text)) {
        dateWords = [first];
      }
    }

    const rawDateLabel = dateWords.map((w) => w.text).join(' ').trim();
    const parsedDate = parseWorkDate(rawDateLabel, meta.month, meta.year);
    const isWeekendLine = /\b(saturday|sunday|holiday|rest\s*day)\b/i.test(lineText);

    // Check if the line actually looks like an attendance row (valid date OR has at least one time token)
    const timeTokensInLine = line.words.filter((w) => /^\d{1,2}[:.;]\d{2}/.test(w.text));
    if (!parsedDate.valid && timeTokensInLine.length === 0) continue;

    let amInWords = bucketWords.get('am_in') ?? [];
    let amOutWords = bucketWords.get('am_out') ?? [];
    let pmInWords = bucketWords.get('pm_in') ?? [];
    let pmOutWords = bucketWords.get('pm_out') ?? [];

    // If spatial buckets missed times but line has 2..4 clear time tokens, assign them sequentially
    if (
      amInWords.length === 0 &&
      amOutWords.length === 0 &&
      pmInWords.length === 0 &&
      pmOutWords.length === 0 &&
      timeTokensInLine.length >= 2 &&
      !isWeekendLine
    ) {
      if (timeTokensInLine.length === 2) {
        amInWords = [timeTokensInLine[0]];
        pmOutWords = [timeTokensInLine[1]];
      } else if (timeTokensInLine.length === 3) {
        amInWords = [timeTokensInLine[0]];
        amOutWords = [timeTokensInLine[1]];
        pmOutWords = [timeTokensInLine[2]];
      } else {
        amInWords = [timeTokensInLine[0]];
        amOutWords = [timeTokensInLine[1]];
        pmInWords = [timeTokensInLine[2]];
        pmOutWords = [timeTokensInLine[3]];
      }
    }

    const amInRaw = amInWords.map((w) => w.text).join(' ').trim();
    const amOutRaw = amOutWords.map((w) => w.text).join(' ').trim();
    const pmInRaw = pmInWords.map((w) => w.text).join(' ').trim();
    const pmOutRaw = pmOutWords.map((w) => w.text).join(' ').trim();

    const pAmIn = parseDtrTime(amInRaw, 'am_in');
    const pAmOut = parseDtrTime(amOutRaw, 'am_out');
    const pPmIn = parseDtrTime(pmInRaw, 'pm_in');
    const pPmOut = parseDtrTime(pmOutRaw, 'pm_out');

    const amIn = pAmIn.valid ? pAmIn.display12h : amInRaw;
    const amOut = pAmOut.valid ? pAmOut.display12h : amOutRaw;
    const pmIn = pPmIn.valid ? pPmIn.display12h : pmInRaw;
    const pmOut = pPmOut.valid ? pPmOut.display12h : pmOutRaw;

    const hours = calculateWorkedHours(amIn, amOut, pmIn, pmOut);

    const avgWordsConf = (ws: OcrWord[], fallback = 100) =>
      ws.length > 0 ? Math.round(ws.reduce((s, x) => s + x.confidence, 0) / ws.length) : fallback;

    const fieldConfidences: FieldConfidenceMap = {
      workDate: parsedDate.valid ? avgWordsConf(dateWords, 85) : 35,
      amIn: amInRaw ? (pAmIn.valid ? avgWordsConf(amInWords, 80) : 35) : 100,
      amOut: amOutRaw ? (pAmOut.valid ? avgWordsConf(amOutWords, 80) : 35) : 100,
      pmIn: pmInRaw ? (pPmIn.valid ? avgWordsConf(pmInWords, 80) : 35) : 100,
      pmOut: pmOutRaw ? (pPmOut.valid ? avgWordsConf(pmOutWords, 80) : 35) : 100,
    };

    const activeScores = [
      fieldConfidences.workDate ?? 80,
      ...(amInRaw ? [fieldConfidences.amIn ?? 80] : []),
      ...(amOutRaw ? [fieldConfidences.amOut ?? 80] : []),
      ...(pmInRaw ? [fieldConfidences.pmIn ?? 80] : []),
      ...(pmOutRaw ? [fieldConfidences.pmOut ?? 80] : []),
    ];
    const rowScore = Math.round(
      activeScores.reduce((a, b) => a + b, 0) / Math.max(1, activeScores.length)
    );

    const boundingBoxes: FieldBoundingBoxMap = {
      row: mergeBoundingBoxes(line.words),
      workDate: mergeBoundingBoxes(dateWords),
      amIn: mergeBoundingBoxes(amInWords),
      amOut: mergeBoundingBoxes(amOutWords),
      pmIn: mergeBoundingBoxes(pmInWords),
      pmOut: mergeBoundingBoxes(pmOutWords),
    };

    const utMinWords = bucketWords.get('undertime_minutes') ?? [];
    const utMinRaw = utMinWords.map((w) => w.text).join(' ').trim();
    const parsedPrintedUt = parseInt(utMinRaw, 10);
    const undertimeMinutes =
      !Number.isNaN(parsedPrintedUt) && parsedPrintedUt > 0
        ? parsedPrintedUt
        : hours.undertimeMinutes;

    entries.push({
      id: uid('att'),
      batchId,
      pageId,
      workDate: parsedDate.isoDate,
      rawDateLabel,
      dayOfWeek: parsedDate.dayOfWeek,
      amIn: isWeekendLine && !pAmIn.valid ? '' : amIn,
      amOut: isWeekendLine && !pAmOut.valid ? '' : amOut,
      pmIn: isWeekendLine && !pPmIn.valid ? '' : pmIn,
      pmOut: isWeekendLine && !pPmOut.valid ? '' : pmOut,
      overtimeHours: hours.computedOvertime,
      undertimeMinutes: isWeekendLine ? 0 : undertimeMinutes,
      totalHours: hours.totalHours,
      confidenceLevel: scoreToConfidenceLevel(rowScore),
      confidenceScore: rowScore,
      fieldConfidences,
      boundingBoxes,
      isWeekendOrHoliday:
        isWeekendLine || parsedDate.dayOfWeek === 'Saturday' || parsedDate.dayOfWeek === 'Sunday',
      isDuplicateDate: false,
      isManuallyEdited: false,
      isExcluded: false,
      validationIssues: [],
      notes: isWeekendLine ? 'Weekend / Rest Day' : '',
    });
  }

  return {
    documentType: docType,
    matchedTemplate,
    employeeName: meta.employeeName,
    employeeCode: meta.employeeCode,
    detectedMonth: meta.month,
    detectedYear: meta.year,
    payrollPeriodLabel,
    detectedPageLabel: meta.pageLabel,
    detectedColumns,
    needsManualColumnMapping: detectedColumns.some((c) => c.needsManualMapping),
    entries,
  };
}
