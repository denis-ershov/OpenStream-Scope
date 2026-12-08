# Архитектура OpenStream Scope

## 1. Обзор и структура компонентов

OpenStream Scope построен как модульный TypeScript-монолит с единой кодовой базой и раздельной сборкой для **Chrome MV3** (`dist/chrome`) и **Firefox MV3** (`dist/firefox`).

```text
src/
├── shared/          # Кросс-браузерный слой (browser.ts), доменные типы, валидация схем, storage
├── core/            # Чистое ядро без зависимостей от браузерных API (DOM, селекторы, экстракторы)
├── content/         # Content Script (IIFE): Shadow DOM оверлей, picker, плавающая панель
├── background/      # Stateless Service Worker (Chrome) / Event Script (Firefox)
└── ui/              # Side Panel (React 19 + Tailwind CSS v4)
scripts/
├── build.mjs            # Кроссплатформенный оркестратор сборки (Windows/macOS/Linux)
├── generate-icons.mjs   # Генерация PNG-иконок 16x16, 48x48, 128x128 без внешних зависимостей
└── generate-manifest.mjs # Генерация MV3 manifest.json под chrome и firefox
```

## 2. Зоны ответственности

| Слой | Ответственность | Зависимости |
|---|---|---|
| `src/shared/browser.ts` | Типизированная обёртка `extBrowser` (Proxy над `globalThis.browser ?? globalThis.chrome` с корректным receiver `api` и контрактом `sendResponse` + `return true` для MV3) и определение поддержки Chrome Side Panel (`isChromeSidePanelAvailable`). Безопасен при импорте в Node/Vitest. | `webextension-polyfill` (типы) |
| `src/shared/types.ts` | Доменные типы (`DomNodeSummary`, `DomTreeNode`, `SelectorCandidate`, `ExtractionRule`, `ExtractionSchema`, `InspectPayload`, `DiscoverPayload`, `TabSessionState`) и протокол сообщений `ScopeMessage` / `ScopeResponse`. | Нет внешних зависимостей |
| `src/shared/schema-validation.ts` | Строгая runtime-валидация правил и JSON-схем версии `1` (`validateExtractionRule`, `validateExtractionSchema`, `parseExtractionSchemaJson`, `serializeExtractionSchema`) с лимитами (1 МБ, 200 правил) и защитой от prototype pollution. | `src/shared/types.ts` |
| `src/core/dom/inspector.ts` | Read-only анализ DOM-узла (`inspectElement`), адресация по индексному пути (`getElementNodePath`, `resolveElementByPath`), цепочка предков (`getDomAncestors`), снимок дерева (`getDomTreeAround`) и фильтрация внутреннего Shadow DOM хоста `[data-openstream-scope-root]` (`isScopeInternalElement`). | Только стандартный DOM API, `src/shared/types.ts` (type-only) |
| `src/core/*` (селекторы, экстракторы) | Генерация устойчивых CSS/XPath-селекторов, безопасное вычисление селекторов и запуск экстракторов. | Только стандартный DOM API (тестируется в `happy-dom`) |
| `src/content/*` | Интерактивный выбор элементов, подсветка hover/selected/matches и плавающая панель строго внутри Shadow DOM хоста `[data-openstream-scope-root]`. | `src/core/*`, `src/shared/*` |
| `src/background/*` | Stateless-маршрутизация сообщений между Side Panel и Content Script, проверка доступности вкладки, инъекция Content Script через `scripting.executeScript`, хранение состояния сессии в `storage.session`. | `src/shared/*` |
| `src/ui/sidepanel/*` | Адаптивный интерфейс (от 320px) с вкладками `Inspect`, `Discover`, `Rules` и обязательными состояниями `Loading` / `Empty` / `Error` / `Success` / `No permissions`. | React 19, Tailwind CSS v4, `src/shared/*` |
| `scripts/*` | Сборка трёх изолированных бандлов (`sidepanel`, `background` ES, `content` IIFE), генерация PNG-иконок и целевого MV3-манифеста. | Node.js built-ins, Vite 6 |

## 3. Поток данных и сообщений

```mermaid
flowchart LR
  UI["Side Panel UI (React)"] <-->|"runtime.sendMessage"| BG["Background (Stateless MV3)"]
  BG <-->|"tabs.sendMessage / scripting.executeScript"| CS["Content Script (IIFE)"]
  CS --> CORE["Core DOM / Selectors / Extractors"]
  CS --> SDOM["Shadow DOM Overlay & Floating Panel"]
  BG <--> STORE["storage.local / storage.session"]
  UI <--> STORE
```

1. Пользователь открывает Side Panel (Chrome `sidePanel`) или Sidebar (Firefox `sidebar_action`).
2. UI запрашивает состояние активной вкладки через `background`.
3. `background` проверяет протокол URL (исключая `chrome://`, `about:`, `moz-extension://`, магазины расширений) и наличие доступа; при необходимости инжектирует `content/index.js`.
4. `content` выполняет анализ DOM через `src/core/*` и отображает подсветку внутри Shadow DOM без изменения целевого DOM.
5. Результаты и правила сохраняются локально в `storage.local`, а эфемерное состояние сессии — в `storage.session`.

## 4. Ключевые архитектурные решения

- **Раздельная трёхпроходная сборка Vite (`scripts/build.mjs`):**
  - `sidepanel` собирается с `root: src/ui` и `base: './'`, чтобы HTML оказывался ровно по пути `dist/<target>/sidepanel/index.html`.
  - `background` собирается в один ES-модуль (`background/index.js`) с `inlineDynamicImports: true`.
  - `content` собирается в самодостаточный IIFE-бандл (`content/index.js`) для надёжной инъекции через `scripting.executeScript`.
- **Кроссплатформенность без bash-синтаксиса:** передача переменных окружения `TARGET` и `BUILD_PART` выполняется внутри Node-скрипта `scripts/build.mjs`, что обеспечивает стабильную работу в Windows PowerShell 5.1, macOS и Linux.
- **Генерация иконок на чистом Node.js:** `scripts/generate-icons.mjs` формирует валидные RGBA PNG (с корректными чанками `IHDR`, `IDAT`, `IEND` и CRC32) без бинарных native-зависимостей.

## 5. Внешние зависимости и границы системы

- **Runtime-зависимости:** `react`, `react-dom`, `webextension-polyfill`.
- **Dev-зависимости:** `vite`, `@vitejs/plugin-react`, `tailwindcss`, `@tailwindcss/vite`, `typescript`, `vitest`, `happy-dom`, `@types/chrome`, `@types/webextension-polyfill`, `@types/node`.
- **Сетевые границы:** расширение не выполняет исходящих сетевых запросов. Все операции выполняются локально в браузере пользователя.

## 6. Ограничения безопасности, модель угроз и эксплуатационные особенности

- **0 внешних запросов:** исключена утечка данных просматриваемых страниц на сторонние серверы.
- **Неизменяемость DOM сайта:** исключены конфликты со стилями и скриптами SPA-приложений; весь собственный UI изолирован в Shadow DOM `[data-openstream-scope-root]`.
- **Stateless Service Worker:** отсутствие изменяемого глобального состояния в `background` предотвращает потерю контекста при выгрузке Service Worker браузером.
- **Ограниченные страницы и cross-origin `iframe`:** системные страницы браузера не допускают инъекцию скриптов (обрабатывается состоянием `No permissions`), а cross-origin `iframe` недоступны для DOM-инспекции по Same-Origin Policy.
- **Валидация данных и защита от XSS:** пользовательские JSON-схемы проверяются строгим валидатором перед сохранением; извлечённый HTML/текст никогда не рендерится через `dangerouslySetInnerHTML`.
- **Производительность:** при больших выборках (500+ совпадений) подсветка и предпросмотр батчируются через `requestAnimationFrame` и ограничиваются по количеству отображаемых узлов.
