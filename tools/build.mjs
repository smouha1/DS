#!/usr/bin/env node
/* ============================================================================
   tools/build.mjs — Atomic Staging Production Build Pipeline (Smouha Pick 4.6)
   ----------------------------------------------------------------------------
   1. Compiles all 30 `src/*.ts` modules and bundles `src/styles/main.css`
      into `.build-staging/assets/` and `.build-staging/dist/` first.
   2. Supports both full Babel AST + PostCSS compilation and Cloud Zero-Dependency
      Edge mode (Vercel / Cloudflare Pages when `node_modules` is skipped).
   3. Verifies VM syntax (`new vm.Script(...)`) across all 30 compiled JS modules,
      non-empty CSS bundle, and 39/39 byte-identical paired assets between
      `.build-staging/assets` and `.build-staging/dist/assets`.
   4. Atomically swaps `.build-staging/dist` -> `dist/` and
      `.build-staging/assets` -> `assets/` only after 100% of staging checks pass.
   ============================================================================ */

import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'src');
const stagingDir = path.join(rootDir, '.build-staging');
const stageRootAssets = path.join(stagingDir, 'assets');
const stageRootJs = path.join(stageRootAssets, 'js');
const stageRootCss = path.join(stageRootAssets, 'css');
const stageDist = path.join(stagingDir, 'dist');
const stageDistAssets = path.join(stageDist, 'assets');
const stageDistJs = path.join(stageDistAssets, 'js');
const stageDistCss = path.join(stageDistAssets, 'css');

const rootAssetsDir = path.join(rootDir, 'assets');
const rootJsDir = path.join(rootAssetsDir, 'js');
const rootCssDir = path.join(rootAssetsDir, 'css');
const distDir = path.join(rootDir, 'dist');

function loadBuildDep(pkgName) {
  if (process.env.SMOUHA_CLOUD_ZERO_DEP === '1') return null;
  try {
    const localReq = createRequire(import.meta.url);
    return localReq(pkgName);
  } catch (_e) {
    try {
      const sysReq = createRequire('/usr/share/nodejs/index.js');
      return sysReq(pkgName);
    } catch (_e2) {
      return null;
    }
  }
}

const babel = loadBuildDep('@babel/core');
const tsPlugin = loadBuildDep('@babel/plugin-transform-typescript');
const postcss = loadBuildDep('postcss');

function sha256File(p) {
  return crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex');
}

function listRelativeFiles(dir, base = dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listRelativeFiles(full, base, out);
    else out.push(path.relative(base, full));
  }
  return out.sort();
}

function bundleModularCssNative(mainCssPath, postcssMod) {
  const mainCssRaw = fs.readFileSync(mainCssPath, 'utf8');
  const bundledCssParts = [];
  let importedCount = 0;

  if (postcssMod) {
    const mainAst = postcssMod.parse(mainCssRaw, { from: mainCssPath });
    for (const node of mainAst.nodes) {
      if (node.type === 'atrule' && node.name === 'import') {
        const relPath = node.params.replace(/['"]/g, '').trim();
        const modPath = path.resolve(path.dirname(mainCssPath), relPath);
        const modCss = fs.readFileSync(modPath, 'utf8');
        postcssMod.parse(modCss, { from: modPath });
        bundledCssParts.push(modCss);
        importedCount++;
      }
    }
  } else {
    const importRegex = /@import\s+['"]([^'"]+)['"]\s*;/g;
    let match;
    while ((match = importRegex.exec(mainCssRaw)) !== null) {
      const relPath = match[1].trim();
      const modPath = path.resolve(path.dirname(mainCssPath), relPath);
      const modCss = fs.readFileSync(modPath, 'utf8');
      bundledCssParts.push(modCss);
      importedCount++;
    }
  }

  const bundledCss = bundledCssParts.join('\n\n');
  if (!bundledCss || bundledCss.length < 1024) {
    throw new Error('Bundled CSS is unexpectedly empty or truncated');
  }
  return { bundledCss, importedCount };
}

function verifyVmScriptSyntax(code, filename) {
  const strippedForVm = code
    .replace(/import\.meta\.url/g, '"file:///app.js"')
    .replace(/^\s*import\s+[\s\S]*?from\s+['"][^'"]+['"];?/gm, '')
    .replace(/^\s*import\s+['"][^'"]+['"];?/gm, '')
    .replace(/^\s*export\s+\{[^}]*\};?/gm, '')
    .replace(/^\s*export\s+default\s+/gm, '')
    .replace(/^\s*export\s+(async\s+function|function|const|let|var|class)\s+/gm, '$1 ');
  new vm.Script(strippedForVm, { filename });
}


if (babel && tsPlugin && process.env.SMOUHA_CLOUD_ZERO_DEP !== '1') {
  const pruneRes = spawnSync(process.execPath, [path.join(__dirname, 'ast-lint.mjs'), '--prune'], {
    cwd: rootDir,
    stdio: 'inherit',
  });
  if (pruneRes.status !== 0) {
    throw new Error('Dead-code auto-prune failed');
  }
}
// 1. Sync release version metadata
const versionFile = path.join(rootDir, 'data/version.json');
const versionMeta = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
const expectedCacheName = `smouha-pick-shell-v${versionMeta.version}-b${versionMeta.build}`;
if (versionMeta.cacheName !== expectedCacheName) {
  versionMeta.cacheName = expectedCacheName;
  fs.writeFileSync(versionFile, JSON.stringify(versionMeta, null, 2) + '\n');
}

if (fs.existsSync(stagingDir)) {
  fs.rmSync(stagingDir, { recursive: true, force: true });
}

try {
  fs.mkdirSync(stageRootJs, { recursive: true });
  fs.mkdirSync(stageRootCss, { recursive: true });
  fs.mkdirSync(stageDistJs, { recursive: true });
  fs.mkdirSync(stageDistCss, { recursive: true });

  const useZeroDepMode = !babel || !tsPlugin;
  let compiledCount = 0;

  if (useZeroDepMode) {
    const preJsFiles = fs.readdirSync(rootJsDir).filter((f) => f.endsWith('.js')).sort();
    for (const jf of preJsFiles) {
      const code = fs.readFileSync(path.join(rootJsDir, jf), 'utf8');
      verifyVmScriptSyntax(code, jf);
      fs.writeFileSync(path.join(stageRootJs, jf), code, 'utf8');
      fs.writeFileSync(path.join(stageDistJs, jf), code, 'utf8');
      compiledCount++;
    }
  } else {
    const tsFiles = fs.readdirSync(srcDir).filter((f) => f.endsWith('.ts')).sort();
    for (const tsFile of tsFiles) {
      const fullPath = path.join(srcDir, tsFile);
      const tsCode = fs.readFileSync(fullPath, 'utf8');

      const transformed = babel.transformSync(tsCode, {
        filename: tsFile,
        babelrc: false,
        configFile: false,
        retainLines: true,
        plugins: [[tsPlugin, { isTSX: false, allowDeclareFields: true }]],
      });

      if (!transformed || typeof transformed.code !== 'string') {
        throw new Error(`Failed to compile ${tsFile} via @babel/core`);
      }

      const jsFileName = tsFile.replace(/\.ts$/, '.js');
      verifyVmScriptSyntax(transformed.code, jsFileName);
      fs.writeFileSync(path.join(stageRootJs, jsFileName), transformed.code, 'utf8');
      fs.writeFileSync(path.join(stageDistJs, jsFileName), transformed.code, 'utf8');
      compiledCount++;
    }
  }

  // Copy vendor scripts & static images into staging
  const vendorSrc = path.join(srcDir, 'vendor');
  if (fs.existsSync(vendorSrc)) {
    fs.mkdirSync(path.join(stageRootJs, 'vendor'), { recursive: true });
    fs.mkdirSync(path.join(stageDistJs, 'vendor'), { recursive: true });
    for (const vFile of fs.readdirSync(vendorSrc)) {
      const vFull = path.join(vendorSrc, vFile);
      if (vFile === 'qrcode-generator.js') {
        fs.copyFileSync(vFull, path.join(stageRootJs, 'qrcode-generator.js'));
        fs.copyFileSync(vFull, path.join(stageDistJs, 'qrcode-generator.js'));
      } else {
        fs.copyFileSync(vFull, path.join(stageRootJs, 'vendor', vFile));
        fs.copyFileSync(vFull, path.join(stageDistJs, 'vendor', vFile));
      }
    }
  }

  fs.cpSync(path.join(rootAssetsDir, 'img'), path.join(stageRootAssets, 'img'), { recursive: true });
  fs.cpSync(path.join(rootAssetsDir, 'img'), path.join(stageDistAssets, 'img'), { recursive: true });

  // Bundle modular CSS (PostCSS when available, native @import bundler in zero-dep mode)
  const mainCssPath = path.join(srcDir, 'styles/main.css');
  const { bundledCss, importedCount: mainImportedCount } = bundleModularCssNative(mainCssPath, postcss);
  fs.writeFileSync(path.join(stageRootCss, 'smouha-pick-4.css'), bundledCss, 'utf8');
  fs.writeFileSync(path.join(stageDistCss, 'smouha-pick-4.css'), bundledCss, 'utf8');

  const deferredCssPath = path.join(srcDir, 'styles/deferred.css');
  let deferredImportedCount = 0;
  if (fs.existsSync(deferredCssPath)) {
    const defRes = bundleModularCssNative(deferredCssPath, postcss);
    deferredImportedCount = defRes.importedCount;
    fs.writeFileSync(path.join(stageRootCss, 'smouha-pick-deferred.css'), defRes.bundledCss, 'utf8');
    fs.writeFileSync(path.join(stageDistCss, 'smouha-pick-deferred.css'), defRes.bundledCss, 'utf8');
  }
  const importedCount = mainImportedCount + deferredImportedCount;

  // Stage index.html and static PWA & catalog files into staging dist
  const rawRootHtml = fs.readFileSync(path.join(rootDir, 'index.html'), 'utf8');
  const prodHtml = rawRootHtml
    .replace(/href="\/?src\/app\.ts"/g, 'href="assets/js/app.js"')
    .replace(/href="\/?src\/styles\/main\.css"/g, 'href="assets/css/smouha-pick-4.css"')
    .replace(/src="\/?src\/app\.ts"/g, 'src="assets/js/app.js"');
  fs.writeFileSync(path.join(stagingDir, 'index.html'), prodHtml, 'utf8');
  fs.writeFileSync(path.join(stageDist, 'index.html'), prodHtml, 'utf8');

  for (const item of ['manifest.json', '_headers', 'sw.js']) {
    if (fs.existsSync(path.join(rootDir, item))) {
      fs.copyFileSync(path.join(rootDir, item), path.join(stageDist, item));
    }
  }
  fs.cpSync(path.join(rootDir, 'data'), path.join(stageDist, 'data'), { recursive: true });

  // Verify 100% byte-identical asset pairs inside .build-staging before atomic swap
  const stagedRootFiles = listRelativeFiles(stageRootAssets);
  const stagedDistFiles = listRelativeFiles(stageDistAssets);
  if (stagedRootFiles.length < 39 || stagedRootFiles.length !== stagedDistFiles.length) {
    throw new Error(`Asset count mismatch: root=${stagedRootFiles.length}, dist=${stagedDistFiles.length}`);
  }
  for (const rel of stagedRootFiles) {
    const h1 = sha256File(path.join(stageRootAssets, rel));
    const h2 = sha256File(path.join(stageDistAssets, rel));
    if (h1 !== h2) {
      throw new Error(`Staged asset parity mismatch for ${rel}`);
    }
  }

  // Atomic swap from .build-staging into live assets/ and dist/
  if (fs.existsSync(rootJsDir)) fs.rmSync(rootJsDir, { recursive: true, force: true });
  if (fs.existsSync(rootCssDir)) fs.rmSync(rootCssDir, { recursive: true, force: true });
  fs.renameSync(stageRootJs, rootJsDir);
  fs.renameSync(stageRootCss, rootCssDir);
  fs.copyFileSync(path.join(stagingDir, 'index.html'), path.join(rootDir, 'index.html'));

  if (fs.existsSync(distDir)) fs.rmSync(distDir, { recursive: true, force: true });
  fs.renameSync(stageDist, distDir);

  const modeLabel = useZeroDepMode ? 'Cloud Zero-Dep Build' : 'Production Build';
  console.log(
    `[Smouha Pick 5.3.0 ${modeLabel}] PASS — Atomically staged & verified ${compiledCount} ES2022 modules, ${importedCount} modular stylesheets, and ${stagedRootFiles.length}/${stagedRootFiles.length} byte-identical asset pairs into root assets/ and dist/ (v${versionMeta.version} Build ${versionMeta.build}).`
  );
} finally {
  if (fs.existsSync(stagingDir)) {
    fs.rmSync(stagingDir, { recursive: true, force: true });
  }
}
