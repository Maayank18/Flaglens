#!/usr/bin/env node
/**
 * Deterministic AST stale-flag unwrapper CLI powered by FlagLens's TypeScript Compiler AST engine.
 * Safe by default (dry-run unless --apply is passed) and emits compact JSON for coding agents.
 *
 * Usage:
 *   node scripts/unwrap.mjs --flag <FLAG_KEY> [--keep true|false] [--apply] <path...>
 */

import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { extname, resolve, relative } from 'node:path';

const require = createRequire(import.meta.url);
const SUPPORTED_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs']);
const IGNORED_DIRS = new Set(['node_modules', 'dist', 'dist-test', '.git', '.vscode']);

function parseArgs(argv) {
  const opts = { flag: '', keepEnabled: true, apply: false, targets: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--flag' && i + 1 < argv.length) {
      opts.flag = argv[++i];
    } else if (a === '--keep' && i + 1 < argv.length) {
      opts.keepEnabled = argv[++i] !== 'false';
    } else if (a === '--apply') {
      opts.apply = true;
    } else if (!a.startsWith('-')) {
      opts.targets.push(a);
    }
  }
  return opts;
}

function collectFiles(targetPath, out) {
  if (!existsSync(targetPath)) return;
  const st = statSync(targetPath);
  if (st.isFile()) {
    if (SUPPORTED_EXTS.has(extname(targetPath).toLowerCase())) {
      out.push(targetPath);
    }
    return;
  }
  if (st.isDirectory()) {
    for (const entry of readdirSync(targetPath, { withFileTypes: true })) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      collectFiles(resolve(targetPath, entry.name), out);
    }
  }
}

const opts = parseArgs(process.argv.slice(2));
if (!opts.flag) {
  console.error(
    'Usage: node scripts/unwrap.mjs --flag <FLAG_KEY> [--keep true|false] [--apply] [paths...]'
  );
  process.exit(1);
}

const bundlePath = resolve(import.meta.dirname, '..', 'packages', 'flaglens-vscode', 'dist', 'unwrap.cjs');
if (!existsSync(bundlePath)) {
  console.error('Missing AST bundle. Run `npm run build:ext` first.');
  process.exit(1);
}

const { computeUnwrapEdits, applyUnwrapEdits } = require(bundlePath);
const cwd = process.cwd();
const scanRoots = opts.targets.length > 0 ? opts.targets.map((t) => resolve(cwd, t)) : [cwd];
const files = [];
for (const root of scanRoots) {
  collectFiles(root, files);
}

const changed = [];
let totalEdits = 0;
for (const file of files) {
  const original = readFileSync(file, 'utf8');
  const edits = computeUnwrapEdits(original, opts.flag, {
    fileName: file,
    keepEnabled: opts.keepEnabled,
  });
  if (edits.length > 0) {
    totalEdits += edits.length;
    changed.push({
      file: relative(cwd, file).replace(/\\/g, '/'),
      edits: edits.map((e) => e.description),
    });
    if (opts.apply) {
      writeFileSync(file, applyUnwrapEdits(original, edits), 'utf8');
    }
  }
}

console.log(
  JSON.stringify({
    flag: opts.flag,
    mode: opts.apply ? 'applied' : 'dry-run',
    keepEnabled: opts.keepEnabled,
    filesScanned: files.length,
    editsMatched: totalEdits,
    changed,
  })
);
