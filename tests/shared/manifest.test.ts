import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { extBrowser, isChromeSidePanelAvailable } from '../../src/shared/browser';

const PROJECT_ROOT = resolve(__dirname, '../..');
const GENERATE_MANIFEST_SCRIPT = join(PROJECT_ROOT, 'scripts', 'generate-manifest.mjs');
const GENERATE_ICONS_SCRIPT = join(PROJECT_ROOT, 'scripts', 'generate-icons.mjs');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const tempDirs: string[] = [];

function createTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'openstream-scope-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir && existsSync(dir)) {
      rmSync(dir, { recursive: true, force: true });
    }
  }
  const g = globalThis as Record<string, unknown>;
  delete g['chrome'];
  delete g['browser'];
});

describe('generate-manifest.mjs', () => {
  it('генерирует валидный MV3 manifest.json для Chrome', () => {
    const outDir = createTempDir();
    execFileSync(process.execPath, [GENERATE_MANIFEST_SCRIPT, '--target', 'chrome', '--out', outDir], {
      encoding: 'utf-8',
    });

    const manifestPath = join(outDir, 'manifest.json');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as Record<string, unknown>;
    expect(manifest['manifest_version']).toBe(3);
    expect(manifest['icons']).toEqual({
      '16': 'icons/icon-16.png',
      '48': 'icons/icon-48.png',
      '128': 'icons/icon-128.png',
    });
    expect(manifest['background']).toEqual({
      service_worker: 'background/index.js',
      type: 'module',
    });
    expect(manifest['side_panel']).toEqual({
      default_path: 'sidepanel/index.html',
    });
    expect(manifest['action']).toEqual({
      default_title: 'OpenStream Scope',
    });
    expect(manifest['permissions']).toEqual([
      'activeTab',
      'scripting',
      'storage',
      'tabs',
      'sidePanel',
    ]);
    expect(manifest['optional_host_permissions']).toEqual(['http://*/*', 'https://*/*']);
    expect(manifest['host_permissions']).toBeUndefined();
    expect(manifest['browser_action']).toBeUndefined();
    expect(manifest['sidebar_action']).toBeUndefined();
  });

  it('генерирует валидный MV3 manifest.json для Firefox', () => {
    const outDir = createTempDir();
    execFileSync(process.execPath, [GENERATE_MANIFEST_SCRIPT, '--target', 'firefox', '--out', outDir], {
      encoding: 'utf-8',
    });

    const manifestPath = join(outDir, 'manifest.json');
    expect(existsSync(manifestPath)).toBe(true);

    const manifest = JSON.parse(readFileSync(manifestPath, 'utf-8')) as Record<string, unknown>;
    expect(manifest['manifest_version']).toBe(3);
    expect(manifest['icons']).toEqual({
      '16': 'icons/icon-16.png',
      '48': 'icons/icon-48.png',
      '128': 'icons/icon-128.png',
    });
    expect(manifest['background']).toEqual({
      scripts: ['background/index.js'],
      type: 'module',
    });
    expect(manifest['sidebar_action']).toEqual({
      default_panel: 'sidepanel/index.html',
      default_title: 'OpenStream Scope',
    });
    expect(manifest['action']).toEqual({
      default_title: 'OpenStream Scope',
    });
    expect(manifest['permissions']).toEqual(['activeTab', 'scripting', 'storage', 'tabs']);
    expect(manifest['optional_host_permissions']).toEqual(['http://*/*', 'https://*/*']);
    expect(manifest['browser_specific_settings']).toEqual({
      gecko: {
        id: 'openstream-scope@openstream.dev',
        strict_min_version: '121.0',
      },
    });
    expect(manifest['side_panel']).toBeUndefined();
    expect(manifest['host_permissions']).toBeUndefined();
  });

  it('завершается с ошибкой при некорректном параметре --target', () => {
    const outDir = createTempDir();
    const res = spawnSync(process.execPath, [GENERATE_MANIFEST_SCRIPT, '--target', 'safari', '--out', outDir], {
      encoding: 'utf-8',
    });
    expect(res.status).not.toBe(0);
  });
});

describe('generate-icons.mjs', () => {
  it('генерирует реальные PNG-файлы с точными размерами 16x16, 48x48 и 128x128', () => {
    const outDir = createTempDir();
    execFileSync(process.execPath, [GENERATE_ICONS_SCRIPT, '--out', outDir], {
      encoding: 'utf-8',
    });

    for (const size of [16, 48, 128]) {
      const iconPath = join(outDir, `icon-${size}.png`);
      expect(existsSync(iconPath)).toBe(true);

      const bytes = readFileSync(iconPath);
      expect(bytes.length).toBeGreaterThan(33);
      expect(bytes.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
      expect(bytes.subarray(12, 16).toString('ascii')).toBe('IHDR');
      expect(bytes.readUInt32BE(16)).toBe(size);
      expect(bytes.readUInt32BE(20)).toBe(size);
      // Проверяем наличие завершающего чанка IEND
      expect(bytes.subarray(bytes.length - 8, bytes.length - 4).toString('ascii')).toBe('IEND');
    }
  });
});

describe('src/shared/browser.ts', () => {
  it('безопасно импортируется без chrome/browser и определяет доступность Chrome Side Panel', () => {
    expect(extBrowser).toBeDefined();
    expect(isChromeSidePanelAvailable()).toBe(false);

    const g = globalThis as Record<string, unknown>;
    g['chrome'] = {
      sidePanel: {
        open: () => Promise.resolve(),
      },
    };
    expect(isChromeSidePanelAvailable()).toBe(true);
  });

  it('вызывает геттеры целевого объекта API с правильным receiver (api)', () => {
    const g = globalThis as Record<string, unknown>;
    const mockApi = {
      _marker: 'native-api',
      get runtime() {
        return { id: this._marker };
      },
    };
    g['browser'] = mockApi;

    expect((extBrowser.runtime as unknown as { id: string }).id).toBe('native-api');
  });
});
