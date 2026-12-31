import type {
  AttendanceEntry,
  DtrBatch,
  DtrPage,
  DtrTemplate,
  OcrEngineConfig,
  PayrollRunRecord,
} from '../types/dtr';
import { sqliteEngine } from './sqliteEngine';

const DEFAULT_SETTINGS: OcrEngineConfig = {
  activeEngine: 'tesseract_local',
  visionEndpointUrl: '',
  visionApiKey: '',
  visionModel: 'gemini-2.5-flash',
  defaultHourlyRate: 125,
  defaultOvertimeMultiplier: 1.25,
  standardDailyHours: 8,
};

function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const dtrRepository = {
  // ---------------- SETTINGS ----------------
  async getSettings(): Promise<OcrEngineConfig> {
    const rows = await sqliteEngine.query<{ key: string; value: string }>(
      'SELECT key, value FROM app_settings'
    );
    const map = new Map(rows.map((r) => [r.key, r.value]));
    return {
      activeEngine:
        (map.get('activeEngine') as OcrEngineConfig['activeEngine']) || DEFAULT_SETTINGS.activeEngine,
      visionEndpointUrl: map.get('visionEndpointUrl') ?? DEFAULT_SETTINGS.visionEndpointUrl,
      visionApiKey: map.get('visionApiKey') ?? DEFAULT_SETTINGS.visionApiKey,
      visionModel: map.get('visionModel') ?? DEFAULT_SETTINGS.visionModel,
      defaultHourlyRate: Number(map.get('defaultHourlyRate') ?? DEFAULT_SETTINGS.defaultHourlyRate),
      defaultOvertimeMultiplier: Number(
        map.get('defaultOvertimeMultiplier') ?? DEFAULT_SETTINGS.defaultOvertimeMultiplier
      ),
      standardDailyHours: Number(
        map.get('standardDailyHours') ?? DEFAULT_SETTINGS.standardDailyHours
      ),
    };
  },

  async saveSettings(config: OcrEngineConfig): Promise<void> {
    const entries: Array<[string, string]> = [
      ['activeEngine', config.activeEngine],
      ['visionEndpointUrl', config.visionEndpointUrl],
      ['visionApiKey', config.visionApiKey],
      ['visionModel', config.visionModel],
      ['defaultHourlyRate', String(config.defaultHourlyRate)],
      ['defaultOvertimeMultiplier', String(config.defaultOvertimeMultiplier)],
      ['standardDailyHours', String(config.standardDailyHours)],
    ];
    for (const [k, v] of entries) {
      await sqliteEngine.execute(
        'INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
        [k, v]
      );
    }
  },

  // ---------------- TEMPLATES ----------------
  async listTemplates(): Promise<DtrTemplate[]> {
    const rows = await sqliteEngine.query<Record<string, unknown>>(
      'SELECT * FROM dtr_templates ORDER BY updated_at DESC'
    );
    return rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      companyName: String(r.company_name ?? ''),
      formatType: String(r.format_type) as DtrTemplate['formatType'],
      isTwoUp: Number(r.is_two_up) === 1,
      columnMapping: safeJsonParse(String(r.column_mapping_json), {}),
      headerSignatures: safeJsonParse(String(r.header_signatures_json), []),
      timeFormatHint: (String(r.time_format_hint || 'auto') as DtrTemplate['timeFormatHint']),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  },

  async saveTemplate(tpl: DtrTemplate): Promise<void> {
    await sqliteEngine.execute(
      `INSERT INTO dtr_templates
        (id, name, company_name, format_type, is_two_up, column_mapping_json, header_signatures_json, time_format_hint, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
        name = excluded.name,
        company_name = excluded.company_name,
        format_type = excluded.format_type,
        is_two_up = excluded.is_two_up,
        column_mapping_json = excluded.column_mapping_json,
        header_signatures_json = excluded.header_signatures_json,
        time_format_hint = excluded.time_format_hint,
        updated_at = excluded.updated_at`,
      [
        tpl.id,
        tpl.name,
        tpl.companyName,
        tpl.formatType,
        tpl.isTwoUp ? 1 : 0,
        JSON.stringify(tpl.columnMapping),
        JSON.stringify(tpl.headerSignatures),
        tpl.timeFormatHint,
        tpl.createdAt,
        tpl.updatedAt,
      ]
    );
  },

  async deleteTemplate(id: string): Promise<void> {
    await sqliteEngine.execute('DELETE FROM dtr_templates WHERE id = ?', [id]);
  },

  // ---------------- BATCHES ----------------
  async listBatches(): Promise<DtrBatch[]> {
    const rows = await sqliteEngine.query<Record<string, unknown>>(
      'SELECT * FROM dtr_batches ORDER BY updated_at DESC'
    );
    return rows.map((r) => ({
      id: String(r.id),
      employeeId: String(r.employee_id ?? ''),
      employeeName: String(r.employee_name ?? ''),
      employeeCode: String(r.employee_code ?? ''),
      payrollPeriodLabel: String(r.payroll_period_label ?? ''),
      periodMonth: Number(r.period_month),
      periodYear: Number(r.period_year),
      status: String(r.status) as DtrBatch['status'],
      templateId: r.template_id ? String(r.template_id) : undefined,
      totalPages: Number(r.total_pages ?? 0),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    }));
  },

  async saveBatch(batch: DtrBatch): Promise<void> {
    await sqliteEngine.execute(
      `INSERT INTO dtr_batches
        (id, employee_id, employee_name, employee_code, payroll_period_label, period_month, period_year, status, template_id, total_pages, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
        employee_id = excluded.employee_id,
        employee_name = excluded.employee_name,
        employee_code = excluded.employee_code,
        payroll_period_label = excluded.payroll_period_label,
        period_month = excluded.period_month,
        period_year = excluded.period_year,
        status = excluded.status,
        template_id = excluded.template_id,
        total_pages = excluded.total_pages,
        updated_at = excluded.updated_at`,
      [
        batch.id,
        batch.employeeId,
        batch.employeeName,
        batch.employeeCode,
        batch.payrollPeriodLabel,
        batch.periodMonth,
        batch.periodYear,
        batch.status,
        batch.templateId ?? null,
        batch.totalPages,
        batch.createdAt,
        batch.updatedAt,
      ]
    );
  },

  async deleteBatch(batchId: string): Promise<void> {
    await sqliteEngine.execute('DELETE FROM attendance_entries WHERE batch_id = ?', [batchId]);
    await sqliteEngine.execute('DELETE FROM dtr_pages WHERE batch_id = ?', [batchId]);
    await sqliteEngine.execute('DELETE FROM payroll_runs WHERE batch_id = ?', [batchId]);
    await sqliteEngine.execute('DELETE FROM dtr_batches WHERE id = ?', [batchId]);
  },

  // ---------------- PAGES ----------------
  async listPagesByBatch(batchId: string): Promise<DtrPage[]> {
    const rows = await sqliteEngine.query<Record<string, unknown>>(
      'SELECT * FROM dtr_pages WHERE batch_id = ? ORDER BY page_number ASC',
      [batchId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      batchId: String(r.batch_id),
      pageNumber: Number(r.page_number),
      detectedPageLabel: String(r.detected_page_label ?? ''),
      originalFilename: String(r.original_filename),
      mimeType: String(r.mime_type),
      fileHash: String(r.file_hash),
      originalDataUrl: String(r.original_data_url),
      processedDataUrl: String(r.processed_data_url),
      width: Number(r.width ?? 0),
      height: Number(r.height ?? 0),
      documentType: String(r.document_type ?? 'unknown') as DtrPage['documentType'],
      isTwoUp: Number(r.is_two_up) === 1,
      isDuplicatePage: Number(r.is_duplicate_page) === 1,
      duplicateOfPageId: r.duplicate_of_page_id ? String(r.duplicate_of_page_id) : undefined,
      ocrEngineUsed: String(r.ocr_engine_used ?? 'tesseract_local'),
      averageConfidence: Number(r.average_confidence ?? 0),
      detectedColumns: safeJsonParse(String(r.detected_columns_json), []),
      preprocessingConfig: safeJsonParse(String(r.preprocessing_config_json), {
        autoCrop: true,
        autoDeskew: true,
        rotationDeg: 0,
        brightness: 0,
        contrast: 15,
        grayscale: true,
        binarize: false,
        binarizeThreshold: 160,
        cropTwoUpLeftHalf: false,
      }),
      rawTextPreview: String(r.raw_text_preview ?? ''),
      createdAt: String(r.created_at),
    }));
  },

  async savePage(page: DtrPage): Promise<void> {
    await sqliteEngine.execute(
      `INSERT INTO dtr_pages
        (id, batch_id, page_number, detected_page_label, original_filename, mime_type, file_hash, original_data_url, processed_data_url, width, height, document_type, is_two_up, is_duplicate_page, duplicate_of_page_id, ocr_engine_used, average_confidence, detected_columns_json, preprocessing_config_json, raw_text_preview, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
        page_number = excluded.page_number,
        detected_page_label = excluded.detected_page_label,
        processed_data_url = excluded.processed_data_url,
        document_type = excluded.document_type,
        is_two_up = excluded.is_two_up,
        is_duplicate_page = excluded.is_duplicate_page,
        duplicate_of_page_id = excluded.duplicate_of_page_id,
        average_confidence = excluded.average_confidence,
        detected_columns_json = excluded.detected_columns_json,
        preprocessing_config_json = excluded.preprocessing_config_json,
        raw_text_preview = excluded.raw_text_preview`,
      [
        page.id,
        page.batchId,
        page.pageNumber,
        page.detectedPageLabel,
        page.originalFilename,
        page.mimeType,
        page.fileHash,
        page.originalDataUrl,
        page.processedDataUrl,
        page.width,
        page.height,
        page.documentType,
        page.isTwoUp ? 1 : 0,
        page.isDuplicatePage ? 1 : 0,
        page.duplicateOfPageId ?? null,
        page.ocrEngineUsed,
        page.averageConfidence,
        JSON.stringify(page.detectedColumns),
        JSON.stringify(page.preprocessingConfig),
        page.rawTextPreview,
        page.createdAt,
      ]
    );
  },

  // ---------------- ATTENDANCE ENTRIES ----------------
  async listEntriesByBatch(batchId: string): Promise<AttendanceEntry[]> {
    const rows = await sqliteEngine.query<Record<string, unknown>>(
      'SELECT * FROM attendance_entries WHERE batch_id = ? ORDER BY work_date ASC, rowid ASC',
      [batchId]
    );
    return rows.map((r) => ({
      id: String(r.id),
      batchId: String(r.batch_id),
      pageId: String(r.page_id),
      employeeId: String(r.employee_id ?? ''),
      workDate: String(r.work_date ?? ''),
      rawDateLabel: String(r.raw_date_label ?? ''),
      dayOfWeek: String(r.day_of_week ?? ''),
      amIn: String(r.am_in ?? ''),
      amOut: String(r.am_out ?? ''),
      pmIn: String(r.pm_in ?? ''),
      pmOut: String(r.pm_out ?? ''),
      overtimeHours: Number(r.overtime_hours ?? 0),
      undertimeMinutes: Number(r.undertime_minutes ?? 0),
      totalHours: Number(r.total_hours ?? 0),
      confidenceLevel: String(r.confidence_level) as AttendanceEntry['confidenceLevel'],
      confidenceScore: Number(r.confidence_score ?? 0),
      fieldConfidences: safeJsonParse(String(r.field_confidences_json), {}),
      boundingBoxes: safeJsonParse(String(r.bounding_boxes_json), {}),
      isWeekendOrHoliday: Number(r.is_weekend_or_holiday) === 1,
      isDuplicateDate: Number(r.is_duplicate_date) === 1,
      isManuallyEdited: Number(r.is_manually_edited) === 1,
      isExcluded: Number(r.is_excluded) === 1,
      validationIssues: safeJsonParse(String(r.validation_issues_json), []),
      notes: String(r.notes ?? ''),
    }));
  },

  async replaceEntriesForBatch(batchId: string, entries: AttendanceEntry[]): Promise<void> {
    await sqliteEngine.execute('DELETE FROM attendance_entries WHERE batch_id = ?', [batchId]);
    const now = new Date().toISOString();
    for (const e of entries) {
      await sqliteEngine.execute(
        `INSERT INTO attendance_entries
          (id, batch_id, page_id, employee_id, work_date, raw_date_label, day_of_week, am_in, am_out, pm_in, pm_out, overtime_hours, undertime_minutes, total_hours, confidence_level, confidence_score, field_confidences_json, bounding_boxes_json, is_weekend_or_holiday, is_duplicate_date, is_manually_edited, is_excluded, validation_issues_json, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          e.id,
          e.batchId,
          e.pageId,
          e.employeeId ?? '',
          e.workDate,
          e.rawDateLabel,
          e.dayOfWeek,
          e.amIn,
          e.amOut,
          e.pmIn,
          e.pmOut,
          e.overtimeHours,
          e.undertimeMinutes,
          e.totalHours,
          e.confidenceLevel,
          e.confidenceScore,
          JSON.stringify(e.fieldConfidences),
          JSON.stringify(e.boundingBoxes),
          e.isWeekendOrHoliday ? 1 : 0,
          e.isDuplicateDate ? 1 : 0,
          e.isManuallyEdited ? 1 : 0,
          e.isExcluded ? 1 : 0,
          JSON.stringify(e.validationIssues),
          e.notes,
          now,
          now,
        ]
      );
    }
  },

  // ---------------- PAYROLL RUNS ----------------
  async savePayrollRun(run: PayrollRunRecord): Promise<void> {
    await sqliteEngine.execute(
      `INSERT INTO payroll_runs
        (id, batch_id, employee_id, employee_name, payroll_period, total_pages_scanned, total_dates_detected, valid_records, questionable_records, duplicate_records, missing_entries, total_regular_hours, total_overtime_hours, total_undertime_minutes, hourly_rate, gross_regular_pay, gross_overtime_pay, total_gross_pay, unresolved_warnings_count, confirmed_with_warnings, confirmed_by, finalized_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        run.id,
        run.batchId,
        run.employeeId,
        run.employeeName,
        run.payrollPeriod,
        run.totalPagesScanned,
        run.totalDatesDetected,
        run.validRecords,
        run.questionableRecords,
        run.duplicateRecords,
        run.missingEntries,
        run.totalRegularHours,
        run.totalOvertimeHours,
        run.totalUndertimeMinutes,
        run.hourlyRate,
        run.grossRegularPay,
        run.grossOvertimePay,
        run.totalGrossPay,
        run.unresolvedWarningsCount,
        run.confirmedWithWarnings ? 1 : 0,
        run.confirmedBy,
        run.finalizedAt,
      ]
    );
  },

  async listPayrollRuns(): Promise<PayrollRunRecord[]> {
    const rows = await sqliteEngine.query<Record<string, unknown>>(
      'SELECT * FROM payroll_runs ORDER BY finalized_at DESC'
    );
    return rows.map((r) => ({
      id: String(r.id),
      batchId: String(r.batch_id),
      employeeId: String(r.employee_id ?? ''),
      employeeName: String(r.employee_name),
      payrollPeriod: String(r.payroll_period),
      totalPagesScanned: Number(r.total_pages_scanned),
      totalDatesDetected: Number(r.total_dates_detected),
      validRecords: Number(r.valid_records),
      questionableRecords: Number(r.questionable_records),
      duplicateRecords: Number(r.duplicate_records),
      missingEntries: Number(r.missing_entries),
      totalRegularHours: Number(r.total_regular_hours),
      totalOvertimeHours: Number(r.total_overtime_hours),
      totalUndertimeMinutes: Number(r.total_undertime_minutes),
      hourlyRate: Number(r.hourly_rate),
      grossRegularPay: Number(r.gross_regular_pay),
      grossOvertimePay: Number(r.gross_overtime_pay),
      totalGrossPay: Number(r.total_gross_pay),
      unresolvedWarningsCount: Number(r.unresolved_warnings_count),
      confirmedWithWarnings: Number(r.confirmed_with_warnings) === 1,
      confirmedBy: String(r.confirmed_by),
      finalizedAt: String(r.finalized_at),
    }));
  },
};
