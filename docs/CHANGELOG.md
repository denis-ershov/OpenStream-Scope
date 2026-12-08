# Журнал изменений (CHANGELOG)

Все значимые изменения проекта фиксируются в этом файле.

## [0.1.0-dev] — 2026-12-08

### Инициализация кросс-браузерного каркаса OpenStream Scope (Chrome/Firefox MV3)

- **Изменённые и созданные файлы:**
  - `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `.gitignore`
  - `scripts/build.mjs`, `scripts/generate-icons.mjs`, `scripts/generate-manifest.mjs`
  - `src/shared/browser.ts`
  - `tests/shared/manifest.test.ts`
  - `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md`
  - `docs/superpowers/plans/2026-12-08-openstream-scope-mvp.md`
- **Описание изменений:**
  - Настроен TypeScript 5 (`strict: true`, `noUncheckedIndexedAccess: true`), Vite 6, React 19, Tailwind CSS v4 и Vitest с `happy-dom`.
  - Реализован кроссплатформенный оркестратор сборки `scripts/build.mjs` для Chrome MV3 (`dist/chrome`) и Firefox MV3 (`dist/firefox`), совместимый с Windows PowerShell.
  - Реализована генерация MV3 `manifest.json` (`scripts/generate-manifest.mjs`) с минимальными правами (`activeTab`, `scripting`, `storage`, `tabs`, `sidePanel` для Chrome и `sidebar_action` + `gecko` для Firefox) и генерация валидных PNG-иконок 16/48/128 px (`scripts/generate-icons.mjs`).
  - Добавлена безопасная кросс-браузерная обёртка `src/shared/browser.ts` (`extBrowser`, `isChromeSidePanelAvailable`).
  - Добавлены unit-тесты генерации манифестов, PNG-иконок и `browser.ts` (`tests/shared/manifest.test.ts`).
  - Зафиксированы спецификация (`docs/SPEC.md`) и архитектура (`docs/ARCHITECTURE.md`).
- **Обоснование:** формирование воспроизводимой, типизированной и кросс-браузерной основы MVP с разделением чистого ядра, адаптеров и сборки до реализации функциональных модулей.
- **Миграции / Breaking changes / Откат:** первичная инициализация репозитория; миграции не требуются. Для отката достаточно выполнить `git revert` соответствующего коммита.
