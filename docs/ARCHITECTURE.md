# Архитектура OpenStream Scope

## 1. Обзор и структура компонентов

**OpenStream Scope** построен как модульный TypeScript-монолит с единой кодовой базой и раздельной сборкой для **Chrome MV3** (`dist/chrome`) и **Firefox MV3** (`dist/firefox`). Базовый цикл работы: **Inspect → Select → Extract** при 100% локальной обработке данных без внешних сетевых запросов.

```text
src/
├── shared/
│   ├── browser.ts                # Кросс-браузерный Proxy extBrowser и определение chrome.sidePanel
│   ├── types.ts                  # Доменные типы и протокол сообщений ScopeMessage / ScopeResponse
│   ├── schema-validation.ts      # Runtime-валидация правил и JSON-схем v1 (лимиты + защита от prototype pollution)
│   └── storage.ts                # Локальное хранилище схем (storage.local) и сессий вкладок (storage.session)
├── core/                         # Чистое ядро без зависимостей от chrome.* / browser.*
│   ├── dom/
│   │   └── inspector.ts          # Read-only анализ DOM-узла, nodePath, предки, снимок дерева, фильтр хоста
│   ├── selectors/
│   │   ├── css-generator.ts      # Генератор устойчивых CSS-селекторов (unique / relative / general)
│   │   ├── xpath-generator.ts    # Генератор XPath 1.0 селекторов (с поддержкой кавычек и SVG namespace)
│   │   └── evaluator.ts          # Безопасное вычисление CSS/XPath с валидацией синтаксиса и лимитами
│   └── extractors/
│       ├── registry.ts           # Модульный реестр ExtractorRegistry и createDefaultExtractorRegistry
│       ├── link-extractor.ts     # Безопасное разрешение URL (resolveSafeUrl), link-экстрактор и поиск ссылок
│       ├── basic-extractors.ts   # image, text, attribute, data-attribute, html + discoverInContainer
│       └── runner.ts             # Исполнение одного правила и всей схемы (scopeSelector, excludeSelector, limit 200)
├── content/                      # Content Script (IIFE-бандл для scripting.executeScript)
│   ├── overlay.ts                # Общий Shadow DOM хост [data-openstream-scope-root] и слой подсветки ScopeOverlay
│   ├── picker.ts                 # Интерактивный ElementPicker (hover, click, ArrowUp/Down, Enter, Escape)
│   ├── floating-panel.ts         # Перетаскиваемая плавающая панель быстрого инспектирования FloatingPanel
│   └── index.ts                  # Точка входа Content Script и диспетчер ScopeMessage
├── background/
│   └── index.ts                  # Stateless Service Worker (Chrome) / Event Script (Firefox)
└── ui/
    ├── styles/tokens.css         # Дизайн-токены (Linear/Vercel/Raycast), адаптивная вёрстка от 320px
    └── sidepanel/
        ├── index.html            # Точка входа без inline-скриптов
        ├── main.tsx              # Монтирование React-приложения
        ├── App.tsx               # Корневая оболочка, тулбар, вкладки Inspect / Discover / Rules
        ├── hooks/useScopeBridge.ts # Мост UI ↔ Background/Content, синхронизация вкладок и прав
        └── components/
            ├── InspectTab.tsx    # Сводка узла, дерево DOM, кандидаты CSS/XPath, подсветка и переход в Rules
            ├── DiscoverTab.tsx   # Поиск ссылок/изображений/текстов в блоке или на странице, экспорт JSON
            ├── RulesTab.tsx      # Конструктор правил, локальные схемы, предпросмотр, экспорт/импорт JSON
            └── StatusStates.tsx  # Состояния Loading, Empty, Error, RestrictedPage, NoPermissions
scripts/
├── build.mjs                     # Трёхпроходный оркестратор Vite для chrome и firefox (кроссплатформенный)
├── generate-icons.mjs            # Генерация валидных RGBA PNG-иконок 16/48/128 px без native-зависимостей
└── generate-manifest.mjs         # Генерация целевых MV3 manifest.json под chrome и firefox
```

## 2. Зоны ответственности

| Слой / Модуль | Ответственность | Зависимости |
|---|---|---|
| `src/shared/browser.ts` | Типизированная обёртка `extBrowser` (`Proxy` над `globalThis.browser ?? globalThis.chrome` с корректным receiver `api` и контрактом MV3 `sendResponse` + `return true`) и `isChromeSidePanelAvailable`. Безопасна при импорте в Node/Vitest. | `webextension-polyfill` (типы) |
| `src/shared/types.ts` | Контракты доменных сущностей (`DomNodeSummary`, `DomTreeNode`, `SelectorCandidate`, `ExtractionRule`, `ExtractionSchema`, `InspectPayload`, `DiscoverPayload`, `RulePreviewResult`, `TabSessionState`) и типизированный протокол `ScopeMessage` / `ScopeResponse`. | Нет внешних зависимостей |
| `src/shared/schema-validation.ts` | Строгая runtime-валидация (`validateExtractionRule`, `validateExtractionSchema`, `parseExtractionSchemaJson`, `serializeExtractionSchema`) для `schemaVersion: 1`, с лимитами (1 МБ JSON, до 200 правил) и защитой от prototype pollution. | `src/shared/types.ts` |
| `src/shared/storage.ts` | CRUD сохранённых схем в `storage.local` (`listSchemas`, `listSchemasForUrl`, `saveSchema`, `deleteSchema`, `matchesDomainPattern`) и эфемерного состояния вкладки в `storage.session` (`getTabSessionState`, `setTabSessionState`, `clearTabSessionState`) с фоллбэком на `storage.local`. | `src/shared/browser.ts`, `schema-validation.ts`, `types.ts` |
| `src/core/dom/inspector.ts` | Read-only инспекция элемента (`inspectElement`), адресация по индексному пути (`getElementNodePath`, `resolveElementByPath`), цепочка предков (`getDomAncestors`), снимок дерева (`getDomTreeAround`) и фильтрация внутреннего хоста (`SCOPE_HOST_ATTR`, `isScopeInternalElement`). | Только DOM API, `types.ts` (type-only) |
| `src/core/selectors/*` | Эвристическая фильтрация нестабильных ID/классов (UUID, React `useId`, CSS-in-JS, хеши), генерация `unique`/`relative`/`general` CSS и XPath-селекторов, синтаксическая валидация и безопасное вычисление `evaluateSelector` без исключений и без включения элементов хоста. | DOM API, `inspector.ts`, `types.ts` |
| `src/core/extractors/*` | Реестр `ExtractorRegistry`, 6 встроенных экстракторов (`link`, `image`, `text`, `attribute`, `data-attribute`, `html`), `resolveSafeUrl`, `discoverInContainer` (дедупликация и группировка) и `runExtractionRule` / `runExtractionSchema` с ограничением предпросмотра до 200 элементов. | DOM API, `evaluator.ts`, `inspector.ts`, `types.ts` |
| `src/content/*` | Единый Shadow DOM хост `[data-openstream-scope-root="true"]`: визуальная подсветка `ScopeOverlay` (hover, selected, до 250 matched SVG-рамок), интерактивный пикер `ElementPicker`, плавающая карточка `FloatingPanel` и обработчик сообщений `initContentScript`. | `src/core/*`, `src/shared/*` |
| `src/background/index.ts` | Stateless-маршрутизация фоновых команд (`OPEN_SIDEPANEL`, `ELEMENT_SELECTED`, `PICKER_STATE_CHANGED`), проверка допустимости URL (`isInspectableUrl`), ленивая инъекция `content/index.js` (`ensureContentScript`), очистка сессии при закрытии вкладки (`tabs.onRemoved`). | `src/shared/browser.ts`, `storage.ts`, `types.ts` |
| `src/ui/sidepanel/*` | Адаптивный интерфейс (от 320 px): подключение к активной вкладке (`useScopeBridge`), запрос опциональных прав на хост при необходимости, вкладки `Inspect`, `Discover`, `Rules` и все обязательные состояния интерфейса (`Loading`, `Empty`, `Error`, `RestrictedPage`, `NoPermissions`, `Success`). | React 19, `src/shared/*` |
| `scripts/*` | Сборка трёх изолированных бандлов (`sidepanel`, `background` ES, `content` IIFE), генерация PNG-иконок и целевого MV3-манифеста. | Node.js built-ins, Vite 6 |

## 3. Поток данных и сообщений

```mermaid
flowchart LR
  UI["Side Panel UI (React + useScopeBridge)"] <-->|"runtime.sendMessage"| BG["Background (Stateless MV3)"]
  UI <-->|"tabs.sendMessage (после ensureContentScript)"| CS["Content Script (IIFE)"]
  BG -->|"scripting.executeScript (ленивая инъекция)"| CS
  CS --> CORE["Core: DOM / Selectors / Extractors"]
  CS --> SDOM["Shadow DOM: ScopeOverlay & FloatingPanel"]
  BG <--> STORE["storage.local / storage.session"]
  UI <--> STORE
```

### Основные сценарии взаимодействия

1. **Инициализация и переключение вкладки (`useScopeBridge`):**
   - Side Panel получает активную вкладку через `tabs.query({ active: true, currentWindow: true })`.
   - Проверяется допустимость URL (`isInspectablePageUrl`): для системных страниц и магазинов расширений показывается `RestrictedPageState`.
   - Запускается проверка готовности Content Script (`PING` через `tabs.sendMessage`, при отсутствии — инъекция `content/index.js` через `scripting.executeScript`). Если не хватает прав на хост, UI переходит в `NoPermissionsState` с кнопкой запроса `permissions.request({ origins })` для конкретного origin (`https://host/*`).
   - Восстанавливается эфемерное состояние вкладки из `storage.session` (`activeMode`, `pickerActive`, `floatingPanelOpen`, `lastSelection`). При переключении между вкладками (`tabs.onActivated`) или смене URL (`tabs.onUpdated`) устаревшее выделение и результаты предыдущей страницы сбрасываются.
2. **Визуальный выбор и инспекция (`Inspect`):**
   - Команды `START_PICKER` / `STOP_PICKER` активируют `ElementPicker`. При наведении обновляется только рамка hover и бейдж тега/размеров; при клике или нажатии `Enter` формируется `InspectPayload` (`buildInspectPayload`), который отправляется в runtime через `ELEMENT_SELECTED`.
   - Side Panel и `FloatingPanel` синхронно получают новый `InspectPayload`; `background` сохраняет `lastSelection` в `storage.session` для данной вкладки.
   - Навигация по дереву из Side Panel (`SELECT_BY_PATH`, `HOVER_BY_PATH`) разрешает `nodePath` в живой DOM-элемент с защитой от обращения к внутреннему Shadow DOM хосту.
3. **Обнаружение и извлечение (`Discover` / `Rules`):**
   - `RUN_DISCOVER` запускает `discoverInContainer` по выбранному `nodePath` или всему `document.body` и возвращает до 200 ссылок, изображений и текстовых блоков с общими счётчиками.
   - `HIGHLIGHT_SELECTOR` вычисляет CSS/XPath-селектор с учётом `scopeSelector` и `excludeSelector` и подсвечивает совпадения в `ScopeOverlay`.
   - `RUN_EXTRACTION_RULE` / `RUN_EXTRACTION_SCHEMA` выполняют правила через `ExtractorRegistry` и возвращают `RulePreviewResult` (лимит предпросмотра — 200 элементов, флаги `totalMatched` и `truncated`).
4. **Плавающая панель (`FloatingPanel`):**
   - Команда `TOGGLE_FLOATING_PANEL` открывает или скрывает плавающую карточку поверх страницы внутри того же Shadow DOM хоста.
   - Пользователь может запускать/останавливать выбор элементов, очищать подсветку, копировать лучшие CSS/XPath-селекторы и открывать Side Panel кнопкой `OPEN_SIDEPANEL` (обрабатывается в `background`).

## 4. Изолированный Shadow DOM

Чтобы полностью исключить влияние на CSS-каскад, раскладку и JS-логику инспектируемых сайтов (особенно SPA на React/Vue/Next):

- В `document.documentElement` монтируется единственный контейнер `<div data-openstream-scope-root="true">` (`getOrCreateScopeHost`), к которому прикрепляется `ShadowRoot` (`mode: 'open'`).
- Корневой хост имеет `position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;`, а внутри `ShadowRoot` применяется `:host { all: initial; ... }`. Интерактивные события (`pointer-events: auto`) включены только на самой карточке `FloatingPanel`.
- Внутри одного хоста сосуществуют два изолированных слоя:
  - `[data-scope-layer="overlay"]` (`ScopeOverlay`) — прямоугольники `selected` и `hover`, информационный бейдж и полноэкранный `<svg>` для до 250 рамок совпадений. Перерисовка координат при `scroll` и `resize` батчируется через `requestAnimationFrame`.
  - `[data-scope-layer="floating-panel"]` (`FloatingPanel`) — перетаскиваемая карточка с clamp по границам viewport, закрытием по `Escape` или кнопке `×` и полной очисткой пустого хоста при закрытии.
- Все модули ядра (`inspector.ts`, `evaluator.ts`, `css-generator.ts`, `xpath-generator.ts`, `link-extractor.ts`, `basic-extractors.ts`) и `ElementPicker` (через `composedPath()` + `isScopeInternalElement`) игнорируют элементы внутри `[data-openstream-scope-root="true"]`.

## 5. Stateless Background Service Worker

В Manifest V3 фоновый процесс может быть выгружен браузером в любой момент простоя, поэтому `src/background/index.ts` спроектирован строго без изменяемого состояния в памяти модуля:

- Состояние вкладок (`activeMode`, `pickerActive`, `floatingPanelOpen`, `lastSelection`) хранится в `storage.session` (ключ `openstream_scope_tab_<tabId>`) с безопасным фоллбэком на `storage.local` и удаляется при `tabs.onRemoved`.
- Пользовательские схемы правил хранятся в `storage.local` под ключом `openstream_scope_schemas_v1`.
- Поведение клика по иконке расширения настраивается через `sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` (Chrome) и фоллбэк `action.onClicked` (Firefox `sidebarAction.open()` / старые версии Chrome).
- Все слушатели `runtime.onMessage` при асинхронной обработке строго возвращают `true` и вызывают `sendResponse` после завершения `async/await`.

## 6. Ключевые архитектурные решения

- **Раздельная трёхпроходная сборка Vite (`scripts/build.mjs`):**
  - `sidepanel`: сборка с `root: src/ui` и `base: './'`, дающая `dist/<target>/sidepanel/index.html` без inline-скриптов и с относительными путями к `./assets/*`.
  - `background`: один ES-модуль (`background/index.js`) с `inlineDynamicImports: true`.
  - `content`: самодостаточный IIFE-бандл (`content/index.js`), безопасный для повторной или ленивой инъекции (защита `window.__OPENSTREAM_SCOPE_CONTENT_INIT__`).
- **Кроссплатформенность сборки и тестирования:** передача параметров сборки без shell-специфичных конструкций работает одинаково в Windows PowerShell 5.1, macOS и Linux; чистое ядро `src/core/*` и модули `src/shared/*` полностью покрываются unit-тестами в `Vitest` + `happy-dom`.
- **Генерация иконок на чистом Node.js (`scripts/generate-icons.mjs`):** генерация валидных RGBA PNG (16×16, 48×48, 128×128) с корректными чанками `IHDR`, `IDAT`, `IEND` и CRC32 без внешних native-пакетов.
- **UI и доступность:** тёмная дизайн-система (`src/ui/styles/tokens.css`), Mobile-First вёрстка от 320 px, карточный интерфейс вместо плотных таблиц, обязательные `aria-*` атрибуты, `focus-visible` и клавиатурная навигация.

## 7. Внешние зависимости и границы системы

- **Runtime-зависимости:** `react` (`^19.0.0`), `react-dom` (`^19.0.0`), `webextension-polyfill` (`^0.12.0`).
- **Dev-зависимости:** `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `typescript`, `vitest`, `happy-dom`, `@types/chrome`, `@types/webextension-polyfill`, `@types/node`.
- **Сетевые границы:** расширение не выполняет никаких исходящих сетевых запросов (`fetch`, `XMLHttpRequest`, `WebSocket` отсутствуют). Вся обработка, хранение схем и экспорт JSON выполняются локально на устройстве пользователя.

## 8. Безопасность, ограничения и эксплуатационные особенности

- **Модель угроз и неизменяемость страницы:** расширение не модифицирует DOM, классы или стили исследуемых сайтов. Любые данные, считанные со страницы (текст, атрибуты, теги, HTML-фрагменты), считаются недоверенным вводом.
- **Защита от XSS и инъекций:**
  - Запрещены `eval`, `new Function`, inline-скрипты и `dangerouslySetInnerHTML`.
  - В `FloatingPanel` все динамические значения со страницы выводятся строго через `textContent`.
  - Экстрактор `link` проверяет ссылки через `resolveSafeUrl`, отбрасывая `javascript:`, `vbscript:` и `data:text/html`.
  - Экстрактор `html` сериализует фрагмент как текстовую строку с жёстким ограничением размера до 50 КБ без исполнения.
- **Валидация пользовательских схем:** `schema-validation.ts` проверяет версию схемы (`1`), обязательные поля, типы экстракторов, лимиты (до 1 МБ текста, до 200 правил в схеме) и отбрасывает опасные ключи (`__proto__`, `constructor`, `prototype`).
- **Минимальные права (MV3):** не используется `<all_urls>` в обязательных `host_permissions`. Используются `activeTab`, `scripting`, `storage`, `tabs`, `sidePanel` (только Chrome) и `optional_host_permissions` (`http://*/*`, `https://*/*`), запрашиваемые только по явному клику пользователя.
- **Ограничения среды:** системные страницы браузера (`chrome://`, `about:`, `edge://`, `moz-extension://`) и магазины расширений (`chromewebstore.google.com`, `addons.mozilla.org`, `microsoftedge.microsoft.com/addons`) защищены браузером (состояние `RestrictedPageState`); содержимое cross-origin `iframe` недоступно для чтения из-за Same-Origin Policy.
- **Производительность:** подсветка в `ScopeOverlay` ограничена 250 рамками и обновляется через `requestAnimationFrame`, снимок дерева ограничивает глубину и число узлов, а предпросмотр правил ограничен 200 элементами с сохранением точного `totalMatched`.

## 9. Точки расширения для Этапов 2 и 3

- **Этап 2 (Advanced Discovery):**
  - В `src/core/` можно добавить модуль вычисления структурного отпечатка DOM (повторяющиеся карточки, списки и таблицы) без изменения интерфейса `Content Script` — достаточно расширить `DiscoverPayload` или добавить новое сообщение `ScopeMessage` для поиска похожих элементов.
  - Реестр `ExtractorRegistry` (`src/core/extractors/registry.ts`) уже поддерживает динамическую регистрацию пользовательских экстракторов через `register(plugin)` без правки `runner.ts`.
- **Этап 3 (Динамические сайты и экосистема OpenStream):**
  - В `src/content/` можно подключить отслеживание SPA-навигации (History API + ограниченный `MutationObserver` с debounce) поверх существующих `ScopeOverlay` и `ElementPicker`, не затрагивая `src/core/`.
  - Контракт версионированных схем (`ExtractionSchema` с `schemaVersion: 1`) и `serializeExtractionSchema` / `parseExtractionSchemaJson` задают стабильный формат для будущей библиотеки пресетов, пакетного извлечения и интеграции с экосистемой OpenStream.
