## Описание изменений
Кратко опишите, что сделано и зачем.

## Связанные задачи
Closes #

## Чеклист перед ревью
- [ ] `pnpm typecheck` проходит без ошибок
- [ ] `pnpm test` проходит без ошибок (добавлены тесты для новой логики / регрессий)
- [ ] `pnpm build` собирает оба таргета (`dist/chrome` и `dist/firefox`)
- [ ] Не добавлены внешние сетевые запросы, `eval`/`new Function`, inline-скрипты или `dangerouslySetInnerHTML`
- [ ] Не нарушена неизменяемость DOM целевой страницы (всё рендерится в Shadow DOM `[data-openstream-scope-root]`)
- [ ] Обновлены `docs/CHANGELOG.md` и (при архитектурных изменениях) `docs/ARCHITECTURE.md`
