import React, { useRef, useState } from 'react';
import {
  Camera,
  FileSpreadsheet,
  FileText,
  Image as ImageIcon,
  Layers,
  Loader2,
  RotateCw,
  Sliders,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { PreprocessingConfig } from '../types/dtr';
import { DEFAULT_PREPROCESSING } from '../services/imagePreprocessor';

interface ScannerUploadPanelProps {
  isProcessing: boolean;
  progressPct: number;
  progressMessage: string;
  activeBatchId: string | null;
  onFilesSelected: (files: File[], config: PreprocessingConfig, appendToActiveBatch: boolean) => void;
  onLoadDemoBatch: (demoType: 'csc_form_48' | 'biometric_multipage') => void;
}

export const ScannerUploadPanel: React.FC<ScannerUploadPanelProps> = ({
  isProcessing,
  progressPct,
  progressMessage,
  activeBatchId,
  onFilesSelected,
  onLoadDemoBatch,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [config, setConfig] = useState<PreprocessingConfig>(DEFAULT_PREPROCESSING);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [appendMode, setAppendMode] = useState(false);
  const [dragOver, setDragOver] = useState(false);

  const handleFileList = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    onFilesSelected(files, config, appendMode && Boolean(activeBatchId));
  };

  return (
    <div className="space-y-4">
      {/* Main Upload Dropzone */}
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragOver(false);
          handleFileList(e.dataTransfer.files);
        }}
        className={`relative rounded-2xl border-2 border-dashed p-6 md:p-8 text-center transition-all ${
          dragOver
            ? 'border-blue-500 bg-blue-50/70'
            : 'border-slate-300 bg-white hover:border-blue-400'
        }`}
      >
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".jpg,.jpeg,.png,.webp,.pdf,.xlsx,.xls,.csv,image/*,application/pdf"
          className="hidden"
          onChange={(e) => {
            handleFileList(e.target.files);
            e.target.value = '';
          }}
        />
        <input
          ref={cameraInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            handleFileList(e.target.files);
            e.target.value = '';
          }}
        />

        {isProcessing ? (
          <div className="py-6 flex flex-col items-center gap-3">
            <Loader2 className="h-10 w-10 text-blue-600 animate-spin" />
            <div className="text-sm font-semibold text-slate-800">{progressMessage || 'Analyzing DTR document...'}</div>
            <div className="w-full max-w-md h-2.5 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600 transition-all duration-300"
                style={{ width: `${Math.max(5, Math.min(100, progressPct))}%` }}
              />
            </div>
            <span className="text-xs text-slate-500">{progressPct}% complete</span>
          </div>
        ) : (
          <>
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-blue-50 text-blue-600">
              <Upload className="h-7 w-7" />
            </div>
            <h2 className="text-lg font-bold text-slate-900">
              Universal Multi-Format DTR Scanner
            </h2>
            <p className="mt-1 text-sm text-slate-600 max-w-xl mx-auto">
              Upload or photograph any Daily Time Record: CSC Form 48 (1-up or 2-up), handwritten logs,
              bundy clock cards, biometric reports, PDFs, or Excel sheets. Multiple pages supported.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl bg-blue-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-blue-700 active:scale-[0.99] cursor-pointer"
              >
                <Upload className="h-4 w-4" />
                Select DTR Files (Multi-Page)
              </button>

              <button
                type="button"
                onClick={() => cameraInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-slate-800 active:scale-[0.99] cursor-pointer"
              >
                <Camera className="h-4 w-4" />
                Capture with Camera
              </button>

              <button
                type="button"
                onClick={() => setShowAdvanced((s) => !s)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
              >
                <Sliders className="h-4 w-4" />
                Preprocessing
              </button>
            </div>

            {activeBatchId && (
              <div className="mt-4 inline-flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-1.5 text-xs text-amber-900">
                <input
                  id="append-batch-chk"
                  type="checkbox"
                  checked={appendMode}
                  onChange={(e) => setAppendMode(e.target.checked)}
                  className="rounded border-amber-400 text-blue-600"
                />
                <label htmlFor="append-batch-chk" className="cursor-pointer font-medium">
                  Append uploaded pages to current open DTR batch (multi-page merge &amp; overlap check)
                </label>
              </div>
            )}

            <div className="mt-5 flex flex-wrap items-center justify-center gap-4 text-xs text-slate-500">
              <span className="inline-flex items-center gap-1"><ImageIcon className="h-3.5 w-3.5" /> JPG / PNG</span>
              <span className="inline-flex items-center gap-1"><FileText className="h-3.5 w-3.5" /> PDF (Scanned &amp; Digital)</span>
              <span className="inline-flex items-center gap-1"><FileSpreadsheet className="h-3.5 w-3.5" /> Excel (.xlsx/.xls/.csv)</span>
              <span className="inline-flex items-center gap-1"><Layers className="h-3.5 w-3.5" /> 2-Up CSC Form 48 Auto-Split</span>
            </div>
          </>
        )}
      </div>

      {/* Preprocessing Options */}
      {showAdvanced && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-800">Document Image Preprocessing Pipeline</h3>
            <button
              type="button"
              onClick={() => setConfig(DEFAULT_PREPROCESSING)}
              className="text-xs text-blue-600 hover:underline cursor-pointer"
            >
              Reset defaults
            </button>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 text-xs">
            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={config.autoCrop}
                onChange={(e) => setConfig({ ...config, autoCrop: e.target.checked })}
              />
              Auto-detect document boundaries
            </label>
            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={config.cropTwoUpLeftHalf}
                onChange={(e) => setConfig({ ...config, cropTwoUpLeftHalf: e.target.checked })}
              />
              Auto-isolate 2-up CSC Form 48 left copy
            </label>
            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={config.grayscale}
                onChange={(e) => setConfig({ ...config, grayscale: e.target.checked })}
              />
              Grayscale enhancement
            </label>
            <label className="flex items-center gap-2 text-slate-700">
              <input
                type="checkbox"
                checked={config.binarize}
                onChange={(e) => setConfig({ ...config, binarize: e.target.checked })}
              />
              High-contrast binarization (faint ink)
            </label>

            <div>
              <div className="flex justify-between text-slate-600 mb-1">
                <span>Contrast</span>
                <span>{config.contrast}</span>
              </div>
              <input
                type="range"
                min={-30}
                max={70}
                value={config.contrast}
                onChange={(e) => setConfig({ ...config, contrast: Number(e.target.value) })}
                className="w-full"
              />
            </div>

            <div>
              <div className="flex justify-between text-slate-600 mb-1">
                <span>Brightness</span>
                <span>{config.brightness}</span>
              </div>
              <input
                type="range"
                min={-40}
                max={40}
                value={config.brightness}
                onChange={(e) => setConfig({ ...config, brightness: Number(e.target.value) })}
                className="w-full"
              />
            </div>

            <div className="flex items-center gap-2">
              <span className="text-slate-600">Rotation:</span>
              <button
                type="button"
                onClick={() => setConfig({ ...config, rotationDeg: (config.rotationDeg + 90) % 360 })}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-2.5 py-1 hover:bg-slate-50 cursor-pointer"
              >
                <RotateCw className="h-3.5 w-3.5" />
                {config.rotationDeg}°
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Demo Loader for Instant Verification */}
      <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 text-xs text-slate-600">
          <Sparkles className="h-4 w-4 text-indigo-600 shrink-0" />
          <span>Want to test multi-format analysis, validation flags &amp; split-screen highlighting immediately?</span>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => onLoadDemoBatch('csc_form_48')}
            className="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50 cursor-pointer disabled:opacity-50"
          >
            Load CSC Form 48 Sample (Jan 2021)
          </button>
          <button
            type="button"
            disabled={isProcessing}
            onClick={() => onLoadDemoBatch('biometric_multipage')}
            className="rounded-lg border border-indigo-200 bg-white px-3 py-1.5 text-xs font-medium text-indigo-700 hover:bg-indigo-50 cursor-pointer disabled:opacity-50"
          >
            Load Multi-Page Biometric + Errors Demo
          </button>
        </div>
      </div>
    </div>
  );
};
