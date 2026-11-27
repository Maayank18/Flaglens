#!/usr/bin/env node
/**
 * Unified 1-command dev runner for FlagLens monorepo (`npm run dev`):
 * 1. Tries to boot & seed the self-hosted Flagsmith backend (skips gracefully if Docker unavailable)
 * 2. Launches the Vite + React Demo Storefront
 */

import { execFile, spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const DEMO_DIR = resolve(ROOT_DIR, 'apps', 'demo-storefront');
const FLAGLENS_CONFIG = resolve(ROOT_DIR, '.flaglens.json');
const DEMO_ENV = resolve(ROOT_DIR, 'apps', 'demo-storefront', '.env');

async function isDockerRunning() {
  try {
    await execFileAsync('docker', ['info', '--format', '{{.ServerVersion}}'], {
      cwd: ROOT_DIR,
      timeout: 10_000,
    });
    return true;
  } catch {
    return false;
  }
}

function runNodeScript(scriptRelPath, label) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn(process.execPath, [resolve(ROOT_DIR, scriptRelPath)], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
    child.on('error', rejectPromise);
    child.on('close', (code) => {
      if (code === 0) resolvePromise();
      else rejectPromise(new Error(`${label} exited with code ${code}`));
    });
  });
}

function spawnFrontend() {
  const viteBin = resolve(ROOT_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  const workspaceVite = resolve(DEMO_DIR, 'node_modules', 'vite', 'bin', 'vite.js');
  const bin = existsSync(viteBin) ? viteBin : existsSync(workspaceVite) ? workspaceVite : null;

  if (bin) {
    return spawn(process.execPath, [bin], { cwd: DEMO_DIR, stdio: 'inherit' });
  }
  if (process.platform === 'win32') {
    return spawn('cmd.exe', ['/d', '/s', '/c', 'npm --workspace=apps/demo-storefront run dev'], {
      cwd: ROOT_DIR,
      stdio: 'inherit',
    });
  }
  return spawn('npm', ['--workspace=apps/demo-storefront', 'run', 'dev'], {
    cwd: ROOT_DIR,
    stdio: 'inherit',
  });
}

async function main() {
  const dockerUp = await isDockerRunning();

  if (dockerUp) {
    console.log('\n[FlagLens Dev] Step 1/2: Booting & seeding self-hosted Flagsmith backend...\n');
    await runNodeScript('scripts/bootstrap.mjs', 'Backend bootstrap');
    console.log('\n[FlagLens Dev] Flagsmith backend ready at http://localhost:8000\n');
  } else {
    console.log('\n[FlagLens Dev] Docker is not running — skipping local Flagsmith backend.');

    if (existsSync(FLAGLENS_CONFIG) && existsSync(DEMO_ENV)) {
      console.log('[FlagLens Dev] Found .flaglens.json & apps/demo-storefront/.env — using existing config.');
    } else {
      console.log('[FlagLens Dev] No .flaglens.json found. To connect to Flagsmith Cloud, run:');
      console.log('  npm run stack:connect -- --url https://api.flagsmith.com/api/v1 --key <MASTER_KEY> --project <ID>\n');
      console.log('[FlagLens Dev] Or enable WSL2 & start Docker Desktop for local self-hosted Flagsmith.\n');
    }
  }

  console.log('[FlagLens Dev] Starting Demo Storefront frontend...');
  if (dockerUp) {
    console.log('  • Flagsmith Backend: http://localhost:8000');
  }
  console.log('  • Demo Storefront:   http://localhost:5173\n');

  const frontend = spawnFrontend();

  const cleanup = (signal) => {
    if (!frontend.killed) frontend.kill(signal);
  };
  process.on('SIGINT', () => cleanup('SIGINT'));
  process.on('SIGTERM', () => cleanup('SIGTERM'));

  frontend.on('close', (code) => process.exit(code ?? 0));
}

main().catch((err) => {
  console.error(`\n[FlagLens Dev ERROR] ${err.message}`);
  process.exit(1);
});
