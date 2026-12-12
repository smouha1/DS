#!/usr/bin/env node
/* ============================================================================
   tools/typecheck.mjs — TypeScript & AST Contract Verifier (Smouha Pick 5.2.0)
   ----------------------------------------------------------------------------
   1. Executes `node_modules/typescript/bin/tsc --noEmit` automatically whenever
      `process.env.SMOUHA_CLOUD_ZERO_DEP !== '1'` and `realTscJs` exists.
   2. Always runs `tools/ast-lint.mjs` (Strict TypeScript AST, Scope, Write-Target,
      Import Graph & Zero-Dead-Export Verifier with Cloud Zero-Dependency fallback).
   ============================================================================ */
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');

const realTscJs = path.join(rootDir, 'node_modules', 'typescript', 'bin', 'tsc');
let ranRealTsc = false;

if (process.env.SMOUHA_CLOUD_ZERO_DEP !== '1' && fs.existsSync(realTscJs)) {
  const res = spawnSync(process.execPath, [realTscJs, '--noEmit', '--pretty', 'false'], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  if (res.status !== 0) {
    process.exit(res.status ?? 1);
  }
  ranRealTsc = true;
}

const astRes = spawnSync(process.execPath, [path.join(__dirname, 'ast-lint.mjs')], {
  cwd: rootDir,
  stdio: 'inherit',
});
if (astRes.status !== 0) {
  process.exit(astRes.status ?? 1);
}

if (ranRealTsc) {
  console.log('✓ Real TypeScript compiler (tsc --noEmit) + Strict AST verification passed (0 errors).');
} else {
  console.log('✓ Smouha Pick 5.2.0 Strict TypeScript AST & Contract Verifier passed (0 errors).');
}
