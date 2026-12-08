# Журнал изменений (CHANGELOG)

Все значимые изменения проекта фиксируются в этом файле.

## [0.2.0-dev] — 2026-12-08

### Поиск всех элементов по паттерну из нескольких примеров и доступ ко всем страницам

- **Изменённые файлы:**
  - `src/core/discovery/pattern-matcher.ts`, `tests/core/pattern-matcher.test.ts`
  - `src/shared/types.ts`
  - `src/content/picker.ts`, `src/content/index.ts`, `tests/content/{picker.test.ts,floating-panel.test.ts}`
  - `src/ui/sidepanel/hooks/useScopeBridge.ts`, `src/ui/sidepanel/App.tsx`, `src/ui/sidepanel/components/DiscoverTab.tsx`
  - `scripts/generate-manifest.mjs`, `tests/shared/manifest.test.ts`
- **Описание изменений:**
  - Реализован модуль обобщения DOM-паттернов `src/core/discovery/pattern-matcher.ts` (`discoverPatternFromSamples`, `evaluatePatternSelector`): анализ LCA, структурных путей, устойчивых классов и семантических атрибутов по выбранным примерам с гарантией 100% покрытия всех примеров и автоопределением `suggestedExtractor`.
  - В `ElementPicker` добавлен режим мультивыбора (`start('multi')`), не закрывающийся после клика и поддерживающий добавление/снятие примеров; в Content Script подключены `START_PATTERN_PICKER`, `STOP_PATTERN_PICKER`, `REMOVE_PATTERN_SAMPLE`, `CLEAR_PATTERN_SAMPLES`, `APPLY_PATTERN_CANDIDATE` и live-уведомление `PATTERN_UPDATED` с мгновенной подсветкой всех найденных совпадений на странице.
  - Во вкладке `DiscoverTab` добавлен режим **«По примерам»**: выбор нескольких элементов на странице, управление чипами примеров, переключение альтернативных кандидатов паттерна, предпросмотр всех совпадений, копирование CSS/JSON и перенос в `RulesTab`.
  - В `scripts/generate-manifest.mjs` для Chrome и Firefox MV3 доступ `["http://*/*", "https://*/*"]` перенесён в `host_permissions` (доступ ко всем веб-страницам сразу после установки, по требованию пользователя).
- **Обоснование:** быстрое визуальное выделение списков, карточек и повторяющихся элементов по 2–3 кликам и работа расширения на любых сайтах без ручного подтверждения каждого домена.
- **Миграции / Breaking changes / Откат:** изменение `host_permissions` требует перезагрузки распакованного расширения в браузере; откат выполняется через `git revert`.

## [0.1.0] — 2026-12-08 (Final Review Fix Wave)

### Исправления межмодульной синхронизации, конкурентного хранилища и совместимости с Firefox MV3

- **Изменённые файлы:**
  - `src/shared/types.ts`, `src/shared/storage.ts`
  - `src/content/index.ts`, `src/background/index.ts`
  - `src/ui/sidepanel/hooks/useScopeBridge.ts`
  - `scripts/generate-manifest.mjs`
  - `tests/shared/{storage.test.ts,manifest.test.ts}`, `tests/content/{floating-panel.test.ts,picker.test.ts}`, `tests/background/background.test.ts`, `tests/ui/sidepanel.test.tsx`
- **Описание изменений:**
  - Добавлено сообщение `FLOATING_PANEL_STATE_CHANGED` и поле `floatingPanelOpen` в ответе `PING` для полной синхронизации закрытия `FloatingPanel` между Content Script, Background и Side Panel.
  - В `src/shared/storage.ts` добавлена по-вкладочная сериализация (promise-очередь по `tabId` с автоочисткой) для `setTabSessionState` и `clearTabSessionState`, исключающая гонку read-modify-write при конкурентных патчах (`ELEMENT_SELECTED` + `PICKER_STATE_CHANGED`).
  - Добавлено поле `url?: string` в `TabSessionState`; Background сбрасывает устаревший выбор, пикер и состояние плавающей панели при `tabs.onUpdated` (`status === 'loading'`), а `useScopeBridge` восстанавливает `lastSelection` только при совпадении URL и не сбрасывает `status` в `loading` при обновлениях уже готовой вкладки (SPA `pushState`).
  - Для Firefox MV3 повышена `strict_min_version` до `128.0` (поддержка `optional_host_permissions`), а `buildOriginPattern` формирует паттерн без `:port` (`protocol//hostname/*`) для корректного `permissions.request` на `localhost:3000` и нестандартных портах.
- **Обоснование:** устранение 4 межмодульных замечаний финального ревью ветки и закрепление поведения регрессионными тестами.
- **Миграции / Breaking changes / Откат:** миграции не требуются; откат выполняется через `git revert` соответствующего коммита.

## [0.1.0] — 2026-12-08 (MVP Release)

### Первый релиз OpenStream Scope MVP (Chrome MV3 и Firefox MV3)

- **Ключевые файлы и модули релиза:**
  - Ядро: `src/core/dom/inspector.ts`, `src/core/selectors/{css-generator.ts,xpath-generator.ts,evaluator.ts}`, `src/core/extractors/{registry.ts,link-extractor.ts,basic-extractors.ts,runner.ts}`
  - Общий слой и хранилище: `src/shared/{browser.ts,types.ts,schema-validation.ts,storage.ts}`
  - Content Script и Shadow DOM: `src/content/{overlay.ts,picker.ts,floating-panel.ts,index.ts}`
  - Background: `src/background/index.ts`
  - Side Panel UI: `src/ui/styles/tokens.css`, `src/ui/sidepanel/{index.html,main.tsx,App.tsx}`, `src/ui/sidepanel/hooks/useScopeBridge.ts`, `src/ui/sidepanel/components/{InspectTab.tsx,DiscoverTab.tsx,RulesTab.tsx,StatusStates.tsx}`
  - Инфраструктура и сборка: `scripts/{build.mjs,generate-icons.mjs,generate-manifest.mjs}`, `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`
  - Документация: `README.md`, `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md`, `CHROMEWEBSTORE.md`
- **Описание изменений:**
  - Завершён и объединён полный MVP-функционал OpenStream Scope (Tasks 1–10):
    - Кросс-браузерная сборка Chrome MV3 (`dist/chrome`) и Firefox MV3 (`dist/firefox`) с минимальными правами (`activeTab`, `scripting`, `storage`, `tabs`, `sidePanel` для Chrome, `sidebar_action` и `gecko` для Firefox, `optional_host_permissions`).
    - Чистое тестируемое ядро инспекции DOM, генерации устойчивых CSS/XPath-селекторов, безопасного вычисления селекторов и модульного реестра 6 экстракторов (`link`, `image`, `text`, `attribute`, `data-attribute`, `html`).
    - Изолированный Shadow DOM (`[data-openstream-scope-root]`) для визуальной подсветки (`ScopeOverlay`), интерактивного пикера (`ElementPicker`) и перетаскиваемой плавающей панели (`FloatingPanel`) без модификации DOM целевого сайта.
    - Stateless Background Service Worker с ленивой инъекцией Content Script, защитой системных страниц и магазинов расширений, и локальным хранением схем (`storage.local`) и сессий (`storage.session`).
    - Адаптивный Side Panel UI (от 320 px) с режимами `Inspect`, `Discover` и `Rules`, валидируемым импортом/экспортом JSON-схем (`schemaVersion: 1`) и полным набором состояний интерфейса.
    - Финализированы `README.md`, `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md` и подготовлена карточка `CHROMEWEBSTORE.md` для публикации.
  - Пройдены проверки: `pnpm typecheck`, 13 тестовых наборов (135/135 тестов в `Vitest`), `pnpm build` и чеклист MV3 для `dist/chrome` и `dist/firefox`.
- **Обоснование:** выпуск стабильной версии `0.1.0` (MVP) с полностью синхронизированной документацией и готовыми сборочными артефактами.
- **Миграции / Breaking changes / Откат:** миграции не требуются (первичный релиз схемы `schemaVersion: 1`); откат выполняется через `git revert` соответствующего коммита или переключение на предыдущий тег/коммит.

## [0.1.0-dev] — 2026-12-08 (Task 9)

### Плавающая панель быстрого инспектирования (FloatingPanel) в Shadow DOM

- **Изменённые и созданные файлы:**
  - `src/content/floating-panel.ts`
  - `src/content/index.ts`
  - `tests/content/floating-panel.test.ts`
  - `docs/CHANGELOG.md`
- **Описание изменений:**
  - Реализован класс `FloatingPanel` (`open`, `close`, `isOpen`, `setPickerActive`, `updateSelection`), монтирующийся внутрь общего Shadow DOM хоста `[data-openstream-scope-root]` с `pointer-events: auto` только на самой карточке панели.
  - Добавлено перетаскивание за заголовок в пределах viewport с clamp, закрытие по кнопке «×» (`aria-label="Закрыть плавающую панель"`) и клавише `Escape`, а также снятие всех слушателей и удаление пустого хоста при `close()`.
  - Реализованы действия «Выбрать» / «Стоп», «Очистить», «Боковая панель», отображение выбранного узла, числа совпадений и лучших CSS/XPath селекторов с копированием в буфер обмена (`navigator.clipboard.writeText`) и подтверждением «Скопировано».
  - Все динамические данные со страницы вставляются строго через `textContent` без использования `innerHTML`.
  - Подключена обработка `TOGGLE_FLOATING_PANEL` и синхронизация состояния пикера/выделения в `src/content/index.ts`.
  - Добавлены unit- и интеграционные тесты в `tests/content/floating-panel.test.ts`, включая проверку XSS-безопасности.
- **Обоснование:** быстрый доступ к выбору элементов, копированию селекторов и открытию Side Panel прямо поверх инспектируемой страницы без вмешательства в её DOM и стили.
- **Миграции / Breaking changes / Откат:** миграции не требуются; откат через `git revert` соответствующего коммита.

## [0.1.0-dev] — 2026-12-08 (Task 8)

### Дизайн-система и Side Panel UI (`Inspect`, `Discover`, `Rules`)

- **Изменённые и созданные файлы:**
  - `src/ui/styles/tokens.css`
  - `src/ui/sidepanel/{index.html,main.tsx,App.tsx}`
  - `src/ui/sidepanel/hooks/useScopeBridge.ts`
  - `src/ui/sidepanel/components/{InspectTab.tsx,DiscoverTab.tsx,RulesTab.tsx,StatusStates.tsx}`
  - `tests/ui/sidepanel.test.tsx`
- **Описание изменений:**
  - Создана тёмная дизайн-система (`tokens.css`) и адаптивный Mobile-First UI от 320 px с вкладками `Inspect`, `Discover`, `Rules`.
  - Реализован хук `useScopeBridge` для подключения к активной вкладке, переключения вкладок, запроса опциональных прав доступа на сайт и синхронизации состояния сессии без гонок в `storage.session`.
  - Реализованы компоненты `InspectTab` (информация об элементе, дерево DOM, кандидаты селекторов, подсветка и передача черновика в `Rules`), `DiscoverTab` (поиск ссылок/изображений/текстов и быстрое создание правила), `RulesTab` (конструктор правил, локальные схемы, предпросмотр, экспорт/импорт JSON) и состояния `StatusStates`.
  - Добавлены UI-тесты в `tests/ui/sidepanel.test.tsx`.
- **Обоснование:** предоставление пользователю единой и понятной рабочей панели для всего цикла Inspect → Select → Extract.
- **Миграции / Breaking changes / Откат:** миграции не требуются; откат через `git revert` соответствующего коммита.

## [0.1.0-dev] — 2026-12-08 (Task 7)

### Локальное хранилище правил и stateless Background Service Worker

- **Изменённые и созданные файлы:**
  - `src/shared/storage.ts`
  - `src/background/index.ts`
  - `tests/shared/storage.test.ts`
  - `tests/background/background.test.ts`
- **Описание изменений:**
  - Реализовано хранилище схем в `storage.local` (`listSchemas`, `listSchemasForUrl`, `saveSchema`, `deleteSchema`, `matchesDomainPattern`) и эфемерного состояния вкладок в `storage.session` (`getTabSessionState`, `setTabSessionState`, `clearTabSessionState`).
  - Реализован stateless Background Worker (`initBackground`, `ensureContentScript`, `isInspectableUrl`) для Chrome Side Panel и Firefox Sidebar Action с маршрутизацией сообщений и очисткой состояния при закрытии вкладки.
  - Добавлены unit-тесты в `tests/shared/storage.test.ts` и `tests/background/background.test.ts`.
- **Обоснование:** надёжная работа MV3-воркера при выгрузке браузером и безопасное локальное хранение пользовательских схем.
- **Миграции / Breaking changes / Откат:** миграции не требуются; откат через `git revert` соответствующего коммита.

## [0.1.0-dev] — 2026-12-08 (Task 6)

### Shadow DOM Overlay, ElementPicker и Content Script

- **Изменённые и созданные файлы:**
  - `src/content/{overlay.ts,picker.ts,index.ts}`
  - `tests/content/{overlay.test.ts,picker.test.ts}`
- **Описание изменений:**
  - Реализован `ScopeOverlay` в изолированном Shadow DOM (`[data-openstream-scope-root]`) с батчированием через `requestAnimationFrame` и SVG-подсветкой до 250 совпадений.
  - Реализован `ElementPicker` с перехватом событий в фазе capture, сбросом hover, клавиатурной навигацией (`ArrowUp`, `ArrowDown`, `Enter`, `Escape`) и изоляцией внутреннего UI через `composedPath()`.
  - Реализован `initContentScript` с защитой от повторной инъекции и обработкой `ScopeMessage`.
- **Обоснование:** визуальный выбор элементов и проверка селекторов на живых страницах без вмешательства в DOM и стили сайта.
- **Миграции / Breaking changes / Откат:** миграции не требуются; откат через `git revert` соответствующего коммита.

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
  - Добавлено 19 unit-тестов в `tests/core/extractors.test.ts`, включая проверку больших выборок (500+ совпадений) и XSS-строк.
- **Обоснование:** изолированный и расширяемый движок извлечения данных без зависимостей от браузерных API.
- **Миграции / Breaking changes / Откат:** миграции не требуются; откат через `git revert` соответствующего коммита.

## [0.1.0-dev] — 2026-12-08 (Task 4)

### Генераторы устойчивых CSS/XPath-селекторов и безопасный evaluator

- **Изменённые и созданные файлы:**
  - `src/core/selectors/{css-generator.ts,xpath-generator.ts,evaluator.ts}`
  - `tests/core/{css-generator.test.ts,xpath-generator.test.ts,evaluator.test.ts}`
- **Описание изменений:**
  - Реализованы `generateCssSelectors` (фильтрация нестабильных ID/классов — UUID, React `useId`, CSS-in-JS, хеши; приоритетные атрибуты; `unique`/`relative`/`general` стратегии) и `generateXPathSelectors` (безопасное экранирование кавычек `escapeXPathLiteral`, поддержка SVG `local-name()`).
  - Реализован безопасный `evaluateSelector` с проверкой синтаксиса CSS/XPath, фильтрацией элементов внутреннего хоста `[data-openstream-scope-root]` и обработкой `excludeSelector` без выброса неперехваченных исключений.
- **Обоснование:** формирование надёжных, читаемых селекторов и их безопасная проверка в браузерном и тестовом DOM.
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

## [0.1.0-dev] — 2026-12-08 (Task 1)

### Инициализация кросс-браузерного каркаса OpenStream Scope (Chrome/Firefox MV3)

- **Изменённые и созданные файлы:**
  - `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`, `.gitignore`
  - `scripts/build.mjs`, `scripts/generate-icons.mjs`, `scripts/generate-manifest.mjs`
  - `src/shared/browser.ts`
  - `tests/shared/manifest.test.ts`
  - `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md`
- **Описание изменений:**
  - Настроен TypeScript 5 (`strict: true`, `noUncheckedIndexedAccess: true`), Vite 6, React 19, Tailwind CSS v4 и Vitest с `happy-dom`.
  - Реализован кроссплатформенный оркестратор сборки `scripts/build.mjs` для Chrome MV3 (`dist/chrome`) и Firefox MV3 (`dist/firefox`), совместимый с Windows PowerShell.
  - Реализована генерация MV3 `manifest.json` (`scripts/generate-manifest.mjs`) с минимальными правами (`activeTab`, `scripting`, `storage`, `tabs`, `sidePanel` для Chrome и `sidebar_action` + `gecko` для Firefox) и генерация валидных PNG-иконок 16/48/128 px (`scripts/generate-icons.mjs`).
  - Добавлена безопасная кросс-браузерная обёртка `src/shared/browser.ts` (`extBrowser`, `isChromeSidePanelAvailable`).
  - Добавлены unit-тесты генерации манифестов, PNG-иконок и `browser.ts` (`tests/shared/manifest.test.ts`).
  - Зафиксированы спецификация (`docs/SPEC.md`) и архитектура (`docs/ARCHITECTURE.md`).
- **Обоснование:** формирование воспроизводимой, типизированной и кросс-браузерной основы MVP с разделением чистого ядра, адаптеров и сборки до реализации функциональных модулей.
- **Миграции / Breaking changes / Откат:** первичная инициализация репозитория; миграции не требуются. Для отката достаточно выполнить `git revert` соответствующего коммита.
