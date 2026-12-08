import { useCallback, useState } from 'react';
import type {
  DiscoverPayload,
  ExtractionResultItem,
  ExtractorType,
  InspectPayload,
  PatternMatchPayload,
  ScopeResponse,
} from '../../../shared/types';
import { EmptyState, ErrorState, LoadingState } from './StatusStates';

export type DiscoverCategory = 'links' | 'images' | 'texts';
export type DiscoverSubMode = 'pattern' | 'container';

export interface DiscoverRuleDraftSeed {
  name: string;
  selector: string;
  selectorType: 'css';
  extractor: ExtractorType;
  scopeSelector?: string;
}

export interface DiscoverTabProps {
  selection: InspectPayload | null;
  pattern: PatternMatchPayload | null;
  patternPickerActive: boolean;
  onStartPatternPicker: () => void;
  onStopPatternPicker: () => void;
  onRemovePatternSample: (nodePath: number[]) => void;
  onClearPatternSamples: () => void;
  onApplyPatternCandidate: (selector: string) => Promise<ScopeResponse<PatternMatchPayload>>;
  onDiscover: (nodePath?: number[]) => Promise<ScopeResponse<DiscoverPayload>>;
  onHoverByPath: (nodePath: number[] | null) => void;
  onCreateRule: (seed: DiscoverRuleDraftSeed) => void;
}

const CATEGORY_RULE_PRESETS: Record<
  DiscoverCategory,
  { name: string; selector: string; extractor: ExtractorType }
> = {
  links: { name: 'Ссылки блока', selector: 'a[href]', extractor: 'link' },
  images: { name: 'Изображения блока', selector: 'img[src]', extractor: 'image' },
  texts: { name: 'Текстовые блоки', selector: 'h1, h2, h3, p, li', extractor: 'text' },
};

function formatItemValue(item: ExtractionResultItem): string {
  if (typeof item.value === 'string') {
    return item.value;
  }
  return JSON.stringify(item.value);
}

/**
 * Вкладка Discover:
 * 1) Поиск по примерам (мультивыбор нескольких элементов -> обобщённый паттерн -> все совпадения на странице);
 * 2) Быстрое сканирование ссылок, изображений и текстов внутри выбранного блока.
 */
export function DiscoverTab({
  selection,
  pattern,
  patternPickerActive,
  onStartPatternPicker,
  onStopPatternPicker,
  onRemovePatternSample,
  onClearPatternSamples,
  onApplyPatternCandidate,
  onDiscover,
  onHoverByPath,
  onCreateRule,
}: DiscoverTabProps) {
  const [subMode, setSubMode] = useState<DiscoverSubMode>('pattern');
  const [category, setCategory] = useState<DiscoverCategory>('links');
  const [result, setResult] = useState<DiscoverPayload | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [patternError, setPatternError] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const copyText = useCallback(async (key: string, text: string) => {
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedKey(key);
        window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1500);
      }
    } catch {
      // Игнорируем отказ буфера обмена
    }
  }, []);

  const handleScan = useCallback(async () => {
    setIsScanning(true);
    setError(null);
    const response = await onDiscover(selection?.nodePath);
    setIsScanning(false);

    if (!response.ok) {
      setError(response.error);
      return;
    }
    setResult(response.data);
  }, [onDiscover, selection]);

  const activeItems: ExtractionResultItem[] = result ? result[category] : [];

  const handleCreateRuleFromBlock = useCallback(() => {
    const preset = CATEGORY_RULE_PRESETS[category];
    const scopeSelector = selection?.cssSelectors[0]?.selector;
    onCreateRule({
      name: preset.name,
      selector: preset.selector,
      selectorType: 'css',
      extractor: preset.extractor,
      scopeSelector,
    });
  }, [category, onCreateRule, selection]);

  const handleCreateRuleFromPattern = useCallback(() => {
    if (!pattern) {
      return;
    }
    onCreateRule({
      name: `Паттерн (${pattern.totalMatched})`,
      selector: pattern.cssSelector,
      selectorType: 'css',
      extractor: pattern.suggestedExtractor,
    });
  }, [onCreateRule, pattern]);

  const handleSelectCandidate = useCallback(
    async (selector: string) => {
      setPatternError(null);
      const res = await onApplyPatternCandidate(selector);
      if (!res.ok) {
        setPatternError(res.error);
      }
    },
    [onApplyPatternCandidate],
  );

  return (
    <div className="scope-stack" role="tabpanel" aria-label="Обнаружение элементов">
      <div className="scope-tabs" role="tablist" aria-label="Режим обнаружения">
        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'pattern'}
          className="scope-tab"
          onClick={() => setSubMode('pattern')}
        >
          По примерам {pattern ? `(${pattern.totalMatched})` : ''}
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={subMode === 'container'}
          className="scope-tab"
          onClick={() => setSubMode('container')}
        >
          Внутри блока
        </button>
      </div>

      {subMode === 'pattern' ? (
        <div className="scope-stack">
          <section className="scope-card">
            <div className="scope-section-head">
              <h2 className="scope-section-title">Выбор примеров на странице</h2>
              <span className="scope-badge">
                Примеров: {pattern?.sampleCount ?? 0}
              </span>
            </div>
            <p className="scope-secondary">
              Кликните на 2–3 похожих элемента на странице (например, заголовки или ссылки карточек) —
              расширение автоматически найдёт все аналогичные элементы.
            </p>
            <div className="scope-row scope-row--wrap">
              <button
                type="button"
                className={`scope-btn scope-btn--full ${
                  patternPickerActive ? 'scope-btn--active' : 'scope-btn--primary'
                }`}
                onClick={patternPickerActive ? onStopPatternPicker : onStartPatternPicker}
                aria-pressed={patternPickerActive}
              >
                {patternPickerActive
                  ? `Завершить выбор (выбрано: ${pattern?.sampleCount ?? 0})`
                  : pattern && pattern.sampleCount > 0
                    ? 'Добавить ещё примеры'
                    : 'Выбрать несколько элементов'}
              </button>
              {pattern && pattern.sampleCount > 0 ? (
                <button
                  type="button"
                  className="scope-btn scope-btn--sm scope-btn--ghost"
                  onClick={onClearPatternSamples}
                >
                  Сбросить примеры
                </button>
              ) : null}
            </div>

            {pattern && pattern.samples.length > 0 ? (
              <div className="scope-row scope-row--wrap" role="list" aria-label="Выбранные примеры">
                {pattern.samples.map((sample, index) => (
                  <span
                    key={`${sample.nodePath.join('.')}-${index}`}
                    role="listitem"
                    className="scope-badge"
                    onMouseEnter={() => onHoverByPath(sample.nodePath)}
                    onMouseLeave={() => onHoverByPath(null)}
                  >
                    <span>{sample.summary.selectorHint}</span>
                    <button
                      type="button"
                      className="scope-btn scope-btn--ghost"
                      style={{
                        minHeight: '20px',
                        padding: '0 4px',
                        marginLeft: '4px',
                        fontSize: '12px',
                      }}
                      aria-label={`Удалить пример ${sample.summary.selectorHint}`}
                      onClick={() => onRemovePatternSample(sample.nodePath)}
                    >
                      ×
                    </button>
                  </span>
                ))}
              </div>
            ) : null}
          </section>

          {patternError ? (
            <ErrorState title="Ошибка паттерна" message={patternError} />
          ) : null}

          {!pattern ? (
            <EmptyState
              title="Выберите элементы-примеры"
              description="Нажмите «Выбрать несколько элементов» и отметьте на странице 2 или более похожих элемента. Повторный клик по элементу снимает его выбор."
              actionLabel={patternPickerActive ? undefined : 'Выбрать несколько элементов'}
              onAction={patternPickerActive ? undefined : onStartPatternPicker}
            />
          ) : (
            <>
              <section className="scope-card">
                <div className="scope-section-head">
                  <h2 className="scope-section-title">Найденный паттерн</h2>
                  <span className="scope-badge scope-badge--accent">
                    Найдено: {pattern.totalMatched}
                  </span>
                </div>

                <code className="scope-code">{pattern.cssSelector}</code>

                {pattern.candidates.length > 1 ? (
                  <div className="scope-stack">
                    <span className="scope-secondary">Варианты паттерна:</span>
                    <div className="scope-row scope-row--wrap">
                      {pattern.candidates.map((cand) => (
                        <button
                          key={cand.selector}
                          type="button"
                          className={`scope-btn scope-btn--sm ${
                            cand.selector === pattern.cssSelector ? 'scope-btn--active' : ''
                          }`}
                          onClick={() => void handleSelectCandidate(cand.selector)}
                        >
                          {cand.label} ({cand.matchCount})
                        </button>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="scope-row scope-row--wrap">
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm"
                    onClick={() => void copyText('pattern-css', pattern.cssSelector)}
                  >
                    {copiedKey === 'pattern-css' ? 'CSS скопирован' : 'Копировать CSS'}
                  </button>
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm"
                    onClick={() =>
                      void copyText('pattern-json', JSON.stringify(pattern.items, null, 2))
                    }
                    disabled={pattern.items.length === 0}
                  >
                    {copiedKey === 'pattern-json' ? 'JSON скопирован' : 'Копировать JSON'}
                  </button>
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm scope-btn--primary"
                    onClick={handleCreateRuleFromPattern}
                  >
                    Создать правило
                  </button>
                </div>

                {pattern.truncated ? (
                  <p className="scope-secondary">
                    Показаны первые {pattern.items.length} из {pattern.totalMatched} совпадений.
                  </p>
                ) : null}
              </section>

              <div className="scope-stack" role="list" aria-label="Совпадения по паттерну">
                {pattern.items.map((item, idx) => (
                  <article
                    key={`${item.tag}-${idx}`}
                    role="listitem"
                    className="scope-card"
                    onMouseEnter={() => onHoverByPath(item.nodePath ?? null)}
                    onMouseLeave={() => onHoverByPath(null)}
                  >
                    <div className="scope-row scope-row--between">
                      <span className="scope-badge">&lt;{item.tag}&gt;</span>
                      {item.label ? (
                        <span
                          className="scope-secondary"
                          style={{
                            overflow: 'hidden',
                            textOverflow: 'ellipsis',
                            whiteSpace: 'nowrap',
                          }}
                        >
                          {item.label}
                        </span>
                      ) : null}
                    </div>
                    <code className="scope-code">{formatItemValue(item)}</code>
                  </article>
                ))}
              </div>
            </>
          )}
        </div>
      ) : (
        <div className="scope-stack">
          <section className="scope-card">
            <div className="scope-section-head">
              <h2 className="scope-section-title">Область сканирования</h2>
              <span className="scope-badge">
                {selection ? selection.summary.selectorHint : 'Вся страница'}
              </span>
            </div>
            <button
              type="button"
              className="scope-btn scope-btn--primary scope-btn--full"
              onClick={() => void handleScan()}
              disabled={isScanning}
            >
              {isScanning
                ? 'Сканирование…'
                : selection
                  ? 'Сканировать выбранный блок'
                  : 'Сканировать всю страницу'}
            </button>
          </section>

          {isScanning ? (
            <LoadingState message="Извлечение ссылок, изображений и текстов…" />
          ) : null}

          {error ? (
            <ErrorState
              title="Ошибка сканирования"
              message={error}
              onRetry={() => void handleScan()}
            />
          ) : null}

          {!isScanning && !error && !result ? (
            <EmptyState
              title="Данные ещё не собраны"
              description="Запустите сканирование, чтобы найти все ссылки, изображения и текстовые фрагменты внутри выбранного блока или всей страницы."
              actionLabel={selection ? 'Сканировать выбранный блок' : 'Сканировать всю страницу'}
              onAction={() => void handleScan()}
            />
          ) : null}

          {!isScanning && result ? (
            <>
              <section className="scope-card">
                <div className="scope-tabs" role="tablist" aria-label="Фильтр найденных данных">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === 'links'}
                    className="scope-tab"
                    onClick={() => setCategory('links')}
                  >
                    Ссылки ({result.totalLinks})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === 'images'}
                    className="scope-tab"
                    onClick={() => setCategory('images')}
                  >
                    Изображения ({result.totalImages})
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={category === 'texts'}
                    className="scope-tab"
                    onClick={() => setCategory('texts')}
                  >
                    Текст ({result.totalTexts})
                  </button>
                </div>

                <div className="scope-row scope-row--wrap">
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm"
                    onClick={() =>
                      void copyText('block-json', JSON.stringify(activeItems, null, 2))
                    }
                    disabled={activeItems.length === 0}
                  >
                    {copiedKey === 'block-json' ? 'JSON скопирован' : 'Копировать все (JSON)'}
                  </button>
                  <button
                    type="button"
                    className="scope-btn scope-btn--sm scope-btn--active"
                    onClick={handleCreateRuleFromBlock}
                  >
                    Создать правило
                  </button>
                </div>
              </section>

              {activeItems.length === 0 ? (
                <EmptyState
                  title="В этой категории ничего не найдено"
                  description="Попробуйте переключить фильтр или выбрать другой контейнер на странице."
                />
              ) : (
                <div className="scope-stack" role="list" aria-label="Найденные элементы">
                  {activeItems.map((item, idx) => (
                    <article
                      key={`${item.tag}-${idx}`}
                      role="listitem"
                      className="scope-card"
                      onMouseEnter={() => onHoverByPath(item.nodePath ?? null)}
                      onMouseLeave={() => onHoverByPath(null)}
                    >
                      <div className="scope-row scope-row--between">
                        <span className="scope-badge">&lt;{item.tag}&gt;</span>
                        {item.label ? (
                          <span
                            className="scope-secondary"
                            style={{
                              overflow: 'hidden',
                              textOverflow: 'ellipsis',
                              whiteSpace: 'nowrap',
                            }}
                          >
                            {item.label}
                          </span>
                        ) : null}
                      </div>
                      <code className="scope-code">{formatItemValue(item)}</code>
                    </article>
                  ))}
                </div>
              )}
            </>
          ) : null}
        </div>
      )}
    </div>
  );
}
