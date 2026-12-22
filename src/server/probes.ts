import fs from 'fs';
import fsp from 'fs/promises';
import { Jimp, loadFont } from 'jimp';
import { SANS_64_BLACK } from 'jimp/fonts';
import QRCode from 'qrcode';
import zxingPkg from '@zxing/library';
const {
  BinaryBitmap,
  DecodeHintType,
  HybridBinarizer,
  QRCodeReader,
  RGBLuminanceSource,
} = zxingPkg;
import Tesseract from 'tesseract.js';
import { env as transformersEnv, pipeline } from '@huggingface/transformers';
import type { AppConfig } from './config.ts';
import type { RuntimeProbeResult } from '../shared/types.ts';

export const BGE_MODEL_ID = 'Xenova/bge-small-en-v1.5';

type FeatureExtractor = (
  text: string | string[],
  options?: { pooling?: 'mean' | 'cls' | 'none'; normalize?: boolean },
) => Promise<{ data: Float32Array | number[] }>;

export type BgeReadinessStatus = 'IDLE' | 'INITIALIZING' | 'READY' | 'ERROR';

export interface BgeReadinessState {
  status: BgeReadinessStatus;
  modelId: string;
  lastError: string | null;
  readyAt: string | null;
}

let cachedExtractorPromise: Promise<FeatureExtractor> | null = null;
let cachedExtractorDir: string | null = null;
let bgeReadiness: BgeReadinessState = {
  status: 'IDLE',
  modelId: BGE_MODEL_ID,
  lastError: null,
  readyAt: null,
};

export function getBgeReadinessState(): BgeReadinessState {
  return { ...bgeReadiness };
}

export async function getBgeExtractor(transformersCacheDir: string): Promise<FeatureExtractor> {
  if (cachedExtractorPromise && cachedExtractorDir === transformersCacheDir) {
    return cachedExtractorPromise;
  }
  await fsp.mkdir(transformersCacheDir, { recursive: true });
  transformersEnv.cacheDir = transformersCacheDir;
  transformersEnv.allowLocalModels = true;

  cachedExtractorDir = transformersCacheDir;
  bgeReadiness = {
    status: 'INITIALIZING',
    modelId: BGE_MODEL_ID,
    lastError: null,
    readyAt: null,
  };

  const loadPipeline = async (): Promise<FeatureExtractor> => {
    try {
      const extractor = (await pipeline('feature-extraction', BGE_MODEL_ID, {
        dtype: 'q8',
      })) as unknown as FeatureExtractor;
      bgeReadiness = {
        status: 'READY',
        modelId: BGE_MODEL_ID,
        lastError: null,
        readyAt: new Date().toISOString(),
      };
      return extractor;
    } catch (firstErr) {
      // Retry once for transient warm-up / cache-race errors without fabricating output
      try {
        const extractor = (await pipeline('feature-extraction', BGE_MODEL_ID, {
          dtype: 'q8',
        })) as unknown as FeatureExtractor;
        bgeReadiness = {
          status: 'READY',
          modelId: BGE_MODEL_ID,
          lastError: null,
          readyAt: new Date().toISOString(),
        };
        return extractor;
      } catch (retryErr) {
        const msg = retryErr instanceof Error ? retryErr.message : String(firstErr);
        bgeReadiness = {
          status: 'ERROR',
          modelId: BGE_MODEL_ID,
          lastError: msg,
          readyAt: null,
        };
        throw retryErr;
      }
    }
  };

  cachedExtractorPromise = loadPipeline();

  try {
    return await cachedExtractorPromise;
  } catch (err) {
    cachedExtractorPromise = null;
    throw err;
  }
}

export async function runBgeProbe(transformersCacheDir: string): Promise<RuntimeProbeResult['bgeEmbedding']> {
  try {
    const extractor = await getBgeExtractor(transformersCacheDir);
    const out1 = await extractor('AC cooling insufficient; cabin stays warm', {
      pooling: 'mean',
      normalize: true,
    });
    const out2 = await extractor('Squeal heard during braking', {
      pooling: 'mean',
      normalize: true,
    });
    const v1 = Array.from(out1.data);
    const v2 = Array.from(out2.data);
    const allFinite = v1.every(Number.isFinite) && v2.every(Number.isFinite);
    const norm = Math.sqrt(v1.reduce((sum, x) => sum + x * x, 0));
    const differs = v1.some((val, idx) => Math.abs(val - (v2[idx] ?? 0)) > 1e-4);
    const ok = v1.length === 384 && v2.length === 384 && allFinite && differs && Math.abs(norm - 1) < 1e-3;
    return {
      ok,
      modelId: BGE_MODEL_ID,
      dimensions: v1.length,
      allFinite,
      norm: Number(norm.toFixed(6)),
      sampleValues: v1.slice(0, 4).map((n) => Number(n.toFixed(6))),
    };
  } catch (err) {
    return {
      ok: false,
      modelId: BGE_MODEL_ID,
      dimensions: 0,
      allFinite: false,
      norm: 0,
      sampleValues: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runJimpAndZxingProbe(): Promise<{
  jimpDecode: RuntimeProbeResult['jimpDecode'];
  zxingDecode: RuntimeProbeResult['zxingDecode'];
}> {
  const expectedText = 'DEMO-FILTER-I20-A';
  let width = 0;
  let height = 0;
  let img: Awaited<ReturnType<typeof Jimp.read>>;
  try {
    const qrBuffer = await QRCode.toBuffer(expectedText, { width: 320, margin: 2 });
    img = await Jimp.read(qrBuffer);
    width = img.width;
    height = img.height;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      jimpDecode: { ok: false, width: 0, height: 0, error: msg },
      zxingDecode: {
        ok: false,
        expectedText,
        decodedText: null,
        matched: false,
        error: 'Skipped because Jimp image decode failed',
      },
    };
  }

  try {
    const rgba = img.bitmap.data;
    const luminances = new Uint8ClampedArray(width * height);
    for (let i = 0; i < luminances.length; i++) {
      const r = rgba[i * 4];
      const g = rgba[i * 4 + 1];
      const b = rgba[i * 4 + 2];
      luminances[i] = ((r + g * 2 + b) >> 2) & 0xff;
    }
    const source = new RGBLuminanceSource(luminances, width, height);
    const bitmap = new BinaryBitmap(new HybridBinarizer(source));
    const reader = new QRCodeReader();
    const hints = new Map<number, unknown>();
    hints.set(DecodeHintType.TRY_HARDER, true);
    const decoded = reader.decode(bitmap, hints).getText();
    return {
      jimpDecode: { ok: width === 320 && height === 320, width, height },
      zxingDecode: {
        ok: decoded === expectedText,
        expectedText,
        decodedText: decoded,
        matched: decoded === expectedText,
      },
    };
  } catch (err) {
    return {
      jimpDecode: { ok: width > 0 && height > 0, width, height },
      zxingDecode: {
        ok: false,
        expectedText,
        decodedText: null,
        matched: false,
        error: err instanceof Error ? err.message : String(err),
      },
    };
  }
}

export async function runTesseractProbe(tesseractCacheDir: string): Promise<RuntimeProbeResult['tesseractOcr']> {
  try {
    await fsp.mkdir(tesseractCacheDir, { recursive: true });
    const img = new Jimp({ width: 1200, height: 400, color: 0xffffffff });
    const font = await loadFont(SANS_64_BLACK);
    img.print({ font, x: 40, y: 40, text: 'SYNTHETIC DEMO' });
    img.print({ font, x: 40, y: 120, text: 'JOB: JOB-2026-001' });
    img.print({ font, x: 40, y: 200, text: 'TASK: AC_SYSTEM_REPAIR' });
    img.print({ font, x: 40, y: 280, text: 'RESULT: PASS' });
    const pngBuffer = await img.getBuffer('image/png');

    const worker = await Tesseract.createWorker('eng', 1, {
      cachePath: tesseractCacheDir,
    });
    try {
      const { data } = await worker.recognize(pngBuffer);
      const text = data.text.trim();
      const matchedFields =
        text.includes('JOB-2026-001') &&
        text.includes('AC_SYSTEM_REPAIR') &&
        text.includes('PASS');
      return {
        ok: data.confidence >= 70 && matchedFields,
        confidence: data.confidence,
        extractedText: text,
        matchedFields,
      };
    } finally {
      await worker.terminate();
    }
  } catch (err) {
    return {
      ok: false,
      confidence: 0,
      extractedText: '',
      matchedFields: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function runAllRuntimeProbes(config: AppConfig): Promise<RuntimeProbeResult> {
  const [bgeEmbedding, jimpZxing, tesseractOcr] = await Promise.all([
    runBgeProbe(config.transformersCacheDir),
    runJimpAndZxingProbe(),
    runTesseractProbe(config.tesseractCacheDir),
  ]);

  return {
    checkedAt: new Date().toISOString(),
    nodeVersion: process.version,
    bgeEmbedding,
    jimpDecode: jimpZxing.jimpDecode,
    zxingDecode: jimpZxing.zxingDecode,
    tesseractOcr,
  };
}

export function checkModelCachePresence(config: AppConfig): {
  transformersCacheExists: boolean;
  tesseractCacheExists: boolean;
} {
  const transformersCacheExists =
    fs.existsSync(config.transformersCacheDir) &&
    fs.readdirSync(config.transformersCacheDir).length > 0;
  const tesseractCacheExists =
    fs.existsSync(config.tesseractCacheDir) &&
    fs.readdirSync(config.tesseractCacheDir).length > 0;
  return { transformersCacheExists, tesseractCacheExists };
}
