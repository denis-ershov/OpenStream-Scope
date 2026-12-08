import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = fileURLToPath(new URL('.', import.meta.url));
const PACKAGE_JSON_PATH = resolve(__dirname, '../package.json');

function readPackageVersion() {
  const pkg = JSON.parse(readFileSync(PACKAGE_JSON_PATH, 'utf-8'));
  return typeof pkg.version === 'string' ? pkg.version : '0.1.0';
}

function parseArgs(argv) {
  let target = null;
  let out = null;

  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--target' && argv[i + 1]) {
      target = argv[i + 1];
      i += 1;
    } else if (argv[i] === '--out' && argv[i + 1]) {
      out = argv[i + 1];
      i += 1;
    }
  }

  return { target, out };
}

function createManifest(target, version) {
  const base = {
    manifest_version: 3,
    name: 'OpenStream Scope',
    version,
    description:
      'Визуальное исследование DOM, генерация устойчивых CSS/XPath-селекторов и локальное извлечение структурированных данных.',
    icons: {
      '16': 'icons/icon-16.png',
      '48': 'icons/icon-48.png',
      '128': 'icons/icon-128.png',
    },
    action: {
      default_title: 'OpenStream Scope',
    },
    optional_host_permissions: ['http://*/*', 'https://*/*'],
  };

  if (target === 'chrome') {
    return {
      ...base,
      permissions: ['activeTab', 'scripting', 'storage', 'tabs', 'sidePanel'],
      background: {
        service_worker: 'background/index.js',
        type: 'module',
      },
      side_panel: {
        default_path: 'sidepanel/index.html',
      },
    };
  }

  if (target === 'firefox') {
    return {
      ...base,
      permissions: ['activeTab', 'scripting', 'storage', 'tabs'],
      background: {
        scripts: ['background/index.js'],
        type: 'module',
      },
      sidebar_action: {
        default_panel: 'sidepanel/index.html',
        default_title: 'OpenStream Scope',
      },
      browser_specific_settings: {
        gecko: {
          id: 'openstream-scope@openstream.dev',
          strict_min_version: '121.0',
        },
      },
    };
  }

  throw new Error(`Неподдерживаемый таргет сборки: "${String(target)}". Ожидается "chrome" или "firefox".`);
}

function main() {
  const { target, out } = parseArgs(process.argv.slice(2));
  if (!target || !out) {
    console.error('Использование: node scripts/generate-manifest.mjs --target chrome|firefox --out <dir>');
    process.exit(1);
  }

  const version = readPackageVersion();
  const manifest = createManifest(target, version);
  const outDir = resolve(out);

  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf-8');
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}
