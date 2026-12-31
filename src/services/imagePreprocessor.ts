import type { PreprocessingConfig } from '../types/dtr';

export const DEFAULT_PREPROCESSING: PreprocessingConfig = {
  autoCrop: true,
  autoDeskew: false,
  rotationDeg: 0,
  brightness: 5,
  contrast: 22,
  grayscale: true,
  binarize: false,
  binarizeThreshold: 175,
  cropTwoUpLeftHalf: true,
};

export interface PreprocessedImageResult {
  originalDataUrl: string;
  processedDataUrl: string;
  /** High-contrast gridline-removed image optimized specifically for OCR engines */
  ocrDataUrl: string;
  width: number;
  height: number;
  detectedTwoUp: boolean;
  detectedBounds: { left: number; top: number; right: number; bottom: number };
}

export async function computeFileHash(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const hashBuffer = await crypto.subtle.digest('SHA-256', buffer);
    return Array.from(new Uint8Array(hashBuffer))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback deterministic FNV-1a hash
  const bytes = new Uint8Array(buffer);
  let hash = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function fileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read file as data URL'));
    reader.readAsDataURL(file);
  });
}

function loadImage(dataUrl: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load image for preprocessing'));
    img.src = dataUrl;
  });
}

/**
 * Detects whether a scanned DTR sheet is a 2-up side-by-side form (e.g. CSC Form 48
 * printed two copies per page) by measuring ink density in the vertical center gutter
 * versus symmetry between left and right halves.
 */
function detectTwoUpLayout(data: Uint8ClampedArray, width: number, height: number): boolean {
  if (width < 200 || height < 200) return false;

  // Estimate paper background luminance (adaptive for shadowed phone photos)
  let lumSum = 0;
  let lumCount = 0;
  for (let y = Math.floor(height * 0.15); y < Math.floor(height * 0.85); y += 8) {
    for (let x = Math.floor(width * 0.1); x < Math.floor(width * 0.9); x += 8) {
      const idx = (y * width + x) * 4;
      lumSum += 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      lumCount++;
    }
  }
  const paperLum = lumCount > 0 ? lumSum / lumCount : 220;
  const inkThreshold = Math.max(70, paperLum - 38);

  const colDarkCounts = new Float32Array(width);
  const yStart = Math.floor(height * 0.12);
  const yEnd = Math.floor(height * 0.88);
  const sampleHeight = Math.max(1, yEnd - yStart);

  for (let y = yStart; y < yEnd; y += 2) {
    const rowOffset = y * width * 4;
    for (let x = 0; x < width; x++) {
      const idx = rowOffset + x * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      if (lum < inkThreshold) {
        colDarkCounts[x] += 1;
      }
    }
  }

  // Normalize per column
  const norm = sampleHeight / 2;
  for (let x = 0; x < width; x++) {
    colDarkCounts[x] /= norm;
  }

  // Check if there is a low-ink vertical gutter around horizontal center (43%..57%)
  // Allows up to 4% ink to tolerate a vertical dotted perforation line on phone photos
  const gutterStart = Math.floor(width * 0.43);
  const gutterEnd = Math.floor(width * 0.57);
  let minWindowAvg = 1;
  const winSize = Math.max(6, Math.floor(width * 0.025));

  for (let x = gutterStart; x <= gutterEnd - winSize; x++) {
    let sum = 0;
    for (let k = 0; k < winSize; k++) sum += colDarkCounts[x + k];
    const avg = sum / winSize;
    if (avg < minWindowAvg) minWindowAvg = avg;
  }

  // Ensure both left half and right half have symmetric ink content
  let leftSum = 0;
  let rightSum = 0;
  const half = Math.floor(width / 2);
  for (let x = Math.floor(width * 0.06); x < Math.floor(width * 0.43); x++) leftSum += colDarkCounts[x];
  for (let x = Math.floor(width * 0.57); x < Math.floor(width * 0.94); x++) rightSum += colDarkCounts[x];

  const leftAvg = leftSum / Math.max(1, half * 0.74);
  const rightAvg = rightSum / Math.max(1, half * 0.74);
  const ratio = Math.min(leftAvg, rightAvg) / Math.max(0.0001, Math.max(leftAvg, rightAvg));

  return minWindowAvg < 0.045 && leftAvg > 0.02 && rightAvg > 0.02 && ratio > 0.65;
}

/**
 * Finds the tight content bounding box (trimming scanner margins / dark outer edges).
 */
function detectDocumentBounds(
  data: Uint8ClampedArray,
  width: number,
  height: number
): { left: number; top: number; right: number; bottom: number } {
  let minX = width;
  let minY = height;
  let maxX = 0;
  let maxY = 0;

  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      const idx = (y * width + x) * 4;
      const lum = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
      // Foreground ink/lines are darker than paper (>20 to avoid pure black scanner border artifacts)
      if (lum < 215 && lum > 5) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX <= minX || maxY <= minY) {
    return { left: 0, top: 0, right: width, bottom: height };
  }

  const padX = Math.floor(width * 0.02);
  const padY = Math.floor(height * 0.02);
  return {
    left: Math.max(0, minX - padX),
    top: Math.max(0, minY - padY),
    right: Math.min(width, maxX + padX),
    bottom: Math.min(height, maxY + padY),
  };
}

/**
 * Applies rotation, document boundary crop, optional 2-up left-half isolation,
 * grayscale, brightness/contrast enhancement, and optional binarization.
 */
export async function preprocessImageDataUrl(
  originalDataUrl: string,
  config: PreprocessingConfig = DEFAULT_PREPROCESSING
): Promise<PreprocessedImageResult> {
  const img = await loadImage(originalDataUrl);

  // Step 1: Rotate if needed
  const rad = ((config.rotationDeg % 360) * Math.PI) / 180;
  const sin = Math.abs(Math.sin(rad));
  const cos = Math.abs(Math.cos(rad));
  const rotW = Math.round(img.width * cos + img.height * sin);
  const rotH = Math.round(img.width * sin + img.height * cos);

  // Limit max dimension to 2200px to keep mobile memory fast while preserving fine table text
  const maxDim = 2200;
  const scale = Math.min(1, maxDim / Math.max(rotW, rotH));
  const workW = Math.max(1, Math.round(rotW * scale));
  const workH = Math.max(1, Math.round(rotH * scale));

  const workCanvas = document.createElement('canvas');
  workCanvas.width = workW;
  workCanvas.height = workH;
  const wCtx = workCanvas.getContext('2d', { willReadFrequently: true });
  if (!wCtx) {
    throw new Error('Canvas 2D context unavailable');
  }

  wCtx.fillStyle = '#ffffff';
  wCtx.fillRect(0, 0, workW, workH);
  wCtx.translate(workW / 2, workH / 2);
  wCtx.rotate(rad);
  wCtx.drawImage(img, (-img.width * scale) / 2, (-img.height * scale) / 2, img.width * scale, img.height * scale);

  const rawImgData = wCtx.getImageData(0, 0, workW, workH);

  // Step 2: Detect 2-up layout (e.g., CSC Form 48 side-by-side duplicate)
  const detectedTwoUp = detectTwoUpLayout(rawImgData.data, workW, workH);

  // Step 3: Detect document bounds
  let bounds = config.autoCrop
    ? detectDocumentBounds(rawImgData.data, workW, workH)
    : { left: 0, top: 0, right: workW, bottom: workH };

  // If 2-up detected and enabled, isolate the left copy so the right duplicate isn't double-counted
  if (detectedTwoUp && config.cropTwoUpLeftHalf) {
    bounds = {
      ...bounds,
      right: Math.min(bounds.right, Math.floor(workW * 0.505)),
    };
  }

  const cropW = Math.max(1, bounds.right - bounds.left);
  const cropH = Math.max(1, bounds.bottom - bounds.top);

  const outCanvas = document.createElement('canvas');
  outCanvas.width = cropW;
  outCanvas.height = cropH;
  const oCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  if (!oCtx) {
    throw new Error('Output Canvas 2D context unavailable');
  }

  oCtx.drawImage(workCanvas, bounds.left, bounds.top, cropW, cropH, 0, 0, cropW, cropH);

  // Step 4: Brightness, Contrast, Grayscale, Binarization
  const outData = oCtx.getImageData(0, 0, cropW, cropH);
  const px = outData.data;
  const brightnessOffset = (config.brightness / 100) * 128;
  const contrastFactor = (259 * (config.contrast * 2.55 + 255)) / (255 * (259 - config.contrast * 2.55));

  for (let i = 0; i < px.length; i += 4) {
    let r = px[i];
    let g = px[i + 1];
    let b = px[i + 2];

    if (config.grayscale || config.binarize) {
      const gray = 0.299 * r + 0.587 * g + 0.114 * b;
      r = g = b = gray;
    }

    r = contrastFactor * (r - 128) + 128 + brightnessOffset;
    g = contrastFactor * (g - 128) + 128 + brightnessOffset;
    b = contrastFactor * (b - 128) + 128 + brightnessOffset;

    if (config.binarize) {
      const v = r >= config.binarizeThreshold ? 255 : 0;
      r = g = b = v;
    }

    px[i] = Math.max(0, Math.min(255, r));
    px[i + 1] = Math.max(0, Math.min(255, g));
    px[i + 2] = Math.max(0, Math.min(255, b));
  }

  oCtx.putImageData(outData, 0, 0);
  const processedDataUrl = outCanvas.toDataURL('image/png');

  // Step 5: Generate OCR-optimized image (adaptive local threshold + table gridline removal)
  // This prevents heavy ruled table borders (like CSC Form 48) from blinding Tesseract!
  const ocrDataUrl = buildGridRemovedOcrDataUrl(outCanvas);

  return {
    originalDataUrl,
    processedDataUrl,
    ocrDataUrl,
    width: cropW,
    height: cropH,
    detectedTwoUp,
    detectedBounds: bounds,
  };
}

/**
 * Produces an OCR-optimized black-on-white image using fast integral-image adaptive thresholding
 * (handles phone photo shadows & colored highlighters) followed by horizontal & vertical table
 * gridline suppression so Tesseract reads ruled DTR cells accurately.
 */
function buildGridRemovedOcrDataUrl(sourceCanvas: HTMLCanvasElement): string {
  const srcW = sourceCanvas.width;
  const srcH = sourceCanvas.height;
  // Target ~1200px width for crisp Tesseract digit height (~24-40px)
  const targetW = Math.min(1400, Math.max(900, srcW));
  const scale = targetW / Math.max(1, srcW);
  const nw = Math.round(srcW * scale);
  const nh = Math.round(srcH * scale);

  const canvas = document.createElement('canvas');
  canvas.width = nw;
  canvas.height = nh;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return sourceCanvas.toDataURL('image/png');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(sourceCanvas, 0, 0, nw, nh);

  const imgData = ctx.getImageData(0, 0, nw, nh);
  const px = imgData.data;

  // Grayscale array + integral image (summed-area table)
  const gray = new Uint8Array(nw * nh);
  const sat = new Int32Array((nw + 1) * (nh + 1));
  const stride = nw + 1;

  for (let y = 0; y < nh; y++) {
    let rowSum = 0;
    const yOff = y * nw;
    const satRow = (y + 1) * stride;
    const satPrev = y * stride;
    for (let x = 0; x < nw; x++) {
      const i4 = (yOff + x) * 4;
      const g = Math.round(0.299 * px[i4] + 0.587 * px[i4 + 1] + 0.114 * px[i4 + 2]);
      gray[yOff + x] = g;
      rowSum += g;
      sat[satRow + x + 1] = sat[satPrev + x + 1] + rowSum;
    }
  }

  // Adaptive local thresholding (radius = 18px)
  const rad = 18;
  const bin = new Uint8Array(nw * nh); // 1 = dark ink
  for (let y = 0; y < nh; y++) {
    const y0 = Math.max(0, y - rad);
    const y1 = Math.min(nh, y + rad + 1);
    const satY0 = y0 * stride;
    const satY1 = y1 * stride;
    const yOff = y * nw;
    for (let x = 0; x < nw; x++) {
      const x0 = Math.max(0, x - rad);
      const x1 = Math.min(nw, x + rad + 1);
      const area = (y1 - y0) * (x1 - x0);
      const mean = (sat[satY1 + x1] - sat[satY0 + x1] - sat[satY1 + x0] + sat[satY0 + x0]) / area;
      if (gray[yOff + x] < mean - 14) {
        bin[yOff + x] = 1;
      }
    }
  }

  // Erase long horizontal & vertical runs (>= 65px) which represent table gridlines
  const erase = new Uint8Array(nw * nh);
  const minLineLen = Math.max(55, Math.round(nw * 0.055));

  // Horizontal runs
  for (let y = 0; y < nh; y++) {
    const yOff = y * nw;
    let run = 0;
    let start = 0;
    for (let x = 0; x <= nw; x++) {
      const isInk = x < nw && bin[yOff + x] === 1;
      if (isInk) {
        if (run === 0) start = x;
        run++;
      } else {
        if (run >= minLineLen) {
          for (let xx = start; xx < x; xx++) {
            for (let dy = -1; dy <= 1; dy++) {
              const yy = y + dy;
              if (yy >= 0 && yy < nh) erase[yy * nw + xx] = 1;
            }
          }
        }
        run = 0;
      }
    }
  }

  // Vertical runs
  for (let x = 0; x < nw; x++) {
    let run = 0;
    let start = 0;
    for (let y = 0; y <= nh; y++) {
      const isInk = y < nh && bin[y * nw + x] === 1;
      if (isInk) {
        if (run === 0) start = y;
        run++;
      } else {
        if (run >= minLineLen) {
          for (let yy = start; yy < y; yy++) {
            for (let dx = -1; dx <= 1; dx++) {
              const xx = x + dx;
              if (xx >= 0 && xx < nw) erase[yy * nw + xx] = 1;
            }
          }
        }
        run = 0;
      }
    }
  }

  // Write clean black-on-white pixels back
  for (let i = 0; i < nw * nh; i++) {
    const val = bin[i] === 1 && erase[i] === 0 ? 0 : 255;
    const i4 = i * 4;
    px[i4] = val;
    px[i4 + 1] = val;
    px[i4 + 2] = val;
    px[i4 + 3] = 255;
  }

  ctx.putImageData(imgData, 0, 0);
  return canvas.toDataURL('image/png');
}
