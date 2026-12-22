import fsp from 'fs/promises';
import path from 'path';
import { Jimp, loadFont } from 'jimp';
import { SANS_14_BLACK, SANS_32_BLACK } from 'jimp/fonts';
import Tesseract from 'tesseract.js';
import type {
  BlankFormCanonicalOption,
  BlankFormCandidate,
  BlankFormFieldMatchCandidate,
  BlankFormImportCapabilities,
  BlankFormImportResult,
  BlankFormLayoutKind,
  BlankFormReviewStatus,
  BlankFormSourceRegion,
  CanonicalFieldCatalogEntry,
  WorkshopCustomFieldType,
  WorkshopExtensionPointId,
  WorkshopFieldOption,
  WorkshopSetupSection,
} from '../shared/types.ts';
import type { AppConfig } from './config.ts';
import { BGE_MODEL_ID, getBgeExtractor } from './probes.ts';
import { HttpError } from './workflow.ts';
import {
  CANONICAL_FIELD_CATALOG,
  hasUnsafeMarkup,
  sanitizeSetupText,
  slugifySetupId,
} from './workshopSetup.ts';

export const MAX_BLANK_FORM_BYTES = 5 * 1024 * 1024; // 5 MiB
export const MAX_BLANK_FORM_PIXELS = 12_000_000; // 12 MP
export const MAX_BLANK_FORM_DIMENSION_PX = 8_000;
export const BLANK_FORM_OCR_TIMEOUT_MS = 25_000;

// Conservative internal semantic matching thresholds tuned for canonical form labels
// (kept strictly separate from repair-case retrieval thresholds in knowledge.ts)
export const SETUP_SEMANTIC_AUTO_SUGGEST_THRESHOLD = 0.72;
export const SETUP_SEMANTIC_REVIEW_THRESHOLD = 0.58;
export const SETUP_SEMANTIC_AMBIGUITY_GAP = 0.05;

export const SCORE_INTERPRETATION_NOTE =
  'OCR recognition confidence (%) measures character readability only. Semantic similarity (cosine -1..1) is a heuristic label-closeness ranking — NOT a probability that a mapping is correct. Always verify manually.';

export const RETENTION_POLICY_NOTE =
  'Uploaded blank form images and extracted OCR text are processed transiently in memory and discarded immediately after scanning. Only non-sensitive scan metadata is logged.';

// Independent in-memory cache of canonical field catalog vectors (never touches repairCases index)
let cachedCatalogDir: string | null = null;
let cachedCatalogVectors: Array<{ entry: CanonicalFieldCatalogEntry; vector: number[] }> | null = null;

export interface OcrStructuredLine {
  text: string;
  confidence: number | null;
  bbox?: {
    x0: number;
    y0: number;
    x1: number;
    y1: number;
  };
}

export interface OcrEngineOutput {
  text: string;
  confidence: number;
  lines?: OcrStructuredLine[];
}

export function getBlankFormImportCapabilities(): BlankFormImportCapabilities {
  return {
    supportedFormats: ['PNG', 'JPEG'],
    unsupportedFormats: [
      {
        format: 'PDF',
        supported: false,
        reason:
          'PDF rasterization/extraction tools (pdftoppm, pdftotext, pdfinfo, mutool, qpdf, libreoffice, Docling) are not installed in this container, and shell-executing Ghostscript on untrusted PDFs is disabled for security. Export the blank form page as PNG or JPEG, or use manual setup.',
      },
      {
        format: 'Handwritten / Cursive Scans',
        supported: false,
        reason:
          'Tesseract.js printed-text OCR is not reliable for handwriting. Upload a clear printed blank form photo or use manual setup.',
      },
      {
        format: 'DOCX / XLSX / Office Files',
        supported: false,
        reason: 'Office document parsers are not enabled in this build. Export as PNG or JPEG.',
      },
    ],
    maxFileBytes: MAX_BLANK_FORM_BYTES,
    maxPixels: MAX_BLANK_FORM_PIXELS,
    maxDimensionPx: MAX_BLANK_FORM_DIMENSION_PX,
    processingTimeoutMs: BLANK_FORM_OCR_TIMEOUT_MS,
    ocrEngine: {
      id: 'tesseract.js@7 (eng)',
      available: true,
      structuredRegions: true,
      handwritingSupport: false,
      note: 'Extracts printed English text lines, word/line recognition confidence, and normalized bounding boxes in reading order.',
    },
    semanticMatcher: {
      id: BGE_MODEL_ID,
      available: true,
      note: 'Local embedding similarity matcher against canonical Z Auto fields only; falls back cleanly to exact alias + manual review if unavailable.',
    },
    doclingAvailable: false,
    pdfToolsAvailable: {
      pdftoppm: false,
      pdftotext: false,
      pdfinfo: false,
      mutool: false,
      qpdf: false,
      libreoffice: false,
    },
    privacyPolicy: RETENTION_POLICY_NOTE,
  };
}

function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom > 0 ? dot / denom : 0;
}

function normalizeForMatch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9\s]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function detectBlankFormFormat(
  buffer: Buffer,
  originalFilename: string,
): 'PNG' | 'JPEG' {
  const ext = path.extname(originalFilename || '').toLowerCase();
  const isPdfMagic =
    buffer.length >= 5 &&
    buffer[0] === 0x25 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x44 &&
    buffer[3] === 0x46 &&
    buffer[4] === 0x2d;

  if (ext === '.pdf' || isPdfMagic) {
    // Check shallowly for /Encrypt dictionary marker without invoking any PDF parser
    const isEncrypted =
      isPdfMagic &&
      buffer.subarray(0, Math.min(buffer.length, 65_536)).includes(Buffer.from('/Encrypt'));
    throw new HttpError(
      422,
      'PDF_NOT_SUPPORTED',
      isEncrypted
        ? 'Encrypted PDF files cannot be imported. Please upload an unencrypted clear photo (PNG or JPEG) of the blank form, or use manual setup. PDF parsing is not enabled in this build.'
        : 'Please upload a clear photo (PNG or JPEG) of the blank form, or use manual setup. PDF parsing is not enabled in this build.',
    );
  }

  if (!['.png', '.jpg', '.jpeg', ''].includes(ext)) {
    throw new HttpError(
      422,
      'INVALID_FILE_EXTENSION',
      `Unsupported file extension "${ext}". Please upload a blank PNG or JPEG image.`,
    );
  }

  if (
    buffer.length >= 8 &&
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47 &&
    buffer[4] === 0x0d &&
    buffer[5] === 0x0a &&
    buffer[6] === 0x1a &&
    buffer[7] === 0x0a
  ) {
    return 'PNG';
  }
  if (
    buffer.length >= 3 &&
    buffer[0] === 0xff &&
    buffer[1] === 0xd8 &&
    buffer[2] === 0xff
  ) {
    return 'JPEG';
  }

  throw new HttpError(
    422,
    'INVALID_IMAGE_MAGIC',
    'Uploaded file header does not match a valid PNG or JPEG image. Disguised or corrupted files are rejected.',
  );
}

function detectPotentialPii(line: string): string | null {
  if (/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(line)) {
    return 'Looks like an email address. Remove customer contact details before adding.';
  }
  if (/\b[A-Z]{2}\s?\d{1,2}\s?[A-Z]{1,3}\s?\d{4}\b/.test(line.toUpperCase())) {
    return 'Looks like a completed vehicle registration number. Upload blank forms only.';
  }
  if (/(?:\+?\d[\s\-]?){9,13}/.test(line)) {
    return 'Contains a long numeric sequence resembling a phone or ID number.';
  }
  return null;
}

function detectPopulatedValueAfterColon(line: string): boolean {
  const colonIdx = line.indexOf(':');
  if (colonIdx <= 1 || colonIdx >= line.length - 1) return false;
  const right = line.slice(colonIdx + 1).trim();
  if (!right) return false;
  // Blank placeholders, slashes (choice options), checkboxes, or pipe columns are NOT filled values
  if (/^[_\-\s.\[\]()□☐|/]+$/.test(right)) return false;
  if (right.includes('/')) {
    const parts = right.split('/').map((p) => p.trim()).filter(Boolean);
    if (parts.length >= 2 && parts.every((p) => /^[A-Za-z\s]+$/.test(p))) {
      return false;
    }
  }
  // Numeric reading with unit or standalone measurement (e.g., "42500 km", "6.8 C", "12.4 V", "28 psi")
  if (/\d+(?:\.\d+)?\s*(?:°?C|F|psi|bar|mm|cm|km|mi|V|A|kPa|rpm|L|ml|%)/i.test(right)) {
    return true;
  }
  // Date value (DD/MM/YYYY or YYYY-MM-DD)
  if (/\b\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}\b|\b\d{4}-\d{2}-\d{2}\b/.test(right)) {
    return true;
  }
  // Vehicle reg or phone or email
  if (detectPotentialPii(right)) {
    return true;
  }
  // Multi-character literal name/text entry after a labeled field (exclude common blank template cues)
  if (
    !/^(yes|no|n\/a|na|blank|optional|enter|write|tick|circle|select|good|bad|ok|clean|dirty|worn)\b/i.test(
      right,
    ) &&
    /[A-Za-z]{2,}/.test(right) &&
    /[A-Za-z0-9]{2,}\s+[A-Za-z0-9]{2,}/.test(right)
  ) {
    return true;
  }
  return false;
}

function detectSectionHeader(line: string): { headerLabel: string; section: WorkshopSetupSection } | null {
  const cleaned = line
    .trim()
    .replace(/^[-=_*#\s]+|[-=_*#:\s]+$/g, '')
    .trim();
  if (cleaned.length < 4 || cleaned.length > 48) return null;
  // Section headers rarely contain slashes or measurement units
  if (cleaned.includes('/') || /\(\s*(?:mm|cm|km|psi|bar|C|V)\s*\)/i.test(cleaned)) return null;
  // If line has a value after colon it's a field, not a header
  if (/:\s*\S+/.test(line)) return null;

  const upper = cleaned.toUpperCase();
  if (
    /^(?:SECTION\s*[A-Z0-9]+\s*[-–:]?\s*)?(?:REPAIR\s+TASK|TASK\s+EXECUTION|TASK\s+CHECKLIST|JOB\s+TASK|TECHNICIAN\s+TASK)/.test(
      upper,
    )
  ) {
    return { headerLabel: cleaned, section: 'TASK' };
  }
  if (
    /^(?:SECTION\s*[A-Z0-9]+\s*[-–:]?\s*)?(?:DIAGNOSIS|DIAGNOSTIC|TEST\s+READINGS?|MEASUREMENTS?|TECHNICAL\s+CHECKS?|INSPECTION\s+READINGS?)/.test(
      upper,
    )
  ) {
    return { headerLabel: cleaned, section: 'DIAGNOSIS' };
  }
  if (
    /^(?:SECTION\s*[A-Z0-9]+\s*[-–:]?\s*)?(?:INTAKE|BOOKING|ARRIVAL|CUSTOMER\s+INTAKE|VEHICLE\s+INTAKE|RECEPTION|PRE[\s-]?INSPECTION|VISUAL\s+CHECKLIST|CHECKLIST)/.test(
      upper,
    )
  ) {
    return { headerLabel: cleaned, section: 'INTAKE' };
  }
  return null;
}

function isHeaderOrNoiseLine(line: string): boolean {
  const cleaned = line.trim();
  if (cleaned.length < 3) return true;
  if (/^[-_=.*~:\s|/\\\[\]□☐]+$/.test(cleaned)) return true;
  // Pure alphanumeric gibberish with almost no real letters (common OCR speckle on blank/noisy images)
  const letterCount = (cleaned.match(/[A-Za-z]/g) ?? []).length;
  if (letterCount < 2) return true;
  const upper = cleaned.toUpperCase();
  if (
    upper.startsWith('SYNTHETIC DEMO') ||
    upper.startsWith('ILLUSTRATIVE BLANK') ||
    upper.startsWith('NOT AN OEM') ||
    upper.startsWith('DO NOT INCLUDE') ||
    upper.startsWith('BLANK FORM') ||
    upper.startsWith('WORKSHOP INSPECTION FORM') ||
    upper.startsWith('WORKSHOP SERVICE FORM') ||
    upper === 'END OF FORM'
  ) {
    return true;
  }
  return false;
}

function extractUnitAndCleanLabel(rawLabel: string): { label: string; unit?: string } {
  const unitMatch = rawLabel.match(
    /\(\s*([°%]?\s*(?:C|F|psi|bar|mm|cm|km|mi|V|A|kPa|rpm|deg|L|ml|Hz|Ohm|Nm|min|hrs?))\s*\)/i,
  );
  if (unitMatch) {
    const unit = unitMatch[1].replace(/\s+/g, '').trim();
    const label = rawLabel.replace(unitMatch[0], '').replace(/\s+/g, ' ').trim();
    return { label: label || rawLabel.trim(), unit };
  }
  const trailingUnit = rawLabel.match(/\b(°C|degC|psi|bar|kPa|mm|km|V)\s*$/i);
  if (trailingUnit) {
    const rawUnit = trailingUnit[1];
    const unit = rawUnit.toLowerCase() === 'degc' ? '°C' : rawUnit;
    const label = rawLabel.slice(0, trailingUnit.index).replace(/[:\-]+$/, '').trim();
    if (label.length >= 2) {
      return { label, unit };
    }
  }
  return { label: rawLabel.trim() };
}

function parseCandidateOptions(rawValue: string): WorkshopFieldOption[] | undefined {
  const trimmed = rawValue.replace(/^[_\s\[\]()□☐]+|[_\s\[\]()□☐]+$/g, '').trim();
  if (!trimmed || !trimmed.includes('/')) return undefined;
  const parts = trimmed
    .split('/')
    .map((p) => sanitizeSetupText(p))
    .filter((p) => p.length > 0 && p.length <= 40 && !/^_+$/.test(p));
  if (parts.length < 2 || parts.length > 10) return undefined;
  const seen = new Set<string>();
  const options: WorkshopFieldOption[] = [];
  for (const label of parts) {
    const id = slugifySetupId(label, 'opt');
    if (seen.has(id)) continue;
    seen.add(id);
    options.push({ id, label });
  }
  return options.length >= 2 ? options : undefined;
}

function inferSectionFromLabel(label: string): WorkshopSetupSection {
  const lower = label.toLowerCase();
  if (/(torque|tighten|bleed|replace|flush|installed|post[\s-]?repair|road\s+test|re[\s-]?check|task\s+verify)/.test(lower)) {
    return 'TASK';
  }
  if (
    /(temp|pressure|psi|bar|voltage|battery|dtc|fault|toe|camber|caster|blower|vent|coolant|leak|alignment|compressor|refrigerant|diagnosis|measured|test|tread)/.test(
      lower,
    )
  ) {
    return 'DIAGNOSIS';
  }
  return 'INTAKE';
}

function inferExtensionPointId(
  section: WorkshopSetupSection,
  isChecklistStyle: boolean,
): WorkshopExtensionPointId {
  if (section === 'TASK') {
    return isChecklistStyle ? 'task.repair_checklist' : 'task.diagnostic_fields';
  }
  if (section === 'DIAGNOSIS') {
    return 'job.diagnosis_form';
  }
  return isChecklistStyle ? 'booking.intake_checklist' : 'booking.intake_form';
}

const AUTOMOTIVE_ACRONYMS = new Set([
  'AC',
  'A/C',
  'VIN',
  'DTC',
  'OBD',
  'ABS',
  'SRS',
  'HVAC',
  'RPM',
  'PSI',
  'ECU',
  'TPMS',
  'OEM',
  'KM',
  'LED',
  'QC',
  'ID',
]);

function normalizeExtractedLabel(raw: string): string {
  let cleaned = raw
    // Strip leading item numbering like "1.", "1)", "Q1:", "A2."
    .replace(/^(?:[QqAa]?\d{1,2}[.)\]:]\s+|[a-zA-Z][.)]\s+)/, '')
    .replace(/_{2,}/g, '')
    .replace(/\s+/g, ' ')
    .replace(/[:\-|,;]+$/, '')
    .trim();

  if (!cleaned) return '';

  // Convert ALL-CAPS OCR headings/labels to readable Title Case while preserving acronyms
  const lettersOnly = cleaned.replace(/[^A-Za-z]/g, '');
  if (lettersOnly.length >= 4 && lettersOnly === lettersOnly.toUpperCase()) {
    cleaned = cleaned
      .split(/\s+/)
      .map((word) => {
        const upper = word.toUpperCase();
        if (AUTOMOTIVE_ACRONYMS.has(upper)) return upper;
        const lower = word.toLowerCase();
        return lower.charAt(0).toUpperCase() + lower.slice(1);
      })
      .join(' ');
  }

  return cleaned.slice(0, 100);
}

function isFragmentedOcrLabel(label: string): boolean {
  const words = label.split(/\s+/).filter(Boolean);
  if (words.length >= 3) {
    const singleCharWords = words.filter((w) => w.replace(/[^A-Za-z0-9]/g, '').length <= 1).length;
    if (singleCharWords / words.length > 0.5) return true;
  }
  const alnum = (label.match(/[A-Za-z0-9]/g) ?? []).length;
  return label.length >= 5 && alnum / label.length < 0.45;
}

function inferFieldTypeAndMeta(rawLine: string): {
  suggestedLabel: string;
  suggestedType: WorkshopCustomFieldType;
  suggestedUnit?: string;
  suggestedOptions?: WorkshopFieldOption[];
  isChecklistStyle: boolean;
  layoutKind: BlankFormLayoutKind;
  needsReview: boolean;
} {
  const trimmedRaw = sanitizeSetupText(rawLine);
  const hasCheckboxPrefix =
    /^[\[\(]\s*[\]xX\s]?\s*[\]\)]\s+/.test(trimmedRaw) ||
    /^[□☐✓✔■▪]\s*/.test(trimmedRaw) ||
    /^[-•*]\s+\[\s*\]\s+/.test(trimmedRaw);

  let cleanedLine = trimmedRaw
    .replace(/^[-•*]\s+\[\s*\]\s+/, '')
    .replace(/^[\[\(]\s*[\]\)]\s*/, '')
    .replace(/^[□☐✓✔■▪]\s*/, '')
    .replace(/^[-•*]\s+/, '')
    .trim();

  // Detect simple table-like rows ("Label | Options/Value | Notes") or tab-delimited columns
  let layoutKind: BlankFormLayoutKind = hasCheckboxPrefix ? 'CHECKBOX_ITEM' : 'LABELED_FIELD';
  let left = cleanedLine;
  let right = '';

  const tableParts = cleanedLine.split(/\s*[|]\s*|\t+/).map((p) => p.trim()).filter(Boolean);
  if (tableParts.length >= 2) {
    layoutKind = 'TABLE_ROW';
    left = tableParts[0];
    // Skip column header-only table rows (e.g. "ITEM | VALUE | REMARKS")
    right = tableParts.slice(1).join(' ');
  } else {
    const colonIdx = cleanedLine.indexOf(':');
    if (colonIdx > 1 && colonIdx < cleanedLine.length - 1) {
      left = cleanedLine.slice(0, colonIdx).trim();
      right = cleanedLine.slice(colonIdx + 1).trim();
    }
  }

  // Strip trailing blank fill-in lines or empty brackets, normalize spacing/capitalization
  left = left.replace(/_{2,}/g, '').replace(/\s+/g, ' ').trim();
  const { label: labelWithoutUnit, unit } = extractUnitAndCleanLabel(left);
  const suggestedLabel = normalizeExtractedLabel(labelWithoutUnit);

  const explicitOptions = parseCandidateOptions(right);
  if (explicitOptions) {
    const normSet = explicitOptions.map((o) => o.label.toLowerCase());
    const isYesNo =
      normSet.includes('yes') &&
      normSet.includes('no') &&
      explicitOptions.length <= 3;
    if (isYesNo) {
      return {
        suggestedLabel,
        suggestedType: 'YES_NO_NOT_CHECKED',
        isChecklistStyle: hasCheckboxPrefix,
        layoutKind: hasCheckboxPrefix ? 'CHECKBOX_ITEM' : 'CHOICE_GROUP',
        needsReview: true,
      };
    }
    return {
      suggestedLabel,
      suggestedType: 'SINGLE_CHOICE',
      suggestedOptions: explicitOptions,
      isChecklistStyle: hasCheckboxPrefix,
      layoutKind: layoutKind === 'TABLE_ROW' ? 'TABLE_ROW' : 'CHOICE_GROUP',
      needsReview: true,
    };
  }

  if (unit) {
    return {
      suggestedLabel,
      suggestedType: 'NUMBER',
      suggestedUnit: unit,
      isChecklistStyle: false,
      layoutKind,
      needsReview: true,
    };
  }

  if (/\bdate\b/i.test(suggestedLabel)) {
    return {
      suggestedLabel,
      suggestedType: 'DATE',
      isChecklistStyle: false,
      layoutKind,
      needsReview: true,
    };
  }

  if (/\b(notes?|remarks?|comments?|observations?|description)\b/i.test(suggestedLabel)) {
    return {
      suggestedLabel,
      suggestedType: 'LONG_TEXT',
      isChecklistStyle: false,
      layoutKind,
      needsReview: true,
    };
  }

  if (
    hasCheckboxPrefix ||
    (/\b(check|checked|inspection|condition|noise|response|operation|working|cleanliness|torque|verified)\b/i.test(
      suggestedLabel,
    ) &&
      !right)
  ) {
    return {
      suggestedLabel,
      suggestedType: 'YES_NO_NOT_CHECKED',
      isChecklistStyle: true,
      layoutKind: hasCheckboxPrefix ? 'CHECKBOX_ITEM' : layoutKind,
      needsReview: true,
    };
  }

  return {
    suggestedLabel,
    suggestedType: 'SHORT_TEXT',
    isChecklistStyle: false,
    layoutKind,
    needsReview: true,
  };
}

function isTableHeaderRow(line: string): boolean {
  if (!line.includes('|') && !line.includes('\t')) return false;
  const normalized = line.toUpperCase().replace(/[^A-Z|\t\s]/g, '').trim();
  const cols = normalized.split(/[|\t]+/).map((c) => c.trim()).filter(Boolean);
  if (cols.length < 2) return false;
  const headerWords = new Set([
    'ITEM',
    'FIELD',
    'CHECK',
    'CHECKLIST',
    'READING',
    'VALUE',
    'RESULT',
    'STATUS',
    'NOTES',
    'REMARKS',
    'SPEC',
    'UNIT',
    'LEFT',
    'RIGHT',
    'FRONT',
    'REAR',
    'PASS',
    'FAIL',
    'OK',
    'NA',
  ]);
  return cols.every((c) => headerWords.has(c));
}

function findExactAliasMatch(normalizedLabel: string): CanonicalFieldCatalogEntry | null {
  if (!normalizedLabel) return null;
  for (const entry of CANONICAL_FIELD_CATALOG) {
    if (normalizeForMatch(entry.label) === normalizedLabel) {
      return entry;
    }
    for (const alias of entry.aliases) {
      if (normalizeForMatch(alias) === normalizedLabel) {
        return entry;
      }
    }
  }
  return null;
}

export interface BlankFormProcessingOptions {
  /** Optional injection for tests verifying graceful semantic-model failure fallback */
  embedTextFn?: (texts: string[], transformersCacheDir: string) => Promise<number[][]>;
  /** Optional injection for tests verifying OCR failure fallback or structured lines */
  ocrFn?: (buffer: Buffer, tesseractCacheDir: string) => Promise<OcrEngineOutput>;
  /** Disable semantic matching explicitly */
  skipSemanticMatching?: boolean;
  /** Optional override for OCR timeout in tests */
  ocrTimeoutMs?: number;
}

async function defaultEmbedBatch(texts: string[], transformersCacheDir: string): Promise<number[][]> {
  const extractor = await getBgeExtractor(transformersCacheDir);
  const vectors: number[][] = [];
  for (const text of texts) {
    const out = await extractor(text, { pooling: 'mean', normalize: true });
    const vec = Array.from(out.data);
    if (!vec.length || !vec.every(Number.isFinite)) {
      throw new Error('BGE extractor returned non-finite or empty embedding vector');
    }
    vectors.push(vec);
  }
  return vectors;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(message)), timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

async function defaultRunOcr(
  buffer: Buffer,
  tesseractCacheDir: string,
  timeoutMs: number,
): Promise<OcrEngineOutput> {
  await fsp.mkdir(tesseractCacheDir, { recursive: true });
  let worker: Awaited<ReturnType<typeof Tesseract.createWorker>> | null = null;
  try {
    worker = await withTimeout(
      Tesseract.createWorker('eng', 1, {
        cachePath: tesseractCacheDir,
      }),
      timeoutMs,
      `OCR initialization timed out after ${timeoutMs}ms.`,
    );
    const { data } = await withTimeout(
      worker.recognize(buffer, {}, { blocks: true }),
      timeoutMs,
      `OCR processing timed out after ${timeoutMs}ms.`,
    );

    const extractedLines: OcrStructuredLine[] = [];
    for (const block of data.blocks ?? []) {
      for (const paragraph of block.paragraphs ?? []) {
        for (const line of paragraph.lines ?? []) {
          const lineText = (line.text ?? '').replace(/\r/g, '').trim();
          if (!lineText) continue;
          extractedLines.push({
            text: lineText,
            confidence:
              typeof line.confidence === 'number' && Number.isFinite(line.confidence)
                ? Number(line.confidence.toFixed(2))
                : null,
            bbox: line.bbox
              ? {
                  x0: line.bbox.x0,
                  y0: line.bbox.y0,
                  x1: line.bbox.x1,
                  y1: line.bbox.y1,
                }
              : undefined,
          });
        }
      }
    }

    // Sort into visual top-to-bottom, left-to-right reading order
    if (extractedLines.some((l) => l.bbox)) {
      extractedLines.sort((a, b) => {
        const ay = a.bbox?.y0 ?? 0;
        const by = b.bbox?.y0 ?? 0;
        if (Math.abs(ay - by) > 12) return ay - by;
        return (a.bbox?.x0 ?? 0) - (b.bbox?.x0 ?? 0);
      });
    }

    const fallbackText = (data.text ?? '').trim();
    const combinedText =
      extractedLines.length > 0 ? extractedLines.map((l) => l.text).join('\n') : fallbackText;

    return {
      text: combinedText,
      confidence: Number((data.confidence ?? 0).toFixed(2)),
      lines: extractedLines.length > 0 ? extractedLines : undefined,
    };
  } finally {
    if (worker) {
      await worker.terminate().catch(() => undefined);
    }
  }
}

export async function processBlankFormUpload(
  config: AppConfig,
  buffer: Buffer,
  originalFilename: string,
  options?: BlankFormProcessingOptions,
): Promise<BlankFormImportResult> {
  const startedAtMs = Date.now();
  const processedAt = new Date(startedAtMs).toISOString();
  const warnings: string[] = [];
  const preprocessingSteps: string[] = [];

  if (!buffer || buffer.length === 0) {
    throw new HttpError(422, 'EMPTY_FILE', 'Uploaded blank form file is empty.');
  }
  if (buffer.length > MAX_BLANK_FORM_BYTES) {
    throw new HttpError(
      422,
      'FILE_TOO_LARGE',
      `Uploaded blank form (${buffer.length} bytes) exceeds maximum limit (${MAX_BLANK_FORM_BYTES} bytes).`,
    );
  }

  const safeFilename = path.basename(originalFilename || 'blank-form.png');
  if (safeFilename.includes('\0') || originalFilename.includes('..')) {
    throw new HttpError(422, 'INVALID_FILENAME', 'Uploaded filename contains disallowed characters.');
  }

  const sourceKind = detectBlankFormFormat(buffer, safeFilename);

  // Validate actual image decoding, dimension caps, and prepare a grayscale/contrast-enhanced OCR copy
  let imageWidth: number | null = null;
  let imageHeight: number | null = null;
  let orientationNote: string | null = null;
  let ocrInputBuffer: Buffer = buffer;

  try {
    const decoded = await Jimp.read(buffer);
    imageWidth = decoded.width;
    imageHeight = decoded.height;
    const pixels = decoded.width * decoded.height;
    if (
      decoded.width <= 0 ||
      decoded.height <= 0 ||
      decoded.width > MAX_BLANK_FORM_DIMENSION_PX ||
      decoded.height > MAX_BLANK_FORM_DIMENSION_PX ||
      pixels > MAX_BLANK_FORM_PIXELS
    ) {
      throw new HttpError(
        422,
        'IMAGE_TOO_MANY_PIXELS',
        `Image dimensions (${decoded.width}x${decoded.height}) exceed safe processing limit.`,
      );
    }

    orientationNote =
      decoded.width > decoded.height
        ? 'Landscape image detected; OCR ran in top-to-bottom, left-to-right reading order.'
        : 'Portrait image detected; OCR ran in top-to-bottom reading order.';

    // Preprocess a transient grayscale/contrast copy for OCR (never mutates original upload preview)
    decoded.greyscale();
    decoded.contrast(0.18);
    ocrInputBuffer = await decoded.getBuffer('image/png');
    preprocessingSteps.push('Decoded & verified header/dimensions', 'Grayscale conversion', 'Light contrast boost (+0.18)');
  } catch (err) {
    if (err instanceof HttpError) throw err;
    throw new HttpError(
      422,
      'CORRUPT_IMAGE',
      'Unable to decode uploaded image. Please upload a valid blank PNG or JPEG photo.',
    );
  }

  // Step 1: Real Tesseract.js v7 structured OCR (within timeout)
  const timeoutMs = options?.ocrTimeoutMs ?? BLANK_FORM_OCR_TIMEOUT_MS;
  let ocrStatus: 'OK' | 'FAILED' = 'OK';
  let ocrConfidence: number | null = null;
  let ocrError: string | null = null;
  let extractedText = '';
  let structuredLines: OcrStructuredLine[] = [];

  try {
    const ocrResult = options?.ocrFn
      ? await withTimeout(
          options.ocrFn(buffer, config.tesseractCacheDir),
          timeoutMs,
          `OCR processing timed out after ${timeoutMs}ms.`,
        )
      : await defaultRunOcr(ocrInputBuffer, config.tesseractCacheDir, timeoutMs);
    extractedText = ocrResult.text;
    ocrConfidence = ocrResult.confidence;
    if (ocrResult.lines && ocrResult.lines.length > 0) {
      structuredLines = ocrResult.lines;
      preprocessingSteps.push('Extracted structured line bounding boxes in reading order');
    }
  } catch (err) {
    ocrStatus = 'FAILED';
    ocrError = err instanceof Error ? err.message : 'OCR engine failed to process this image.';
    warnings.push(
      'Text extraction failed. You can retry with a clearer photo or add fields manually.',
    );
  }

  // Normalize line entries (prefer structured line output with bbox/confidence when present)
  interface NormalizedLineEntry {
    lineIndex: number;
    text: string;
    confidence: number | null;
    sourceRegion: BlankFormSourceRegion | null;
  }

  const normalizedLines: NormalizedLineEntry[] = [];
  if (structuredLines.length > 0) {
    structuredLines.forEach((sl, idx) => {
      const cleaned = sanitizeSetupText(sl.text);
      if (!cleaned) return;
      let sourceRegion: BlankFormSourceRegion | null = null;
      if (sl.bbox && imageWidth && imageHeight && imageWidth > 0 && imageHeight > 0) {
        const x = Math.max(0, Math.min(1, sl.bbox.x0 / imageWidth));
        const y = Math.max(0, Math.min(1, sl.bbox.y0 / imageHeight));
        const width = Math.max(0, Math.min(1 - x, (sl.bbox.x1 - sl.bbox.x0) / imageWidth));
        const height = Math.max(0, Math.min(1 - y, (sl.bbox.y1 - sl.bbox.y0) / imageHeight));
        sourceRegion = {
          page: 1,
          x: Number(x.toFixed(4)),
          y: Number(y.toFixed(4)),
          width: Number(width.toFixed(4)),
          height: Number(height.toFixed(4)),
          lineIndex: idx + 1,
          ocrConfidence: sl.confidence,
        };
      }
      normalizedLines.push({
        lineIndex: idx + 1,
        text: cleaned,
        confidence: sl.confidence,
        sourceRegion,
      });
    });
  } else {
    extractedText
      .replace(/\r/g, '')
      .split('\n')
      .map((l) => sanitizeSetupText(l))
      .filter(Boolean)
      .forEach((text, idx) => {
        normalizedLines.push({
          lineIndex: idx + 1,
          text,
          confidence: ocrConfidence,
          sourceRegion: null,
        });
      });
  }

  // Step 2: Detect section headers, table headers, populated-value indicators & deterministic candidate parsing
  const detectedSections: string[] = [];
  let activeSection: WorkshopSetupSection | null = null;
  let activeSectionHeader: string | null = null;
  let populatedLineCount = 0;

  interface ParsedItem {
    idx: number;
    rawSnippet: string;
    safeLabel: string;
    normalized: string;
    section: WorkshopSetupSection;
    sectionHeader: string | null;
    lineOcrConfidence: number | null;
    sourceRegion: BlankFormSourceRegion | null;
    meta: ReturnType<typeof inferFieldTypeAndMeta>;
    exactMatch: CanonicalFieldCatalogEntry | null;
    unsafeContentWarning: string | null;
    piiWarning: string | null;
    hasPopulatedValue: boolean;
  }

  const parsedItems: ParsedItem[] = [];
  for (const entry of normalizedLines) {
    if (parsedItems.length >= 40) break;
    if (isHeaderOrNoiseLine(entry.text)) continue;

    // Ignore table header rows (e.g. "ITEM | VALUE | REMARKS")
    if (isTableHeaderRow(entry.text)) continue;

    // Track section headers without turning them into form fields
    const secHeader = detectSectionHeader(entry.text);
    if (secHeader) {
      activeSection = secHeader.section;
      activeSectionHeader = secHeader.headerLabel;
      if (!detectedSections.includes(secHeader.headerLabel)) {
        detectedSections.push(secHeader.headerLabel);
      }
      continue;
    }

    const meta = inferFieldTypeAndMeta(entry.text);
    const safeLabel = meta.suggestedLabel;
    if (safeLabel.length < 2) continue;

    // Reject single noisy OCR lines that contain almost no alphabetic chars
    if ((safeLabel.match(/[A-Za-z]/g) ?? []).length < 2) continue;

    const unsafeContentWarning = hasUnsafeMarkup(entry.text)
      ? 'Contains disallowed HTML/script text. Exclude or rewrite as plain text before adding.'
      : null;
    const piiWarning = detectPotentialPii(entry.text);
    const hasPopulatedValue = detectPopulatedValueAfterColon(entry.text);
    if (hasPopulatedValue) populatedLineCount += 1;

    const normalized = normalizeForMatch(safeLabel);
    const exactMatch = findExactAliasMatch(normalized);
    const section = activeSection ?? inferSectionFromLabel(safeLabel);

    parsedItems.push({
      idx: parsedItems.length,
      rawSnippet: entry.text.slice(0, 180),
      safeLabel,
      normalized,
      section,
      sectionHeader: activeSectionHeader,
      lineOcrConfidence: entry.confidence,
      sourceRegion: entry.sourceRegion,
      meta,
      exactMatch,
      unsafeContentWarning,
      piiWarning,
      hasPopulatedValue,
    });
  }

  if (ocrStatus === 'OK' && parsedItems.length === 0) {
    warnings.push(
      'No readable blank form field labels were detected. No fields were invented — please upload a clearer blank photo or use manual setup.',
    );
  }

  const piiHitCount = parsedItems.filter((p) => Boolean(p.piiWarning)).length;
  const potentialFilledDocument = piiHitCount >= 1 || populatedLineCount >= 2;
  const filledDocumentWarning = potentialFilledDocument
    ? 'This image appears to contain filled-in customer data, vehicle identifiers, or completed readings. Blank templates only are permitted — exclude populated values before creating draft fields.'
    : null;

  if (filledDocumentWarning) {
    warnings.push(filledDocumentWarning);
  }

  // Step 3: Real local BGE-small semantic field matching (ONLY for unmatched safe candidates)
  let semanticStatus: 'USED' | 'UNAVAILABLE' | 'SKIPPED' = 'SKIPPED';
  let semanticModelId: string | null = null;
  let semanticError: string | null = null;

  const unmatched = parsedItems.filter((p) => !p.exactMatch && !p.unsafeContentWarning);
  const semanticVectorsByIdx = new Map<number, number[]>();
  let catalogVectors: Array<{ entry: CanonicalFieldCatalogEntry; vector: number[] }> = [];

  if (unmatched.length > 0 && !options?.skipSemanticMatching) {
    const embedBatch = options?.embedTextFn ?? defaultEmbedBatch;
    try {
      if (
        !options?.embedTextFn &&
        cachedCatalogVectors &&
        cachedCatalogDir === config.transformersCacheDir
      ) {
        catalogVectors = cachedCatalogVectors;
      } else {
        const catVecs = await embedBatch(
          CANONICAL_FIELD_CATALOG.map((e) => e.embeddingText),
          config.transformersCacheDir,
        );
        catalogVectors = CANONICAL_FIELD_CATALOG.map((entry, i) => ({
          entry,
          vector: catVecs[i],
        }));
        if (!options?.embedTextFn) {
          cachedCatalogVectors = catalogVectors;
          cachedCatalogDir = config.transformersCacheDir;
        }
      }

      const candVecs = await embedBatch(
        unmatched.map(
          (u) => `${u.safeLabel}${u.meta.suggestedUnit ? ` (${u.meta.suggestedUnit})` : ''}`,
        ),
        config.transformersCacheDir,
      );
      unmatched.forEach((u, i) => {
        if (candVecs[i]) {
          semanticVectorsByIdx.set(u.idx, candVecs[i]);
        }
      });
      semanticStatus = 'USED';
      semanticModelId = BGE_MODEL_ID;
    } catch (err) {
      semanticStatus = 'UNAVAILABLE';
      semanticError =
        err instanceof Error ? err.message : 'Local semantic field matcher is unavailable.';
      warnings.push(
        'Semantic matching model is unavailable; exact alias matches and manual field review remain available.',
      );
    }
  }

  // Step 4: Build reviewable candidates + duplicate detection + protection flags
  const seenNormalizedLabels = new Map<string, number>();
  const candidates: BlankFormCandidate[] = parsedItems.map((item, idx) => {
    let topMatches: BlankFormFieldMatchCandidate[] = [];
    let matchedCoreFieldId: string | null = null;
    let matchedCoreFieldLabel: string | null = null;
    let protectedMatch = false;
    let matchMethod: 'EXACT_ALIAS' | 'BGE_SEMANTIC' | 'NONE' = 'NONE';
    let matchReason: string | null = null;
    let ambiguityWarning: string | null = null;
    let suggestedAction: BlankFormCandidate['suggestedAction'] = 'ADD_NEW_FIELD';
    let reviewStatus: BlankFormReviewStatus = 'REVIEW_REQUIRED';

    if (item.unsafeContentWarning) {
      suggestedAction = 'IGNORE';
      reviewStatus = 'UNSAFE_EXCLUDED';
      matchReason = 'Excluded due to disallowed HTML/script text.';
    } else if (item.exactMatch) {
      matchMethod = 'EXACT_ALIAS';
      matchedCoreFieldId = item.exactMatch.id;
      matchedCoreFieldLabel = item.exactMatch.label;
      protectedMatch = Boolean(item.exactMatch.locked);
      suggestedAction = 'MAP_TO_EXISTING';
      reviewStatus = 'AUTO_SUGGEST_REUSE';
      matchReason = protectedMatch
        ? `Exact alias match to protected canonical field "${item.exactMatch.label}". Reuse read-only; import cannot overwrite it.`
        : `Exact alias match to existing canonical field "${item.exactMatch.label}".`;
      topMatches = [
        {
          canonicalFieldId: item.exactMatch.id,
          canonicalLabel: item.exactMatch.label,
          section: item.exactMatch.section,
          locationLabel: item.exactMatch.locationLabel,
          method: 'EXACT_ALIAS',
          similarityScore: 1,
          protectedField: Boolean(item.exactMatch.locked),
        },
      ];
    } else if (semanticVectorsByIdx.has(item.idx) && catalogVectors.length > 0) {
      const vec = semanticVectorsByIdx.get(item.idx)!;
      const scored = catalogVectors
        .map((c) => ({
          entry: c.entry,
          score: Number(cosineSimilarity(vec, c.vector).toFixed(4)),
        }))
        .sort((a, b) => b.score - a.score)
        .slice(0, 3);

      topMatches = scored.map((s) => ({
        canonicalFieldId: s.entry.id,
        canonicalLabel: s.entry.label,
        section: s.entry.section,
        locationLabel: s.entry.locationLabel,
        method: 'BGE_SEMANTIC',
        similarityScore: s.score,
        protectedField: Boolean(s.entry.locked),
      }));

      const best = scored[0];
      const second = scored[1];
      if (best && best.score >= SETUP_SEMANTIC_AUTO_SUGGEST_THRESHOLD) {
        const gap = second ? best.score - second.score : 1;
        matchedCoreFieldId = best.entry.id;
        matchedCoreFieldLabel = best.entry.label;
        protectedMatch = Boolean(best.entry.locked);
        matchMethod = 'BGE_SEMANTIC';
        if (
          gap < SETUP_SEMANTIC_AMBIGUITY_GAP &&
          second &&
          second.score >= SETUP_SEMANTIC_REVIEW_THRESHOLD
        ) {
          suggestedAction = 'REVIEW_AMBIGUOUS';
          reviewStatus = 'REVIEW_REQUIRED';
          ambiguityWarning = `Close semantic similarity between "${best.entry.label}" and "${second.entry.label}". Choose manually.`;
          matchReason = `Ambiguous semantic ranking (top similarity ${best.score} vs ${second.score}).`;
        } else {
          suggestedAction = 'MAP_TO_EXISTING';
          reviewStatus = 'AUTO_SUGGEST_REUSE';
          matchReason = protectedMatch
            ? `Semantic similarity match to protected canonical field "${best.entry.label}". Verify before reusing read-only.`
            : `Semantic similarity match to canonical field "${best.entry.label}". Verify manually.`;
        }
      } else if (best && best.score >= SETUP_SEMANTIC_REVIEW_THRESHOLD) {
        matchMethod = 'BGE_SEMANTIC';
        suggestedAction = item.meta.isChecklistStyle ? 'ADD_CHECKLIST_ITEM' : 'REVIEW_AMBIGUOUS';
        reviewStatus = 'REVIEW_REQUIRED';
        ambiguityWarning = `Possible match with existing field "${best.entry.label}" — confirm whether to reuse or add as a new field.`;
        matchReason = `Below auto-suggest threshold (similarity ${best.score}).`;
      } else {
        suggestedAction = item.meta.isChecklistStyle ? 'ADD_CHECKLIST_ITEM' : 'ADD_NEW_FIELD';
        reviewStatus = 'REVIEW_REQUIRED';
        matchReason = 'No strong match in canonical field catalog — proposed as a new draft field.';
      }
    } else if (item.meta.isChecklistStyle) {
      suggestedAction = 'ADD_CHECKLIST_ITEM';
      reviewStatus = 'REVIEW_REQUIRED';
      matchReason =
        semanticStatus === 'UNAVAILABLE'
          ? 'Semantic matcher unavailable; verify manually.'
          : 'Detected checklist-style item.';
    } else {
      matchReason =
        semanticStatus === 'UNAVAILABLE'
          ? 'Semantic matcher unavailable; verify manually.'
          : 'Proposed as a new draft field — verify type and section manually.';
    }

    let duplicateWarning: string | null = null;
    if (seenNormalizedLabels.has(item.normalized)) {
      duplicateWarning = 'Duplicate or repeated label detected in this uploaded form.';
      if (suggestedAction === 'ADD_NEW_FIELD' || suggestedAction === 'ADD_CHECKLIST_ITEM') {
        suggestedAction = 'IGNORE';
      }
      if (reviewStatus !== 'UNSAFE_EXCLUDED') {
        reviewStatus = 'DUPLICATE_DETECTED';
      }
    } else {
      seenNormalizedLabels.set(item.normalized, idx);
    }

    if (item.piiWarning && suggestedAction !== 'IGNORE') {
      suggestedAction = 'REVIEW_AMBIGUOUS';
      reviewStatus = 'PRIVACY_WARNING';
    } else if (item.hasPopulatedValue && !item.piiWarning && reviewStatus !== 'UNSAFE_EXCLUDED') {
      reviewStatus = 'PRIVACY_WARNING';
    }

    if (!item.unsafeContentWarning && !item.piiWarning) {
      if (isFragmentedOcrLabel(item.safeLabel)) {
        suggestedAction = 'IGNORE';
        reviewStatus = 'REVIEW_REQUIRED';
        ambiguityWarning =
          ambiguityWarning ??
          'Fragmented or noisy OCR text detected. Correct the label from the source image or exclude it.';
      } else if (
        item.lineOcrConfidence !== null &&
        item.lineOcrConfidence < 60 &&
        suggestedAction !== 'IGNORE'
      ) {
        if (suggestedAction === 'ADD_NEW_FIELD' || suggestedAction === 'ADD_CHECKLIST_ITEM') {
          suggestedAction = 'REVIEW_AMBIGUOUS';
        }
        reviewStatus = 'REVIEW_REQUIRED';
        ambiguityWarning =
          ambiguityWarning ??
          `Low OCR recognition confidence (${item.lineOcrConfidence}%). Verify or correct the label against the source region.`;
      }
    }

    const piiOrPopulatedWarning =
      item.piiWarning ??
      (item.hasPopulatedValue
        ? 'Line appears to contain a filled-in value or reading. Upload blank forms only and verify before keeping.'
        : null);

    return {
      id: `cand_${idx + 1}_${slugifySetupId(item.safeLabel, 'item')}`,
      rawSnippet: item.rawSnippet,
      suggestedLabel: item.safeLabel,
      suggestedSection: item.section,
      suggestedExtensionPointId: inferExtensionPointId(item.section, item.meta.isChecklistStyle),
      suggestedType: item.meta.suggestedType,
      ...(item.meta.suggestedUnit ? { suggestedUnit: item.meta.suggestedUnit } : {}),
      ...(item.meta.suggestedOptions ? { suggestedOptions: item.meta.suggestedOptions } : {}),
      suggestedAction,
      matchedCoreFieldId,
      matchedCoreFieldLabel,
      protectedMatch,
      matchMethod,
      matchReason,
      topMatches,
      lineOcrConfidence: item.lineOcrConfidence,
      sourceRegion: item.sourceRegion,
      layoutKind: item.meta.layoutKind,
      sectionHeader: item.sectionHeader,
      reviewStatus,
      ambiguityWarning,
      duplicateWarning,
      piiWarning: piiOrPopulatedWarning,
      unsafeContentWarning: item.unsafeContentWarning,
      needsManualReview: true,
    };
  });

  if (candidates.some((c) => c.piiWarning) && !filledDocumentWarning) {
    warnings.push(
      'One or more lines look like populated customer/vehicle data. Exclude any personal information before creating fields.',
    );
  }

  const canonicalCatalogOptions: BlankFormCanonicalOption[] = CANONICAL_FIELD_CATALOG.map(
    (entry) => ({
      id: entry.id,
      label: entry.label,
      section: entry.section,
      locked: entry.locked,
      locationLabel: entry.locationLabel,
    }),
  );

  // Drop OCR working copy reference promptly
  ocrInputBuffer = Buffer.alloc(0);

  return {
    sourceKind,
    ocrStatus,
    ocrConfidence,
    ocrError,
    semanticStatus,
    semanticModelId,
    semanticError,
    rawLineCount: normalizedLines.length,
    extractedPreviewLines: normalizedLines.map((l) => l.text).slice(0, 20),
    candidates,
    warnings,
    disclaimer:
      'Automated checks cannot guarantee a blank form is free of personal data. Review every suggested field before saving. Nothing is published automatically.',
    processedAt,
    imageWidth,
    imageHeight,
    orientationNote,
    preprocessingSteps,
    detectedSections,
    potentialFilledDocument,
    filledDocumentWarning,
    processingTimeMs: Date.now() - startedAtMs,
    retentionPolicyNote: RETENTION_POLICY_NOTE,
    canonicalCatalogOptions,
    scoreInterpretationNote: SCORE_INTERPRETATION_NOTE,
  };
}

export type BlankFormFixtureKind =
  | 'ac-blank'
  | 'general-blank'
  | 'table-checklist'
  | 'task-card'
  | 'filled-pii'
  | 'low-contrast'
  | 'blank-white';

/**
 * Generates clearly labelled fictional BLANK (or synthetic benchmark) inspection form PNG fixtures.
 * Always flows through normal upload -> real Tesseract.js v7 OCR -> real BGE-small pipeline.
 */
export async function generateBlankFormFixturePng(
  kind: BlankFormFixtureKind,
): Promise<{ buffer: Buffer; filename: string }> {
  if (kind === 'blank-white') {
    const img = new Jimp({ width: 800, height: 600, color: 0xffffffff });
    return {
      buffer: await img.getBuffer('image/png'),
      filename: 'synthetic-blank-empty-page.png',
    };
  }

  const width = 1200;
  const height = kind === 'table-checklist' ? 1050 : 940;
  const img = new Jimp({ width, height, color: 0xffffffff });
  const font32 = await loadFont(SANS_32_BLACK);
  const font14 = await loadFont(SANS_14_BLACK);

  // Clean border for crisp OCR legibility
  const data = img.bitmap.data;
  for (let x = 24; x < width - 24; x++) {
    for (let y = 24; y < 32; y++) {
      const i = (y * width + x) * 4;
      data[i] = 30;
      data[i + 1] = 41;
      data[i + 2] = 59;
    }
    for (let y = height - 32; y < height - 24; y++) {
      const i = (y * width + x) * 4;
      data[i] = 30;
      data[i + 1] = 41;
      data[i + 2] = 59;
    }
  }

  if (kind === 'ac-blank') {
    img.print({ font: font32, x: 64, y: 60, text: 'SYNTHETIC DEMO BLANK AC SERVICE FORM' });
    img.print({
      font: font14,
      x: 64,
      y: 108,
      text: 'ILLUSTRATIVE BLANK FIXTURE - NOT AN OEM FORM - DO NOT INCLUDE CUSTOMER DATA',
    });

    const lines = [
      'Vehicle Reg. No.:',
      'KM Reading:',
      'Customer Complaint:',
      'AC Vent Temp (C):',
      'Blower Speed:',
      'Filter Condition: Clean / Dirty / Not checked',
      'Compressor Clutch Operation:',
    ];
    let y = 185;
    for (const line of lines) {
      img.print({ font: font32, x: 70, y, text: line });
      y += 92;
    }

    return {
      buffer: await img.getBuffer('image/png'),
      filename: 'synthetic-blank-ac-service-form.png',
    };
  }

  if (kind === 'table-checklist') {
    img.print({ font: font32, x: 64, y: 60, text: 'SYNTHETIC DEMO BLANK INSPECTION TABLE' });
    img.print({
      font: font14,
      x: 64,
      y: 108,
      text: 'ILLUSTRATIVE BLANK FIXTURE - MULTI-SECTION CHECKLIST AND ALIGNMENT TABLE',
    });

    const rows = [
      { y: 175, text: 'INTAKE' },
      { y: 245, text: 'License Plate:' },
      { y: 315, text: '[ ] Exterior Scratch Check' },
      { y: 395, text: 'DIAGNOSIS' },
      { y: 465, text: 'ITEM | RESULT | NOTES' },
      { y: 535, text: 'Front Toe (mm) | ______' },
      { y: 605, text: 'Camber Angle (deg) | ______' },
      { y: 675, text: 'Brake Fluid Condition | Good / Dark / Low' },
      { y: 760, text: 'REPAIR TASK' },
      { y: 830, text: '[ ] Wheel Nut Torque Check' },
      { y: 900, text: 'Post Repair Notes:' },
    ];
    for (const row of rows) {
      img.print({ font: font32, x: 70, y: row.y, text: row.text });
    }

    return {
      buffer: await img.getBuffer('image/png'),
      filename: 'synthetic-blank-multi-section-table.png',
    };
  }

  if (kind === 'task-card') {
    img.print({ font: font32, x: 64, y: 60, text: 'SYNTHETIC DEMO BLANK TASK CHECKLIST' });
    img.print({
      font: font14,
      x: 64,
      y: 108,
      text: 'ILLUSTRATIVE BLANK FIXTURE - TASK SECTION DIAGNOSTICS AND VERIFICATION',
    });

    const lines = [
      'REPAIR TASK',
      'Refrigerant Charge (psi):',
      'Evaporator Drain Check:',
      'Cabin Filter Replaced: Yes / No',
      'Technician Remarks:',
    ];
    let y = 195;
    for (const line of lines) {
      img.print({ font: font32, x: 70, y, text: line });
      y += 110;
    }

    return {
      buffer: await img.getBuffer('image/png'),
      filename: 'synthetic-blank-task-card.png',
    };
  }

  if (kind === 'filled-pii') {
    img.print({ font: font32, x: 64, y: 60, text: 'SYNTHETIC FILLED SAMPLE WARNING TEST' });
    img.print({
      font: font14,
      x: 64,
      y: 108,
      text: 'FICTIONAL TEST DATA ONLY - USED TO VERIFY PRIVACY GUARDRAILS',
    });

    const lines = [
      'Customer Name: Ramesh Kumar',
      'Phone Number: 9876543210',
      'Vehicle Reg. No.: TN01AB1234',
      'Odometer Reading: 42500 km',
      'AC Vent Temp (C): 6.8 C',
    ];
    let y = 195;
    for (const line of lines) {
      img.print({ font: font32, x: 70, y, text: line });
      y += 110;
    }

    return {
      buffer: await img.getBuffer('image/png'),
      filename: 'synthetic-filled-pii-warning.png',
    };
  }

  if (kind === 'low-contrast') {
    img.print({ font: font32, x: 64, y: 60, text: 'SYNTHETIC DEMO LOW CONTRAST BLANK FORM' });
    const lines = [
      'Vehicle Reg. No.:',
      'Odometer Reading:',
      'Coolant Level: Full / Low / Not checked',
      'Battery Voltage (V):',
      'Road Test Noise Check:',
    ];
    let y = 195;
    for (const line of lines) {
      img.print({ font: font32, x: 70, y, text: line });
      y += 110;
    }
    // Simulate faded/low-contrast photocopy
    img.brightness(0.45);
    img.contrast(-0.45);
    return {
      buffer: await img.getBuffer('image/png'),
      filename: 'synthetic-blank-low-contrast.png',
    };
  }

  // default: general-blank
  img.print({ font: font32, x: 64, y: 60, text: 'SYNTHETIC DEMO BLANK GENERAL INSPECTION' });
  img.print({
    font: font14,
    x: 64,
    y: 108,
    text: 'ILLUSTRATIVE BLANK FIXTURE - NOT AN OEM FORM - DO NOT INCLUDE CUSTOMER DATA',
  });

  const lines = [
    'License Plate:',
    'Odometer Reading:',
    'Fuel Gauge:',
    'Tire Tread Depth (mm):',
    'Battery Voltage (V):',
    'Wiper Condition: Good / Worn / Not checked',
    'Underbody Visual Check:',
  ];
  let y = 185;
  for (const line of lines) {
    img.print({ font: font32, x: 70, y, text: line });
    y += 92;
  }

  return {
    buffer: await img.getBuffer('image/png'),
    filename: 'synthetic-blank-general-inspection-form.png',
  };
}
