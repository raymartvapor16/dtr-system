import * as pdfjsLib from 'pdfjs-dist';
import * as XLSX from 'xlsx';
import type { OcrEngineConfig, OcrResult, OcrWord, PreprocessingConfig } from '../types/dtr';
import {
  computeFileHash,
  DEFAULT_PREPROCESSING,
  fileToDataUrl,
  preprocessImageDataUrl,
} from './imagePreprocessor';
import { createOcrEngine, type OcrProgressCallback } from './ocrEngine';

// Point pdf.js worker to the local offline worker copied to /public
if (typeof window !== 'undefined') {
  pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';
}

export interface IngestedPageArtifact {
  originalFilename: string;
  mimeType: string;
  fileHash: string;
  pageNumberInFile: number;
  originalDataUrl: string;
  processedDataUrl: string;
  width: number;
  height: number;
  detectedTwoUp: boolean;
  ocrResult: OcrResult;
  preprocessingConfig: PreprocessingConfig;
}

/**
 * Renders an Excel/CSV table onto a crisp canvas image so the user can still
 * inspect the original spreadsheet visually in the split-screen DTR review UI.
 */
function renderSpreadsheetPreview(sheetName: string, rows: string[][]): {
  dataUrl: string;
  width: number;
  height: number;
} {
  const maxRows = Math.min(rows.length, 45);
  const maxCols = Math.min(
    Math.max(1, ...rows.slice(0, maxRows).map((r) => r.length)),
    10
  );
  const colW = 115;
  const rowH = 26;
  const pad = 20;
  const width = pad * 2 + maxCols * colW;
  const height = pad * 2 + 34 + maxRows * rowH;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl: '', width, height };
  }

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 15px sans-serif';
  ctx.fillText(`Excel / Spreadsheet Source — Sheet: ${sheetName}`, pad, pad + 18);

  const startY = pad + 32;
  ctx.font = '12px monospace';

  for (let r = 0; r < maxRows; r++) {
    const y = startY + r * rowH;
    if (r === 0) {
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(pad, y, maxCols * colW, rowH);
    } else if (r % 2 === 0) {
      ctx.fillStyle = '#f8fafc';
      ctx.fillRect(pad, y, maxCols * colW, rowH);
    }
    ctx.strokeStyle = '#cbd5e1';
    ctx.strokeRect(pad, y, maxCols * colW, rowH);

    const row = rows[r] ?? [];
    for (let c = 0; c < maxCols; c++) {
      const x = pad + c * colW;
      ctx.strokeRect(x, y, colW, rowH);
      const cellVal = String(row[c] ?? '').slice(0, 16);
      ctx.fillStyle = '#1e293b';
      ctx.fillText(cellVal, x + 6, y + 17);
    }
  }

  return {
    dataUrl: canvas.toDataURL('image/png'),
    width,
    height,
  };
}

/**
 * Ingests Excel (.xlsx, .xls, .csv), PDF (.pdf), or Images (.jpg, .jpeg, .png, .webp)
 * into standardized page artifacts ready for layout & column analysis.
 */
export async function ingestDocumentFile(
  file: File,
  ocrConfig: OcrEngineConfig,
  preprocessing: PreprocessingConfig = DEFAULT_PREPROCESSING,
  onProgress?: OcrProgressCallback
): Promise<IngestedPageArtifact[]> {
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  const buffer = await file.arrayBuffer();
  const baseHash = await computeFileHash(buffer);

  // 1. EXCEL / CSV FILES
  if (
    ext === 'xlsx' ||
    ext === 'xls' ||
    ext === 'csv' ||
    file.type.includes('spreadsheet') ||
    file.type === 'text/csv'
  ) {
    onProgress?.(30, `Parsing spreadsheet ${file.name}...`);
    const workbook = XLSX.read(buffer, { type: 'array', raw: false });
    const artifacts: IngestedPageArtifact[] = [];

    workbook.SheetNames.forEach((sheetName, idx) => {
      const sheet = workbook.Sheets[sheetName];
      const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: false,
      });

      const stringRows: string[][] = rawRows
        .map((row) => row.map((cell) => String(cell ?? '').trim()))
        .filter((row) => row.some((c) => c.length > 0));

      if (stringRows.length === 0) return;

      const preview = renderSpreadsheetPreview(sheetName, stringRows);
      const fullText = stringRows.map((r) => r.join('\t')).join('\n');

      // Build synthetic word boxes aligned to the rendered preview so clicking cells highlights them!
      const words: OcrWord[] = [];
      const colW = 115;
      const rowH = 26;
      const pad = 20;
      const startY = pad + 32;

      stringRows.forEach((row, rIdx) => {
        row.forEach((cell, cIdx) => {
          if (!cell) return;
          words.push({
            text: cell,
            confidence: 100,
            bbox: {
              x: (pad + cIdx * colW) / Math.max(1, preview.width),
              y: (startY + rIdx * rowH) / Math.max(1, preview.height),
              width: colW / Math.max(1, preview.width),
              height: rowH / Math.max(1, preview.height),
            },
          });
        });
      });

      artifacts.push({
        originalFilename: `${file.name}${workbook.SheetNames.length > 1 ? ` [${sheetName}]` : ''}`,
        mimeType: file.type || 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        fileHash: `${baseHash}-sheet-${idx}`,
        pageNumberInFile: idx + 1,
        originalDataUrl: preview.dataUrl,
        processedDataUrl: preview.dataUrl,
        width: preview.width,
        height: preview.height,
        detectedTwoUp: false,
        preprocessingConfig: preprocessing,
        ocrResult: {
          engineName: 'native_excel_parser',
          fullText,
          words,
          structuredRows: stringRows,
          averageConfidence: 100,
          processingTimeMs: 12,
        },
      });
    });

    onProgress?.(100, 'Spreadsheet parsed');
    return artifacts;
  }

  // 2. PDF FILES (both digital text PDFs and scanned image PDFs)
  if (ext === 'pdf' || file.type === 'application/pdf') {
    onProgress?.(10, `Opening PDF ${file.name}...`);
    const pdf = await pdfjsLib.getDocument({ data: new Uint8Array(buffer) }).promise;
    const ocrEngine = createOcrEngine(ocrConfig);
    const artifacts: IngestedPageArtifact[] = [];

    for (let pageNum = 1; pageNum <= pdf.numPages; pageNum++) {
      onProgress?.(
        Math.round(((pageNum - 1) / pdf.numPages) * 100),
        `Rendering PDF page ${pageNum} of ${pdf.numPages}...`
      );
      const page = await pdf.getPage(pageNum);
      const viewport = page.getViewport({ scale: 2.0 });

      const canvas = document.createElement('canvas');
      canvas.width = Math.round(viewport.width);
      canvas.height = Math.round(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas context unavailable for PDF rendering');

      await page.render({ canvas, canvasContext: ctx, viewport }).promise;
      const renderedDataUrl = canvas.toDataURL('image/png');

      // Check for embedded digital text layer first
      const textContent = await page.getTextContent();
      const embeddedWords: OcrWord[] = [];
      for (const item of textContent.items) {
        if (!('str' in item)) continue;
        const text = item.str.trim();
        if (!text) continue;
        const tx = pdfjsLib.Util.transform(viewport.transform, item.transform);
        const x = tx[4] / viewport.width;
        const y = (tx[5] - item.height * 2) / viewport.height;
        const w = Math.max(0.01, (item.width * 2) / viewport.width);
        const h = Math.max(0.01, (item.height * 2) / viewport.height);
        embeddedWords.push({
          text,
          confidence: 98,
          bbox: {
            x: Math.max(0, Math.min(1, x)),
            y: Math.max(0, Math.min(1, y)),
            width: Math.min(1, w),
            height: Math.min(1, h),
          },
        });
      }

      const pre = await preprocessImageDataUrl(renderedDataUrl, {
        ...preprocessing,
        // Keep full PDF page coordinates aligned when embedded digital text is present
        autoCrop: embeddedWords.length < 25 ? preprocessing.autoCrop : false,
        cropTwoUpLeftHalf: embeddedWords.length < 25 ? preprocessing.cropTwoUpLeftHalf : false,
      });

      let ocrResult: OcrResult;
      if (embeddedWords.length >= 25) {
        ocrResult = {
          engineName: 'pdf_text_layer',
          fullText: embeddedWords.map((w) => w.text).join(' '),
          words: embeddedWords,
          averageConfidence: 98,
          processingTimeMs: 25,
        };
      } else {
        ocrResult = await ocrEngine.recognize(pre.ocrDataUrl, (pct, msg) => {
          onProgress?.(pct, `Page ${pageNum}/${pdf.numPages}: ${msg}`);
        });
      }

      artifacts.push({
        originalFilename: `${file.name} (Page ${pageNum})`,
        mimeType: 'application/pdf',
        fileHash: `${baseHash}-p${pageNum}`,
        pageNumberInFile: pageNum,
        originalDataUrl: renderedDataUrl,
        processedDataUrl: pre.processedDataUrl,
        width: pre.width,
        height: pre.height,
        detectedTwoUp: pre.detectedTwoUp,
        preprocessingConfig: preprocessing,
        ocrResult,
      });
    }

    return artifacts;
  }

  // 3. IMAGE FILES (JPG, JPEG, PNG, WEBP)
  onProgress?.(10, `Preprocessing image & removing table gridlines for ${file.name}...`);
  const originalDataUrl = await fileToDataUrl(file);
  const pre = await preprocessImageDataUrl(originalDataUrl, preprocessing);
  const ocrEngine = createOcrEngine(ocrConfig);
  const ocrResult = await ocrEngine.recognize(pre.ocrDataUrl, onProgress);

  return [
    {
      originalFilename: file.name,
      mimeType: file.type || 'image/jpeg',
      fileHash: baseHash,
      pageNumberInFile: 1,
      originalDataUrl: pre.originalDataUrl,
      processedDataUrl: pre.processedDataUrl,
      width: pre.width,
      height: pre.height,
      detectedTwoUp: pre.detectedTwoUp,
      preprocessingConfig: preprocessing,
      ocrResult,
    },
  ];
}
