import crypto from 'crypto';
import fs from 'fs';
import fsp from 'fs/promises';
import path from 'path';
import { Jimp, loadFont } from 'jimp';
import { SANS_14_BLACK, SANS_32_BLACK, SANS_64_BLACK } from 'jimp/fonts';
import QRCode from 'qrcode';
import zxingPkg from '@zxing/library';
import Tesseract from 'tesseract.js';
import type { AppConfig } from './config.ts';
import { atomicWriteFile } from './store.ts';
import { HttpError } from './workflow.ts';
import type {
  EvidenceMetrics,
  EvidenceRecord,
  EvidenceTemplateRequirement,
  EvidenceValidationStatus,
} from '../shared/types.ts';

const {
  BinaryBitmap,
  DecodeHintType,
  GlobalHistogramBinarizer,
  HybridBinarizer,
  MultiFormatReader,
  QRCodeReader,
  RGBLuminanceSource,
} = zxingPkg;

export const DEFAULT_MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MiB
export const DEFAULT_MAX_IMAGE_PIXELS = 12_000_000; // 12 MP

export interface ImageValidationThresholds {
  minWidth: number;
  minHeight: number;
  minMeanBrightness: number;
  maxMeanBrightness: number;
  minLaplacianVariance: number;
  maxBytes: number;
  maxPixels: number;
  mimeTypes: string[];
}

export function getImageThresholds(
  tplReq?: EvidenceTemplateRequirement,
): ImageValidationThresholds {
  const v = tplReq?.validation ?? {};
  return {
    minWidth: typeof v.minWidth === 'number' ? v.minWidth : 640,
    minHeight: typeof v.minHeight === 'number' ? v.minHeight : 480,
    minMeanBrightness: typeof v.minMeanBrightness === 'number' ? v.minMeanBrightness : 35,
    maxMeanBrightness: typeof v.maxMeanBrightness === 'number' ? v.maxMeanBrightness : 220,
    minLaplacianVariance:
      typeof v.minLaplacianVariance === 'number' ? v.minLaplacianVariance : 80,
    maxBytes: typeof v.maxBytes === 'number' ? v.maxBytes : DEFAULT_MAX_UPLOAD_BYTES,
    maxPixels: typeof v.maxPixels === 'number' ? v.maxPixels : DEFAULT_MAX_IMAGE_PIXELS,
    mimeTypes: Array.isArray(v.mimeTypes)
      ? v.mimeTypes.filter((m): m is string => typeof m === 'string')
      : ['image/jpeg', 'image/png'],
  };
}

export function detectImageMagicMime(buffer: Buffer): 'image/png' | 'image/jpeg' | null {
  if (buffer.length >= 8) {
    // PNG magic: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return 'image/png';
    }
  }
  if (buffer.length >= 3) {
    // JPEG magic: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }
  }
  return null;
}

export function validateOriginalFilename(originalFilename: string | undefined | null): string {
  const raw = (originalFilename ?? 'evidence.png').trim();
  if (
    !raw ||
    raw.includes('\0') ||
    raw.includes('..') ||
    raw.includes('/') ||
    raw.includes('\\')
  ) {
    throw new HttpError(
      422,
      'INVALID_FILENAME',
      'Uploaded filename contains disallowed path or control characters.',
      { originalFilename: raw },
    );
  }

  const ext = path.extname(raw).toLowerCase();
  if (ext && !['.jpg', '.jpeg', '.png'].includes(ext)) {
    throw new HttpError(
      422,
      'INVALID_FILE_EXTENSION',
      `Disallowed file extension "${ext}". Only .jpg, .jpeg, and .png images are accepted.`,
      { extension: ext },
    );
  }

  return path.basename(raw).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'evidence.png';
}

export type DecodedJimpImage = Awaited<ReturnType<typeof Jimp.read>>;

export interface PreparedUploadedImage {
  safeOriginalFilename: string;
  detectedMime: 'image/png' | 'image/jpeg';
  sha256: string;
  byteSize: number;
  width: number;
  height: number;
  pixelCount: number;
  image: DecodedJimpImage;
}

export async function validateAndDecodeUploadedImage(
  buffer: Buffer,
  originalFilename: string | undefined | null,
  tplReq?: EvidenceTemplateRequirement,
): Promise<PreparedUploadedImage> {
  const safeOriginalFilename = validateOriginalFilename(originalFilename);
  const thresholds = getImageThresholds(tplReq);

  if (!buffer || buffer.length === 0) {
    throw new HttpError(422, 'EMPTY_FILE', 'Uploaded image file is empty.');
  }
  if (buffer.length > thresholds.maxBytes) {
    throw new HttpError(
      422,
      'FILE_TOO_LARGE',
      `Uploaded file (${buffer.length} bytes) exceeds maximum allowed limit (${thresholds.maxBytes} bytes).`,
      { byteSize: buffer.length, maxBytes: thresholds.maxBytes },
    );
  }

  const detectedMime = detectImageMagicMime(buffer);
  if (!detectedMime || !thresholds.mimeTypes.includes(detectedMime)) {
    throw new HttpError(
      422,
      'INVALID_IMAGE_MAGIC',
      'Uploaded file header does not match valid PNG or JPEG binary image signatures.',
      { allowedMimeTypes: thresholds.mimeTypes },
    );
  }

  let image: DecodedJimpImage;
  try {
    image = await Jimp.read(buffer);
  } catch (err) {
    throw new HttpError(
      422,
      'CORRUPT_IMAGE',
      'Unable to decode uploaded image binary data cleanly.',
      { error: err instanceof Error ? err.message : String(err) },
    );
  }

  const width = image.width;
  const height = image.height;
  const pixelCount = width * height;
  if (width <= 0 || height <= 0 || pixelCount > thresholds.maxPixels) {
    throw new HttpError(
      422,
      'IMAGE_TOO_MANY_PIXELS',
      `Image pixel count (${width}x${height} = ${pixelCount}) exceeds limit (${thresholds.maxPixels}).`,
      { width, height, pixelCount, maxPixels: thresholds.maxPixels },
    );
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  return {
    safeOriginalFilename,
    detectedMime,
    sha256,
    byteSize: buffer.length,
    width,
    height,
    pixelCount,
    image,
  };
}

export function evaluateImageQuality(
  prepared: PreparedUploadedImage,
  tplReq?: EvidenceTemplateRequirement,
): {
  metrics: EvidenceMetrics;
  validationStatus: EvidenceValidationStatus;
  reason: string;
} {
  const t = getImageThresholds(tplReq);

  // Measure brightness & Laplacian variance on an isolated resized copy (<=1024px max side)
  const working = prepared.image.clone();
  if (Math.max(working.width, working.height) > 1024) {
    working.scaleToFit({ w: 1024, h: 1024 });
  }

  const w = working.width;
  const h = working.height;
  const rgba = working.bitmap.data;
  const n = w * h;
  const luma = new Float64Array(n);

  let sumLuma = 0;
  for (let i = 0; i < n; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    const yVal = 0.299 * r + 0.587 * g + 0.114 * b;
    luma[i] = yVal;
    sumLuma += yVal;
  }
  const meanBrightness = Number((sumLuma / Math.max(1, n)).toFixed(2));

  // Discrete 4-neighbor Laplacian variance across interior pixels
  let lapCount = 0;
  let lapSum = 0;
  const lapValues = new Float64Array(Math.max(0, (w - 2) * (h - 2)));

  if (w >= 3 && h >= 3) {
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const lap =
          luma[idx - w] + luma[idx + w] + luma[idx - 1] + luma[idx + 1] - 4 * luma[idx];
        lapValues[lapCount++] = lap;
        lapSum += lap;
      }
    }
  }

  let laplacianVariance = 0;
  if (lapCount > 0) {
    const meanLap = lapSum / lapCount;
    let sqDiff = 0;
    for (let i = 0; i < lapCount; i++) {
      const d = lapValues[i] - meanLap;
      sqDiff += d * d;
    }
    laplacianVariance = Number((sqDiff / lapCount).toFixed(2));
  }

  const metrics: EvidenceMetrics = {
    width: prepared.width,
    height: prepared.height,
    pixelCount: prepared.pixelCount,
    meanBrightness,
    laplacianVariance,
    minWidth: t.minWidth,
    minHeight: t.minHeight,
    minMeanBrightness: t.minMeanBrightness,
    maxMeanBrightness: t.maxMeanBrightness,
    minLaplacianVariance: t.minLaplacianVariance,
  };

  const failures: string[] = [];
  if (prepared.width < t.minWidth || prepared.height < t.minHeight) {
    failures.push(
      `resolution ${prepared.width}x${prepared.height} is below minimum ${t.minWidth}x${t.minHeight}`,
    );
  }
  if (meanBrightness < t.minMeanBrightness) {
    failures.push(
      `mean brightness ${meanBrightness} is too dark (minimum ${t.minMeanBrightness})`,
    );
  }
  if (meanBrightness > t.maxMeanBrightness) {
    failures.push(
      `mean brightness ${meanBrightness} is overexposed (maximum ${t.maxMeanBrightness})`,
    );
  }
  if (laplacianVariance < t.minLaplacianVariance) {
    failures.push(
      `Laplacian blur variance ${laplacianVariance} is below sharpness minimum ${t.minLaplacianVariance}`,
    );
  }

  if (failures.length > 0) {
    return {
      metrics,
      validationStatus: 'FAILED',
      reason: `Image quality check failed — retake required: ${failures.join('; ')}.`,
    };
  }

  return {
    metrics,
    validationStatus: 'PASSED',
    reason: `Image quality heuristics passed (${prepared.width}x${prepared.height}, brightness ${meanBrightness}, sharpness variance ${laplacianVariance}). Usability check only; human QC verifies repair relevance.`,
  };
}

export function evaluatePartCode(
  prepared: PreparedUploadedImage,
  params: {
    requiredSkus: string[];
    issuedSkus: string[];
  },
): {
  decodedValue: string | null;
  matchedSkus: string[];
  validationStatus: EvidenceValidationStatus;
  reason: string;
} {
  const { requiredSkus, issuedSkus } = params;
  const rgba = prepared.image.bitmap.data;
  const w = prepared.width;
  const h = prepared.height;
  const luminances = new Uint8ClampedArray(w * h);
  for (let i = 0; i < luminances.length; i++) {
    const r = rgba[i * 4];
    const g = rgba[i * 4 + 1];
    const b = rgba[i * 4 + 2];
    luminances[i] = ((r + g * 2 + b) >> 2) & 0xff;
  }

  const baseHints = new Map<number, unknown>();
  baseHints.set(DecodeHintType.TRY_HARDER, true);

  const invertedLuminances = new Uint8ClampedArray(luminances.length);
  for (let i = 0; i < luminances.length; i++) {
    invertedLuminances[i] = 255 - luminances[i];
  }

  let decodedText: string | null = null;
  const source = new RGBLuminanceSource(luminances, w, h);
  const invertedSource = new RGBLuminanceSource(invertedLuminances, w, h);
  const hybridBitmap = new BinaryBitmap(new HybridBinarizer(source));
  const globalBitmap = new BinaryBitmap(new GlobalHistogramBinarizer(source));
  const invertedHybridBitmap = new BinaryBitmap(new HybridBinarizer(invertedSource));

  const attempts: Array<() => string> = [
    () => new QRCodeReader().decode(hybridBitmap, baseHints).getText().trim(),
    () => new MultiFormatReader().decode(hybridBitmap, baseHints).getText().trim(),
    () => new MultiFormatReader().decode(globalBitmap, baseHints).getText().trim(),
    () => new MultiFormatReader().decode(invertedHybridBitmap, baseHints).getText().trim(),
  ];

  for (const runAttempt of attempts) {
    try {
      const candidate = runAttempt();
      if (candidate) {
        decodedText = candidate;
        break;
      }
    } catch {
      // Try next binarizer/reader strategy
    }
  }

  if (!decodedText) {
    return {
      decodedValue: null,
      matchedSkus: [],
      validationStatus: 'FAILED',
      reason:
        'ZXing could not decode a readable QR or barcode from the uploaded image. Manual text cannot satisfy part code proof.',
    };
  }

  if (requiredSkus.length === 0) {
    return {
      decodedValue: decodedText,
      matchedSkus: [],
      validationStatus: 'FAILED',
      reason: `Decoded "${decodedText}", but no replacement SKUs are required or issued for this task.`,
    };
  }

  const missingIssued = requiredSkus.filter((sku) => !issuedSkus.includes(sku));
  if (missingIssued.length > 0) {
    return {
      decodedValue: decodedText,
      matchedSkus: [],
      validationStatus: 'FAILED',
      reason: `Decoded "${decodedText}", but required SKU(s) [${missingIssued.join(', ')}] have not been issued in inventory.`,
    };
  }

  const decodedTokens = decodedText
    .split(/[\r\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const matchedSkus = requiredSkus.filter((sku) => decodedTokens.includes(sku));

  if (matchedSkus.length !== requiredSkus.length) {
    return {
      decodedValue: decodedText,
      matchedSkus,
      validationStatus: 'FAILED',
      reason: `Decoded part code "${decodedText}" does not match all approved/issued task SKU(s): ${requiredSkus.join(', ')}.`,
    };
  }

  return {
    decodedValue: decodedText,
    matchedSkus,
    validationStatus: 'PASSED',
    reason: `ZXing decoded "${decodedText}" and matched issued task SKU(s): ${matchedSkus.join(', ')}. Confirms record identifier match only, not physical fitment.`,
  };
}

export function parseReportFieldsFromOcr(text: string): {
  parsedJob: string | null;
  parsedTask: string | null;
  parsedResult: string | null;
} {
  const normalized = text.replace(/\r/g, '');
  const jobMatch = normalized.match(/\bJOB\s*[:;\-=]\s*([A-Z0-9][A-Z0-9\-]*)/i);
  const taskMatch = normalized.match(/\bTASK\s*[:;\-=]\s*([A-Z0-9][A-Z0-9_\-]*)/i);
  const resultMatch = normalized.match(/\bRESULT\s*[:;\-=]\s*([A-Z]+)/i);

  return {
    parsedJob: jobMatch ? jobMatch[1].trim().toUpperCase() : null,
    parsedTask: taskMatch ? taskMatch[1].trim().toUpperCase() : null,
    parsedResult: resultMatch ? resultMatch[1].trim().toUpperCase() : null,
  };
}

export async function evaluateReportOcr(
  buffer: Buffer,
  params: {
    jobDisplayNumber: string;
    taskRepairType: string;
    tesseractCacheDir: string;
    tplReq?: EvidenceTemplateRequirement;
  },
): Promise<{
  extractedText: string;
  confidence: number;
  validationStatus: EvidenceValidationStatus;
  reason: string;
}> {
  const minConfidence =
    typeof params.tplReq?.validation?.minConfidence === 'number'
      ? params.tplReq.validation.minConfidence
      : 70;

  await fsp.mkdir(params.tesseractCacheDir, { recursive: true });
  let worker: Awaited<ReturnType<typeof Tesseract.createWorker>> | null = null;
  let extractedText = '';
  let confidence = 0;

  try {
    worker = await Tesseract.createWorker('eng', 1, {
      cachePath: params.tesseractCacheDir,
    });
    const { data } = await worker.recognize(buffer);
    extractedText = data.text.trim();
    confidence = Number((data.confidence ?? 0).toFixed(2));
  } catch (err) {
    throw new HttpError(
      503,
      'OCR_UNAVAILABLE',
      'Tesseract English OCR engine failed to process report image.',
      { error: err instanceof Error ? err.message : String(err) },
    );
  } finally {
    if (worker) {
      await worker.terminate().catch(() => undefined);
    }
  }

  const { parsedJob, parsedTask, parsedResult } = parseReportFieldsFromOcr(extractedText);
  const expectedJob = params.jobDisplayNumber.trim().toUpperCase();
  const expectedTask = params.taskRepairType.trim().toUpperCase();

  if (parsedResult === 'FAIL') {
    return {
      extractedText,
      confidence,
      validationStatus: 'FAILED',
      reason: `Report OCR extracted RESULT: FAIL (confidence ${confidence}%). Rework/retest required.`,
    };
  }

  if (parsedJob && parsedJob !== expectedJob) {
    return {
      extractedText,
      confidence,
      validationStatus: 'FAILED',
      reason: `Extracted JOB "${parsedJob}" does not match current job "${expectedJob}".`,
    };
  }

  if (parsedTask && parsedTask !== expectedTask) {
    return {
      extractedText,
      confidence,
      validationStatus: 'FAILED',
      reason: `Extracted TASK "${parsedTask}" does not match task type "${expectedTask}".`,
    };
  }

  if (confidence < minConfidence) {
    return {
      extractedText,
      confidence,
      validationStatus: 'REVIEW_REQUIRED',
      reason: `OCR confidence ${confidence}% is below threshold ${minConfidence}%. Re-upload a clearer report image.`,
    };
  }

  if (!parsedJob || !parsedTask || parsedResult !== 'PASS') {
    return {
      extractedText,
      confidence,
      validationStatus: 'REVIEW_REQUIRED',
      reason: `Required synthetic report fields (JOB: ${expectedJob}, TASK: ${expectedTask}, RESULT: PASS) could not all be extracted reliably.`,
    };
  }

  return {
    extractedText,
    confidence,
    validationStatus: 'PASSED',
    reason: `OCR matched JOB ${parsedJob}, TASK ${parsedTask}, RESULT PASS at ${confidence}% confidence. Fixture report text only; not OEM mechanical certification.`,
  };
}

export function resolveSafeEvidencePath(config: AppConfig, storedFilename: string): string {
  if (
    !storedFilename ||
    storedFilename.includes('\0') ||
    storedFilename.includes('..') ||
    storedFilename.includes('/') ||
    storedFilename.includes('\\')
  ) {
    throw new HttpError(400, 'INVALID_EVIDENCE_PATH', 'Invalid evidence file reference');
  }
  const baseDir = path.resolve(config.evidenceDir);
  const target = path.resolve(baseDir, storedFilename);
  if (!target.startsWith(baseDir + path.sep)) {
    throw new HttpError(403, 'FORBIDDEN_PATH', 'Resolved evidence path escapes private directory');
  }
  return target;
}

export async function savePrivateEvidenceFile(
  config: AppConfig,
  storedFilename: string,
  buffer: Buffer,
): Promise<string> {
  const target = resolveSafeEvidencePath(config, storedFilename);
  await atomicWriteFile(target, buffer);
  return target;
}

export async function deletePrivateEvidenceFileQuietly(
  config: AppConfig,
  storedFilename: string,
): Promise<void> {
  try {
    const target = resolveSafeEvidencePath(config, storedFilename);
    await fsp.unlink(target);
  } catch {
    // ignore cleanup error
  }
}

export async function verifyEvidenceFileIntegrity(
  config: AppConfig,
  ev: EvidenceRecord,
): Promise<{
  ok: boolean;
  code: 'OK' | 'MISSING' | 'HASH_MISMATCH' | 'NOT_FILE_BACKED';
  message: string;
  targetPath?: string;
  actualSha256?: string;
}> {
  if (!ev.storedFilename || !ev.sha256) {
    return { ok: true, code: 'NOT_FILE_BACKED', message: 'Record does not reference a binary file' };
  }

  let targetPath: string;
  try {
    targetPath = resolveSafeEvidencePath(config, ev.storedFilename);
  } catch {
    return {
      ok: false,
      code: 'HASH_MISMATCH',
      message: `Stored filename "${ev.storedFilename}" failed path confinement`,
    };
  }

  if (!fs.existsSync(targetPath)) {
    return {
      ok: false,
      code: 'MISSING',
      message: `Evidence file missing from private storage for ${ev.requirementType} (${ev.id})`,
      targetPath,
    };
  }

  const bytes = await fsp.readFile(targetPath);
  const actualSha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  if (actualSha256 !== ev.sha256) {
    return {
      ok: false,
      code: 'HASH_MISMATCH',
      message: `SHA-256 integrity mismatch for evidence ${ev.id} (expected ${ev.sha256.slice(0, 12)}, found ${actualSha256.slice(0, 12)})`,
      targetPath,
      actualSha256,
    };
  }

  return {
    ok: true,
    code: 'OK',
    message: 'SHA-256 digest matches stored file',
    targetPath,
    actualSha256,
  };
}

export type SyntheticFixtureVariant =
  | 'valid'
  | 'blurry'
  | 'dark'
  | 'undersized'
  | 'wrong-sku'
  | 'unreadable'
  | 'wrong-job'
  | 'wrong-task'
  | 'fail-result'
  | 'low-contrast';

export async function generateSyntheticFixturePng(params: {
  requirementType: string;
  variant: SyntheticFixtureVariant;
  jobDisplayNumber: string;
  taskRepairType: string;
  expectedSku: string | null;
  expectedSkus?: string[];
}): Promise<{ buffer: Buffer; filename: string }> {
  const { requirementType, variant, jobDisplayNumber, taskRepairType, expectedSku, expectedSkus } = params;

  if (requirementType === 'PART_CODE') {
    if (variant === 'unreadable') {
      const img = new Jimp({ width: 320, height: 320, color: 0xb0b5bdff });
      const font = await loadFont(SANS_32_BLACK);
      img.print({ font, x: 24, y: 120, text: 'SYNTHETIC DEMO' });
      img.print({ font, x: 24, y: 165, text: 'NO QR BARCODE' });
      return {
        buffer: await img.getBuffer('image/png'),
        filename: `synthetic-part-unreadable-${jobDisplayNumber}.png`,
      };
    }

    const activeSkus =
      expectedSkus && expectedSkus.length > 0
        ? expectedSkus
        : expectedSku
          ? [expectedSku]
          : ['DEMO-FILTER-I20-A'];
    const fallbackWrong = ['DEMO-OIL-A', 'DEMO-FILTER-I20-A', 'DEMO-BATTERY-A', 'DEMO-WRONG-SKU'].find(
      (candidate) => !activeSkus.includes(candidate),
    ) ?? 'DEMO-WRONG-SKU';
    const encodedSku = variant === 'wrong-sku' ? fallbackWrong : activeSkus.join(', ');

    const qrBuf = await QRCode.toBuffer(encodedSku, { width: 320, margin: 3 });
    const qrImg = await Jimp.read(qrBuf);
    const canvas = new Jimp({ width: 420, height: 420, color: 0xffffffff });
    canvas.composite(qrImg, 50, 20);
    const font = await loadFont(SANS_14_BLACK);
    canvas.print({
      font,
      x: 24,
      y: 356,
      text: `SYNTHETIC DEMO FIXTURE · SKU: ${encodedSku}`,
    });
    canvas.print({
      font,
      x: 24,
      y: 380,
      text: `JOB: ${jobDisplayNumber} · MUST PASS UPLOAD CHECK`,
    });
    const safeSlug = encodedSku.replace(/[^a-zA-Z0-9._-]+/g, '_');
    return {
      buffer: await canvas.getBuffer('image/png'),
      filename: `synthetic-part-${variant}-${safeSlug}.png`,
    };
  }

  if (requirementType === 'REPORT_OCR') {
    if (variant === 'low-contrast') {
      const img = new Jimp({ width: 1200, height: 800, color: 0x9ca3afff });
      const font = await loadFont(SANS_14_BLACK);
      img.print({ font, x: 520, y: 380, text: 'SYNTHETIC DEMO LOW CONTRAST' });
      img.print({ font, x: 520, y: 405, text: `JOB: ${jobDisplayNumber}` });
      img.blur(4);
      return {
        buffer: await img.getBuffer('image/png'),
        filename: `synthetic-report-low-contrast-${jobDisplayNumber}.png`,
      };
    }

    const img = new Jimp({ width: 1200, height: 800, color: 0xffffffff });
    const font64 = await loadFont(SANS_64_BLACK);
    const font32 = await loadFont(SANS_32_BLACK);

    const jobLine =
      variant === 'wrong-job' ? 'JOB: JOB-9999-0000' : `JOB: ${jobDisplayNumber}`;
    const taskLine =
      variant === 'wrong-task'
        ? `TASK: ${taskRepairType === 'WHEEL_ALIGNMENT' ? 'BRAKE_SERVICING' : 'WHEEL_ALIGNMENT'}`
        : `TASK: ${taskRepairType}`;
    const resultLine = variant === 'fail-result' ? 'RESULT: FAIL' : 'RESULT: PASS';

    img.print({ font: font64, x: 60, y: 60, text: 'SYNTHETIC DEMO' });
    img.print({ font: font32, x: 60, y: 145, text: 'ILLUSTRATIVE TEST REPORT FIXTURE (NOT REAL OEM DATA)' });
    img.print({ font: font64, x: 60, y: 260, text: jobLine });
    img.print({ font: font32, x: 60, y: 380, text: taskLine });
    img.print({ font: font64, x: 60, y: 470, text: resultLine });
    img.print({
      font: font32,
      x: 60,
      y: 650,
      text: 'NOTICE: Must pass real Tesseract OCR extraction on upload.',
    });

    return {
      buffer: await img.getBuffer('image/png'),
      filename: `synthetic-report-${variant}-${jobDisplayNumber}.png`,
    };
  }

  // Default: IMAGE_QUALITY synthetic fixture variants
  if (variant === 'undersized') {
    const img = new Jimp({ width: 320, height: 240, color: 0xe2e8f0ff });
    const font = await loadFont(SANS_14_BLACK);
    img.print({ font, x: 16, y: 100, text: 'SYNTHETIC DEMO UNDERSIZED' });
    return {
      buffer: await img.getBuffer('image/png'),
      filename: `synthetic-photo-undersized-${jobDisplayNumber}.png`,
    };
  }

  if (variant === 'dark') {
    const img = new Jimp({ width: 800, height: 600, color: 0x0e1116ff });
    return {
      buffer: await img.getBuffer('image/png'),
      filename: `synthetic-photo-dark-${jobDisplayNumber}.png`,
    };
  }

  // Draw crisp high-contrast geometric pattern with sharp edges (brightness ~130, variance >> 80)
  const img = new Jimp({ width: 800, height: 600, color: 0xffffffff });
  const data = img.bitmap.data;
  for (let y = 0; y < 600; y++) {
    for (let x = 0; x < 800; x++) {
      const idx = (y * 800 + x) * 4;
      const border = x < 24 || x >= 776 || y < 24 || y >= 576;
      const block = ((Math.floor(x / 40) + Math.floor(y / 40)) % 2) === 0;
      const inBanner = y >= 220 && y <= 380 && x >= 60 && x <= 740;
      let shade = 240;
      if (border) {
        shade = 28;
      } else if (inBanner) {
        shade = 245;
      } else if (block) {
        shade = 50;
      } else {
        shade = 215;
      }
      data[idx] = shade;
      data[idx + 1] = shade;
      data[idx + 2] = shade;
      data[idx + 3] = 255;
    }
  }
  const font32 = await loadFont(SANS_32_BLACK);
  img.print({ font: font32, x: 90, y: 245, text: 'SYNTHETIC DEMO REPAIR PHOTO' });
  img.print({ font: font32, x: 90, y: 295, text: `JOB: ${jobDisplayNumber}` });

  if (variant === 'blurry') {
    img.blur(12);
    return {
      buffer: await img.getBuffer('image/png'),
      filename: `synthetic-photo-blurry-${jobDisplayNumber}.png`,
    };
  }

  return {
    buffer: await img.getBuffer('image/png'),
    filename: `synthetic-photo-valid-${jobDisplayNumber}.png`,
  };
}
