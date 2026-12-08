# OpenStream Scope

[![CI](https://github.com/denis-ershov/OpenStream-Scope/actions/workflows/ci.yml/badge.svg)](https://github.com/denis-ershov/OpenStream-Scope/actions/workflows/ci.yml)
[![License: GPL v3](https://img.shields.io/badge/License-GPLv3-blue.svg)](LICENSE)
[![Chrome MV3](https://img.shields.io/badge/Chrome-Manifest%20V3-4285F4?logo=googlechrome&logoColor=white)](https://developer.chrome.com/docs/extensions/develop/migrate/what-is-mv3)
[![Firefox MV3](https://img.shields.io/badge/Firefox-128%2B%20MV3-FF7139?logo=firefoxbrowser&logoColor=white)](https://extensionworkshop.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

**OpenStream Scope** — кросс-браузерное расширение для **Chrome** и **Firefox** (Manifest V3) для визуального исследования DOM-структуры веб-страниц, автоматического поиска похожих элементов по примерам и создания переиспользуемых правил извлечения данных без написания кода.

> **Inspect. Select. Extract.**

---

## Зачем нужен OpenStream Scope

- **Без ручного подбора селекторов** — кликните по 2–3 похожим элементам на странице, и расширение само построит устойчивый CSS/XPath-паттерн и найдёт все аналогичные элементы.
- **Без мутации DOM сайта** — подсветка и плавающая панель рендерятся строго внутри изолированного Shadow DOM (`[data-openstream-scope-root]`) и никогда не меняют классы, атрибуты или стили целевой страницы.
- **100% локальная работа** — ноль внешних сетевых запросов, ноль телеметрии, все правила и результаты остаются в вашем браузере.
- **Единая кодовая база Chrome + Firefox** — собирается в два готовых MV3-пакета (`dist/chrome` и `dist/firefox`).

---

## Основные возможности

### 1. `Inspect` — Визуальный инспектор DOM
- Выбор любого элемента прямо на странице с подсветкой в Shadow DOM (батчинг через `requestAnimationFrame`).
- Клавиатурная навигация по дереву: `ArrowUp` (родитель), `ArrowDown` (первый ребёнок), `Enter` (выбрать), `Escape` (отмена).
- Хлебные крошки предков, интерактивное DOM-дерево с синхронной подсветкой на странице, просмотр тега, `id`, классов, атрибутов и текстового превью.
- Автогенерация устойчивых **CSS** и **XPath** селекторов (`unique`, `relative`, `general`) с фильтрацией хэшированных CSS-in-JS классов (`css-*`, `sc-*`, CSS Modules, Tailwind arbitrary) и нестабильных ID (`:r0:`, UUID).

### 2. `Discover` — Обнаружение элементов
- **По примерам (мультивыбор → паттерн):** выберите несколько похожих элементов (например, 2–3 карточки товаров, заголовка или ссылки) — движок `pattern-matcher` определит общего предка (LCA), синтезирует обобщённый селектор, подсветит **все** совпадения на странице, предложит альтернативные варианты паттерна и позволит в 1 клик перенести результат в правило или скопировать JSON.
- **Внутри блока:** быстрое сканирование выбранного контейнера или всей страницы с дедупликацией ссылок (`href` с абсолютизацией URL), изображений (`src` / `srcset`) и текстовых блоков.

### 3. `Rules` — Конструктор правил и схем извлечения
- Поддержка **CSS** и **XPath** селекторов, ограничивающего контейнера (`scopeSelector`) и исключений (`excludeSelector`).
- 6 модульных экстракторов: `link`, `image`, `text`, `attribute`, `data-attribute`, `html`.
- Проверка правил в реальном времени с подсветкой на странице и безопасным предпросмотром результатов.
- Сохранение составных схем (`schemaVersion: 1`) с привязкой к домену, экспорт и валидируемый импорт JSON.

### 4. Плавающая панель (`Floating Panel`)
- Компактная перетаскиваемая карточка поверх страницы для быстрого выбора элементов, копирования лучших CSS/XPath-селекторов и перехода в боковую панель.

---

## Быстрый старт и установка

### Требования
- **Node.js** `20+` (рекомендуется `22+`)
- **pnpm** `9+` / `10+`

### Сборка из исходников

```bash
git clone https://github.com/denis-ershov/OpenStream-Scope.git
cd OpenStream-Scope
pnpm install
pnpm build
```

После сборки готовые пакеты находятся в:
- `dist/chrome` — для Google Chrome, Microsoft Edge, Brave, Arc и других браузеров на Chromium;
- `dist/firefox` — для Mozilla Firefox `128+`.

### Загрузка в Chrome / Chromium
1. Откройте `chrome://extensions/`.
2. Включите **Режим разработчика** (*Developer mode*).
3. Нажмите **Загрузить распакованное расширение** (*Load unpacked*) и выберите папку `dist/chrome`.
4. Нажмите на иконку **OpenStream Scope** на панели инструментов — откроется боковая панель (Side Panel).

### Загрузка в Firefox
1. Откройте `about:debugging#/runtime/this-firefox`.
2. Нажмите **Загрузить временное дополнение…** (*Load Temporary Add-on…*).
3. Выберите файл `dist/firefox/manifest.json`.
4. Откройте боковую панель нажатием на иконку **OpenStream Scope**.

> **Примечание:** системные страницы браузера (`chrome://`, `about:`, `edge://`, `moz-extension://`) и магазины расширений защищены браузером и не могут инспектироваться.

---

## Команды разработки

| Команда | Описание |
|---|---|
| `pnpm test` | Запуск всех unit- и интеграционных тестов (`Vitest` + `happy-dom`) |
| `pnpm test:watch` | Запуск тестов в режиме наблюдения |
| `pnpm typecheck` | Проверка типов TypeScript (`tsc --noEmit`) |
| `pnpm build` | Полная сборка для Chrome (`dist/chrome`) и Firefox (`dist/firefox`) |
| `pnpm build:chrome` | Сборка только для Chrome MV3 |
| `pnpm build:firefox` | Сборка только для Firefox MV3 |

---

## Архитектура проекта

```text
src/
├── core/                  # Изолированное ядро без браузерных API (100% unit-тестируемо)
│   ├── dom/               # Read-only анализ DOM-узлов, предков, дерева и путей
│   ├── selectors/         # Генераторы устойчивых CSS/XPath и безопасный вычислитель
│   ├── discovery/         # Обобщение паттерна по нескольким выбранным примерам (LCA)
│   └── extractors/        # Модульный реестр экстракторов (link, image, text, attr, data-*, html)
├── content/               # Content Script: Shadow DOM Overlay, ElementPicker (single/multi), FloatingPanel
├── background/            # Stateless Service Worker / Background Script
├── shared/                # Типы, протокол сообщений, валидатор JSON-схем, локальное хранилище
└── ui/                    # Боковая панель (React 19 + дизайн-система tokens.css)
scripts/                   # Кроссплатформенная сборка, генерация MV3-манифестов и PNG-иконок
tests/                     # 148 unit- и интеграционных тестов (Vitest + happy-dom)
docs/                      # Спецификация, архитектура и CHANGELOG
```

Подробное описание модулей, потоков данных и модели безопасности — в [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Безопасность и приватность

- **Ноль сетевых запросов:** расширение не отправляет содержимое страниц, URL или правила на внешние серверы.
- **Изоляция DOM:** целевые элементы страницы не модифицируются; все значения из DOM выводятся как безопасный текст (без `dangerouslySetInnerHTML`, `innerHTML`, `eval` и inline-скриптов).
- **Валидация импорта:** импортируемые JSON-схемы проходят строгую проверку схемы, лимитов размера и защиту от prototype pollution.
- **Разрешения MV3:** `activeTab`, `scripting`, `storage`, `tabs`, `sidePanel` (Chrome) и `host_permissions` (`http://*/*`, `https://*/*`) для мгновенной работы инспектора на любой веб-странице.

Подробнее о политике безопасности — в [SECURITY.md](SECURITY.md).

---

## Дорожная карта (Roadmap)

- **Этап 1 — MVP (готово):** визуальный инспектор, Shadow DOM подсветка, CSS/XPath-генерация, поиск ссылок/данных, конструктор правил, Side Panel + Floating Panel, экспорт/импорт JSON, Chrome & Firefox MV3.
- **Этап 2 — Advanced Discovery (в работе):** мультивыбор и обобщение паттерна по примерам *(готово)*, автообнаружение повторяющихся карточек, расширенные фильтры правил (regex, contains, non-empty).
- **Этап 3 — Расширение возможностей:** поддержка динамических SPA (`MutationObserver` + History API), библиотека пресетов, пакетное извлечение, интеграция с экосистемой OpenStream.

---

## Участие в разработке

Мы приветствуем баг-репорты, идеи и Pull Request-ы! Перед началом работы ознакомьтесь с [CONTRIBUTING.md](CONTRIBUTING.md) и [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md).

## Документация

- [docs/SPEC.md](docs/SPEC.md) — техническое задание.
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — архитектура системы.
- [docs/CHANGELOG.md](docs/CHANGELOG.md) — история изменений.
- [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md) — материалы для публикации в Chrome Web Store.

## Лицензия

Проект распространяется под лицензией [GNU General Public License v3.0](LICENSE).
