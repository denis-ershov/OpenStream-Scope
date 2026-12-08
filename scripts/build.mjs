import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PROJECT_ROOT = resolve(__dirname, '..');
const VITE_BIN = join(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');

function runViteBuild(target, buildPart) {
  const result = spawnSync(process.execPath, [VITE_BIN, 'build'], {
    cwd: PROJECT_ROOT,
    stdio: 'inherit',
    env: {
      ...process.env,
      TARGET: target,
      BUILD_PART: buildPart,
    },
  });

  if (result.status !== 0) {
    throw new Error(`Ошибка сборки Vite (${target}/${buildPart}), код выхода: ${String(result.status)}`);
  }
}

function buildTarget(target) {
  const outDir = join(PROJECT_ROOT, 'dist', target);
  rmSync(outDir, { recursive: true, force: true });
  mkdirSync(outDir, { recursive: true });

  // 1. Side Panel UI (если точка входа уже создана)
  if (existsSync(join(PROJECT_ROOT, 'src', 'ui', 'sidepanel', 'index.html'))) {
    runViteBuild(target, 'sidepanel');
  }

  // 2. Background Service Worker / Script (если точка входа уже создана)
  if (existsSync(join(PROJECT_ROOT, 'src', 'background', 'index.ts'))) {
    runViteBuild(target, 'background');
  }

  // 3. Content Script IIFE (если точка входа уже создана)
  if (existsSync(join(PROJECT_ROOT, 'src', 'content', 'index.ts'))) {
    runViteBuild(target, 'content');
  }

  // 4. Генерация PNG-иконок
  execFileSync(
    process.execPath,
    [join(PROJECT_ROOT, 'scripts', 'generate-icons.mjs'), '--out', join(outDir, 'icons')],
    { cwd: PROJECT_ROOT, stdio: 'inherit' },
  );

  // 5. Генерация MV3 manifest.json
  execFileSync(
    process.execPath,
    [join(PROJECT_ROOT, 'scripts', 'generate-manifest.mjs'), '--target', target, '--out', outDir],
    { cwd: PROJECT_ROOT, stdio: 'inherit' },
  );

  console.log(`[OpenStream Scope] Сборка для ${target} завершена: ${outDir}`);
}

function main() {
  const args = process.argv.slice(2);
  if (args.includes('--all')) {
    buildTarget('chrome');
    buildTarget('firefox');
    return;
  }

  const targetIdx = args.indexOf('--target');
  const target = targetIdx >= 0 ? args[targetIdx + 1] : null;
  if (target !== 'chrome' && target !== 'firefox') {
    console.error('Использование: node scripts/build.mjs --target chrome|firefox | --all');
    process.exit(1);
  }

  buildTarget(target);
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
