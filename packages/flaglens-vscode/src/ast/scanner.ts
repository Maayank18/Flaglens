import { scanPythonFlags } from './pyParser.js';
import { scanTypeScriptFlags } from './tsParser.js';
import { FlagReference } from './types.js';

const TS_JS_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);

export function isSupportedFlagFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.py')) return true;
  for (const ext of TS_JS_EXTS) {
    if (lower.endsWith(ext)) return true;
  }
  return false;
}

export function scanDocumentText(text: string, fileName: string): FlagReference[] {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.py')) {
    return scanPythonFlags(text);
  }
  if (isSupportedFlagFile(lower)) {
    return scanTypeScriptFlags(text, fileName);
  }
  return [];
}
