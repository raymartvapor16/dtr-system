import Tesseract from 'tesseract.js';
import type { OcrEngineConfig, OcrResult, OcrWord } from '../types/dtr';

export interface OcrProgressCallback {
  (progressPct: number, statusMessage: string): void;
}

export interface OcrEngine {
  readonly name: string;
  recognize(imageDataUrl: string, onProgress?: OcrProgressCallback): Promise<OcrResult>;
}

/**
 * Built-in Local On-Device OCR Engine powered by Tesseract.js.
 * Runs 100% client-side/on-phone without requiring external servers,
 * returning word-level bounding boxes and confidence scores.
 */
export class TesseractLocalOcrEngine implements OcrEngine {
  readonly name = 'tesseract_local';

  async recognize(imageDataUrl: string, onProgress?: OcrProgressCallback): Promise<OcrResult> {
    const start = performance.now();
    onProgress?.(5, 'Initializing local OCR engine...');

    const imgDims = await getImageDimensions(imageDataUrl);

    const worker = await Tesseract.createWorker('eng', 1, {
      logger: (m) => {
        if (m.status === 'recognizing text' && typeof m.progress === 'number') {
          onProgress?.(Math.round(15 + m.progress * 80), 'Running OCR text & layout recognition...');
        }
      },
    });

    try {
      await worker.setParameters({
        tessedit_pageseg_mode: Tesseract.PSM.SINGLE_BLOCK,
        preserve_interword_spaces: '1',
      });

      let result = await worker.recognize(imageDataUrl, {}, { blocks: true });
      // If SINGLE_BLOCK extracted very little text, retry with SPARSE_TEXT (useful for loose/handwritten cards)
      if ((result.data.text ?? '').trim().length < 40) {
        await worker.setParameters({
          tessedit_pageseg_mode: Tesseract.PSM.SPARSE_TEXT,
          preserve_interword_spaces: '1',
        });
        const retry = await worker.recognize(imageDataUrl, {}, { blocks: true });
        if ((retry.data.text ?? '').trim().length > (result.data.text ?? '').trim().length) {
          result = retry;
        }
      }
      const words: OcrWord[] = [];

      const blocks = result.data.blocks ?? [];
      for (const block of blocks) {
        for (const para of block.paragraphs ?? []) {
          for (const line of para.lines ?? []) {
            for (const w of line.words ?? []) {
              const text = (w.text ?? '').trim();
              if (!text) continue;
              const { x0, y0, x1, y1 } = w.bbox;
              const conf = Number(w.confidence ?? 0);
              words.push({
                text,
                confidence: Math.max(0, Math.min(100, Math.round(conf))),
                bbox: {
                  x: Math.max(0, Math.min(1, x0 / Math.max(1, imgDims.width))),
                  y: Math.max(0, Math.min(1, y0 / Math.max(1, imgDims.height))),
                  width: Math.max(0.005, Math.min(1, (x1 - x0) / Math.max(1, imgDims.width))),
                  height: Math.max(0.005, Math.min(1, (y1 - y0) / Math.max(1, imgDims.height))),
                },
                isHandwrittenLikely: conf < 62 && /[a-zA-Z0-9:]/.test(text),
              });
            }
          }
        }
      }

      const avgConf =
        words.length > 0
          ? Math.round(words.reduce((acc, w) => acc + w.confidence, 0) / words.length)
          : Math.round(result.data.confidence ?? 0);

      onProgress?.(100, 'OCR complete');

      return {
        engineName: this.name,
        fullText: result.data.text ?? '',
        words,
        averageConfidence: avgConf,
        processingTimeMs: Math.round(performance.now() - start),
      };
    } finally {
      await worker.terminate();
    }
  }
}

/**
 * Configurable Cloud/Vision REST OCR Adapter.
 * Allows plugging in Gemini Vision, Google Cloud Vision, Azure Document Intelligence,
 * or a self-hosted PaddleOCR / TrOCR HTTP endpoint for difficult handwritten forms.
 */
export class VisionRestOcrEngine implements OcrEngine {
  readonly name = 'vision_rest_api';
  private endpointUrl: string;
  private apiKey: string;
  private model: string;

  constructor(config: Pick<OcrEngineConfig, 'visionEndpointUrl' | 'visionApiKey' | 'visionModel'>) {
    this.endpointUrl = config.visionEndpointUrl;
    this.apiKey = config.visionApiKey;
    this.model = config.visionModel;
  }

  async recognize(imageDataUrl: string, onProgress?: OcrProgressCallback): Promise<OcrResult> {
    if (!this.endpointUrl) {
      throw new Error(
        'Vision REST OCR endpoint URL is not configured. Please configure it in Settings or switch to Local Tesseract OCR.'
      );
    }

    const start = performance.now();
    onProgress?.(20, 'Sending DTR document to configured Vision OCR endpoint...');

    const response = await fetch(this.endpointUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.model,
        imageDataUrl,
        task: 'dtr_table_ocr',
      }),
    });

    if (!response.ok) {
      throw new Error(`Vision OCR endpoint returned HTTP ${response.status}`);
    }

    const payload = (await response.json()) as Partial<OcrResult>;
    onProgress?.(100, 'Vision OCR complete');

    return {
      engineName: this.name,
      fullText: payload.fullText ?? '',
      words: payload.words ?? [],
      structuredRows: payload.structuredRows,
      averageConfidence: payload.averageConfidence ?? 85,
      processingTimeMs: Math.round(performance.now() - start),
    };
  }
}

export function createOcrEngine(config: OcrEngineConfig): OcrEngine {
  if (config.activeEngine === 'vision_rest_api' && config.visionEndpointUrl.trim()) {
    return new VisionRestOcrEngine(config);
  }
  return new TesseractLocalOcrEngine();
}

function getImageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ width: img.width || 1000, height: img.height || 1400 });
    img.onerror = () => resolve({ width: 1000, height: 1400 });
    img.src = dataUrl;
  });
}
