import type { AttendanceEntry, DtrBatch, DtrPage } from '../types/dtr';
import { DEFAULT_PREPROCESSING } from './imagePreprocessor';

function renderCscForm48Canvas(): string {
  const w = 680;
  const h = 920;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 13px sans-serif';
  ctx.fillText('CSC FORM No. 48', 260, 36);
  ctx.font = 'bold 20px serif';
  ctx.fillText('DAILY TIME RECORD', 225, 62);

  ctx.font = '14px sans-serif';
  ctx.fillText('Name:  DELA CRUZ, JUAN M.', 60, 102);
  ctx.fillText('For the month of:  January, 2021', 60, 128);

  const startY = 160;
  const rowH = 38;
  const cols = [40, 100, 210, 320, 430, 540, 640];

  // Header
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(40, startY, 600, rowH);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 1.2;
  ctx.strokeRect(40, startY, 600, rowH);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 12px sans-serif';
  const headers = ['DAY', 'AM Arrival', 'AM Dep.', 'PM Arrival', 'PM Dep.', 'Undertime'];
  headers.forEach((hd, i) => ctx.fillText(hd, cols[i] + 8, startY + 24));

  const sampleRows = [
    ['1', '6:40', '12:03', '12:58', '5:35', ''],
    ['2', 'Saturday', '', '', '', ''],
    ['3', 'Sunday', '', '', '', ''],
    ['4', '6:49', '12:01', '12:57', '5:40', ''],
    ['5', '6:40', '12:03', '12:59', '6:00', ''],
    ['6', '6:50', '12:01', '12:56', '5:40', ''],
    ['7', '6:30', '12:02', '12:58', '5:43', ''],
    ['8', '6:45', '12:03', '12:56', '5:39', ''],
  ];

  ctx.font = '13px monospace';
  sampleRows.forEach((r, idx) => {
    const y = startY + (idx + 1) * rowH;
    if (r[1] === 'Saturday' || r[1] === 'Sunday') {
      ctx.fillStyle = '#cbd5e1';
      ctx.fillRect(40, y, 600, rowH);
    }
    ctx.strokeRect(40, y, 600, rowH);
    for (let c = 1; c < cols.length - 1; c++) {
      ctx.beginPath();
      ctx.moveTo(cols[c], startY);
      ctx.lineTo(cols[c], y + rowH);
      ctx.stroke();
    }
    ctx.fillStyle = '#1e293b';
    r.forEach((val, ci) => {
      ctx.fillText(val, cols[ci] + 10, y + 24);
    });
  });

  return canvas.toDataURL('image/png');
}

export function createDemoBatch(demoType: 'csc_form_48' | 'biometric_multipage'): {
  batch: DtrBatch;
  pages: DtrPage[];
  entries: AttendanceEntry[];
} {
  const now = new Date().toISOString();
  const batchId = `batch-demo-${Date.now().toString(36)}`;

  if (demoType === 'csc_form_48') {
    const pageId = `page-demo-${Date.now().toString(36)}`;
    const imgUrl = renderCscForm48Canvas();

    const batch: DtrBatch = {
      id: batchId,
      employeeId: 'EMP-2021-048',
      employeeName: 'DELA CRUZ, JUAN M.',
      employeeCode: 'EMP-2021-048',
      payrollPeriodLabel: 'January 2021',
      periodMonth: 1,
      periodYear: 2021,
      status: 'in_review',
      templateId: 'tpl-csc-form-48',
      totalPages: 1,
      createdAt: now,
      updatedAt: now,
    };

    const page: DtrPage = {
      id: pageId,
      batchId,
      pageNumber: 1,
      detectedPageLabel: 'Page 1 of 1',
      originalFilename: 'CSC_Form_48_Jan_2021_2up.jpg',
      mimeType: 'image/jpeg',
      fileHash: `demo-csc48-${batchId}`,
      originalDataUrl: imgUrl,
      processedDataUrl: imgUrl,
      width: 680,
      height: 920,
      documentType: 'csc_form_48',
      isTwoUp: true,
      isDuplicatePage: false,
      ocrEngineUsed: 'tesseract_local',
      averageConfidence: 93,
      detectedColumns: [
        { index: 0, rawHeader: 'DAY', mappedTo: 'day', confidence: 98, needsManualMapping: false },
        { index: 1, rawHeader: 'AM Arrival', mappedTo: 'am_in', confidence: 96, needsManualMapping: false },
        { index: 2, rawHeader: 'AM Departure', mappedTo: 'am_out', confidence: 95, needsManualMapping: false },
        { index: 3, rawHeader: 'PM Arrival', mappedTo: 'pm_in', confidence: 95, needsManualMapping: false },
        { index: 4, rawHeader: 'PM Departure', mappedTo: 'pm_out', confidence: 94, needsManualMapping: false },
        { index: 5, rawHeader: 'Undertime', mappedTo: 'undertime_minutes', confidence: 88, needsManualMapping: false },
      ],
      preprocessingConfig: DEFAULT_PREPROCESSING,
      rawTextPreview: 'CSC FORM No. 48 DAILY TIME RECORD — January, 2021',
      createdAt: now,
    };

    const rowsData = [
      { day: 1, dow: 'Friday', amIn: '6:40 AM', amOut: '12:03 PM', pmIn: '12:58 PM', pmOut: '5:35 PM', conf: 95 },
      { day: 2, dow: 'Saturday', amIn: '', amOut: '', pmIn: '', pmOut: '', conf: 99, wknd: true },
      { day: 3, dow: 'Sunday', amIn: '', amOut: '', pmIn: '', pmOut: '', conf: 99, wknd: true },
      { day: 4, dow: 'Monday', amIn: '6:49 AM', amOut: '12:01 PM', pmIn: '12:57 PM', pmOut: '5:40 PM', conf: 94 },
      { day: 5, dow: 'Tuesday', amIn: '6:40 AM', amOut: '12:03 PM', pmIn: '12:59 PM', pmOut: '6:00 PM', conf: 96 },
      { day: 6, dow: 'Wednesday', amIn: '6:50 AM', amOut: '12:01 PM', pmIn: '12:56 PM', pmOut: '5:40 PM', conf: 91 },
      { day: 7, dow: 'Thursday', amIn: '6:30 AM', amOut: '12:02 PM', pmIn: '12:58 PM', pmOut: '5:43 PM', conf: 74 },
      { day: 8, dow: 'Friday', amIn: '6:45 AM', amOut: '12:03 PM', pmIn: '12:56 PM', pmOut: '5:39 PM', conf: 93 },
    ];

    const entries: AttendanceEntry[] = rowsData.map((r, idx) => {
      const y = (160 + (idx + 1) * 38) / 920;
      const h = 38 / 920;
      return {
        id: `att-demo-${idx}-${Date.now().toString(36)}`,
        batchId,
        pageId,
        workDate: `2021-01-${String(r.day).padStart(2, '0')}`,
        rawDateLabel: String(r.day),
        dayOfWeek: r.dow,
        amIn: r.amIn,
        amOut: r.amOut,
        pmIn: r.pmIn,
        pmOut: r.pmOut,
        overtimeHours: 0,
        undertimeMinutes: 0,
        totalHours: 0,
        confidenceLevel: r.conf >= 82 ? 'high' : r.conf >= 60 ? 'medium' : 'low',
        confidenceScore: r.conf,
        fieldConfidences: { workDate: 98, amIn: r.conf, amOut: r.conf, pmIn: r.conf, pmOut: r.conf },
        boundingBoxes: {
          row: { x: 40 / 680, y, width: 600 / 680, height: h },
          workDate: { x: 40 / 680, y, width: 60 / 680, height: h },
          amIn: { x: 100 / 680, y, width: 110 / 680, height: h },
          amOut: { x: 210 / 680, y, width: 110 / 680, height: h },
          pmIn: { x: 320 / 680, y, width: 110 / 680, height: h },
          pmOut: { x: 430 / 680, y, width: 110 / 680, height: h },
        },
        isWeekendOrHoliday: Boolean(r.wknd),
        isDuplicateDate: false,
        isManuallyEdited: false,
        isExcluded: false,
        validationIssues: [],
        notes: r.wknd ? 'Weekend' : '',
      };
    });

    return { batch, pages: [page], entries };
  }

  // Multi-page Biometric + Validation Error Demo (demonstrates missing punch, out < in, low confidence, overlapping page date)
  const p1Id = `page-bio-1-${Date.now().toString(36)}`;
  const p2Id = `page-bio-2-${Date.now().toString(36)}`;
  const imgUrl = renderCscForm48Canvas();

  const batch: DtrBatch = {
    id: batchId,
    employeeId: 'BIO-1042',
    employeeName: 'SANTOS, MARIA CLARA',
    employeeCode: 'BIO-1042',
    payrollPeriodLabel: 'December 2026',
    periodMonth: 12,
    periodYear: 2026,
    status: 'in_review',
    templateId: 'tpl-biometric-standard',
    totalPages: 2,
    createdAt: now,
    updatedAt: now,
  };

  const pages: DtrPage[] = [
    {
      id: p1Id,
      batchId,
      pageNumber: 1,
      detectedPageLabel: 'Page 1 of 2',
      originalFilename: 'Biometric_Report_Dec_Page1.pdf',
      mimeType: 'application/pdf',
      fileHash: `demo-bio-p1-${batchId}`,
      originalDataUrl: imgUrl,
      processedDataUrl: imgUrl,
      width: 680,
      height: 920,
      documentType: 'biometric_report',
      isTwoUp: false,
      isDuplicatePage: false,
      ocrEngineUsed: 'pdf_text_layer',
      averageConfidence: 91,
      detectedColumns: [
        { index: 0, rawHeader: 'Date', mappedTo: 'date', confidence: 98, needsManualMapping: false },
        { index: 1, rawHeader: 'Clock In', mappedTo: 'am_in', confidence: 96, needsManualMapping: false },
        { index: 2, rawHeader: 'Break Out', mappedTo: 'am_out', confidence: 94, needsManualMapping: false },
        { index: 3, rawHeader: 'Break In', mappedTo: 'pm_in', confidence: 94, needsManualMapping: false },
        { index: 4, rawHeader: 'Clock Out', mappedTo: 'pm_out', confidence: 96, needsManualMapping: false },
      ],
      preprocessingConfig: DEFAULT_PREPROCESSING,
      rawTextPreview: 'BIOMETRIC ATTENDANCE LOG — Page 1 of 2',
      createdAt: now,
    },
    {
      id: p2Id,
      batchId,
      pageNumber: 2,
      detectedPageLabel: 'Page 2 of 2',
      originalFilename: 'Biometric_Report_Dec_Page2.pdf',
      mimeType: 'application/pdf',
      fileHash: `demo-bio-p2-${batchId}`,
      originalDataUrl: imgUrl,
      processedDataUrl: imgUrl,
      width: 680,
      height: 920,
      documentType: 'biometric_report',
      isTwoUp: false,
      isDuplicatePage: false,
      ocrEngineUsed: 'pdf_text_layer',
      averageConfidence: 88,
      detectedColumns: [
        { index: 0, rawHeader: 'Date', mappedTo: 'date', confidence: 98, needsManualMapping: false },
        { index: 1, rawHeader: 'Clock In', mappedTo: 'am_in', confidence: 96, needsManualMapping: false },
        { index: 2, rawHeader: 'Clock Out', mappedTo: 'pm_out', confidence: 96, needsManualMapping: false },
      ],
      preprocessingConfig: DEFAULT_PREPROCESSING,
      rawTextPreview: 'BIOMETRIC ATTENDANCE LOG — Page 2 of 2',
      createdAt: now,
    },
  ];

  const entries: AttendanceEntry[] = [
    {
      id: `att-bio-1-${Date.now().toString(36)}`,
      batchId,
      pageId: p1Id,
      workDate: '2026-12-01',
      rawDateLabel: 'Dec 1',
      dayOfWeek: 'Tuesday',
      amIn: '8:00 AM',
      amOut: '12:00 PM',
      pmIn: '1:00 PM',
      pmOut: '5:00 PM',
      overtimeHours: 0,
      undertimeMinutes: 0,
      totalHours: 8,
      confidenceLevel: 'high',
      confidenceScore: 96,
      fieldConfidences: { workDate: 98, amIn: 96, amOut: 95, pmIn: 96, pmOut: 97 },
      boundingBoxes: {},
      isWeekendOrHoliday: false,
      isDuplicateDate: false,
      isManuallyEdited: false,
      isExcluded: false,
      validationIssues: [],
      notes: '',
    },
    {
      id: `att-bio-2-${Date.now().toString(36)}`,
      batchId,
      pageId: p1Id,
      workDate: '2026-12-05',
      rawDateLabel: 'Dec 5',
      dayOfWeek: 'Saturday',
      amIn: '8:00 AM',
      amOut: '12:00 PM',
      pmIn: '5:30 PM',
      pmOut: '1:00 PM', // Intentionally earlier than PM In!
      overtimeHours: 0,
      undertimeMinutes: 0,
      totalHours: 4,
      confidenceLevel: 'medium',
      confidenceScore: 72,
      fieldConfidences: { workDate: 95, amIn: 90, amOut: 88, pmIn: 68, pmOut: 65 },
      boundingBoxes: {},
      isWeekendOrHoliday: false,
      isDuplicateDate: false,
      isManuallyEdited: false,
      isExcluded: false,
      validationIssues: [],
      notes: '',
    },
    {
      id: `att-bio-3-${Date.now().toString(36)}`,
      batchId,
      pageId: p1Id,
      workDate: '2026-12-08',
      rawDateLabel: 'Dec 8',
      dayOfWeek: 'Tuesday',
      amIn: '', // Missing morning time-in!
      amOut: '12:05 PM',
      pmIn: '1:00 PM',
      pmOut: '5:15 PM',
      overtimeHours: 0,
      undertimeMinutes: 0,
      totalHours: 4.25,
      confidenceLevel: 'low',
      confidenceScore: 48,
      fieldConfidences: { workDate: 92, amIn: 20, amOut: 85, pmIn: 88, pmOut: 90 },
      boundingBoxes: {},
      isWeekendOrHoliday: false,
      isDuplicateDate: false,
      isManuallyEdited: false,
      isExcluded: false,
      validationIssues: [],
      notes: '',
    },
    {
      id: `att-bio-4-${Date.now().toString(36)}`,
      batchId,
      pageId: p1Id,
      workDate: '2026-12-10',
      rawDateLabel: 'Dec 10',
      dayOfWeek: 'Thursday',
      amIn: '8:05 AM',
      amOut: '12:00 PM',
      pmIn: '1:00 PM',
      pmOut: '6:30 PM',
      overtimeHours: 1.42,
      undertimeMinutes: 0,
      totalHours: 9.42,
      confidenceLevel: 'high',
      confidenceScore: 95,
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
      id: `att-bio-5-${Date.now().toString(36)}`,
      batchId,
      pageId: p2Id,
      workDate: '2026-12-10', // Overlapping date from Page 2!
      rawDateLabel: 'Dec 10',
      dayOfWeek: 'Thursday',
      amIn: '8:05 AM',
      amOut: '12:00 PM',
      pmIn: '1:00 PM',
      pmOut: '6:30 PM',
      overtimeHours: 0,
      undertimeMinutes: 0,
      totalHours: 0,
      confidenceLevel: 'high',
      confidenceScore: 95,
      fieldConfidences: {},
      boundingBoxes: {},
      isWeekendOrHoliday: false,
      isDuplicateDate: true,
      isManuallyEdited: false,
      isExcluded: true,
      validationIssues: [],
      notes: '',
    },
  ];

  return { batch, pages, entries };
}
