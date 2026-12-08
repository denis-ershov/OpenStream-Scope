import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type UserConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = fileURLToPath(new URL('.', import.meta.url));

/**
 * Конфигурация Vite для кросс-браузерной сборки OpenStream Scope (Chrome/Firefox MV3).
 * Поддерживает три режима через переменную окружения BUILD_PART:
 * - sidepanel: React + Tailwind UI боковой панели -> dist/<target>/sidepanel/index.html
 * - background: ES-модуль фонового скрипта -> dist/<target>/background/index.js
 * - content: IIFE-бандл content script для инъекции -> dist/<target>/content/index.js
 */
export default defineConfig((): UserConfig => {
  const target = process.env.TARGET === 'firefox' ? 'firefox' : 'chrome';
  const buildPart = process.env.BUILD_PART ?? 'sidepanel';
  const outDir = resolve(__dirname, 'dist', target);

  if (buildPart === 'content') {
    return {
      define: {
        __TARGET__: JSON.stringify(target),
      },
      build: {
        outDir,
        emptyOutDir: false,
        sourcemap: false,
        rollupOptions: {
          input: resolve(__dirname, 'src/content/index.ts'),
          output: {
            format: 'iife',
            name: 'OpenStreamScopeContent',
            entryFileNames: 'content/index.js',
            inlineDynamicImports: true,
          },
        },
      },
    };
  }

  if (buildPart === 'background') {
    return {
      define: {
        __TARGET__: JSON.stringify(target),
      },
      build: {
        outDir,
        emptyOutDir: false,
        sourcemap: false,
        rollupOptions: {
          input: resolve(__dirname, 'src/background/index.ts'),
          output: {
            format: 'es',
            entryFileNames: 'background/index.js',
            inlineDynamicImports: true,
          },
        },
      },
    };
  }

  // По умолчанию: сборка Side Panel UI (src/ui/sidepanel/index.html -> dist/<target>/sidepanel/index.html)
  return {
    root: resolve(__dirname, 'src/ui'),
    base: './',
    plugins: [react(), tailwindcss()],
    define: {
      __TARGET__: JSON.stringify(target),
    },
    build: {
      outDir,
      emptyOutDir: false,
      sourcemap: false,
      rollupOptions: {
        input: {
          sidepanel: resolve(__dirname, 'src/ui/sidepanel/index.html'),
        },
      },
    },
  };
});
