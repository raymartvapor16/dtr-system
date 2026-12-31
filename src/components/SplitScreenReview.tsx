import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookmarkPlus,
  CheckCircle2,
  Columns,
  Eye,
  FileCheck2,
  Plus,
  ShieldAlert,
  Trash2,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import type {
  AttendanceEntry,
  BoundingBox,
  CanonicalColumnKey,
  DetectedColumn,
  DtrBatch,
  DtrPage,
  DtrTemplate,
  ValidationIssue,
} from '../types/dtr';
import { getMonthName } from '../services/timeParser';

interface SplitScreenReviewProps {
  batch: DtrBatch;
  pages: DtrPage[];
  entries: AttendanceEntry[];
  batchLevelIssues: ValidationIssue[];
  templates: DtrTemplate[];
  onUpdateBatchMeta: (patch: Partial<DtrBatch>) => void;
  onUpdateEntry: (entryId: string, patch: Partial<AttendanceEntry>) => void;
  onAddEntry: (pageId: string) => void;
  onDeleteEntry: (entryId: string) => void;
  onRemapColumns: (pageId: string, newColumns: DetectedColumn[]) => void;
  onSaveAsTemplate: (name: string, companyName: string, page: DtrPage) => void;
  onOpenPayrollReport: () => void;
}

const CANONICAL_OPTIONS: Array<{ value: CanonicalColumnKey; label: string }> = [
  { value: 'date', label: 'Date' },
  { value: 'day', label: 'Day (1-31)' },
  { value: 'am_in', label: 'AM In / Morning In' },
  { value: 'am_out', label: 'AM Out / Morning Out' },
  { value: 'pm_in', label: 'PM In / Afternoon In' },
  { value: 'pm_out', label: 'PM Out / Time Out' },
  { value: 'overtime', label: 'Overtime' },
  { value: 'undertime_hours', label: 'Undertime Hours' },
  { value: 'undertime_minutes', label: 'Undertime Min.' },
  { value: 'total_hours', label: 'Total Hours' },
  { value: 'remarks', label: 'Remarks' },
  { value: 'ignore', label: 'Ignore Column' },
];

export const SplitScreenReview: React.FC<SplitScreenReviewProps> = ({
  batch,
  pages,
  entries,
  batchLevelIssues,
  templates,
  onUpdateBatchMeta,
  onUpdateEntry,
  onAddEntry,
  onDeleteEntry,
  onRemapColumns,
  onSaveAsTemplate,
  onOpenPayrollReport,
}) => {
  const [selectedPageIdx, setSelectedPageIdx] = useState(0);
  const [viewProcessed, setViewProcessed] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [activeHighlight, setActiveHighlight] = useState<{
    entryId: string;
    field?: string;
    bbox?: BoundingBox;
    rowBbox?: BoundingBox;
  } | null>(null);
  const [showColumnMapper, setShowColumnMapper] = useState(false);
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [tplName, setTplName] = useState('');
  const [tplCompany, setTplCompany] = useState('');
  const [filterMode, setFilterMode] = useState<'all' | 'issues' | 'low_conf'>('all');

  const currentPage = pages[Math.min(selectedPageIdx, Math.max(0, pages.length - 1))];

  const filteredEntries = useMemo(() => {
    return entries.filter((e) => {
      if (filterMode === 'issues') return e.validationIssues.length > 0 || e.isDuplicateDate;
      if (filterMode === 'low_conf') return e.confidenceLevel !== 'high' && !e.isManuallyEdited;
      return true;
    });
  }, [entries, filterMode]);

  const totalIssuesCount =
    batchLevelIssues.length + entries.reduce((acc, e) => acc + e.validationIssues.length, 0);

  const liveTotals = useMemo(() => {
    let daysWorked = 0;
    let totalHrs = 0;
    let totalOt = 0;
    let totalUt = 0;
    for (const e of entries) {
      if (e.isExcluded || e.isDuplicateDate) continue;
      if (e.amIn || e.amOut || e.pmIn || e.pmOut) {
        daysWorked++;
        totalHrs += e.totalHours;
        totalOt += e.overtimeHours;
        totalUt += e.undertimeMinutes;
      }
    }
    return {
      daysWorked,
      totalHrs: Math.round(totalHrs * 100) / 100,
      totalOt: Math.round(totalOt * 100) / 100,
      totalUt,
    };
  }, [entries]);

  const needsManualMapping = currentPage?.detectedColumns.some((c) => c.needsManualMapping);

  const selectCellHighlight = (
    entry: AttendanceEntry,
    field: keyof AttendanceEntry['boundingBoxes']
  ) => {
    // Switch left viewer to the page this entry came from
    const pIdx = pages.findIndex((p) => p.id === entry.pageId);
    if (pIdx >= 0 && pIdx !== selectedPageIdx) {
      setSelectedPageIdx(pIdx);
    }
    setActiveHighlight({
      entryId: entry.id,
      field,
      bbox: entry.boundingBoxes[field] ?? entry.boundingBoxes.row,
      rowBbox: entry.boundingBoxes.row,
    });
  };

  const confidenceBadge = (entry: AttendanceEntry) => {
    if (entry.isManuallyEdited) {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[11px] font-semibold text-blue-800">
          Verified
        </span>
      );
    }
    if (entry.confidenceLevel === 'high') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
          High ({entry.confidenceScore}%)
        </span>
      );
    }
    if (entry.confidenceLevel === 'medium') {
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
          Medium ({entry.confidenceScore}%)
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">
        Low ({entry.confidenceScore}%)
      </span>
    );
  };

  return (
    <div className="space-y-4">
      {/* Top Batch Metadata & Action Bar */}
      <div className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 flex-1 min-w-[260px]">
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Employee Name
              </label>
              <input
                type="text"
                value={batch.employeeName}
                placeholder="Enter employee name..."
                onChange={(e) => onUpdateBatchMeta({ employeeName: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm font-medium focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Employee ID
              </label>
              <input
                type="text"
                value={batch.employeeCode}
                placeholder="e.g. EMP-001"
                onChange={(e) => onUpdateBatchMeta({ employeeCode: e.target.value })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm focus:border-blue-500 focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Payroll Month / Year
              </label>
              <div className="mt-1 flex gap-1.5">
                <select
                  value={batch.periodMonth}
                  onChange={(e) => {
                    const m = Number(e.target.value);
                    onUpdateBatchMeta({
                      periodMonth: m,
                      payrollPeriodLabel: `${getMonthName(m)} ${batch.periodYear}`,
                    });
                  }}
                  className="flex-1 rounded-lg border border-slate-300 px-2 py-1.5 text-sm bg-white"
                >
                  {Array.from({ length: 12 }, (_, i) => i + 1).map((m) => (
                    <option key={m} value={m}>
                      {getMonthName(m)}
                    </option>
                  ))}
                </select>
                <input
                  type="number"
                  value={batch.periodYear}
                  onChange={(e) => {
                    const y = Number(e.target.value) || new Date().getFullYear();
                    onUpdateBatchMeta({
                      periodYear: y,
                      payrollPeriodLabel: `${getMonthName(batch.periodMonth)} ${y}`,
                    });
                  }}
                  className="w-20 rounded-lg border border-slate-300 px-2 py-1.5 text-sm"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Matched DTR Template
              </label>
              <select
                value={batch.templateId ?? ''}
                onChange={(e) => onUpdateBatchMeta({ templateId: e.target.value || undefined })}
                className="mt-1 w-full rounded-lg border border-slate-300 px-2 py-1.5 text-sm bg-white"
              >
                <option value="">Auto-detected (Flexible Layout)</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowColumnMapper((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold cursor-pointer ${
                needsManualMapping
                  ? 'border-amber-400 bg-amber-50 text-amber-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Columns className="h-4 w-4" />
              Map Columns {needsManualMapping ? '(Action Needed)' : ''}
            </button>

            {currentPage && (
              <button
                type="button"
                onClick={() => {
                  setTplName(`${currentPage.documentType.replace(/_/g, ' ').toUpperCase()} Custom`);
                  setShowSaveTemplate((v) => !v);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <BookmarkPlus className="h-4 w-4" />
                Save Template
              </button>
            )}

            <button
              type="button"
              onClick={onOpenPayrollReport}
              className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 cursor-pointer"
            >
              <FileCheck2 className="h-4 w-4" />
              Validate &amp; Compute Payroll
            </button>
          </div>
        </div>

        {/* Batch-level issues */}
        {batchLevelIssues.length > 0 && (
          <div className="mt-3 space-y-1.5">
            {batchLevelIssues.map((issue) => (
              <div
                key={issue.id}
                className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900"
              >
                <AlertTriangle className="h-4 w-4 text-amber-600 shrink-0" />
                <span>{issue.message}</span>
              </div>
            ))}
          </div>
        )}

        {/* Save Template Inline Form */}
        {showSaveTemplate && currentPage && (
          <div className="mt-3 rounded-xl border border-blue-200 bg-blue-50/70 p-3 flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[180px]">
              <label className="block text-[11px] font-semibold text-blue-900">Template Name</label>
              <input
                type="text"
                value={tplName}
                onChange={(e) => setTplName(e.target.value)}
                placeholder="e.g. Company A - DTR Template 1"
                className="mt-1 w-full rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <div className="flex-1 min-w-[180px]">
              <label className="block text-[11px] font-semibold text-blue-900">Company / Agency</label>
              <input
                type="text"
                value={tplCompany}
                onChange={(e) => setTplCompany(e.target.value)}
                placeholder="e.g. ABC Corp / LGU"
                className="mt-1 w-full rounded-lg border border-blue-300 bg-white px-2.5 py-1.5 text-xs"
              />
            </div>
            <button
              type="button"
              onClick={() => {
                if (!tplName.trim()) return;
                onSaveAsTemplate(tplName.trim(), tplCompany.trim(), currentPage);
                setShowSaveTemplate(false);
              }}
              className="rounded-lg bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
            >
              Save to SQLite
            </button>
          </div>
        )}

        {/* Adaptive Column Mapping Drawer */}
        {showColumnMapper && currentPage && (
          <div className="mt-3 rounded-xl border border-slate-200 bg-slate-50 p-3">
            <div className="text-xs font-semibold text-slate-800 mb-2">
              Adaptive Column Recognition — Page {currentPage.pageNumber} ({currentPage.documentType})
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
              {currentPage.detectedColumns.map((col, idx) => (
                <div
                  key={`${col.index}-${idx}`}
                  className={`rounded-lg border p-2 bg-white ${
                    col.needsManualMapping ? 'border-amber-400' : 'border-slate-200'
                  }`}
                >
                  <div className="flex items-center justify-between text-[11px] text-slate-500 mb-1">
                    <span className="font-mono font-semibold text-slate-800 truncate">
                      &ldquo;{col.rawHeader}&rdquo;
                    </span>
                    <span>{col.confidence}%</span>
                  </div>
                  <select
                    value={col.mappedTo}
                    onChange={(e) => {
                      const updated = currentPage.detectedColumns.map((c, cIdx) =>
                        cIdx === idx
                          ? {
                              ...c,
                              mappedTo: e.target.value as CanonicalColumnKey,
                              confidence: 100,
                              needsManualMapping: false,
                            }
                          : c
                      );
                      onRemapColumns(currentPage.id, updated);
                    }}
                    className="w-full rounded border border-slate-300 px-2 py-1 text-xs bg-white"
                  >
                    {CANONICAL_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* SPLIT-SCREEN VISUAL DTR REVIEW */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
        {/* LEFT SIDE: Original / Preprocessed DTR Document with OCR Highlight Overlay */}
        <div className="xl:col-span-5 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden flex flex-col">
          <div className="border-b border-slate-200 bg-slate-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 flex-wrap">
              {pages.map((p, idx) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setSelectedPageIdx(idx)}
                  className={`rounded-lg px-2.5 py-1 text-xs font-semibold cursor-pointer ${
                    idx === selectedPageIdx
                      ? 'bg-blue-600 text-white'
                      : 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  P{p.pageNumber}
                  {p.isDuplicatePage ? ' (Dup)' : ''}
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setViewProcessed((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 cursor-pointer"
              >
                <Eye className="h-3.5 w-3.5" />
                {viewProcessed ? 'Preprocessed' : 'Original'}
              </button>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.6, +(z - 0.2).toFixed(1)))}
                className="rounded-lg border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="h-3.5 w-3.5" />
              </button>
              <span className="text-[11px] font-mono text-slate-600 w-10 text-center">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(2.4, +(z + 0.2).toFixed(1)))}
                className="rounded-lg border border-slate-300 bg-white p-1 text-slate-700 hover:bg-slate-100 cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {currentPage ? (
            <>
              <div className="bg-slate-100 px-3 py-1.5 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600">
                <span className="truncate font-medium">{currentPage.originalFilename}</span>
                <div className="flex items-center gap-2">
                  <span className="rounded bg-slate-200 px-1.5 py-0.5 font-mono uppercase">
                    {currentPage.documentType.replace(/_/g, ' ')}
                  </span>
                  {currentPage.isTwoUp && (
                    <span className="rounded bg-indigo-100 text-indigo-800 px-1.5 py-0.5 font-semibold">
                      2-Up Isolated
                    </span>
                  )}
                  <span>OCR: {currentPage.averageConfidence}%</span>
                </div>
              </div>

              <div className="overflow-auto max-h-[68vh] bg-slate-900/5 p-3 flex justify-center">
                <div
                  className="relative inline-block shadow-md bg-white origin-top transition-transform"
                  style={{ width: `${Math.round(zoom * 100)}%`, maxWidth: 'none' }}
                >
                  <img
                    src={viewProcessed ? currentPage.processedDataUrl : currentPage.originalDataUrl}
                    alt={currentPage.originalFilename}
                    className="block w-full h-auto select-none"
                  />

                  {/* Highlight entire selected row */}
                  {activeHighlight?.rowBbox && (
                    <div
                      className="pointer-events-none absolute border border-blue-500/70 bg-blue-400/15 transition-all"
                      style={{
                        left: `${activeHighlight.rowBbox.x * 100}%`,
                        top: `${activeHighlight.rowBbox.y * 100}%`,
                        width: `${activeHighlight.rowBbox.width * 100}%`,
                        height: `${activeHighlight.rowBbox.height * 100}%`,
                      }}
                    />
                  )}

                  {/* Highlight exact selected cell */}
                  {activeHighlight?.bbox && (
                    <div
                      className="pointer-events-none absolute border-2 border-amber-500 bg-amber-400/30 shadow-sm transition-all"
                      style={{
                        left: `${activeHighlight.bbox.x * 100}%`,
                        top: `${activeHighlight.bbox.y * 100}%`,
                        width: `${activeHighlight.bbox.width * 100}%`,
                        height: `${activeHighlight.bbox.height * 100}%`,
                      }}
                    />
                  )}
                </div>
              </div>
            </>
          ) : (
            <div className="p-10 text-center text-sm text-slate-500">No scanned page available.</div>
          )}
        </div>

        {/* RIGHT SIDE: Editable Extracted Attendance Table */}
        <div className="xl:col-span-7 rounded-2xl border border-slate-200 bg-white shadow-sm overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <h3 className="text-sm font-bold text-slate-900">
                Extracted Attendance Records ({entries.length})
              </h3>
              {totalIssuesCount > 0 ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-red-100 px-2.5 py-0.5 text-xs font-semibold text-red-800">
                  <ShieldAlert className="h-3.5 w-3.5" />
                  {totalIssuesCount} issue{totalIssuesCount === 1 ? '' : 's'}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  All Verified
                </span>
              )}
            </div>

            <div className="flex items-center gap-1.5">
              <div className="inline-flex rounded-lg border border-slate-300 bg-white p-0.5 text-xs">
                {(['all', 'issues', 'low_conf'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setFilterMode(m)}
                    className={`rounded-md px-2 py-1 font-medium cursor-pointer ${
                      filterMode === m ? 'bg-slate-900 text-white' : 'text-slate-600 hover:bg-slate-100'
                    }`}
                  >
                    {m === 'all' ? 'All' : m === 'issues' ? 'Issues' : 'Needs Review'}
                  </button>
                ))}
              </div>

              {currentPage && (
                <button
                  type="button"
                  onClick={() => onAddEntry(currentPage.id)}
                  className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Row
                </button>
              )}
            </div>
          </div>

          <div className="border-b border-slate-200 bg-blue-50/60 px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="flex flex-wrap items-center gap-4">
              <span className="font-semibold text-slate-700">
                Days Worked: <strong className="text-slate-900">{liveTotals.daysWorked} days</strong>
              </span>
              <span className="font-semibold text-slate-700">
                Total Hours: <strong className="text-slate-900">{liveTotals.totalHrs.toFixed(2)} hrs</strong>
              </span>
              <span className="font-semibold text-slate-700">
                Overtime: <strong className="text-emerald-700">{liveTotals.totalOt.toFixed(2)} hrs</strong>
              </span>
              <span className="font-semibold text-slate-700">
                Undertime: <strong className={liveTotals.totalUt > 0 ? 'text-amber-700' : 'text-slate-900'}>{liveTotals.totalUt} mins</strong>
              </span>
            </div>
            <span className="text-[11px] text-slate-500">
              Schedule: 8:00 AM–12:00 PM &amp; 1:00 PM–5:00 PM
            </span>
          </div>

          <div className="overflow-x-auto max-h-[68vh]">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10 bg-slate-100 text-slate-600 uppercase text-[10px] tracking-wider border-b border-slate-200">
                <tr>
                  <th className="py-2 px-2">Date</th>
                  <th className="py-2 px-1.5">AM In</th>
                  <th className="py-2 px-1.5">AM Out</th>
                  <th className="py-2 px-1.5">PM In</th>
                  <th className="py-2 px-1.5">PM Out</th>
                  <th className="py-2 px-1.5 w-14">UT (m)</th>
                  <th className="py-2 px-1.5 w-14">OT (h)</th>
                  <th className="py-2 px-1.5 text-right">Hrs</th>
                  <th className="py-2 px-2">Confidence</th>
                  <th className="py-2 px-1.5 text-center">Act</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredEntries.map((entry) => {
                  const hasError = entry.validationIssues.some((i) => i.severity === 'error');
                  const hasWarning = entry.validationIssues.length > 0;
                  const rowBg = entry.isExcluded
                    ? 'bg-slate-100/80 opacity-60'
                    : hasError
                      ? 'bg-red-50/70'
                      : hasWarning || (!entry.isManuallyEdited && entry.confidenceLevel === 'medium')
                        ? 'bg-amber-50/60'
                        : entry.isWeekendOrHoliday
                          ? 'bg-slate-50/70'
                          : 'bg-white';

                  return (
                    <React.Fragment key={entry.id}>
                      <tr
                        className={`${rowBg} hover:bg-blue-50/40 transition-colors ${
                          activeHighlight?.entryId === entry.id ? 'ring-1 ring-inset ring-blue-400' : ''
                        }`}
                      >
                        <td className="py-1.5 px-2 whitespace-nowrap">
                          <input
                            type="date"
                            value={entry.workDate}
                            onFocus={() => selectCellHighlight(entry, 'workDate')}
                            onChange={(e) =>
                              onUpdateEntry(entry.id, {
                                workDate: e.target.value,
                                isManuallyEdited: true,
                              })
                            }
                            className="w-[118px] rounded border border-slate-300 bg-white px-1.5 py-1 text-xs"
                          />
                          <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1">
                            <span>{entry.dayOfWeek || entry.rawDateLabel}</span>
                            {entry.isDuplicateDate && (
                              <span className="rounded bg-red-200 px-1 text-[9px] font-bold text-red-900">
                                DUP
                              </span>
                            )}
                          </div>
                        </td>

                        {(['amIn', 'amOut', 'pmIn', 'pmOut'] as const).map((field) => {
                          const fieldError = entry.validationIssues.some((i) => i.field === field);
                          return (
                            <td key={field} className="py-1.5 px-1">
                              <input
                                type="text"
                                value={entry[field]}
                                placeholder="—"
                                onFocus={() => selectCellHighlight(entry, field)}
                                onChange={(e) =>
                                  onUpdateEntry(entry.id, {
                                    [field]: e.target.value,
                                    isManuallyEdited: true,
                                  })
                                }
                                className={`w-[76px] rounded border px-1.5 py-1 text-xs font-mono ${
                                  fieldError
                                    ? 'border-red-500 bg-red-50 text-red-900 font-semibold'
                                    : 'border-slate-300 bg-white'
                                }`}
                              />
                            </td>
                          );
                        })}

                        <td className="py-1.5 px-1 text-center font-mono">
                          {entry.undertimeMinutes > 0 ? (
                            <span className="rounded bg-amber-100 px-1.5 py-0.5 font-bold text-amber-900">
                              {entry.undertimeMinutes}
                            </span>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </td>

                        <td className="py-1.5 px-1">
                          <input
                            type="number"
                            step="0.25"
                            min="0"
                            value={entry.overtimeHours}
                            onFocus={() => selectCellHighlight(entry, 'row')}
                            onChange={(e) =>
                              onUpdateEntry(entry.id, {
                                overtimeHours: Math.max(0, Number(e.target.value) || 0),
                                isManuallyEdited: true,
                              })
                            }
                            className="w-14 rounded border border-slate-300 bg-white px-1.5 py-1 text-xs font-mono"
                          />
                        </td>

                        <td className="py-1.5 px-1.5 text-right font-mono font-semibold text-slate-800">
                          {entry.totalHours.toFixed(2)}
                        </td>

                        <td className="py-1.5 px-2 whitespace-nowrap">{confidenceBadge(entry)}</td>

                        <td className="py-1.5 px-1.5 text-center whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => onDeleteEntry(entry.id)}
                            title="Delete row"
                            className="rounded p-1 text-slate-400 hover:bg-red-100 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </td>
                      </tr>

                      {entry.validationIssues.length > 0 && (
                        <tr className={hasError ? 'bg-red-50/90' : 'bg-amber-50/80'}>
                          <td colSpan={10} className="px-3 py-1.5 text-[11px]">
                            <div className="space-y-0.5">
                              {entry.validationIssues.map((iss) => (
                                <div
                                  key={iss.id}
                                  className={`flex items-center gap-1.5 ${
                                    iss.severity === 'error' ? 'text-red-800 font-medium' : 'text-amber-900'
                                  }`}
                                >
                                  <AlertTriangle className="h-3 w-3 shrink-0" />
                                  <span>{iss.message}</span>
                                </div>
                              ))}
                            </div>
                          </td>
                        </tr>
                      )}
                    </React.Fragment>
                  );
                })}

                {filteredEntries.length === 0 && (
                  <tr>
                    <td colSpan={10} className="py-10 text-center text-slate-500">
                      No rows match the current filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
};
