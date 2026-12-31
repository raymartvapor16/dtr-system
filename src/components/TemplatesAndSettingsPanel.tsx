import React, { useRef, useState } from 'react';
import {
  Cpu,
  Database,
  Download,
  HardDrive,
  Save,
  Trash2,
  Upload,
} from 'lucide-react';
import type { DtrTemplate, OcrEngineConfig } from '../types/dtr';
import type { SqlEngineStatus } from '../db/sqliteEngine';

interface TemplatesAndSettingsPanelProps {
  templates: DtrTemplate[];
  settings: OcrEngineConfig;
  dbStatus: SqlEngineStatus;
  onSaveSettings: (config: OcrEngineConfig) => void;
  onDeleteTemplate: (id: string) => void;
  onExportSqlite: () => void;
  onImportSqlite: (file: File) => void;
}

export const TemplatesAndSettingsPanel: React.FC<TemplatesAndSettingsPanelProps> = ({
  templates,
  settings,
  dbStatus,
  onSaveSettings,
  onDeleteTemplate,
  onExportSqlite,
  onImportSqlite,
}) => {
  const [draft, setDraft] = useState<OcrEngineConfig>(settings);
  const [savedToast, setSavedToast] = useState(false);
  const importRef = useRef<HTMLInputElement>(null);

  const handleSave = () => {
    onSaveSettings(draft);
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2000);
  };

  return (
    <div className="space-y-6">
      {/* Embedded Phone SQLite Database Card */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-emerald-50 text-emerald-700">
              <Database className="h-6 w-6" />
            </div>
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Built-in Offline SQLite Database (Phone &amp; Mobile Ready)
              </h3>
              <p className="text-xs text-slate-600 mt-0.5">
                All scanned DTR images, templates, attendance records, and payroll runs are stored locally
                in an embedded SQLite database — zero external database server required when installed on Android/iOS phones.
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-[11px] font-mono">
                <span className="rounded-md bg-emerald-100 px-2 py-0.5 text-emerald-900 font-semibold">
                  Engine: {dbStatus.mode}
                </span>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
                  DB: {dbStatus.dbName}
                </span>
                <span className="rounded-md bg-slate-100 px-2 py-0.5 text-slate-700">
                  Size: {(dbStatus.sizeBytes / 1024).toFixed(1)} KB
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={importRef}
              type="file"
              accept=".sqlite,.db"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) onImportSqlite(f);
                e.target.value = '';
              }}
            />
            <button
              type="button"
              onClick={onExportSqlite}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Download className="h-4 w-4" />
              Backup .sqlite
            </button>
            <button
              type="button"
              onClick={() => importRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <Upload className="h-4 w-4" />
              Restore .sqlite
            </button>
          </div>
        </div>
      </div>

      {/* Pluggable OCR Engine & Payroll Defaults */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Cpu className="h-5 w-5 text-blue-600" />
            <h3 className="text-base font-bold text-slate-900">
              Configurable OCR Engine &amp; Payroll Defaults
            </h3>
          </div>
          <button
            type="button"
            onClick={handleSave}
            className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            <Save className="h-4 w-4" />
            {savedToast ? 'Saved!' : 'Save Settings'}
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Active OCR Engine</label>
            <select
              value={draft.activeEngine}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  activeEngine: e.target.value as OcrEngineConfig['activeEngine'],
                })
              }
              className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm bg-white"
            >
              <option value="tesseract_local">
                Tesseract.js Local On-Device OCR (100% Offline, Free)
              </option>
              <option value="vision_rest_api">
                Custom Vision / Cloud OCR REST Adapter (Handwriting Boost)
              </option>
            </select>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                Default Hourly Rate (₱)
              </label>
              <input
                type="number"
                value={draft.defaultHourlyRate}
                onChange={(e) =>
                  setDraft({ ...draft, defaultHourlyRate: Number(e.target.value) || 0 })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">
                OT Multiplier (e.g. 1.25)
              </label>
              <input
                type="number"
                step="0.05"
                value={draft.defaultOvertimeMultiplier}
                onChange={(e) =>
                  setDraft({ ...draft, defaultOvertimeMultiplier: Number(e.target.value) || 1.25 })
                }
                className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {draft.activeEngine === 'vision_rest_api' && (
            <>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Vision OCR Endpoint URL
                </label>
                <input
                  type="url"
                  value={draft.visionEndpointUrl}
                  placeholder="https://your-ocr-gateway.example.com/v1/dtr-ocr"
                  onChange={(e) => setDraft({ ...draft, visionEndpointUrl: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  API Key (stored locally in SQLite)
                </label>
                <input
                  type="password"
                  value={draft.visionApiKey}
                  placeholder="Optional Bearer token"
                  onChange={(e) => setDraft({ ...draft, visionApiKey: e.target.value })}
                  className="w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </>
          )}
        </div>
      </div>

      {/* Saved Reusable DTR Templates */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center gap-2 mb-3">
          <HardDrive className="h-5 w-5 text-indigo-600" />
          <h3 className="text-base font-bold text-slate-900">
            Learned &amp; Built-in DTR Templates ({templates.length})
          </h3>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {templates.map((tpl) => (
            <div
              key={tpl.id}
              className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="font-bold text-sm text-slate-900">{tpl.name}</div>
                  {!tpl.id.startsWith('tpl-') && (
                    <button
                      type="button"
                      onClick={() => onDeleteTemplate(tpl.id)}
                      className="rounded p-1 text-slate-400 hover:bg-red-100 hover:text-red-700 cursor-pointer"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
                <div className="text-xs text-slate-500 mt-0.5">{tpl.companyName || 'Custom Company'}</div>
                <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
                  <span className="rounded bg-indigo-100 px-1.5 py-0.5 font-semibold text-indigo-800 uppercase">
                    {tpl.formatType.replace(/_/g, ' ')}
                  </span>
                  {tpl.isTwoUp && (
                    <span className="rounded bg-blue-100 px-1.5 py-0.5 font-semibold text-blue-800">
                      2-Up Layout
                    </span>
                  )}
                  <span className="rounded bg-slate-200 px-1.5 py-0.5 text-slate-700">
                    {Object.keys(tpl.columnMapping).length} columns
                  </span>
                </div>
              </div>
              <div className="mt-3 pt-2 border-t border-slate-200 text-[11px] text-slate-500 truncate">
                Columns: {Object.keys(tpl.columnMapping).join(', ')}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
