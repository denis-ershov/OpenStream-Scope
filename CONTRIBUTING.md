# Участие в разработке OpenStream Scope

Спасибо за интерес к проекту! Мы рады баг-репортам, предложениям и Pull Request-ам.

## Настройка окружения

1. Установите **Node.js 20+** и **pnpm 9+**.
2. Сделайте форк и клонируйте репозиторий:
   ```bash
   git clone https://github.com/denis-ershov/OpenStream-Scope.git
   cd OpenStream-Scope
   pnpm install
   ```
3. Проверьте, что всё работает:
   ```bash
   pnpm typecheck
   pnpm test
   pnpm build
   ```

## Принципы разработки

- **Чистое ядро (`src/core/*`):** бизнес-логика анализа DOM, генерации селекторов, поиска паттернов и экстракторов не должна зависеть от `chrome.*` / `browser.*` API и обязана покрываться unit-тестами в Vitest.
- **Неизменяемость DOM сайта:** любой on-page UI (подсветка, панели) монтируется исключительно внутри изолированного Shadow DOM `[data-openstream-scope-root]`.
- **100% локальность и безопасность:** никаких внешних сетевых запросов, телеметрии, `eval`, `new Function`, inline-скриптов и `dangerouslySetInnerHTML`.
- **Кросс-браузерность MV3:** проверяйте совместимость и для `dist/chrome`, и для `dist/firefox` (`strict_min_version: 128.0`).
- **Синхронизация документации:** при значимых изменениях обновляйте `docs/CHANGELOG.md` и `docs/ARCHITECTURE.md`.

## Как отправить Pull Request

1. Создайте ветку от `main`: `feat/<название>` или `fix/<название>`.
2. Внесите изменения и добавьте тесты, подтверждающие новое поведение или исправление бага.
3. Убедитесь, что `pnpm typecheck`, `pnpm test` и `pnpm build` проходят без ошибок.
4. Используйте понятные сообщения коммитов в стиле Conventional Commits (`feat:`, `fix:`, `docs:`, `test:`, `refactor:`, `chore:`).
5. Откройте Pull Request и заполните чеклист из шаблона.
