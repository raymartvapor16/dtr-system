export type ConfidenceLevel = 'high' | 'medium' | 'low';

export type DtrFormatType =
  | 'csc_form_48'
  | 'biometric_report'
  | 'bundy_clock'
  | 'private_form'
  | 'excel_export'
  | 'computer_generated'
  | 'handwritten'
  | 'unknown';

export type CanonicalColumnKey =
  | 'date'
  | 'day'
  | 'am_in'
  | 'am_out'
  | 'pm_in'
  | 'pm_out'
  | 'overtime'
  | 'undertime_hours'
  | 'undertime_minutes'
  | 'total_hours'
  | 'remarks'
  | 'ignore';

export interface BoundingBox {
  /** Normalized 0..1 coordinates relative to the displayed/processed page dimensions */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface OcrWord {
  text: string;
  confidence: number; // 0..100
  bbox: BoundingBox;
  isHandwrittenLikely?: boolean;
}

export interface OcrResult {
  engineName: string;
  fullText: string;
  words: OcrWord[];
  averageConfidence: number;
  processingTimeMs: number;
  /** Optional structured rows when parsed directly from Excel or PDF text table */
  structuredRows?: string[][];
}

export interface PreprocessingConfig {
  autoCrop: boolean;
  autoDeskew: boolean;
  rotationDeg: number; // 0, 90, 180, 270 or fine angle
  brightness: number; // -100..100
  contrast: number; // -100..100
  grayscale: boolean;
  binarize: boolean;
  binarizeThreshold: number; // 0..255
  cropTwoUpLeftHalf: boolean; // For 2-up CSC Form 48 sheets
}

export interface DetectedColumn {
  index: number;
  rawHeader: string;
  mappedTo: CanonicalColumnKey;
  confidence: number; // 0..100
  needsManualMapping: boolean;
  xStart?: number;
  xEnd?: number;
}

export interface ValidationIssue {
  id: string;
  severity: 'error' | 'warning' | 'info';
  code:
    | 'MISSING_AM_IN'
    | 'MISSING_AM_OUT'
    | 'MISSING_PM_IN'
    | 'MISSING_PM_OUT'
    | 'INVALID_TIME_FORMAT'
    | 'OUT_BEFORE_IN'
    | 'DUPLICATE_DATE'
    | 'DUPLICATE_PAGE'
    | 'OVERLAPPING_PAGES'
    | 'DATE_SEQUENCE_GAP'
    | 'UNUSUAL_DURATION'
    | 'POSSIBLE_AM_PM_ERROR'
    | 'LOW_CONFIDENCE'
    | 'INCONSISTENT_ENTRY'
    | 'DUPLICATE_EMPLOYEE';
  dateLabel?: string;
  field?: keyof Pick<
    AttendanceEntry,
    'workDate' | 'amIn' | 'amOut' | 'pmIn' | 'pmOut' | 'overtimeHours'
  >;
  message: string;
}

export interface FieldConfidenceMap {
  workDate?: number;
  amIn?: number;
  amOut?: number;
  pmIn?: number;
  pmOut?: number;
  overtimeHours?: number;
  undertimeMinutes?: number;
}

export interface FieldBoundingBoxMap {
  row?: BoundingBox;
  workDate?: BoundingBox;
  amIn?: BoundingBox;
  amOut?: BoundingBox;
  pmIn?: BoundingBox;
  pmOut?: BoundingBox;
  overtimeHours?: BoundingBox;
  undertimeMinutes?: BoundingBox;
}

export interface AttendanceEntry {
  id: string;
  batchId: string;
  pageId: string;
  employeeId?: string;
  workDate: string; // YYYY-MM-DD or empty if unreadable
  rawDateLabel: string;
  dayOfWeek: string;
  amIn: string; // HH:MM (24h or 12h normalized to HH:MM AM/PM) or "" if missing/unclear
  amOut: string;
  pmIn: string;
  pmOut: string;
  overtimeHours: number;
  undertimeMinutes: number;
  totalHours: number;
  confidenceLevel: ConfidenceLevel;
  confidenceScore: number; // 0..100
  fieldConfidences: FieldConfidenceMap;
  boundingBoxes: FieldBoundingBoxMap;
  isWeekendOrHoliday: boolean;
  isDuplicateDate: boolean;
  isManuallyEdited: boolean;
  isExcluded: boolean;
  validationIssues: ValidationIssue[];
  notes: string;
}

export interface DtrPage {
  id: string;
  batchId: string;
  pageNumber: number;
  detectedPageLabel: string;
  originalFilename: string;
  mimeType: string;
  fileHash: string;
  originalDataUrl: string;
  processedDataUrl: string;
  width: number;
  height: number;
  documentType: DtrFormatType;
  isTwoUp: boolean;
  isDuplicatePage: boolean;
  duplicateOfPageId?: string;
  ocrEngineUsed: string;
  averageConfidence: number;
  detectedColumns: DetectedColumn[];
  preprocessingConfig: PreprocessingConfig;
  rawTextPreview: string;
  createdAt: string;
}

export interface DtrBatch {
  id: string;
  employeeId: string;
  employeeName: string;
  employeeCode: string;
  payrollPeriodLabel: string;
  periodMonth: number; // 1..12
  periodYear: number;
  status: 'draft' | 'in_review' | 'validated' | 'finalized';
  templateId?: string;
  totalPages: number;
  createdAt: string;
  updatedAt: string;
}

export interface DtrTemplate {
  id: string;
  name: string;
  companyName: string;
  formatType: DtrFormatType;
  isTwoUp: boolean;
  columnMapping: Record<string, CanonicalColumnKey>;
  headerSignatures: string[];
  timeFormatHint: '12h' | '24h' | 'auto';
  createdAt: string;
  updatedAt: string;
}

export interface PayrollValidationReport {
  batchId: string;
  employeeName: string;
  employeeCode: string;
  payrollPeriod: string;
  totalPagesScanned: number;
  duplicatePagesDetected: number;
  totalAttendanceDatesDetected: number;
  totalValidRecords: number;
  totalQuestionableRecords: number;
  totalDuplicateRecords: number;
  totalMissingEntries: number;
  totalRegularHours: number;
  totalOvertimeHours: number;
  totalUndertimeMinutes: number;
  hourlyRate: number;
  overtimeMultiplier: number;
  grossRegularPay: number;
  grossOvertimePay: number;
  totalGrossPay: number;
  issues: ValidationIssue[];
  hasUnresolvedErrors: boolean;
}

export interface PayrollRunRecord {
  id: string;
  batchId: string;
  employeeId: string;
  employeeName: string;
  payrollPeriod: string;
  totalPagesScanned: number;
  totalDatesDetected: number;
  validRecords: number;
  questionableRecords: number;
  duplicateRecords: number;
  missingEntries: number;
  totalRegularHours: number;
  totalOvertimeHours: number;
  totalUndertimeMinutes: number;
  hourlyRate: number;
  grossRegularPay: number;
  grossOvertimePay: number;
  totalGrossPay: number;
  unresolvedWarningsCount: number;
  confirmedWithWarnings: boolean;
  confirmedBy: string;
  finalizedAt: string;
}

export interface OcrEngineConfig {
  activeEngine: 'tesseract_local' | 'vision_rest_api';
  visionEndpointUrl: string;
  visionApiKey: string;
  visionModel: string;
  defaultHourlyRate: number;
  defaultOvertimeMultiplier: number;
  standardDailyHours: number;
}
