import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCheck2,
  ShieldAlert,
  X,
} from 'lucide-react';
import type { PayrollValidationReport } from '../types/dtr';

interface PayrollValidationModalProps {
  report: PayrollValidationReport;
  onClose: () => void;
  onConfirmFinalize: (confirmedBy: string, confirmedWithWarnings: boolean) => void;
  onExportCsv: () => void;
}

export const PayrollValidationModal: React.FC<PayrollValidationModalProps> = ({
  report,
  onClose,
  onConfirmFinalize,
  onExportCsv,
}) => {
  const [acknowledged, setAcknowledged] = useState(false);
  const [confirmedBy, setConfirmedBy] = useState('Payroll Officer');

  const canFinalize = !report.hasUnresolvedErrors || acknowledged;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4 backdrop-blur-xs">
      <div className="w-full max-w-3xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-2xl border border-slate-200">
        {/* Header */}
        <div className="sticky top-0 z-10 flex items-center justify-between border-b border-slate-200 bg-white px-6 py-4">
          <div>
            <h2 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <FileCheck2 className="h-5 w-5 text-emerald-600" />
              DTR Payroll Validation Report
            </h2>
            <p className="text-xs text-slate-500">
              {report.employeeName} ({report.employeeCode}) — {report.payrollPeriod}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 cursor-pointer"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6 space-y-5">
          {/* Required Validation Summary Metrics */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <MetricCard label="Total Pages Scanned" value={String(report.totalPagesScanned)} />
            <MetricCard label="Days Worked" value={`${report.totalValidRecords + report.totalQuestionableRecords} days`} />
            <MetricCard
              label="Valid Records"
              value={String(report.totalValidRecords)}
              tone="emerald"
            />
            <MetricCard
              label="Questionable"
              value={String(report.totalQuestionableRecords)}
              tone={report.totalQuestionableRecords > 0 ? 'amber' : 'slate'}
            />
            <MetricCard
              label="Duplicate Records"
              value={String(report.totalDuplicateRecords)}
              tone={report.totalDuplicateRecords > 0 ? 'red' : 'slate'}
            />
            <MetricCard
              label="Missing Entries"
              value={String(report.totalMissingEntries)}
              tone={report.totalMissingEntries > 0 ? 'red' : 'slate'}
            />
            <MetricCard label="Regular Hours" value={`${report.totalRegularHours.toFixed(2)} hrs`} />
            <MetricCard label="Overtime Hours" value={`${report.totalOvertimeHours.toFixed(2)} hrs`} />
            <MetricCard
              label="Total Undertime"
              value={`${report.totalUndertimeMinutes} mins`}
              tone={report.totalUndertimeMinutes > 0 ? 'amber' : 'slate'}
            />
            <MetricCard label="Attendance Dates" value={String(report.totalAttendanceDatesDetected)} />
          </div>

          {/* Payroll Computation Breakdown */}
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-600 mb-3">
              Computed Payroll Summary (Pre-Finalization)
            </h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 text-sm">
              <div>
                <div className="text-xs text-slate-500">
                  Regular Pay ({report.totalRegularHours.toFixed(2)}h × ₱{report.hourlyRate.toFixed(2)})
                </div>
                <div className="text-base font-bold text-slate-900">
                  ₱{report.grossRegularPay.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">
                  Overtime Pay ({report.totalOvertimeHours.toFixed(2)}h × {report.overtimeMultiplier}x)
                </div>
                <div className="text-base font-bold text-slate-900">
                  ₱{report.grossOvertimePay.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
              </div>
              <div>
                <div className="text-xs text-slate-500">Total Gross Pay</div>
                <div className="text-lg font-extrabold text-emerald-700">
                  ₱{report.totalGrossPay.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </div>
              </div>
            </div>
          </div>

          {/* Issues List */}
          {report.issues.length > 0 ? (
            <div className="rounded-xl border border-red-200 bg-red-50/60 p-4 space-y-2">
              <div className="flex items-center gap-2 text-sm font-bold text-red-900">
                <ShieldAlert className="h-4 w-4 text-red-600" />
                Unresolved Validation Warnings &amp; Errors ({report.issues.length})
              </div>
              <ul className="space-y-1.5 max-h-48 overflow-y-auto text-xs text-red-900">
                {report.issues.map((iss) => (
                  <li key={iss.id} className="flex items-start gap-2">
                    <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-red-600" />
                    <span>{iss.message}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 flex items-center gap-3 text-sm text-emerald-900">
              <CheckCircle2 className="h-5 w-5 text-emerald-600 shrink-0" />
              <span>
                All attendance entries passed automated validation with zero unresolved errors. Ready for payroll finalization.
              </span>
            </div>
          )}

          {/* Confirmation Gate */}
          <div className="space-y-3 border-t border-slate-200 pt-4">
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs font-semibold text-slate-700">Verified / Confirmed By:</label>
              <input
                type="text"
                value={confirmedBy}
                onChange={(e) => setConfirmedBy(e.target.value)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
              />
            </div>

            {report.hasUnresolvedErrors && (
              <label className="flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs text-amber-950 cursor-pointer">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  onChange={(e) => setAcknowledged(e.target.checked)}
                  className="mt-0.5 rounded border-amber-500"
                />
                <span>
                  <strong>Explicit Confirmation Required:</strong> There are unresolved validation warnings/errors above.
                  I have visually inspected the original DTR document and confirm that I want to finalize payroll with these records.
                </span>
              </label>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-3 border-t border-slate-200 bg-slate-50 px-6 py-3.5">
          <button
            type="button"
            onClick={onExportCsv}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
          >
            <Download className="h-4 w-4" />
            Export Attendance CSV
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              Back to Review
            </button>
            <button
              type="button"
              disabled={!canFinalize}
              onClick={() => onConfirmFinalize(confirmedBy.trim() || 'Payroll Officer', report.hasUnresolvedErrors)}
              className="rounded-xl bg-emerald-600 px-5 py-2 text-xs font-bold text-white shadow-sm hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
            >
              Finalize &amp; Save Payroll to SQLite
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

const MetricCard: React.FC<{
  label: string;
  value: string;
  tone?: 'slate' | 'emerald' | 'amber' | 'red';
}> = ({ label, value, tone = 'slate' }) => {
  const toneClasses = {
    slate: 'bg-slate-50 border-slate-200 text-slate-900',
    emerald: 'bg-emerald-50 border-emerald-200 text-emerald-900',
    amber: 'bg-amber-50 border-amber-200 text-amber-900',
    red: 'bg-red-50 border-red-200 text-red-900',
  }[tone];

  return (
    <div className={`rounded-xl border p-3 ${toneClasses}`}>
      <div className="text-[11px] opacity-75 font-medium">{label}</div>
      <div className="mt-1 text-lg font-extrabold">{value}</div>
    </div>
  );
};
