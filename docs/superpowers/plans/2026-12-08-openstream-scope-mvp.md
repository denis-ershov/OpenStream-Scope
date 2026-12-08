# OpenStream Scope — План реализации (Этап 1: MVP + Дорожная карта этапов 2–3)

> **Для агентных исполнителей:** ОБЯЗАТЕЛЬНЫЙ САБ-СКИЛЛ: используйте `superpowers:subagent-driven-development` (рекомендуется) или `superpowers:executing-plans` для пошаговой реализации этого плана. Шаги отслеживаются через чекбоксы (`- [ ]`).

**Цель:** Построить кросс-браузерное расширение **OpenStream Scope** (Chrome MV3 и Firefox MV3) для визуального исследования DOM, генерации устойчивых CSS/XPath-селекторов, поиска ссылок и структурированного извлечения данных без модификации исходного DOM веб-страниц.

**Архитектура:** Модульный TypeScript-монолит с чётким разделением на чистое ядро анализа DOM (`src/core/*`, не зависящее от браузерных API и тестируемое в Vitest), тонкий слой кросс-браузерных адаптеров (`src/shared/browser.ts`, `src/background/*`), изолированный Content Script со Shadow DOM-оверлеем и плавающей панелью (`src/content/*`), а также компактный React UI для боковой панели (`src/ui/*`). Сборка в два таргета (`dist/chrome` и `dist/firefox`) из единой кодовой базы.

**Стек технологий:** TypeScript 5, Vite 6, React 19, Tailwind CSS v4, `webextension-polyfill`, Vitest + `happy-dom`, Chrome DevTools MCP (для E2E-проверки собранного расширения).

**Спецификация:** Техническое задание OpenStream Scope v1.0 (исходный запрос пользователя; рекомендуется сохранить в `docs/SPEC.md` на первом шаге).

---

## Обзор дорожной карты (Scope Check)

Спецификация охватывает три крупных этапа. Чтобы каждый этап давал готовый, тестируемый продукт без переписывания ядра, план разделён на:
1. **Этап 1 — MVP (подробный план ниже, Tasks 1–10):** визуальный инспектор, подсветка в Shadow DOM, DOM-дерево, генерация CSS/XPath, поиск ссылок и базовое извлечение данных, Side Panel (Inspect / Discover / Rules) + плавающая панель, локальное хранение правил, предпросмотр, копирование и экспорт/импорт JSON, E2E-проверка в Chrome.
2. **Этап 2 — Advanced Discovery (отдельный план после приёмки MVP):** алгоритм поиска повторяющихся структур (карточки/списки по структурному отпечатку DOM), автоматический поиск аналогичных элементов, расширенные фильтры и исключения, комбинированные схемы извлечения.
3. **Этап 3 — Расширение возможностей (отдельный план после Этапа 2):** поддержка динамических страниц и SPA (`MutationObserver` + отслеживание History API), библиотека готовых пресетов правил, пакетное извлечение, внешний API/контракт интеграции с экосистемой OpenStream.

Точки расширения для Этапов 2 и 3 (реестр экстракторов `ExtractorRegistry`, версионированная схема правил `schemaVersion: 1`, слой `core/discovery`) закладываются уже в MVP.

---

## Глобальные ограничения (Global Constraints)

- **Язык общения, комментариев и документации:** русский (включая `docs/ARCHITECTURE.md` и `docs/CHANGELOG.md`).
- **Платформы:** единая кодовая база для Chrome (Manifest V3) и Firefox (Manifest V3), никаких MV2 API (`browserAction`, `tabs.executeScript`).
- **Приватность и локальность:** 0 сетевых запросов к внешним серверам; всё извлечение и хранение строго локально (`storage.local` / `storage.session`).
- **Неизменяемость DOM сайта:** запрещено менять классы, атрибуты и inline-стили элементов целевой страницы; весь UI на странице (подсветка и плавающая панель) рендерится строго внутри изолированного Shadow DOM хоста `[data-openstream-scope-root]`.
- **Минимальные права:** не запрашивать `<all_urls>` в обязательных `host_permissions`; использовать `activeTab`, `scripting`, `storage`, `tabs`, `sidePanel` (Chrome) + `optional_host_permissions` с синхронным запросом прав по действию пользователя.
- **Stateless Service Worker:** никакого изменяемого состояния в глобальных переменных background-скрипта; состояние сессии хранится в `storage.session`.
- **Производительность:** батчинг обновлений подсветки через `requestAnimationFrame`, единый SVG/overlay-слой вместо мутации DOM.
- **UI/UX:** адаптивный дизайн от 320px (ширина Side Panel), без HTML-таблиц в узком интерфейсе (карточки/списки), обязательные состояния Loading / Empty / Error / Success / No permissions, доступность (`aria-label`, клавиатурная навигация, фокус), анимации 150–250 ms.
- **Безопасность:** валидация импортируемого JSON, запрет `eval`/`new Function`/inline-скриптов, запрет `dangerouslySetInnerHTML` для извлечённого HTML.

---

## Фокус ревью (Review Focus)

Пять классов входных данных и отказов, которые обязаны быть покрыты тестами в соответствующих задачах:
1. **Динамические/хэшированные классы и нестабильные ID (CSS-in-JS, Tailwind arbitrary, React `:r1:`):** генератор селекторов должен отфильтровывать нестабильные идентификаторы и строить устойчивый селектор по семантическим атрибутам или структуре (покрыто в Task 4).
2. **Собственный Shadow DOM оверлей и вложенные `iframe` / защищённые узлы:** инспектор никогда не должен выбирать собственный `[data-openstream-scope-root]` и не должен падать при наведении на cross-origin `iframe` или SVG-элементы (покрыто в Task 3 и Task 6).
3. **Невалидные или избыточные пользовательские CSS/XPath-селекторы:** синтаксическая ошибка в селекторе или XPath, возвращающий не-элемент (число/строку), должны возвращать структурированную ошибку без падения content script (покрыто в Task 4).
4. **Ограниченные страницы браузера (`chrome://`, `about:`, `moz-extension://`, Chrome Web Store) и отсутствие прав на origin:** расширение должно корректно определять недоступность вкладки и показывать состояние `No permissions` с действием (покрыто в Task 7 и Task 8).
5. **XSS-полезная нагрузка в извлечённых данных и большие выборки (500+ совпадений):** извлечённые `<script>` / `onerror` отображаются строго как безопасный текст, а подсветка и предпросмотр ограничиваются/батчируются без зависания вкладки (покрыто в Task 5, Task 6 и Task 8).

---

## Карта файлов проекта (Этап 1 — MVP)

```text
OpenStream Scope/
├── docs/
│   ├── SPEC.md                          # ТЗ v1.0
│   ├── ARCHITECTURE.md                  # Архитектура, потоки данных, риски
│   ├── CHANGELOG.md                     # Журнал значимых изменений
│   └── superpowers/plans/               # Планы реализации
├── CHROMEWEBSTORE.md                    # Метаданные и обоснование прав для Chrome Web Store
├── scripts/
│   ├── generate-icons.mjs               # Генерация реальных PNG 16x16, 48x48, 128x128
│   └── generate-manifest.mjs            # Генерация manifest.json для chrome и firefox
├── src/
│   ├── shared/
│   │   ├── browser.ts                   # Типизированная обёртка над webextension-polyfill
│   │   ├── types.ts                     # Все доменные типы и протокол сообщений
│   │   ├── schema-validation.ts         # Валидация импорта/экспорта JSON-правил
│   │   └── storage.ts                   # Локальное хранилище правил (local) и сессий (session)
│   ├── core/
│   │   ├── dom/
│   │   │   └── inspector.ts             # Анализ DOM-узла, предки, дети, дерево
│   │   ├── selectors/
│   │   │   ├── css-generator.ts         # Генератор устойчивых CSS-селекторов
│   │   │   ├── xpath-generator.ts       # Генератор XPath-селекторов
│   │   │   └── evaluator.ts             # Безопасное вычисление CSS/XPath и фильтрация
│   │   └── extractors/
│   │       ├── registry.ts              # Модульный реестр экстракторов (точка расширения)
│   │       ├── link-extractor.ts        # Извлечение ссылок (href, абсолютизация, дедуп)
│   │       ├── basic-extractors.ts      # text, image, attribute, data-*, html
│   │       └── runner.ts                # Запуск правил и схем извлечения
│   ├── content/
│   │   ├── overlay.ts                   # Shadow DOM подсветка (hover, selected, matches)
│   │   ├── picker.ts                    # Интерактивный выбор и клавиатурная навигация
│   │   ├── floating-panel.ts            # Компактная плавающая панель в Shadow DOM
│   │   └── index.ts                     # Точка входа Content Script
│   ├── background/
│   │   └── index.ts                     # Stateless Service Worker / Background Script
│   └── ui/
│       ├── styles/tokens.css            # Единая дизайн-система (CSS-переменные, темы)
│       └── sidepanel/
│           ├── index.html
│           ├── main.tsx
│           ├── App.tsx                  # Навигация Inspect / Discover / Rules + синхронизация
│           ├── hooks/useScopeBridge.ts  # Связь Side Panel <-> Background <-> Content
│           └── components/
│               ├── StatusStates.tsx     # Loading / Empty / Error / NoPermissions
│               ├── InspectTab.tsx       # DOM-дерево, атрибуты, селекторы элемента
│               ├── DiscoverTab.tsx      # Обнаружение ссылок и элементов в блоке
│               └── RulesTab.tsx         # Конструктор правил, предпросмотр, экспорт JSON
└── tests/
    ├── core/
    │   ├── inspector.test.ts
    │   ├── css-generator.test.ts
    │   ├── xpath-generator.test.ts
    │   ├── evaluator.test.ts
    │   └── extractors.test.ts
    ├── shared/
    │   ├── schema-validation.test.ts
    │   └── storage.test.ts
    ├── content/
    │   ├── overlay.test.ts
    │   └── picker.test.ts
    └── background/
        └── background.test.ts
```

---

## Задачи реализации (Этап 1 — MVP)

### Task 1: Инициализация проекта, кросс-браузерная сборка (Chrome/Firefox MV3) и документация

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`
- Create: `scripts/generate-icons.mjs`, `scripts/generate-manifest.mjs`
- Create: `src/shared/browser.ts`
- Create: `docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md`

**Interfaces:**
- Produces:
  - npm-скрипты: `pnpm test`, `pnpm typecheck`, `pnpm build:chrome`, `pnpm build:firefox`, `pnpm build`
  - `scripts/generate-manifest.mjs`: CLI `--target chrome|firefox --out <dir>` -> создаёт валидный MV3 `manifest.json`
  - `src/shared/browser.ts`: `export const extBrowser: typeof browser` и `export function isChromeSidePanelAvailable(): boolean`

- [ ] **Step 1: Инициализировать `package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`**

Настроить TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`), React 19, Tailwind CSS v4, `webextension-polyfill`, `vitest` с `environment: 'happy-dom'`. Конфигурация Vite собирает 3 entry points: `background/index.js`, `content/index.js` (IIFE-бандл для стабильной инъекции через `scripting.executeScript`), `sidepanel/index.html`.

- [ ] **Step 2: Реализовать `scripts/generate-icons.mjs` и `scripts/generate-manifest.mjs`**

`generate-icons.mjs` генерирует реальные валидные PNG-файлы `icons/icon-16.png`, `icons/icon-48.png`, `icons/icon-128.png` нужных пиксельных размеров (никаких заглушек и несуществующих путей).
`generate-manifest.mjs` формирует MV3 `manifest.json`:
- Chrome: `background: { service_worker: "background/index.js", type: "module" }`, `side_panel: { default_path: "sidepanel/index.html" }`, `action: {}`, `permissions: ["activeTab", "scripting", "storage", "tabs", "sidePanel"]`, `optional_host_permissions: ["http://*/*", "https://*/*"]`.
- Firefox: `background: { scripts: ["background/index.js"], type: "module" }`, `sidebar_action: { default_panel: "sidepanel/index.html", default_title: "OpenStream Scope" }`, `action: {}`, `permissions: ["activeTab", "scripting", "storage", "tabs"]`, `optional_host_permissions: ["http://*/*", "https://*/*"]`, `browser_specific_settings.gecko`.

- [ ] **Step 3: Создать `src/shared/browser.ts` и базовую документацию (`docs/SPEC.md`, `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md`)**

В `docs/ARCHITECTURE.md` описать структуру компонентов, зоны ответственности, потоки сообщений, ограничения безопасности и модель угроз.

- [ ] **Step 4: Проверить сборку и тесты**

Run: `pnpm install; pnpm typecheck; pnpm test`
Expected: 0 ошибок типов, тестовый раннер запускается успешно.

- [ ] **Step 5: Commit**

```bash
git add package.json tsconfig.json vite.config.ts vitest.config.ts scripts/ src/shared/browser.ts docs/
git commit -m "chore: bootstrap OpenStream Scope cross-browser MV3 workspace"
```

---

### Task 2: Доменные типы, протокол сообщений и валидация JSON-схем

**Files:**
- Create: `src/shared/types.ts`
- Create: `src/shared/schema-validation.ts`
- Test: `tests/shared/schema-validation.test.ts`

**Interfaces:**
- Produces:
  - `src/shared/types.ts`: типы `ScopeMode` (`'inspect' | 'discover' | 'rules'`), `SelectorType` (`'css' | 'xpath'`), `ExtractorType` (`'link' | 'image' | 'text' | 'attribute' | 'data-attribute' | 'html'`), `DomNodeSummary`, `DomTreeNode`, `SelectorCandidate`, `ExtractionRule`, `ExtractionSchema`, `ExtractionResultItem`, `RulePreviewResult`, `ScopeMessage`, `ScopeResponse`
  - `src/shared/schema-validation.ts`: `validateExtractionSchema(input: unknown): { ok: true; data: ExtractionSchema } | { ok: false; errors: string[] }` и `serializeExtractionSchema(schema: ExtractionSchema): string`

- [ ] **Step 1: Написать падающие тесты валидации схем в `tests/shared/schema-validation.test.ts`**

```ts
import { describe, it, expect } from 'vitest';
import { validateExtractionSchema } from '../../src/shared/schema-validation';

describe('validateExtractionSchema', () => {
  it('принимает валидную схему версии 1', () => {
    const res = validateExtractionSchema({
      schemaVersion: 1,
      id: 'schema-1',
      name: 'Product Links',
      domainPattern: 'example.com',
      rules: [
        {
          id: 'rule-1',
          name: 'Links',
          selector: 'a.card-link',
          selectorType: 'css',
          extractor: 'link',
          enabled: true,
        },
      ],
    });
    expect(res.ok).toBe(true);
  });

  it('отклоняет неподдерживаемую версию и пустой селектор', () => {
    const res = validateExtractionSchema({
      schemaVersion: 99,
      id: '',
      name: '',
      rules: [{ id: 'r1', name: 'Bad', selector: '  ', selectorType: 'css', extractor: 'link', enabled: true }],
    });
    expect(res.ok).toBe(false);
  });
});
```

- [ ] **Step 2: Запустить тест и убедиться, что он падает**

Run: `pnpm vitest run tests/shared/schema-validation.test.ts`
Expected: FAIL (модуль не найден).

- [ ] **Step 3: Реализовать `src/shared/types.ts` и `src/shared/schema-validation.ts`**

В `schema-validation.ts` реализовать строгую runtime-валидацию типов, допустимых значений `selectorType`/`extractor`, длины строк и защиты от prototype pollution (`__proto__`, `constructor`).

- [ ] **Step 4: Запустить тест и убедиться, что он проходит**

Run: `pnpm vitest run tests/shared/schema-validation.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/types.ts src/shared/schema-validation.ts tests/shared/schema-validation.test.ts
git commit -m "feat(shared): define domain types and JSON schema validator"
```

---

### Task 3: Изолированный движок анализа DOM и навигации по дереву

**Files:**
- Create: `src/core/dom/inspector.ts`
- Test: `tests/core/inspector.test.ts`

**Interfaces:**
- Consumes: `DomNodeSummary`, `DomTreeNode` из `src/shared/types.ts`
- Produces:
  - `SCOPE_HOST_ATTR = 'data-openstream-scope-root'`
  - `isScopeInternalElement(el: Element | null): boolean`
  - `inspectElement(el: Element): DomNodeSummary`
  - `getDomAncestors(el: Element, maxDepth?: number): DomNodeSummary[]`
  - `getDomTreeAround(el: Element, maxChildDepth?: number): DomTreeNode`

- [ ] **Step 1: Написать падающие тесты в `tests/core/inspector.test.ts`**

Покрыть:
- извлечение тега, ID, списка CSS-классов, всех атрибутов (`href`, `src`, `data-*`), обрезанного текстового превью и количества дочерних элементов;
- построение цепочки предков от `body` до выбранного элемента;
- **Review Focus #2:** `isScopeInternalElement` возвращает `true` для хоста `[data-openstream-scope-root]` и любых элементов внутри него; `getDomTreeAround` исключает внутренний хост расширения из дерева; корректная работа с `<svg>`-элементами (где `className` — `SVGAnimatedString`).

- [ ] **Step 2: Запустить тест и убедиться, что он падает**

Run: `pnpm vitest run tests/core/inspector.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализовать `src/core/dom/inspector.ts`**

Использовать `el.getAttribute('class')` вместо `el.className` для безопасной работы с SVG; никогда не мутировать переданный DOM-узел.

- [ ] **Step 4: Запустить тест и убедиться, что он проходит**

Run: `pnpm vitest run tests/core/inspector.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/dom/inspector.ts tests/core/inspector.test.ts
git commit -m "feat(core): add isolated DOM inspector and tree snapshot engine"
```

---

### Task 4: Генератор устойчивых CSS/XPath-селекторов и безопасный вычислитель

**Files:**
- Create: `src/core/selectors/css-generator.ts`
- Create: `src/core/selectors/xpath-generator.ts`
- Create: `src/core/selectors/evaluator.ts`
- Test: `tests/core/css-generator.test.ts`
- Test: `tests/core/xpath-generator.test.ts`
- Test: `tests/core/evaluator.test.ts`

**Interfaces:**
- Consumes: `SelectorCandidate`, `SelectorType` из `src/shared/types.ts`, `isScopeInternalElement` из `src/core/dom/inspector.ts`
- Produces:
  - `generateCssSelectors(el: Element, root?: Element): SelectorCandidate[]` (возвращает ранжированный список: уникальный, относительный, обобщённый)
  - `generateXPathSelectors(el: Element, root?: Element): SelectorCandidate[]`
  - `evaluateSelector(selector: string, type: SelectorType, options?: { scope?: ParentNode; excludeSelector?: string; limit?: number }): { ok: true; elements: Element[]; totalMatched: number } | { ok: false; error: string }`

- [ ] **Step 1: Написать падающие тесты генерации и вычисления селекторов**

Покрыть:
- **Review Focus #1:** игнорирование хэшированных CSS-in-JS классов (`css-1a2b3c4`, `sc-bdfBwQ`, `styles_root__9xK2a`) и нестабильных React ID (`:r0:`, `ember123`); приоритет `data-testid`, `data-qa`, `aria-label`, устойчивых классов;
- генерация относительного CSS и XPath внутри заданного `root`;
- **Review Focus #3:** `evaluateSelector` перехватывает невалидный CSS (`div >> ???`) и невалидный XPath (`//div[`), а также XPath, возвращающий строку/число (`count(//a)`), возвращая `{ ok: false, error: '...' }` без исключений;
- фильтрация `excludeSelector` и автоматическое исключение элементов внутри `[data-openstream-scope-root]`.

- [ ] **Step 2: Запустить тесты и убедиться, что они падают**

Run: `pnpm vitest run tests/core/css-generator.test.ts tests/core/xpath-generator.test.ts tests/core/evaluator.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализовать `css-generator.ts`, `xpath-generator.ts`, `evaluator.ts`**

Использовать `CSS.escape` (с фоллбэком для окружений без `CSS.escape`), строгую экранизацию кавычек в XPath (`concat(...)` при наличии `'` и `"`), и `document.evaluate(..., XPathResult.ORDERED_NODE_SNAPSHOT_TYPE, null)`.

- [ ] **Step 4: Запустить тесты и убедиться, что они проходят**

Run: `pnpm vitest run tests/core/css-generator.test.ts tests/core/xpath-generator.test.ts tests/core/evaluator.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/selectors/ tests/core/css-generator.test.ts tests/core/xpath-generator.test.ts tests/core/evaluator.test.ts
git commit -m "feat(core): implement resilient CSS/XPath generator and safe evaluator"
```

---

### Task 5: Модульный реестр экстракторов и поиск ссылок/данных

**Files:**
- Create: `src/core/extractors/registry.ts`
- Create: `src/core/extractors/link-extractor.ts`
- Create: `src/core/extractors/basic-extractors.ts`
- Create: `src/core/extractors/runner.ts`
- Test: `tests/core/extractors.test.ts`

**Interfaces:**
- Consumes: `ExtractionRule`, `ExtractionSchema`, `ExtractionResultItem`, `RulePreviewResult` из `src/shared/types.ts`, `evaluateSelector` из `src/core/selectors/evaluator.ts`
- Produces:
  - `ExtractorPlugin` интерфейс + `createDefaultExtractorRegistry(): ExtractorRegistry`
  - `discoverLinksInContainer(container: Element, baseUrl: string): ExtractionResultItem[]`
  - `runExtractionRule(rule: ExtractionRule, doc: Document, baseUrl: string): RulePreviewResult`
  - `runExtractionSchema(schema: ExtractionSchema, doc: Document, baseUrl: string): Record<string, RulePreviewResult>`

- [ ] **Step 1: Написать падающие тесты в `tests/core/extractors.test.ts`**

Покрыть:
- `discoverLinksInContainer`: находит все `a[href]` внутри блока, преобразует относительные `/product/1` в абсолютные по `baseUrl`, игнорирует `javascript:` ссылки (безопасность!), дедуплицирует одинаковые URL;
- базовые экстракторы: `text` (нормализация пробелов), `image` (`src` + первый URL из `srcset`), `attribute`, `data-attribute` (сбор `data-*`), `html` (возвращает сырую строку без исполнения);
- **Review Focus #5:** лимит предпросмотра при 500+ совпадениях (`totalMatched` сохраняет точное число, возвращаемый массив ограничен безопасным `limit`, например 200 по умолчанию для превью);
- регистрация кастомного экстрактора через `registry.register(...)` (проверка расширяемости для Этапов 2–3).

- [ ] **Step 2: Запустить тест и убедиться, что он падает**

Run: `pnpm vitest run tests/core/extractors.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализовать `registry.ts`, `link-extractor.ts`, `basic-extractors.ts`, `runner.ts`**

- [ ] **Step 4: Запустить тест и убедиться, что он проходит**

Run: `pnpm vitest run tests/core/extractors.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/core/extractors/ tests/core/extractors.test.ts
git commit -m "feat(core): add modular extractor registry and link/data extractors"
```

---

### Task 6: Content Script — визуальный инспектор и изолированный Shadow DOM Overlay

**Files:**
- Create: `src/content/overlay.ts`
- Create: `src/content/picker.ts`
- Create: `src/content/index.ts`
- Test: `tests/content/overlay.test.ts`
- Test: `tests/content/picker.test.ts`

**Interfaces:**
- Consumes: `SCOPE_HOST_ATTR`, `isScopeInternalElement`, `inspectElement`, `getDomTreeAround` (Task 3), `generateCssSelectors`, `generateXPathSelectors`, `evaluateSelector` (Task 4), `discoverLinksInContainer`, `runExtractionRule` (Task 5), `ScopeMessage` (Task 2)
- Produces:
  - `ScopeOverlay` класс: `mount()`, `unmount()`, `setHoverTarget(el: Element | null)`, `setSelectedTarget(el: Element | null)`, `setMatchedTargets(elements: Element[])`, `clear()`
  - `ElementPicker` класс: `start()`, `stop()`, `selectElement(el: Element)`, события `onHover`, `onSelect`, `onCancel`

- [ ] **Step 1: Написать падающие тесты `tests/content/overlay.test.ts` и `tests/content/picker.test.ts`**

Покрыть:
- `ScopeOverlay.mount()` создаёт один узел `[data-openstream-scope-root]` с Shadow DOM и НЕ меняет классы/атрибуты/стили целевых элементов страницы;
- `ScopeOverlay.setMatchedTargets(elements)` батчирует перерисовку через `requestAnimationFrame` и ограничивает число отрисовываемых прямоугольников (например, до 250 видимых в viewport);
- `ScopeOverlay.unmount()` полностью удаляет хост и снимает слушатели `scroll`/`resize` (отсутствие утечек памяти);
- `ElementPicker`: клик по элементу вызывает `preventDefault()`/`stopPropagation()` и выбирает элемент; клавиша `ArrowUp` переходит к родителю, `ArrowDown` — к первому ребёнку, `Escape` останавливает режим выбора.

- [ ] **Step 2: Запустить тесты и убедиться, что они падают**

Run: `pnpm vitest run tests/content/overlay.test.ts tests/content/picker.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализовать `overlay.ts`, `picker.ts` и точку входа `src/content/index.ts`**

В `src/content/index.ts` добавить защиту от двойной инъекции (`window.__OPENSTREAM_SCOPE_LOADED__`), обработку всех `ScopeMessage` (с `return true` для async-ответов) и `async/await` без `.then()`.

- [ ] **Step 4: Запустить тесты и убедиться, что они проходят**

Run: `pnpm vitest run tests/content/overlay.test.ts tests/content/picker.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/content/ tests/content/
git commit -m "feat(content): implement Shadow DOM highlight overlay and element picker"
```

---

### Task 7: Локальное хранилище правил и Stateless Background Service Worker

**Files:**
- Create: `src/shared/storage.ts`
- Create: `src/background/index.ts`
- Test: `tests/shared/storage.test.ts`
- Test: `tests/background/background.test.ts`

**Interfaces:**
- Consumes: `extBrowser` (Task 1), `ExtractionSchema`, `ScopeMessage` (Task 2), `validateExtractionSchema` (Task 2)
- Produces:
  - `src/shared/storage.ts`: `listSchemas()`, `listSchemasForUrl(url: string)`, `saveSchema(schema: ExtractionSchema)`, `deleteSchema(id: string)`, `getTabSessionState(tabId: number)`, `setTabSessionState(tabId: number, state: TabSessionState)`
  - `src/background/index.ts`: `isInspectableUrl(url?: string): boolean`, `ensureContentScript(tabId: number): Promise<{ ok: true } | { ok: false; reason: 'restricted-url' | 'no-permission' | 'inject-failed' }>`

- [ ] **Step 1: Написать падающие тесты в `tests/shared/storage.test.ts` и `tests/background/background.test.ts`**

Покрыть:
- CRUD схем в `storage.local` и фильтрация по домену/URL (`example.com`, `*.example.com`);
- **Review Focus #4:** `isInspectableUrl` возвращает `false` для `chrome://extensions`, `about:blank`, `edge://settings`, `moz-extension://...`, `https://chromewebstore.google.com/...` и `true` для `https://example.com`;
- отсутствие хранения сессии в памяти: состояние вкладки читается/пишется строго через `storage.session`.

- [ ] **Step 2: Запустить тесты и убедиться, что они падают**

Run: `pnpm vitest run tests/shared/storage.test.ts tests/background/background.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализовать `src/shared/storage.ts` и `src/background/index.ts`**

В `src/background/index.ts`:
- при установке/запуске для Chrome вызвать `chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })` (точное имя свойства!);
- при клике на `action` (fallback) открывать Side Panel;
- маршрутизировать команды между Side Panel и активной вкладкой, обрабатывая все async-ошибки.

- [ ] **Step 4: Запустить тесты и убедиться, что они проходят**

Run: `pnpm vitest run tests/shared/storage.test.ts tests/background/background.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/shared/storage.ts src/background/index.ts tests/shared/storage.test.ts tests/background/background.test.ts
git commit -m "feat(background): add local rule storage and stateless service worker"
```

---

### Task 8: Дизайн-система и Side Panel UI (Inspect / Discover / Rules)

**Files:**
- Create: `src/ui/styles/tokens.css`
- Create: `src/ui/sidepanel/index.html`, `src/ui/sidepanel/main.tsx`, `src/ui/sidepanel/App.tsx`
- Create: `src/ui/sidepanel/hooks/useScopeBridge.ts`
- Create: `src/ui/sidepanel/components/StatusStates.tsx`
- Create: `src/ui/sidepanel/components/InspectTab.tsx`
- Create: `src/ui/sidepanel/components/DiscoverTab.tsx`
- Create: `src/ui/sidepanel/components/RulesTab.tsx`

**Interfaces:**
- Consumes: все типы из `src/shared/types.ts`, функции хранилища из `src/shared/storage.ts`, `validateExtractionSchema` и `serializeExtractionSchema` из `src/shared/schema-validation.ts`
- Produces: готовое приложение боковой панели с тремя режимами (`Inspect`, `Discover`, `Rules`), синхронизацией подсветки, экспортом/импортом JSON и копированием в буфер обмена.

- [ ] **Step 1: Создать `src/ui/styles/tokens.css` и `StatusStates.tsx`**

Единые CSS-токены (нейтральная палитра в стиле Linear/Raycast, чёткая типографика, контраст >= 4.5:1, интерактивные кнопки >= 36–44px с чётким `:focus-visible`, анимации 150–200 ms).
Компонент `StatusStates.tsx` реализует 5 состояний: `Loading` (skeleton), `Empty`, `Error`, `NoPermissions` (кнопка запроса доступа к текущему origin синхронно вызывает `browser.permissions.request({ origins })` без `await` до вызова!), `RestrictedPage`.

- [ ] **Step 2: Реализовать `useScopeBridge.ts` и `App.tsx`**

Хук подписывается на события выбора элемента из Content Script, синхронизирует активную вкладку и режим (`Inspect` / `Discover` / `Rules`), поддерживает кнопку переключения плавающей панели на странице.

- [ ] **Step 3: Реализовать вкладки `InspectTab.tsx`, `DiscoverTab.tsx`, `RulesTab.tsx`**

- `InspectTab`: кнопка «Выбрать элемент» (с подсветкой на странице), хлебные крошки предков, интерактивное DOM-дерево (наведение в дереве подсвечивает элемент на странице), карточки атрибутов/классов/ID, готовые CSS и XPath селекторы с копированием в 1 клик.
- `DiscoverTab`: автоматический поиск всех ссылок, изображений и текстов внутри выбранного блока, бейдж с количеством совпадений, предпросмотр карточками (никаких HTML-таблиц!), подсветка совпадений на странице, кнопка «Создать правило».
- `RulesTab`: форма правила (CSS/XPath, тип экстрактора, область поиска, исключения), проверка в реальном времени с подсветкой, список сохранённых схем для домена, предпросмотр структурированного результата (безопасный рендер текста, **без `dangerouslySetInnerHTML`**), кнопки «Копировать JSON», «Экспорт JSON» и «Импорт JSON» (с валидацией через `validateExtractionSchema`).

- [ ] **Step 4: Собрать оба таргета и проверить типы**

Run: `pnpm typecheck; pnpm build`
Expected: `dist/chrome` и `dist/firefox` собраны без ошибок, нет inline-скриптов в HTML.

- [ ] **Step 5: Commit**

```bash
git add src/ui/
git commit -m "feat(ui): build Side Panel with Inspect, Discover, and Rules modes"
```

---

### Task 9: Плавающая панель (Floating Panel) в Shadow DOM

**Files:**
- Create: `src/content/floating-panel.ts`
- Modify: `src/content/index.ts`
- Test: `tests/content/floating-panel.test.ts`

**Interfaces:**
- Consumes: `SCOPE_HOST_ATTR` (Task 3), `DomNodeSummary`, `SelectorCandidate` (Task 2)
- Produces: `FloatingPanel` класс (`open()`, `close()`, `updateSelection(summary, selectors, matchCount)`, перетаскивание мышью в пределах viewport, быстрый доступ к «Выбрать», «Копировать CSS», «Копировать XPath», «Открыть Side Panel»).

- [ ] **Step 1: Написать падающий тест в `tests/content/floating-panel.test.ts`**

Проверить: рендер строго внутри Shadow DOM хоста `[data-openstream-scope-root]`, отображение выбранного тега и селектора как `textContent` (защита от XSS), закрытие по кнопке и `close()` без оставления следов в DOM.

- [ ] **Step 2: Запустить тест и убедиться, что он падает**

Run: `pnpm vitest run tests/content/floating-panel.test.ts`
Expected: FAIL.

- [ ] **Step 3: Реализовать `src/content/floating-panel.ts` и подключить в `src/content/index.ts`**

- [ ] **Step 4: Запустить тесты и сборку**

Run: `pnpm test; pnpm build`
Expected: PASS, оба бандла собраны.

- [ ] **Step 5: Commit**

```bash
git add src/content/floating-panel.ts src/content/index.ts tests/content/floating-panel.test.ts
git commit -m "feat(content): add Shadow DOM floating inspector panel"
```

---

### Task 10: E2E-верификация в Chrome через Chrome DevTools MCP, документация и `CHROMEWEBSTORE.md`

**Files:**
- Create: `CHROMEWEBSTORE.md`
- Modify: `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md`
- Verify: `dist/chrome`, `dist/firefox`

**Interfaces:**
- Consumes: собранные бандлы `dist/chrome` и `dist/firefox`
- Produces: верифицированный MVP-релиз `v0.1.0`, актуальная документация и готовое описание прав для Chrome Web Store.

- [ ] **Step 1: Прогнать полный набор unit-тестов, typecheck и сборку**

Run: `pnpm typecheck; pnpm test; pnpm build`
Expected: все тесты PASS, `dist/chrome/manifest.json` и `dist/firefox/manifest.json` содержат реальные иконки `16/48/128` и валидный MV3.

- [ ] **Step 2: Проверить расширение в реальном Chrome через Chrome DevTools MCP**

1. Установить распакованное расширение: `install_extension` с путём к `dist/chrome`.
2. Получить ID через `list_extensions`.
3. Открыть тестовую страницу (`new_page`) со списком карточек/ссылок.
4. Вызвать `trigger_extension_action` для открытия Side Panel.
5. Проверить Service Worker через `evaluate_script` (с `serviceWorkerId`) и DOM страницы через `take_snapshot` + `evaluate_script` (с `pageId`): убедиться, что исходный DOM страницы не изменён, подсветка работает внутри `[data-openstream-scope-root]`, ссылки извлекаются, JSON-экспорт валиден, в консоли 0 ошибок.

- [ ] **Step 3: Обновить `docs/ARCHITECTURE.md`, `docs/CHANGELOG.md` и создать `CHROMEWEBSTORE.md`**

Зафиксировать в `CHROMEWEBSTORE.md` обоснование каждого разрешения и политику 100% локальной обработки данных (без упоминания деталей реализации в пользовательском описании).

- [ ] **Step 4: Commit**

```bash
git add CHROMEWEBSTORE.md docs/ARCHITECTURE.md docs/CHANGELOG.md
git commit -m "docs: finalize MVP architecture, changelog, and store readiness"
```

---

## Задел для Этапа 2 и Этапа 3 (после приёмки MVP)

### Этап 2 — Advanced Discovery (следующий план)
- `src/core/discovery/similarity.ts`: вычисление структурного отпечатка DOM-поддерева (теги, глубина, роли, общие предки) для автоматического обнаружения повторяющихся карточек/списков и аналогичных элементов.
- Расширение `DiscoverTab`: предпросмотр найденных групп карточек, выбор полей внутри карточки (заголовок + ссылка + изображение + цена/текст), автогенерация составной `ExtractionSchema`.
- Расширение `RulesTab`: фильтры значений (regex, contains, non-empty), настройка глубины обхода и исключений.

### Этап 3 — Расширение возможностей и интеграция с OpenStream
- `src/content/spa-observer.ts`: `MutationObserver` с debounce + перехват `history.pushState`/`popstate` для пересчёта правил на SPA и динамических страницах (infinite scroll, lazy load).
- `src/shared/presets.ts`: локальная библиотека готовых шаблонов правил (новости, каталоги, таблицы, ссылки).
- Пакетное извлечение (многостраничный/пагинационный прогон) и внешний контракт сообщений (`window.postMessage` / `externally_connectable` по opt-in) для интеграции с экосистемой OpenStream.
