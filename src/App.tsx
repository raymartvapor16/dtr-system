import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  FileClock,
  FolderOpen,
  History,
  ScanLine,
  Settings,
  Trash2,
} from 'lucide-react';
import type {
  AttendanceEntry,
  DetectedColumn,
  DtrBatch,
  DtrPage,
  DtrTemplate,
  OcrEngineConfig,
  PayrollRunRecord,
  PreprocessingConfig,
  ValidationIssue,
} from './types/dtr';
import { dtrRepository } from './db/repository';
import { sqliteEngine, type SqlEngineStatus } from './db/sqliteEngine';
import { ingestDocumentFile } from './services/documentIngestor';
import { analyzeDtrDocument } from './services/layoutAnalyzer';
import {
  buildPayrollValidationReport,
  detectDuplicatePages,
  validateAttendanceBatch,
} from './services/attendanceValidator';
import { createDemoBatch } from './services/demoSamples';
import { ScannerUploadPanel } from './components/ScannerUploadPanel';
import { SplitScreenReview } from './components/SplitScreenReview';
import { PayrollValidationModal } from './components/PayrollValidationModal';
import { TemplatesAndSettingsPanel } from './components/TemplatesAndSettingsPanel';
import {
  InstallAppModal,
  type BeforeInstallPromptEvent,
} from './components/InstallAppModal';

type ActiveTab = 'scanner' | 'review' | 'payroll' | 'settings';

export function App() {
  const [dbReady, setDbReady] = useState(false);
  const [dbStatus, setDbStatus] = useState<SqlEngineStatus>({
    mode: 'wasm_sqlite_memory',
    dbName: 'dtr_system.sqlite',
    sizeBytes: 0,
    ready: false,
  });

  const [activeTab, setActiveTab] = useState<ActiveTab>('scanner');
  const [batches, setBatches] = useState<DtrBatch[]>([]);
  const [templates, setTemplates] = useState<DtrTemplate[]>([]);
  const [payrollRuns, setPayrollRuns] = useState<PayrollRunRecord[]>([]);
  const [settings, setSettings] = useState<OcrEngineConfig>({
    activeEngine: 'tesseract_local',
    visionEndpointUrl: '',
    visionApiKey: '',
    visionModel: 'gemini-2.5-flash',
    defaultHourlyRate: 125,
    defaultOvertimeMultiplier: 1.25,
    standardDailyHours: 8,
  });

  const [activeBatchId, setActiveBatchId] = useState<string | null>(null);
  const [activePages, setActivePages] = useState<DtrPage[]>([]);
  const [activeEntries, setActiveEntries] = useState<AttendanceEntry[]>([]);
  const [batchLevelIssues, setBatchLevelIssues] = useState<ValidationIssue[]>([]);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [progressMessage, setProgressMessage] = useState('');
  const [showPayrollModal, setShowPayrollModal] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [deferredInstallPrompt, setDeferredInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [statusBanner, setStatusBanner] = useState<string | null>(null);

  const refreshGlobalData = useCallback(async () => {
    const [bList, tList, pList, cfg] = await Promise.all([
      dtrRepository.listBatches(),
      dtrRepository.listTemplates(),
      dtrRepository.listPayrollRuns(),
      dtrRepository.getSettings(),
    ]);
    setBatches(bList);
    setTemplates(tList);
    setPayrollRuns(pList);
    setSettings(cfg);
    setDbStatus(sqliteEngine.getStatus());
  }, []);

  useEffect(() => {
    (async () => {
      await sqliteEngine.init();
      await refreshGlobalData();
      setDbReady(true);
    })();
  }, [refreshGlobalData]);

  useEffect(() => {
    const handler = (e: Event) => {
      e.preventDefault();
      setDeferredInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', handler);
    return () => window.removeEventListener('beforeinstallprompt', handler);
  }, []);

  const activeBatch = useMemo(
    () => batches.find((b) => b.id === activeBatchId) ?? null,
    [batches, activeBatchId]
  );

  const openBatch = useCallback(
    async (batchId: string) => {
      const target = batches.find((b) => b.id === batchId);
      const [pages, entries] = await Promise.all([
        dtrRepository.listPagesByBatch(batchId),
        dtrRepository.listEntriesByBatch(batchId),
      ]);
      const dedupPages = detectDuplicatePages(pages);
      if (target) {
        const { validatedEntries, batchLevelIssues: bIssues } = validateAttendanceBatch({
          batch: target,
          pages: dedupPages,
          entries,
          allBatches: batches,
        });
        setActiveBatchId(batchId);
        setActivePages(dedupPages);
        setActiveEntries(validatedEntries);
        setBatchLevelIssues(bIssues);
        setActiveTab('review');
      }
    },
    [batches]
  );

  const persistBatchState = useCallback(
    async (batch: DtrBatch, pages: DtrPage[], entries: AttendanceEntry[]) => {
      const dedupPages = detectDuplicatePages(pages);
      const { validatedEntries, batchLevelIssues: bIssues } = validateAttendanceBatch({
        batch,
        pages: dedupPages,
        entries,
        allBatches: batches,
      });

      await dtrRepository.saveBatch({ ...batch, totalPages: dedupPages.length, updatedAt: new Date().toISOString() });
      for (const p of dedupPages) {
        await dtrRepository.savePage(p);
      }
      await dtrRepository.replaceEntriesForBatch(batch.id, validatedEntries);

      setActivePages(dedupPages);
      setActiveEntries(validatedEntries);
      setBatchLevelIssues(bIssues);
      await refreshGlobalData();
    },
    [batches, refreshGlobalData]
  );

  const handleFilesSelected = async (
    files: File[],
    preprocessing: PreprocessingConfig,
    appendToActive: boolean
  ) => {
    setIsProcessing(true);
    setProgressPct(5);
    setProgressMessage(`Preparing ${files.length} file(s)...`);

    try {
      const now = new Date().toISOString();
      const targetBatch: DtrBatch =
        appendToActive && activeBatch
          ? { ...activeBatch, updatedAt: now }
          : {
              id: `batch-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
              employeeId: '',
              employeeName: '',
              employeeCode: '',
              payrollPeriodLabel: '',
              periodMonth: new Date().getMonth() + 1,
              periodYear: new Date().getFullYear(),
              status: 'in_review',
              totalPages: 0,
              createdAt: now,
              updatedAt: now,
            };

      const existingPages = appendToActive && activeBatch ? [...activePages] : [];
      const existingEntries = appendToActive && activeBatch ? [...activeEntries] : [];
      let pageCounter = existingPages.length;

      for (let fIdx = 0; fIdx < files.length; fIdx++) {
        const file = files[fIdx];
        const artifacts = await ingestDocumentFile(file, settings, preprocessing, (pct, msg) => {
          const overall = Math.round(((fIdx + pct / 100) / files.length) * 100);
          setProgressPct(overall);
          setProgressMessage(msg);
        });

        for (const art of artifacts) {
          pageCounter += 1;
          const pageId = `page-${Date.now().toString(36)}-${pageCounter}-${Math.random().toString(36).slice(2, 5)}`;
          const analyzed = analyzeDtrDocument({
            batchId: targetBatch.id,
            pageId,
            ocrResult: art.ocrResult,
            isTwoUp: art.detectedTwoUp,
            savedTemplates: templates,
            overrideMonth: appendToActive && activeBatch ? activeBatch.periodMonth : undefined,
            overrideYear: appendToActive && activeBatch ? activeBatch.periodYear : undefined,
          });

          if (!targetBatch.employeeName && analyzed.employeeName) {
            targetBatch.employeeName = analyzed.employeeName;
          }
          if (!targetBatch.employeeCode && analyzed.employeeCode) {
            targetBatch.employeeCode = analyzed.employeeCode;
          }
          if (!targetBatch.payrollPeriodLabel) {
            targetBatch.periodMonth = analyzed.detectedMonth;
            targetBatch.periodYear = analyzed.detectedYear;
            targetBatch.payrollPeriodLabel = analyzed.payrollPeriodLabel;
          }
          if (!targetBatch.templateId && analyzed.matchedTemplate) {
            targetBatch.templateId = analyzed.matchedTemplate.id;
          }

          const newPage: DtrPage = {
            id: pageId,
            batchId: targetBatch.id,
            pageNumber: pageCounter,
            detectedPageLabel: analyzed.detectedPageLabel || `Page ${pageCounter}`,
            originalFilename: art.originalFilename,
            mimeType: art.mimeType,
            fileHash: art.fileHash,
            originalDataUrl: art.originalDataUrl,
            processedDataUrl: art.processedDataUrl,
            width: art.width,
            height: art.height,
            documentType: analyzed.documentType,
            isTwoUp: art.detectedTwoUp,
            isDuplicatePage: false,
            ocrEngineUsed: art.ocrResult.engineName,
            averageConfidence: art.ocrResult.averageConfidence,
            detectedColumns: analyzed.detectedColumns,
            preprocessingConfig: art.preprocessingConfig,
            rawTextPreview: art.ocrResult.fullText.slice(0, 2000),
            createdAt: now,
          };

          existingPages.push(newPage);
          existingEntries.push(...analyzed.entries);
        }
      }

      if (!targetBatch.payrollPeriodLabel) {
        targetBatch.payrollPeriodLabel = `${targetBatch.periodMonth}/${targetBatch.periodYear}`;
      }

      setActiveBatchId(targetBatch.id);
      await persistBatchState(targetBatch, existingPages, existingEntries);
      setActiveTab('review');
      setStatusBanner(
        `Scanned ${existingPages.length} page(s) and extracted ${existingEntries.length} attendance rows into embedded SQLite.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setStatusBanner(`Scan error: ${msg}`);
    } finally {
      setIsProcessing(false);
      setProgressPct(0);
      setProgressMessage('');
    }
  };

  const handleLoadDemoBatch = async (demoType: 'csc_form_48' | 'biometric_multipage') => {
    const demo = createDemoBatch(demoType);
    setActiveBatchId(demo.batch.id);
    await persistBatchState(demo.batch, demo.pages, demo.entries);
    setActiveTab('review');
    setStatusBanner(`Loaded demo batch "${demo.batch.employeeName}" into built-in SQLite.`);
  };

  const handleUpdateBatchMeta = async (patch: Partial<DtrBatch>) => {
    if (!activeBatch) return;
    const updated = { ...activeBatch, ...patch, updatedAt: new Date().toISOString() };
    await persistBatchState(updated, activePages, activeEntries);
  };

  const handleUpdateEntry = async (entryId: string, patch: Partial<AttendanceEntry>) => {
    if (!activeBatch) return;
    const updatedEntries = activeEntries.map((e) => (e.id === entryId ? { ...e, ...patch } : e));
    await persistBatchState(activeBatch, activePages, updatedEntries);
  };

  const handleAddEntry = async (pageId: string) => {
    if (!activeBatch) return;
    const newEntry: AttendanceEntry = {
      id: `att-manual-${Date.now().toString(36)}`,
      batchId: activeBatch.id,
      pageId,
      workDate: `${activeBatch.periodYear}-${String(activeBatch.periodMonth).padStart(2, '0')}-01`,
      rawDateLabel: 'Manual',
      dayOfWeek: '',
      amIn: '8:00 AM',
      amOut: '12:00 PM',
      pmIn: '1:00 PM',
      pmOut: '5:00 PM',
      overtimeHours: 0,
      undertimeMinutes: 0,
      totalHours: 8,
      confidenceLevel: 'high',
      confidenceScore: 100,
      fieldConfidences: {},
      boundingBoxes: {},
      isWeekendOrHoliday: false,
      isDuplicateDate: false,
      isManuallyEdited: true,
      isExcluded: false,
      validationIssues: [],
      notes: 'Manually added',
    };
    await persistBatchState(activeBatch, activePages, [...activeEntries, newEntry]);
  };

  const handleDeleteEntry = async (entryId: string) => {
    if (!activeBatch) return;
    await persistBatchState(
      activeBatch,
      activePages,
      activeEntries.filter((e) => e.id !== entryId)
    );
  };

  const handleRemapColumns = async (pageId: string, newColumns: DetectedColumn[]) => {
    if (!activeBatch) return;
    const updatedPages = activePages.map((p) =>
      p.id === pageId ? { ...p, detectedColumns: newColumns } : p
    );
    await persistBatchState(activeBatch, updatedPages, activeEntries);
    setStatusBanner('Updated column mapping for this DTR layout. Save it as a template to reuse automatically.');
  };

  const handleSaveAsTemplate = async (name: string, companyName: string, page: DtrPage) => {
    const now = new Date().toISOString();
    const columnMapping: Record<string, DetectedColumn['mappedTo']> = {};
    const headerSignatures: string[] = [];
    for (const col of page.detectedColumns) {
      columnMapping[col.rawHeader] = col.mappedTo;
      if (col.rawHeader.length >= 2) headerSignatures.push(col.rawHeader.toUpperCase());
    }
    const tpl: DtrTemplate = {
      id: `custom-tpl-${Date.now().toString(36)}`,
      name,
      companyName,
      formatType: page.documentType,
      isTwoUp: page.isTwoUp,
      columnMapping,
      headerSignatures: Array.from(new Set(headerSignatures)).slice(0, 8),
      timeFormatHint: 'auto',
      createdAt: now,
      updatedAt: now,
    };
    await dtrRepository.saveTemplate(tpl);
    await refreshGlobalData();
    setStatusBanner(`Saved reusable DTR template "${name}" to embedded SQLite.`);
  };

  const payrollReport = useMemo(() => {
    if (!activeBatch) return null;
    return buildPayrollValidationReport({
      batch: activeBatch,
      pages: activePages,
      entries: activeEntries,
      batchLevelIssues,
      hourlyRate: settings.defaultHourlyRate,
      overtimeMultiplier: settings.defaultOvertimeMultiplier,
    });
  }, [activeBatch, activePages, activeEntries, batchLevelIssues, settings]);

  const handleConfirmFinalizePayroll = async (confirmedBy: string, confirmedWithWarnings: boolean) => {
    if (!activeBatch || !payrollReport) return;
    const run: PayrollRunRecord = {
      id: `pay-${Date.now().toString(36)}`,
      batchId: activeBatch.id,
      employeeId: activeBatch.employeeCode,
      employeeName: payrollReport.employeeName,
      payrollPeriod: payrollReport.payrollPeriod,
      totalPagesScanned: payrollReport.totalPagesScanned,
      totalDatesDetected: payrollReport.totalAttendanceDatesDetected,
      validRecords: payrollReport.totalValidRecords,
      questionableRecords: payrollReport.totalQuestionableRecords,
      duplicateRecords: payrollReport.totalDuplicateRecords,
      missingEntries: payrollReport.totalMissingEntries,
      totalRegularHours: payrollReport.totalRegularHours,
      totalOvertimeHours: payrollReport.totalOvertimeHours,
      totalUndertimeMinutes: payrollReport.totalUndertimeMinutes,
      hourlyRate: payrollReport.hourlyRate,
      grossRegularPay: payrollReport.grossRegularPay,
      grossOvertimePay: payrollReport.grossOvertimePay,
      totalGrossPay: payrollReport.totalGrossPay,
      unresolvedWarningsCount: payrollReport.issues.length,
      confirmedWithWarnings,
      confirmedBy,
      finalizedAt: new Date().toISOString(),
    };
    await dtrRepository.savePayrollRun(run);
    await dtrRepository.saveBatch({ ...activeBatch, status: 'finalized', updatedAt: new Date().toISOString() });
    await refreshGlobalData();
    setShowPayrollModal(false);
    setActiveTab('payroll');
    setStatusBanner(`Payroll finalized for ${run.employeeName} (₱${run.totalGrossPay.toFixed(2)}) and saved in SQLite.`);
  };

  const handleExportCsv = () => {
    if (!activeBatch) return;
    const header = 'Date,Day,AM In,AM Out,PM In,PM Out,OT Hours,Total Hours,Confidence,Excluded,Notes\n';
    const body = activeEntries
      .map((e) =>
        [
          e.workDate,
          e.dayOfWeek,
          e.amIn,
          e.amOut,
          e.pmIn,
          e.pmOut,
          e.overtimeHours,
          e.totalHours,
          e.isManuallyEdited ? 'Verified' : `${e.confidenceLevel} (${e.confidenceScore}%)`,
          e.isExcluded ? 'Yes' : 'No',
          `"${(e.notes || '').replace(/"/g, '""')}"`,
        ].join(',')
      )
      .join('\n');
    const blob = new Blob([header + body], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `DTR_${(activeBatch.employeeName || 'employee').replace(/\s+/g, '_')}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleExportSqlite = async () => {
    const bytes = await sqliteEngine.exportDatabaseBytes();
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy], { type: 'application/x-sqlite3' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dtr_system_backup_${new Date().toISOString().slice(0, 10)}.sqlite`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportSqlite = async (file: File) => {
    const buf = await file.arrayBuffer();
    await sqliteEngine.importDatabaseBytes(new Uint8Array(buf));
    await refreshGlobalData();
    setStatusBanner(`Restored SQLite database from ${file.name}.`);
  };

  if (!dbReady) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-slate-50 gap-3 text-slate-700">
        <Database className="h-10 w-10 text-blue-600 animate-pulse" />
        <div className="text-sm font-semibold">Initializing Embedded SQLite Database...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Top Navigation Bar (with safe-area-inset-top so Android status bar never overlaps) */}
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs pt-[max(0.5rem,env(safe-area-inset-top))]">
        <div className="mx-auto max-w-[1600px] px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-blue-600 text-white shadow-sm">
              <ScanLine className="h-5 w-5" />
            </div>
            <div>
              <h1 className="text-sm sm:text-base font-extrabold text-slate-900 leading-tight">
                Universal DTR Scanner
              </h1>
              <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                <span className="inline-block h-2 w-2 rounded-full bg-emerald-500" />
                <span>Offline SQLite Ready ({dbStatus.mode === 'capacitor_native_sqlite' ? 'Native Phone SQL' : 'Embedded SQLite'})</span>
              </div>
            </div>
          </div>

          <nav className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-semibold">
            <NavBtn active={activeTab === 'scanner'} onClick={() => setActiveTab('scanner')} icon={<ScanLine className="h-3.5 w-3.5" />} label="Scan & Batches" />
            <NavBtn
              active={activeTab === 'review'}
              onClick={() => setActiveTab('review')}
              disabled={!activeBatch}
              icon={<FileClock className="h-3.5 w-3.5" />}
              label="Split-Screen Review"
            />
            <NavBtn active={activeTab === 'payroll'} onClick={() => setActiveTab('payroll')} icon={<History className="h-3.5 w-3.5" />} label={`Payroll (${payrollRuns.length})`} />
            <NavBtn active={activeTab === 'settings'} onClick={() => setActiveTab('settings')} icon={<Settings className="h-3.5 w-3.5" />} label="Templates & SQL" />
            <button
              type="button"
              onClick={() => setShowInstallModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-white hover:bg-emerald-700 transition-all cursor-pointer"
              title="Install on Phone / Download APK"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Install App</span>
            </button>
          </nav>
        </div>
      </header>

      {/* Status Banner */}
      {statusBanner && (
        <div className="bg-blue-600 text-white text-xs px-4 py-2 flex items-center justify-between">
          <span>{statusBanner}</span>
          <button
            type="button"
            onClick={() => setStatusBanner(null)}
            className="underline opacity-90 hover:opacity-100 cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Main Content */}
      <main className="mx-auto w-full max-w-[1600px] flex-1 p-4 sm:p-6 space-y-6">
        {activeTab === 'scanner' && (
          <>
            <ScannerUploadPanel
              isProcessing={isProcessing}
              progressPct={progressPct}
              progressMessage={progressMessage}
              activeBatchId={activeBatchId}
              onFilesSelected={handleFilesSelected}
              onLoadDemoBatch={handleLoadDemoBatch}
            />

            {/* Recent Scanned Batches stored in SQLite */}
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div className="flex items-center justify-between mb-3">
                <h2 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                  <FolderOpen className="h-4 w-4 text-blue-600" />
                  Saved DTR Batches in Local SQLite ({batches.length})
                </h2>
              </div>

              {batches.length === 0 ? (
                <div className="py-8 text-center text-xs text-slate-500">
                  No DTR documents scanned yet. Upload a CSC Form 48, photo, PDF, or Excel file above—or load a demo sample.
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {batches.map((b) => (
                    <div
                      key={b.id}
                      className="rounded-xl border border-slate-200 p-3.5 hover:border-blue-400 transition-colors flex flex-col justify-between bg-slate-50/50"
                    >
                      <div>
                        <div className="flex items-start justify-between gap-2">
                          <div className="font-bold text-sm text-slate-900">
                            {b.employeeName || 'Unnamed Employee'}
                          </div>
                          <span
                            className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                              b.status === 'finalized'
                                ? 'bg-emerald-100 text-emerald-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {b.status.replace('_', ' ')}
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {b.payrollPeriodLabel} · {b.totalPages} page(s)
                        </div>
                      </div>

                      <div className="mt-3 pt-2.5 border-t border-slate-200 flex items-center justify-between">
                        <button
                          type="button"
                          onClick={() => openBatch(b.id)}
                          className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
                        >
                          Open Split-Screen Review →
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await dtrRepository.deleteBatch(b.id);
                            if (activeBatchId === b.id) setActiveBatchId(null);
                            await refreshGlobalData();
                          }}
                          className="rounded p-1 text-slate-400 hover:bg-red-100 hover:text-red-700 cursor-pointer"
                          title="Delete batch"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </>
        )}

        {activeTab === 'review' && activeBatch && (
          <SplitScreenReview
            batch={activeBatch}
            pages={activePages}
            entries={activeEntries}
            batchLevelIssues={batchLevelIssues}
            templates={templates}
            onUpdateBatchMeta={handleUpdateBatchMeta}
            onUpdateEntry={handleUpdateEntry}
            onAddEntry={handleAddEntry}
            onDeleteEntry={handleDeleteEntry}
            onRemapColumns={handleRemapColumns}
            onSaveAsTemplate={handleSaveAsTemplate}
            onOpenPayrollReport={() => setShowPayrollModal(true)}
          />
        )}

        {activeTab === 'payroll' && (
          <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-base font-bold text-slate-900 mb-4 flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
              Finalized Payroll Runs (Stored in Local SQLite)
            </h2>
            {payrollRuns.length === 0 ? (
              <div className="py-10 text-center text-sm text-slate-500">
                No finalized payroll runs yet. Review a scanned DTR batch and click &ldquo;Validate &amp; Compute Payroll&rdquo;.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-slate-100 text-slate-600 uppercase text-[10px]">
                    <tr>
                      <th className="py-2.5 px-3">Employee</th>
                      <th className="py-2.5 px-3">Period</th>
                      <th className="py-2.5 px-3">Pages</th>
                      <th className="py-2.5 px-3">Valid / Flagged / Dup</th>
                      <th className="py-2.5 px-3">Reg Hrs</th>
                      <th className="py-2.5 px-3">OT Hrs</th>
                      <th className="py-2.5 px-3">Gross Pay</th>
                      <th className="py-2.5 px-3">Confirmed By</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {payrollRuns.map((run) => (
                      <tr key={run.id} className="hover:bg-slate-50">
                        <td className="py-2.5 px-3 font-semibold text-slate-900">{run.employeeName}</td>
                        <td className="py-2.5 px-3">{run.payrollPeriod}</td>
                        <td className="py-2.5 px-3">{run.totalPagesScanned}</td>
                        <td className="py-2.5 px-3">
                          <span className="text-emerald-700 font-semibold">{run.validRecords}</span> /{' '}
                          <span className="text-amber-700 font-semibold">{run.questionableRecords}</span> /{' '}
                          <span className="text-red-700 font-semibold">{run.duplicateRecords}</span>
                        </td>
                        <td className="py-2.5 px-3 font-mono">{run.totalRegularHours.toFixed(2)}</td>
                        <td className="py-2.5 px-3 font-mono">{run.totalOvertimeHours.toFixed(2)}</td>
                        <td className="py-2.5 px-3 font-bold text-emerald-700">
                          ₱{run.totalGrossPay.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                        </td>
                        <td className="py-2.5 px-3 text-slate-500">
                          {run.confirmedBy}
                          {run.confirmedWithWarnings ? ' (with warnings)' : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeTab === 'settings' && (
          <TemplatesAndSettingsPanel
            templates={templates}
            settings={settings}
            dbStatus={dbStatus}
            onSaveSettings={async (cfg) => {
              await dtrRepository.saveSettings(cfg);
              await refreshGlobalData();
            }}
            onDeleteTemplate={async (id) => {
              await dtrRepository.deleteTemplate(id);
              await refreshGlobalData();
            }}
            onExportSqlite={handleExportSqlite}
            onImportSqlite={handleImportSqlite}
          />
        )}
      </main>

      {showPayrollModal && payrollReport && (
        <PayrollValidationModal
          report={payrollReport}
          onClose={() => setShowPayrollModal(false)}
          onConfirmFinalize={handleConfirmFinalizePayroll}
          onExportCsv={handleExportCsv}
        />
      )}

      {showInstallModal && (
        <InstallAppModal
          deferredPrompt={deferredInstallPrompt}
          onTriggerPwaInstall={async () => {
            if (!deferredInstallPrompt) return;
            await deferredInstallPrompt.prompt();
            const choice = await deferredInstallPrompt.userChoice;
            if (choice.outcome === 'accepted') {
              setDeferredInstallPrompt(null);
              setShowInstallModal(false);
              setStatusBanner('Universal DTR Scanner installed on your device!');
            }
          }}
          onClose={() => setShowInstallModal(false)}
        />
      )}
    </div>
  );
}

const NavBtn: React.FC<{
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
}> = ({ active, disabled, onClick, icon, label }) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
      active ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600 hover:text-slate-900'
    }`}
  >
    {icon}
    <span className="hidden sm:inline">{label}</span>
  </button>
);

export default App;
