import { useCallback, useState } from 'react';
import type {
  DiscoverPayload,
  ExtractionResultItem,
  ExtractorType,
  InspectPayload,
  ScopeResponse,
} from '../../../shared/types';
import { EmptyState, ErrorState, LoadingState } from './StatusStates';

export type DiscoverCategory = 'links' | 'images' | 'texts';

export interface DiscoverRuleDraftSeed {
  name: string;
  selector: string;
  selectorType: 'css';
  extractor: ExtractorType;
  scopeSelector?: string;
}

export interface DiscoverTabProps {
  selection: InspectPayload | null;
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
 * Вкладка Discover: быстрый поиск ссылок, изображений и текстов
 * в выбранном DOM-блоке или на всей странице.
 */
export function DiscoverTab({
  selection,
  onDiscover,
  onHoverByPath,
  onCreateRule,
}: DiscoverTabProps) {
  const [category, setCategory] = useState<DiscoverCategory>('links');
  const [result, setResult] = useState<DiscoverPayload | null>(null);
  const [isScanning, setIsScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copiedJson, setCopiedJson] = useState(false);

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

  const handleCopyJson = useCallback(async () => {
    if (!result) {
      return;
    }
    const payload = JSON.stringify(activeItems, null, 2);
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(payload);
        setCopiedJson(true);
        window.setTimeout(() => setCopiedJson(false), 1500);
      }
    } catch {
      // Игнорируем отказ буфера обмена
    }
  }, [activeItems, result]);

  const handleCreateRule = useCallback(() => {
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

  return (
    <div className="scope-stack" role="tabpanel" aria-label="Поиск данных в блоке">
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

      {isScanning ? <LoadingState message="Извлечение ссылок, изображений и текстов…" /> : null}

      {error ? (
        <ErrorState title="Ошибка сканирования" message={error} onRetry={() => void handleScan()} />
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
                onClick={() => void handleCopyJson()}
                disabled={activeItems.length === 0}
              >
                {copiedJson ? 'JSON скопирован' : 'Копировать все (JSON)'}
              </button>
              <button
                type="button"
                className="scope-btn scope-btn--sm scope-btn--active"
                onClick={handleCreateRule}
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
  );
}
