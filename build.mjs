#!/usr/bin/env node
// Zero-dependency build: assemble a loadable extension per browser into
// dist/<browser>/ by copying the shared src/ files + that browser's manifest
// (renamed to manifest.json). Run `node build.mjs` after editing src/ or a
// manifest, then commit the regenerated dist/ so testers need no toolchain.

import { cp, mkdir, copyFile, rm, readdir } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = dirname(fileURLToPath(import.meta.url));
const distDir = join(root, 'dist');
const TARGETS = { chrome: 'manifests/chrome.json', firefox: 'manifests/firefox.json' };

for (const [browser, manifest] of Object.entries(TARGETS)) {
  const out = join(distDir, browser);
  await rm(out, { recursive: true, force: true });
  await mkdir(out, { recursive: true });

  // shared source files
  for (const f of await readdir(join(root, 'src'))) {
    await cp(join(root, 'src', f), join(out, f));
  }
  // the browser's manifest, as manifest.json
  await copyFile(join(root, manifest), join(out, 'manifest.json'));

  console.log(`built dist/${browser}/`);
}

// Package each build into a zip for Release downloads. Chrome zip keeps the
// top folder (unzip, then load-unpacked the folder); Firefox zip puts
// manifest.json at the archive root so it loads directly in about:debugging.
// Best-effort: skipped gracefully if no `zip` binary (e.g. a bare Windows dev box).
try {
  await rm(join(distDir, 'chrome.zip'), { force: true });
  await rm(join(distDir, 'firefox.zip'), { force: true });
  const z = (args, cwd) => execFileSync('zip', ['-r', '-q', ...args, '-x', '*.DS_Store'], { cwd });
  z(['chrome.zip', 'chrome'], distDir);
  z(['../firefox.zip', '.'], join(distDir, 'firefox'));
  console.log('packaged dist/chrome.zip (folder) + dist/firefox.zip (root manifest)');
} catch {
  console.log('(skipped zipping — no `zip` binary available)');
}
