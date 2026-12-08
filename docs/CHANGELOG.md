# Журнал изменений (CHANGELOG)

Все значимые изменения проекта фиксируются в этом файле.

## [0.1.0-dev] — 2026-12-08 (Task 5)

### Модульный реестр экстракторов и поиск ссылок/данных

- **Изменённые и созданные файлы:**
  - `src/core/extractors/registry.ts`
  - `src/core/extractors/link-extractor.ts`
  - `src/core/extractors/basic-extractors.ts`
  - `src/core/extractors/runner.ts`
  - `tests/core/extractors.test.ts`
  - `docs/CHANGELOG.md`
- **Описание изменений:**
  - Реализован модульный реестр `ExtractorRegistry` и фабрика `createDefaultExtractorRegistry` со всеми 6 встроенными экстракторами (`link`, `image`, `text`, `attribute`, `data-attribute`, `html`) и поддержкой регистрации пользовательских плагинов.
  - Реализовано безопасное разрешение URL (`resolveSafeUrl`) с отклонением `javascript:`, `vbscript:` и `data:text/html`, плагин `linkExtractorPlugin` и функция `discoverLinksInContainer` с дедупликацией и исключением `[data-openstream-scope-root]`.
  - Реализованы базовые экстракторы (`image` с поддержкой `srcset`, `text` с нормализацией пробелов, `attribute`, `data-attribute`, `html` с обрезкой свыше 50 КБ без исполнения) и `discoverInContainer` для вкладки Discover.
  - Реализованы `runExtractionRule` и `runExtractionSchema` с поддержкой `scopeSelector`, `excludeSelector`, безопасной обработкой ошибок и ограничением предпросмотра (`limit = 200`, `totalMatched`, `truncated`).
  - Добавлено 19 unit-тестов в `tests/core/extractors.test.ts`, включая проверку Review Focus #5 (500+ совпадений и XSS-строки).
- **Обоснование:** изолированный и расширяемый движок извлечения данных без зависимостей от браузерных API.
- **Миграции / Breaking changes / Откат:** миграции не требуются; откат через `git revert` соответствующего коммита.

## [0.1.0-dev] — 2026-12-08 (Task 3)

### Изолированный движок анализа DOM и навигации по дереву

- **Изменённые и созданные файлы:**
  - `src/core/dom/inspector.ts`
  - `tests/core/inspector.test.ts`
  - `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md`
- **Описание изменений:**
  - Реализован модуль `src/core/dom/inspector.ts` без зависимостей от `chrome.*` / `browser.*` и без мутации DOM.
  - Добавлена константа `SCOPE_HOST_ATTR = 'data-openstream-scope-root'` и функция `isScopeInternalElement` с обходом через `closest` и `getRootNode()` (включая вложенные Shadow DOM).
  - Реализована адресация узлов `getElementNodePath` и безопасное разрешение `resolveElementByPath` (проверка границ, валидности индексов и защита от доступа ко внутреннему UI расширения).
  - Реализованы `inspectElement` (корректная работа с `<svg>` через `getAttribute('class')`, нормализация и обрезка `textPreview` до 120 символов + `…`, `selectorHint`, исключение внутреннего хоста из `childCount`, `textPreview` и `pathIndex`), `getDomAncestors` и `getDomTreeAround` (ограничение глубины и числа узлов с гарантированным включением выбранного узла).
  - Добавлено 18 unit-тестов в `tests/core/inspector.test.ts`.
- **Обоснование:** чистое тестируемое ядро инспекции и навигации по DOM для последующих модулей генерации селекторов, экстракторов и Content Script.
- **Миграции / Breaking changes / Откат:** миграции не требуются; откат через `git revert` соответствующего коммита.

## [0.1.0-dev] — 2026-12-08 (Task 2)

### Доменные типы, протокол сообщений и строгая валидация JSON-схем

- **Изменённые и созданные файлы:**
  - `src/shared/types.ts`
  - `src/shared/schema-validation.ts`
  - `src/shared/browser.ts`
  - `tests/shared/schema-validation.test.ts`
  - `tests/shared/manifest.test.ts`
  - `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md`
- **Описание изменений:**
  - Определены доменные интерфейсы и типы протокола обмена сообщениями (`ScopeMessage`, `ScopeResponse`, `ExtractionRule`, `ExtractionSchema`, `InspectPayload`, `DiscoverPayload`, `TabSessionState`).
  - Реализованы runtime-валидаторы `validateExtractionRule`, `validateExtractionSchema`, `parseExtractionSchemaJson` и `serializeExtractionSchema` с проверкой `schemaVersion: 1`, лимитами размера JSON (до 1 МБ) и количества правил (до 200), обязательностью `attributeName` для `extractor === 'attribute'` и защитой от prototype pollution (`__proto__`, `constructor`, `prototype`).
  - Исправлен `Proxy`-геттер в `src/shared/browser.ts` (`Reflect.get(api, prop, api)`) и задокументирован контракт MV3 (`sendResponse` + `return true`).
  - Добавлены unit-тесты в `tests/shared/schema-validation.test.ts` и тест геттера `extBrowser` в `tests/shared/manifest.test.ts`.
- **Обоснование:** единый строгий контракт между Content Script, Background и Side Panel и безопасный импорт пользовательских JSON-схем.
- **Миграции / Breaking changes / Откат:** миграции не требуются; откат через `git revert` соответствующего коммита.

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
