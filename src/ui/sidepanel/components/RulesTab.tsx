import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  parseExtractionSchemaJson,
  serializeExtractionSchema,
} from '../../../shared/schema-validation';
import {
  deleteSchema,
  listSchemas,
  listSchemasForUrl,
  matchesDomainPattern,
  saveSchema,
} from '../../../shared/storage';
import type {
  ExtractionResultItem,
  ExtractionRule,
  ExtractionSchema,
  ExtractorType,
  RulePreviewResult,
  ScopeResponse,
  SelectorType,
} from '../../../shared/types';
import { EmptyState, ErrorState } from './StatusStates';

export interface RuleDraftSeed {
  key: number;
  name?: string;
  selector: string;
  selectorType: SelectorType;
  extractor?: ExtractorType;
  attributeName?: string;
  scopeSelector?: string;
  excludeSelector?: string;
}

export interface RulesTabProps {
  tabUrl: string;
  hostname: string;
  draftSeed?: RuleDraftSeed | null;
  onConsumeDraftSeed?: () => void;
  initialPreview?: RulePreviewResult | null;
  onRunRule: (rule: ExtractionRule) => Promise<ScopeResponse<RulePreviewResult>>;
  onRunSchema: (
    schema: ExtractionSchema,
  ) => Promise<ScopeResponse<Record<string, RulePreviewResult>>>;
  onHighlightSelector: (params: {
    selector: string;
    selectorType: SelectorType;
    scopeSelector?: string;
    excludeSelector?: string;
  }) => Promise<ScopeResponse<{ totalMatched: number }>>;
  onHoverByPath: (nodePath: number[] | null) => void;
}

const EXTRACTOR_OPTIONS: ReadonlyArray<{ value: ExtractorType; label: string }> = [
  { value: 'text', label: 'Текст (text)' },
  { value: 'link', label: 'Ссылка (link)' },
  { value: 'image', label: 'Изображение (image)' },
  { value: 'attribute', label: 'Атрибут (attribute)' },
  { value: 'data-attribute', label: 'Data-атрибуты (data-attribute)' },
  { value: 'html', label: 'HTML-разметка (html)' },
];

function createEntityId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  }
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function downloadJsonFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/**
 * Безопасно отображает одно извлечённое значение строго как React-текст / `<code>`.
 * Использование `dangerouslySetInnerHTML` категорически запрещено.
 */
function ExtractionValueView({ item }: { item: ExtractionResultItem }) {
  if (typeof item.value === 'string') {
    return <code className="scope-code">{item.value}</code>;
  }

  const entries = Object.entries(item.value);
  if (entries.length === 0) {
    return <span className="scope-muted">(пустой объект)</span>;
  }

  return (
    <dl className="scope-dl">
      {entries.map(([key, val]) => (
        <div key={key} className="scope-dl-row">
          <dt className="scope-dl-term">{key}</dt>
          <dd className="scope-dl-desc">{val}</dd>
        </div>
      ))}
    </dl>
  );
}

/**
 * Карточка предпросмотра результатов выполнения одного правила.
 */
function RulePreviewSection({
  title,
  preview,
  onHoverByPath,
}: {
  title: string;
  preview: RulePreviewResult;
  onHoverByPath: (nodePath: number[] | null) => void;
}) {
  if (!preview.ok) {
    return (
      <ErrorState
        title={`Ошибка правила «${title}»`}
        message={preview.error ?? 'Не удалось выполнить правило извлечения.'}
      />
    );
  }

  return (
    <section className="scope-card" aria-label={`Предпросмотр: ${title}`}>
      <div className="scope-section-head">
        <h3 className="scope-section-title">{title}</h3>
        <div className="scope-row">
          <span className="scope-badge scope-badge--accent">
            Совпадений: {preview.totalMatched}
          </span>
          {preview.truncated ? (
            <span className="scope-badge scope-badge--warning">
              Показано {preview.items.length}
            </span>
          ) : null}
        </div>
      </div>

      {preview.items.length === 0 ? (
        <p className="scope-muted" style={{ margin: 0 }}>
          По заданному селектору не найдено подходящих значений.
        </p>
      ) : (
        <div className="scope-stack" role="list" aria-label="Извлечённые значения">
          {preview.items.map((item, idx) => (
            <article
              key={`${preview.ruleId}-${idx}`}
              role="listitem"
              className="scope-card scope-card--muted"
              onMouseEnter={() => onHoverByPath(item.nodePath ?? null)}
              onMouseLeave={() => onHoverByPath(null)}
            >
              <div className="scope-row scope-row--between">
                <span className="scope-badge">&lt;{item.tag}&gt;</span>
                {item.label ? <span className="scope-secondary">{item.label}</span> : null}
              </div>
              <ExtractionValueView item={item} />
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

/**
 * Вкладка Rules: конструктор правил, XSS-безопасный предпросмотр результатов
 * и управление локальными схемами извлечения (сохранение, запуск, импорт/экспорт JSON).
 */
export function RulesTab({
  tabUrl,
  hostname,
  draftSeed,
  onConsumeDraftSeed,
  initialPreview = null,
  onRunRule,
  onRunSchema,
  onHighlightSelector,
  onHoverByPath,
}: RulesTabProps) {
  // Поля конструктора правила
  const [ruleId, setRuleId] = useState<string>(() => createEntityId('rule'));
  const [name, setName] = useState<string>('Новое правило');
  const [selectorType, setSelectorType] = useState<SelectorType>('css');
  const [selector, setSelector] = useState<string>('');
  const [extractor, setExtractor] = useState<ExtractorType>('text');
  const [attributeName, setAttributeName] = useState<string>('');
  const [scopeSelector, setScopeSelector] = useState<string>('');
  const [excludeSelector, setExcludeSelector] = useState<string>('');

  // Состояние предпросмотра
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [preview, setPreview] = useState<RulePreviewResult | null>(initialPreview);
  const [schemaPreview, setSchemaPreview] = useState<{
    schema: ExtractionSchema;
    results: Record<string, RulePreviewResult>;
  } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  // Сохранённые схемы
  const [schemaName, setSchemaName] = useState<string>(() =>
    hostname ? `Схема для ${hostname}` : 'Пользовательская схема',
  );
  const [activeSchemaId, setActiveSchemaId] = useState<string | null>(null);
  const [schemas, setSchemas] = useState<ExtractionSchema[]>([]);
  const [showAllSchemas, setShowAllSchemas] = useState<boolean>(false);
  const [copiedSchemaId, setCopiedSchemaId] = useState<string | null>(null);

  // Импорт JSON
  const [importOpen, setImportOpen] = useState<boolean>(false);
  const [importText, setImportText] = useState<string>('');
  const [importErrors, setImportErrors] = useState<string[]>([]);

  const lastAppliedSeedKeyRef = useRef<number | null>(null);
  const prevTabUrlRef = useRef<string>(tabUrl);
  const schemasRef = useRef<ExtractionSchema[]>(schemas);
  const activeSchemaIdRef = useRef<string | null>(activeSchemaId);

  schemasRef.current = schemas;
  activeSchemaIdRef.current = activeSchemaId;

  // Применяем черновик правила из InspectTab / DiscoverTab строго один раз и очищаем seed
  useEffect(() => {
    if (!draftSeed || lastAppliedSeedKeyRef.current === draftSeed.key) {
      return;
    }
    lastAppliedSeedKeyRef.current = draftSeed.key;
    setRuleId(createEntityId('rule'));
    setName(draftSeed.name || 'Правило из выбора');
    setSelector(draftSeed.selector);
    setSelectorType(draftSeed.selectorType);
    if (draftSeed.extractor) {
      setExtractor(draftSeed.extractor);
    }
    setAttributeName(draftSeed.attributeName ?? '');
    setScopeSelector(draftSeed.scopeSelector ?? '');
    setExcludeSelector(draftSeed.excludeSelector ?? '');
    setActionError(null);
    setActionSuccess(null);
    onConsumeDraftSeed?.();
  }, [draftSeed, onConsumeDraftSeed]);

  // При смене URL вкладки сбрасываем устаревший предпросмотр и активную схему, если она не подходит к новому домену
  useEffect(() => {
    if (prevTabUrlRef.current === tabUrl) {
      return;
    }
    prevTabUrlRef.current = tabUrl;
    setPreview(null);
    setSchemaPreview(null);
    setActionError(null);
    setActionSuccess(null);

    const currentActiveId = activeSchemaIdRef.current;
    if (currentActiveId) {
      const currentSchema = schemasRef.current.find((item) => item.id === currentActiveId);
      if (!currentSchema || !matchesDomainPattern(tabUrl, currentSchema.domainPattern)) {
        setActiveSchemaId(null);
      }
    }
  }, [tabUrl]);

  useEffect(() => {
    if (hostname && !activeSchemaId) {
      setSchemaName(`Схема для ${hostname}`);
    }
  }, [hostname, activeSchemaId]);

  const handleNewRule = useCallback(() => {
    setRuleId(createEntityId('rule'));
    setName('Новое правило');
    setSelector('');
    setAttributeName('');
    setScopeSelector('');
    setExcludeSelector('');
    setPreview(null);
    setActionError(null);
    setActionSuccess(null);
  }, []);

  const reloadSchemas = useCallback(async () => {
    try {
      const list =
        !showAllSchemas && tabUrl ? await listSchemasForUrl(tabUrl) : await listSchemas();
      setSchemas(list);
    } catch {
      setSchemas([]);
    }
  }, [showAllSchemas, tabUrl]);

  useEffect(() => {
    void reloadSchemas();
  }, [reloadSchemas]);

  const buildCurrentRule = useCallback((): ExtractionRule | null => {
    const trimmedName = name.trim();
    const trimmedSelector = selector.trim();
    const trimmedAttr = attributeName.trim();
    const trimmedScope = scopeSelector.trim();
    const trimmedExclude = excludeSelector.trim();

    if (!trimmedName) {
      setActionError('Укажите название правила.');
      return null;
    }
    if (!trimmedSelector) {
      setActionError('Укажите CSS или XPath селектор.');
      return null;
    }
    if (extractor === 'attribute' && !trimmedAttr) {
      setActionError('Для экстрактора «attribute» необходимо указать имя атрибута.');
      return null;
    }

    const rule: ExtractionRule = {
      id: ruleId,
      name: trimmedName,
      selector: trimmedSelector,
      selectorType,
      extractor,
      enabled: true,
    };
    if (trimmedAttr) {
      rule.attributeName = trimmedAttr;
    }
    if (trimmedScope) {
      rule.scopeSelector = trimmedScope;
    }
    if (trimmedExclude) {
      rule.excludeSelector = trimmedExclude;
    }
    return rule;
  }, [attributeName, excludeSelector, extractor, name, ruleId, scopeSelector, selector, selectorType]);

  const handleTestAndHighlight = useCallback(async () => {
    setActionError(null);
    setActionSuccess(null);
    setSchemaPreview(null);

    const rule = buildCurrentRule();
    if (!rule) {
      return;
    }

    setIsRunning(true);
    const [runRes] = await Promise.all([
      onRunRule(rule),
      onHighlightSelector({
        selector: rule.selector,
        selectorType: rule.selectorType,
        scopeSelector: rule.scopeSelector,
        excludeSelector: rule.excludeSelector,
      }),
    ]);
    setIsRunning(false);

    if (!runRes.ok) {
      setActionError(runRes.error);
      return;
    }

    setPreview(runRes.data);
  }, [buildCurrentRule, onHighlightSelector, onRunRule]);

  const handleSaveToSchema = useCallback(async () => {
    setActionError(null);
    setActionSuccess(null);

    const rule = buildCurrentRule();
    if (!rule) {
      return;
    }

    const trimmedSchemaName = schemaName.trim() || (hostname ? `Схема для ${hostname}` : 'Новая схема');
    const existing = activeSchemaId
      ? schemas.find((item) => item.id === activeSchemaId)
      : undefined;

    const nextRules = existing
      ? existing.rules.some((r) => r.id === rule.id)
        ? existing.rules.map((r) => (r.id === rule.id ? rule : r))
        : [...existing.rules, rule]
      : [rule];

    const schemaToSave: ExtractionSchema = {
      schemaVersion: 1,
      id: existing?.id ?? createEntityId('schema'),
      name: trimmedSchemaName,
      domainPattern: existing?.domainPattern ?? (hostname || undefined),
      createdAt: existing?.createdAt,
      rules: nextRules,
    };

    try {
      const saved = await saveSchema(schemaToSave);
      setActiveSchemaId(saved.id);
      setSchemaName(saved.name);
      setActionSuccess(`Правило сохранено в схему «${saved.name}».`);
      await reloadSchemas();
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
  }, [activeSchemaId, buildCurrentRule, hostname, reloadSchemas, schemaName, schemas]);

  const handleLoadSchema = useCallback((schema: ExtractionSchema) => {
    setActiveSchemaId(schema.id);
    setSchemaName(schema.name);
    setActionError(null);
    setActionSuccess(`Загружена схема «${schema.name}».`);

    const firstRule = schema.rules[0];
    if (firstRule) {
      setRuleId(firstRule.id);
      setName(firstRule.name);
      setSelector(firstRule.selector);
      setSelectorType(firstRule.selectorType);
      setExtractor(firstRule.extractor);
      setAttributeName(firstRule.attributeName ?? '');
      setScopeSelector(firstRule.scopeSelector ?? '');
      setExcludeSelector(firstRule.excludeSelector ?? '');
    }
  }, []);

  const handleRunSavedSchema = useCallback(
    async (schema: ExtractionSchema) => {
      setActionError(null);
      setActionSuccess(null);
      setPreview(null);
      setIsRunning(true);

      const res = await onRunSchema(schema);
      setIsRunning(false);

      if (!res.ok) {
        setActionError(res.error);
        return;
      }

      setSchemaPreview({ schema, results: res.data });
    },
    [onRunSchema],
  );

  const handleDeleteSavedSchema = useCallback(
    async (schema: ExtractionSchema) => {
      try {
        await deleteSchema(schema.id);
        if (activeSchemaId === schema.id) {
          setActiveSchemaId(null);
        }
        setActionSuccess(`Схема «${schema.name}» удалена.`);
        await reloadSchemas();
      } catch (error) {
        setActionError(error instanceof Error ? error.message : String(error));
      }
    },
    [activeSchemaId, reloadSchemas],
  );

  const handleCopySchemaJson = useCallback(async (schema: ExtractionSchema) => {
    try {
      const serialized = serializeExtractionSchema(schema);
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(serialized);
        setCopiedSchemaId(schema.id);
        window.setTimeout(() => {
          setCopiedSchemaId((curr) => (curr === schema.id ? null : curr));
        }, 1500);
      }
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const handleExportSchemaJson = useCallback((schema: ExtractionSchema) => {
    try {
      const serialized = serializeExtractionSchema(schema);
      const safeSlug = schema.name
        .toLowerCase()
        .replace(/[^a-z0-9а-яё_-]+/gi, '-')
        .replace(/^-+|-+$/g, '') || 'schema';
      downloadJsonFile(`openstream-scope-${safeSlug}.json`, serialized);
    } catch (error) {
      setActionError(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const handleImportSubmit = useCallback(async () => {
    setImportErrors([]);
    setActionSuccess(null);

    const parsed = parseExtractionSchemaJson(importText);
    if (!parsed.ok) {
      setImportErrors(parsed.errors);
      return;
    }

    try {
      const saved = await saveSchema(parsed.data);
      setImportText('');
      setImportOpen(false);
      setActionSuccess(`Импортирована схема «${saved.name}» (${saved.rules.length} правил).`);
      await reloadSchemas();
    } catch (error) {
      setImportErrors([error instanceof Error ? error.message : String(error)]);
    }
  }, [importText, reloadSchemas]);

  const handleImportFileChange = useCallback(async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }
    try {
      const content = await file.text();
      setImportText(content);
      setImportErrors([]);
    } catch {
      setImportErrors(['Не удалось прочитать выбранный JSON-файл.']);
    }
  }, []);

  return (
    <div className="scope-stack" role="tabpanel" aria-label="Правила и схемы извлечения">
      {/* Конструктор правила */}
      <section className="scope-card" aria-label="Конструктор правила">
        <div className="scope-section-head">
          <h2 className="scope-section-title">Конструктор правила</h2>
          <div className="scope-row" role="group" aria-label="Тип селектора и сброс">
            <button
              type="button"
              className="scope-btn scope-btn--sm scope-btn--ghost"
              onClick={handleNewRule}
            >
              Новое правило
            </button>
            <button
              type="button"
              className={`scope-btn scope-btn--sm ${selectorType === 'css' ? 'scope-btn--active' : ''}`}
              onClick={() => setSelectorType('css')}
              aria-pressed={selectorType === 'css'}
            >
              CSS
            </button>
            <button
              type="button"
              className={`scope-btn scope-btn--sm ${selectorType === 'xpath' ? 'scope-btn--active' : ''}`}
              onClick={() => setSelectorType('xpath')}
              aria-pressed={selectorType === 'xpath'}
            >
              XPath
            </button>
          </div>
        </div>

        <div className="scope-field">
          <label htmlFor="scope-rule-name" className="scope-label">
            Название правила
          </label>
          <input
            id="scope-rule-name"
            type="text"
            className="scope-input"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Например: Заголовки карточек"
          />
        </div>

        <div className="scope-field">
          <label htmlFor="scope-rule-selector" className="scope-label">
            Селектор ({selectorType.toUpperCase()})
          </label>
          <input
            id="scope-rule-selector"
            type="text"
            className="scope-input scope-input--mono"
            value={selector}
            onChange={(e) => setSelector(e.target.value)}
            placeholder={selectorType === 'css' ? 'article h2 > a' : '//article//h2/a'}
          />
        </div>

        <div className="scope-field">
          <label htmlFor="scope-rule-extractor" className="scope-label">
            Тип экстрактора
          </label>
          <select
            id="scope-rule-extractor"
            className="scope-select"
            value={extractor}
            onChange={(e) => setExtractor(e.target.value as ExtractorType)}
          >
            {EXTRACTOR_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        {extractor === 'attribute' || extractor === 'data-attribute' ? (
          <div className="scope-field">
            <label htmlFor="scope-rule-attr" className="scope-label">
              Имя атрибута {extractor === 'attribute' ? '(обязательно)' : '(опционально)'}
            </label>
            <input
              id="scope-rule-attr"
              type="text"
              className="scope-input scope-input--mono"
              value={attributeName}
              onChange={(e) => setAttributeName(e.target.value)}
              placeholder={extractor === 'attribute' ? 'href, title, aria-label' : 'product-id'}
            />
          </div>
        ) : null}

        <div className="scope-grid-2">
          <div className="scope-field">
            <label htmlFor="scope-rule-scope" className="scope-label">
              Контейнер (scopeSelector)
            </label>
            <input
              id="scope-rule-scope"
              type="text"
              className="scope-input scope-input--mono"
              value={scopeSelector}
              onChange={(e) => setScopeSelector(e.target.value)}
              placeholder="main, #catalog"
            />
          </div>

          <div className="scope-field">
            <label htmlFor="scope-rule-exclude" className="scope-label">
              Исключить (excludeSelector)
            </label>
            <input
              id="scope-rule-exclude"
              type="text"
              className="scope-input scope-input--mono"
              value={excludeSelector}
              onChange={(e) => setExcludeSelector(e.target.value)}
              placeholder=".ad, .hidden"
            />
          </div>
        </div>

        <div className="scope-field">
          <label htmlFor="scope-schema-name" className="scope-label">
            Схема для сохранения
          </label>
          <input
            id="scope-schema-name"
            type="text"
            className="scope-input"
            value={schemaName}
            onChange={(e) => setSchemaName(e.target.value)}
            placeholder="Название схемы"
          />
        </div>

        {actionError ? (
          <p role="alert" style={{ margin: 0, fontSize: '12px', color: 'var(--danger-text)' }}>
            {actionError}
          </p>
        ) : null}

        {actionSuccess ? (
          <p role="status" style={{ margin: 0, fontSize: '12px', color: 'var(--success-text)' }}>
            {actionSuccess}
          </p>
        ) : null}

        <div className="scope-grid-2">
          <button
            type="button"
            className="scope-btn scope-btn--primary"
            onClick={() => void handleTestAndHighlight()}
            disabled={isRunning}
          >
            {isRunning ? 'Выполнение…' : 'Проверить и подсветить'}
          </button>
          <button
            type="button"
            className="scope-btn"
            onClick={() => void handleSaveToSchema()}
          >
            Сохранить в схему
          </button>
        </div>
      </section>

      {/* Предпросмотр результатов правила */}
      {preview ? (
        <RulePreviewSection
          title={`Результат: ${name || preview.ruleId}`}
          preview={preview}
          onHoverByPath={onHoverByPath}
        />
      ) : null}

      {/* Предпросмотр результатов запуска всей схемы */}
      {schemaPreview ? (
        <div className="scope-stack" aria-label={`Результаты схемы ${schemaPreview.schema.name}`}>
          {schemaPreview.schema.rules.map((rule) => {
            const res = schemaPreview.results[rule.id];
            if (!res) {
              return null;
            }
            return (
              <RulePreviewSection
                key={rule.id}
                title={rule.name}
                preview={res}
                onHoverByPath={onHoverByPath}
              />
            );
          })}
        </div>
      ) : null}

      {/* Управление схемами и Импорт/Экспорт JSON */}
      <section className="scope-card" aria-label="Сохранённые схемы">
        <div className="scope-section-head">
          <h2 className="scope-section-title">Сохранённые схемы ({schemas.length})</h2>
          <div className="scope-row">
            <button
              type="button"
              className="scope-btn scope-btn--sm"
              onClick={() => setShowAllSchemas((prev) => !prev)}
            >
              {showAllSchemas ? 'Только сайт' : 'Все'}
            </button>
            <button
              type="button"
              className="scope-btn scope-btn--sm scope-btn--active"
              onClick={() => {
                setImportOpen((prev) => !prev);
                setImportErrors([]);
              }}
            >
              Импорт JSON
            </button>
          </div>
        </div>

        {importOpen ? (
          <div className="scope-card scope-card--muted" aria-label="Импорт схемы JSON">
            <div className="scope-field">
              <label htmlFor="scope-import-file" className="scope-label">
                Загрузить файл .json
              </label>
              <input
                id="scope-import-file"
                type="file"
                accept=".json,application/json"
                className="scope-input"
                onChange={(e) => void handleImportFileChange(e)}
              />
            </div>
            <div className="scope-field">
              <label htmlFor="scope-import-json" className="scope-label">
                Или вставьте JSON-схему (schemaVersion: 1)
              </label>
              <textarea
                id="scope-import-json"
                className="scope-textarea scope-textarea--mono"
                value={importText}
                onChange={(e) => setImportText(e.target.value)}
                placeholder='{"schemaVersion": 1, "id": "demo", "name": "Demo", "rules": []}'
              />
            </div>

            {importErrors.length > 0 ? (
              <div className="scope-card scope-card--danger" role="alert">
                <strong style={{ fontSize: '12px', color: 'var(--danger-text)' }}>
                  Ошибки валидации JSON:
                </strong>
                <ul style={{ margin: 0, paddingLeft: '16px', fontSize: '12px' }}>
                  {importErrors.map((err, i) => (
                    <li key={i}>{err}</li>
                  ))}
                </ul>
              </div>
            ) : null}

            <div className="scope-row">
              <button
                type="button"
                className="scope-btn scope-btn--primary"
                onClick={() => void handleImportSubmit()}
              >
                Проверить и импортировать
              </button>
              <button
                type="button"
                className="scope-btn scope-btn--ghost"
                onClick={() => {
                  setImportOpen(false);
                  setImportErrors([]);
                }}
              >
                Отмена
              </button>
            </div>
          </div>
        ) : null}

        {schemas.length === 0 ? (
          <EmptyState
            title="Нет сохранённых схем"
            description="Сохраните текущее правило в схему или импортируйте готовый JSON-файл."
          />
        ) : (
          <div className="scope-stack" role="list" aria-label="Список схем">
            {schemas.map((schema) => (
              <article key={schema.id} role="listitem" className="scope-card scope-card--muted">
                <div className="scope-row scope-row--between scope-row--wrap">
                  <strong style={{ fontSize: '12.5px' }}>{schema.name}</strong>
                  <div className="scope-row">
                    {schema.domainPattern ? (
                      <span className="scope-badge">{schema.domainPattern}</span>
                    ) : null}
                    <span className="scope-badge scope-badge--accent">
                      {schema.rules.length} прав.
                    </span>
                  </div>
                </div>
                <div className="scope-row scope-row--wrap">
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm"
                    onClick={() => handleLoadSchema(schema)}
                  >
                    Загрузить
                  </button>
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm scope-btn--active"
                    onClick={() => void handleRunSavedSchema(schema)}
                    disabled={isRunning}
                  >
                    Запустить
                  </button>
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm"
                    onClick={() => void handleCopySchemaJson(schema)}
                  >
                    {copiedSchemaId === schema.id ? 'Скопировано' : 'Копировать JSON'}
                  </button>
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm"
                    onClick={() => handleExportSchemaJson(schema)}
                  >
                    Экспорт JSON
                  </button>
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm scope-btn--danger"
                    onClick={() => void handleDeleteSavedSchema(schema)}
                    aria-label={`Удалить схему ${schema.name}`}
                  >
                    Удалить
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
