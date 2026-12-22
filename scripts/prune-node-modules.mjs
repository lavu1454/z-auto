import fs from 'node:fs';
import path from 'node:path';

/**
 * Safely prunes non-runtime, cross-platform, and browser-only artifacts from node_modules
 * while preserving every Node.js runtime asset needed by onnxruntime-node, @huggingface/transformers,
 * and tesseract.js-core.
 */
const nodeModulesDir = path.resolve(process.cwd(), 'node_modules');
let removedBytes = 0;
let removedEntries = 0;

function entrySize(targetPath) {
  try {
    const stat = fs.lstatSync(targetPath);
    if (stat.isSymbolicLink()) return 0;
    if (!stat.isDirectory()) return stat.size;
    let total = 0;
    for (const child of fs.readdirSync(targetPath)) {
      total += entrySize(path.join(targetPath, child));
    }
    return total;
  } catch {
    return 0;
  }
}

function removeIfExists(targetPath) {
  if (!fs.existsSync(targetPath)) return;
  try {
    const bytes = entrySize(targetPath);
    fs.rmSync(targetPath, { recursive: true, force: true });
    removedBytes += bytes;
    removedEntries += 1;
  } catch (err) {
    console.warn(`[prune-node-modules] Skipped ${targetPath}:`, err instanceof Error ? err.message : err);
  }
}

function stripSourceMaps(dir) {
  if (!fs.existsSync(dir)) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const ent of entries) {
    const full = path.join(dir, ent.name);
    if (ent.isSymbolicLink()) continue;
    if (ent.isDirectory()) {
      stripSourceMaps(full);
    } else if (ent.isFile() && ent.name.endsWith('.map')) {
      removeIfExists(full);
    }
  }
}

function pruneOnnxRuntimeNode() {
  const napiRoot = path.join(nodeModulesDir, 'onnxruntime-node', 'bin', 'napi-v6');
  const altRoot = path.join(nodeModulesDir, 'onnxruntime-node', 'bin', 'napi-v3');
  const keepPlatform = process.platform;
  const keepArch = process.arch;

  for (const base of [napiRoot, altRoot]) {
    if (!fs.existsSync(base)) continue;
    for (const plat of fs.readdirSync(base)) {
      const platDir = path.join(base, plat);
      if (!fs.statSync(platDir).isDirectory()) continue;
      if (plat !== keepPlatform) {
        removeIfExists(platDir);
        continue;
      }
      for (const arch of fs.readdirSync(platDir)) {
        const archDir = path.join(platDir, arch);
        if (!fs.statSync(archDir).isDirectory()) continue;
        if (arch !== keepArch) {
          removeIfExists(archDir);
        }
      }
    }
  }
}

function pruneBrowserArtifacts() {
  // 1. Remove browser-only onnxruntime-web bundles (Node uses onnxruntime-node)
  removeIfExists(path.join(nodeModulesDir, 'onnxruntime-web', 'dist'));

  // 2. Remove browser-only @huggingface/transformers bundles (keep Node ESM/CJS builds)
  const tfDist = path.join(nodeModulesDir, '@huggingface', 'transformers', 'dist');
  if (fs.existsSync(tfDist)) {
    for (const name of fs.readdirSync(tfDist)) {
      if (
        name.startsWith('transformers.web.') ||
        name === 'transformers.js' ||
        name === 'transformers.min.js'
      ) {
        removeIfExists(path.join(tfDist, name));
      }
    }
  }

  // 3. Remove browser-only tesseract.js-core *.wasm.js wrappers (keep all Node *.js + *.wasm variants)
  const tessCoreDir = path.join(nodeModulesDir, 'tesseract.js-core');
  if (fs.existsSync(tessCoreDir)) {
    for (const name of fs.readdirSync(tessCoreDir)) {
      if (name.endsWith('.wasm.js')) {
        removeIfExists(path.join(tessCoreDir, name));
      }
    }
  }
}

if (fs.existsSync(nodeModulesDir)) {
  pruneOnnxRuntimeNode();
  pruneBrowserArtifacts();
  stripSourceMaps(nodeModulesDir);
  const savedMb = (removedBytes / (1024 * 1024)).toFixed(1);
  console.log(
    `[prune-node-modules] Kept ${process.platform}/${process.arch}; removed ${removedEntries} entries (${savedMb} MB).`,
  );
}
