#!/usr/bin/env node
/* ============================================================================
   tools/benchmark-cold-start.mjs — 40-Sample 5-Stage Cold-Start Pipeline Benchmark
   ----------------------------------------------------------------------------
   Measures N = 40 iterations across the real 42,852-product catalog (4.08 MB):
     1. Stage 1: Raw 4.08 MB JSON file read
     2. Stage 2: JSON.parse + Worker tuple normalization (42,852 rows)
     3. Stage 3: Structured-Clone transfer simulation
     4. Stage 4: Main-thread O(1) Map index construction (bySku, bySuffix6)
     5. Stage 5: First interactive lookup (SKU, Barcode, Suffix6, Name)
   ============================================================================ */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const productsPath = path.join(rootDir, 'data/products.json');

const searchMod = await import('../dist/assets/js/search.js');
const workerSrc = fs.readFileSync(path.join(rootDir, 'dist/assets/js/search-worker.js'), 'utf8');

const workerSandbox = {
  performance,
  Date,
  Array,
  String,
  Number,
  JSON,
  Math,
  RegExp,
  lastPosted: null,
  self: {
    postMessage(msg) {
      workerSandbox.lastPosted = msg;
    },
  },
};
vm.createContext(workerSandbox);
vm.runInContext(workerSrc, workerSandbox);

function stats(arr) {
  const s = [...arr].sort((a, b) => a - b);
  const pick = (p) => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  return {
    min: Number(s[0].toFixed(2)),
    p50: Number(pick(0.5).toFixed(2)),
    p90: Number(pick(0.9).toFixed(2)),
    p95: Number(pick(0.95).toFixed(2)),
    max: Number(s[s.length - 1].toFixed(2)),
  };
}

const N = 40;
const s1 = [], s2 = [], s3 = [], s4 = [], s5 = [], total = [];
const memBefore = process.memoryUsage().heapUsed;

for (let i = 0; i < N; i++) {
  const t0 = performance.now();
  const rawText = fs.readFileSync(productsPath, 'utf8');
  const t1 = performance.now();

  workerSandbox.self.onmessage({
    data: { id: 'b_' + i, type: 'parseAndNormalize', rawText },
  });
  const workerProducts = workerSandbox.lastPosted.products;
  const t2 = performance.now();

  const cloned = structuredClone(workerProducts);
  const t3 = performance.now();

  await searchMod.buildAsync(cloned);
  const t4 = performance.now();

  searchMod.query('902875');
  searchMod.queryPelican('06926202200083');
  searchMod.query('200083');
  searchMod.query('Wasabi Paste');
  const t5 = performance.now();

  s1.push(t1 - t0);
  s2.push(t2 - t1);
  s3.push(t3 - t2);
  s4.push(t4 - t3);
  s5.push(t5 - t4);
  total.push(t5 - t0);
}

const heapDeltaMb = Number(((process.memoryUsage().heapUsed - memBefore) / (1024 * 1024)).toFixed(2));
const report = {
  iterations: N,
  productsCount: searchMod.count(),
  heapDeltaMb,
  stage1_fileReadMs: stats(s1),
  stage2_workerParseAndNormalizeMs: stats(s2),
  stage3_structuredCloneTransferMs: stats(s3),
  stage4_mainThreadMapBuildMs: stats(s4),
  stage5_interactiveLookupsMs: stats(s5),
  totalColdStartPipelineMs: stats(total),
};

console.log('======================================================================');
console.log('Smouha Pick v4.4.0 (Build 207) — Node VM Parser, Structured-Clone & Main-Thread Map Indexing Microbenchmark (N=40)');
console.log('======================================================================');
console.log(JSON.stringify(report, null, 2));
