/**
 * SQLite DDL schema used identically across:
 * 1. Native Android/iOS SQLite via @capacitor-community/sqlite (built into the phone when installed)
 * 2. Offline PWA / Web / Node via sql.js (SQLite WASM persisted in IndexedDB)
 */
export const SQLITE_SCHEMA_VERSION = 1;

export const SQLITE_SCHEMA_STATEMENTS: string[] = [
  `PRAGMA foreign_keys = ON;`,

  `CREATE TABLE IF NOT EXISTS employees (
    id TEXT PRIMARY KEY,
    employee_code TEXT DEFAULT '',
    full_name TEXT NOT NULL,
    department TEXT DEFAULT '',
    position TEXT DEFAULT '',
    hourly_rate REAL DEFAULT 100.0,
    overtime_multiplier REAL DEFAULT 1.25,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS dtr_templates (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    company_name TEXT DEFAULT '',
    format_type TEXT NOT NULL,
    is_two_up INTEGER DEFAULT 0,
    column_mapping_json TEXT NOT NULL,
    header_signatures_json TEXT NOT NULL,
    time_format_hint TEXT DEFAULT 'auto',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS dtr_batches (
    id TEXT PRIMARY KEY,
    employee_id TEXT DEFAULT '',
    employee_name TEXT DEFAULT '',
    employee_code TEXT DEFAULT '',
    payroll_period_label TEXT DEFAULT '',
    period_month INTEGER NOT NULL,
    period_year INTEGER NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_review',
    template_id TEXT,
    total_pages INTEGER DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );`,

  `CREATE TABLE IF NOT EXISTS dtr_pages (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    page_number INTEGER NOT NULL,
    detected_page_label TEXT DEFAULT '',
    original_filename TEXT NOT NULL,
    mime_type TEXT NOT NULL,
    file_hash TEXT NOT NULL,
    original_data_url TEXT NOT NULL,
    processed_data_url TEXT NOT NULL,
    width INTEGER DEFAULT 0,
    height INTEGER DEFAULT 0,
    document_type TEXT DEFAULT 'unknown',
    is_two_up INTEGER DEFAULT 0,
    is_duplicate_page INTEGER DEFAULT 0,
    duplicate_of_page_id TEXT,
    ocr_engine_used TEXT DEFAULT 'tesseract_local',
    average_confidence REAL DEFAULT 0,
    detected_columns_json TEXT DEFAULT '[]',
    preprocessing_config_json TEXT DEFAULT '{}',
    raw_text_preview TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    FOREIGN KEY (batch_id) REFERENCES dtr_batches(id) ON DELETE CASCADE
  );`,

  `CREATE TABLE IF NOT EXISTS attendance_entries (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    page_id TEXT NOT NULL,
    employee_id TEXT DEFAULT '',
    work_date TEXT DEFAULT '',
    raw_date_label TEXT DEFAULT '',
    day_of_week TEXT DEFAULT '',
    am_in TEXT DEFAULT '',
    am_out TEXT DEFAULT '',
    pm_in TEXT DEFAULT '',
    pm_out TEXT DEFAULT '',
    overtime_hours REAL DEFAULT 0,
    undertime_minutes REAL DEFAULT 0,
    total_hours REAL DEFAULT 0,
    confidence_level TEXT NOT NULL DEFAULT 'medium',
    confidence_score REAL DEFAULT 50,
    field_confidences_json TEXT DEFAULT '{}',
    bounding_boxes_json TEXT DEFAULT '{}',
    is_weekend_or_holiday INTEGER DEFAULT 0,
    is_duplicate_date INTEGER DEFAULT 0,
    is_manually_edited INTEGER DEFAULT 0,
    is_excluded INTEGER DEFAULT 0,
    validation_issues_json TEXT DEFAULT '[]',
    notes TEXT DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (batch_id) REFERENCES dtr_batches(id) ON DELETE CASCADE,
    FOREIGN KEY (page_id) REFERENCES dtr_pages(id) ON DELETE CASCADE
  );`,

  `CREATE TABLE IF NOT EXISTS payroll_runs (
    id TEXT PRIMARY KEY,
    batch_id TEXT NOT NULL,
    employee_id TEXT DEFAULT '',
    employee_name TEXT NOT NULL,
    payroll_period TEXT NOT NULL,
    total_pages_scanned INTEGER DEFAULT 0,
    total_dates_detected INTEGER DEFAULT 0,
    valid_records INTEGER DEFAULT 0,
    questionable_records INTEGER DEFAULT 0,
    duplicate_records INTEGER DEFAULT 0,
    missing_entries INTEGER DEFAULT 0,
    total_regular_hours REAL DEFAULT 0,
    total_overtime_hours REAL DEFAULT 0,
    total_undertime_minutes REAL DEFAULT 0,
    hourly_rate REAL DEFAULT 100,
    gross_regular_pay REAL DEFAULT 0,
    gross_overtime_pay REAL DEFAULT 0,
    total_gross_pay REAL DEFAULT 0,
    unresolved_warnings_count INTEGER DEFAULT 0,
    confirmed_with_warnings INTEGER DEFAULT 0,
    confirmed_by TEXT DEFAULT 'Payroll Officer',
    finalized_at TEXT NOT NULL,
    FOREIGN KEY (batch_id) REFERENCES dtr_batches(id) ON DELETE CASCADE
  );`,

  `CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );`,

  `CREATE INDEX IF NOT EXISTS idx_dtr_pages_batch ON dtr_pages(batch_id);`,
  `CREATE INDEX IF NOT EXISTS idx_dtr_pages_hash ON dtr_pages(file_hash);`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_batch ON attendance_entries(batch_id);`,
  `CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_entries(work_date);`,
  `CREATE INDEX IF NOT EXISTS idx_payroll_batch ON payroll_runs(batch_id);`,
];

export const DEFAULT_BUILTIN_TEMPLATES = [
  {
    id: 'tpl-csc-form-48',
    name: 'CSC Form 48 (Philippine Government DTR)',
    companyName: 'Civil Service Commission / Government Standard',
    formatType: 'csc_form_48',
    isTwoUp: 1,
    columnMapping: {
      Day: 'day',
      'AM Arrival': 'am_in',
      'AM Departure': 'am_out',
      'PM Arrival': 'pm_in',
      'PM Departure': 'pm_out',
      'Over/Undertime Hours': 'undertime_hours',
      'Over/Undertime Min.': 'undertime_minutes',
    },
    headerSignatures: ['CSC FORM', 'DAILY TIME RECORD', 'ARRIVAL', 'DEPARTURE', 'UNDERTIME'],
    timeFormatHint: '12h',
  },
  {
    id: 'tpl-biometric-standard',
    name: 'Biometric Attendance Machine Report (ZKTeco / FingerTec)',
    companyName: 'Standard Biometric Export',
    formatType: 'biometric_report',
    isTwoUp: 0,
    columnMapping: {
      Date: 'date',
      'Clock In': 'am_in',
      'Break Out': 'am_out',
      'Break In': 'pm_in',
      'Clock Out': 'pm_out',
      OT: 'overtime',
      'Total Hours': 'total_hours',
    },
    headerSignatures: ['BIOMETRIC', 'CLOCK IN', 'CLOCK OUT', 'ATTENDANCE LOG', 'DEVICE'],
    timeFormatHint: '24h',
  },
  {
    id: 'tpl-private-company-dtr',
    name: 'Private Company Time Sheet (AM/PM)',
    companyName: 'Standard Private Corporate Template',
    formatType: 'private_form',
    isTwoUp: 0,
    columnMapping: {
      Date: 'date',
      'Morning In': 'am_in',
      'Morning Out': 'am_out',
      'Afternoon In': 'pm_in',
      'Afternoon Out': 'pm_out',
      Overtime: 'overtime',
      'Total Hours': 'total_hours',
    },
    headerSignatures: ['TIME SHEET', 'MORNING IN', 'AFTERNOON OUT', 'OVERTIME', 'TOTAL HOURS'],
    timeFormatHint: 'auto',
  },
] as const;
