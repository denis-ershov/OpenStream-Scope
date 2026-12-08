import { useCallback, useMemo, useState } from 'react';
import type {
  DomTreeNode,
  InspectPayload,
  ScopeResponse,
  SelectorCandidate,
  SelectorType,
} from '../../../shared/types';
import { EmptyState } from './StatusStates';

export interface InspectTabProps {
  selection: InspectPayload | null;
  pickerActive: boolean;
  onStartPicker: () => void;
  onSelectByPath: (nodePath: number[]) => void;
  onHoverByPath: (nodePath: number[] | null) => void;
  onHighlightSelector: (params: {
    selector: string;
    selectorType: SelectorType;
  }) => Promise<ScopeResponse<{ totalMatched: number }>>;
  onCreateRuleFromSelector: (candidate: SelectorCandidate) => void;
}

const STRATEGY_LABELS: Record<SelectorCandidate['strategy'], string> = {
  unique: 'Уникальный',
  relative: 'Относительный',
  general: 'Общий',
};

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Фоллбэк ниже
  }
  return false;
}

interface TreeBranchProps {
  node: DomTreeNode;
  depth: number;
  onSelect: (path: number[]) => void;
  onHover: (path: number[] | null) => void;
}

function TreeBranch({ node, depth, onSelect, onHover }: TreeBranchProps) {
  const indentPx = Math.min(depth * 12, 48);
  return (
    <>
      <button
        type="button"
        className={`scope-tree-node ${node.isSelected ? 'scope-tree-node--selected' : ''}`}
        style={{ paddingLeft: `${8 + indentPx}px` }}
        onClick={() => onSelect(node.nodePath)}
        onMouseEnter={() => onHover(node.nodePath)}
        onMouseLeave={() => onHover(null)}
        aria-current={node.isSelected ? 'true' : undefined}
      >
        <span className="scope-tree-label">&lt;{node.summary.selectorHint}&gt;</span>
        {node.summary.childCount > 0 ? (
          <span className="scope-badge">{node.summary.childCount}</span>
        ) : null}
      </button>
      {node.children.map((child, idx) => (
        <TreeBranch
          key={`${child.nodePath.join('-')}-${idx}`}
          node={child}
          depth={depth + 1}
          onSelect={onSelect}
          onHover={onHover}
        />
      ))}
    </>
  );
}

/**
 * Вкладка Inspect: хлебные крошки предков, интерактивное DOM-дерево,
 * карточка выбранного узла и сгенерированные CSS/XPath селекторы.
 */
export function InspectTab({
  selection,
  pickerActive,
  onStartPicker,
  onSelectByPath,
  onHoverByPath,
  onHighlightSelector,
  onCreateRuleFromSelector,
}: InspectTabProps) {
  const [selectorTab, setSelectorTab] = useState<SelectorType>('css');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [highlightFeedback, setHighlightFeedback] = useState<string | null>(null);

  const handleCopy = useCallback(async (key: string, value: string) => {
    const ok = await copyTextToClipboard(value);
    setCopiedKey(ok ? key : null);
    if (ok) {
      window.setTimeout(() => {
        setCopiedKey((current) => (current === key ? null : current));
      }, 1500);
    }
  }, []);

  const handleHighlight = useCallback(
    async (candidate: SelectorCandidate) => {
      const res = await onHighlightSelector({
        selector: candidate.selector,
        selectorType: candidate.type,
      });
      if (res.ok) {
        setHighlightFeedback(`Подсвечено элементов: ${res.data.totalMatched}`);
      } else {
        setHighlightFeedback(res.error);
      }
    },
    [onHighlightSelector],
  );

  const prioritizedAttributes = useMemo(() => {
    if (!selection) {
      return [];
    }
    const entries = Object.entries(selection.summary.attributes);
    const priorityOrder = (name: string): number => {
      if (name === 'href') return 0;
      if (name === 'src') return 1;
      if (name === 'id') return 2;
      if (name.startsWith('data-')) return 3;
      if (name === 'class') return 4;
      return 5;
    };
    return entries.sort(([a], [b]) => priorityOrder(a) - priorityOrder(b) || a.localeCompare(b));
  }, [selection]);

  if (!selection) {
    return (
      <EmptyState
        title={pickerActive ? 'Режим выбора активен' : 'Элемент ещё не выбран'}
        description={
          pickerActive
            ? 'Наведите курсор на нужный элемент на странице и кликните, чтобы изучить его структуру и селекторы. Нажмите Esc для отмены.'
            : 'Нажмите кнопку ниже и выберите любой элемент на странице, чтобы увидеть DOM-дерево, атрибуты и готовые CSS/XPath селекторы.'
        }
        actionLabel={pickerActive ? 'Ожидание клика на странице…' : 'Выбрать элемент на странице'}
        onAction={onStartPicker}
        actionDisabled={pickerActive}
      />
    );
  }

  const activeCandidates =
    selectorTab === 'css' ? selection.cssSelectors : selection.xpathSelectors;

  return (
    <div className="scope-stack" role="tabpanel" aria-label="Инспектор элемента">
      {/* Хлебные крошки предков */}
      <section className="scope-card" aria-label="Путь предков">
        <div className="scope-section-head">
          <h2 className="scope-section-title">Предки элемента</h2>
          <span className="scope-badge">{selection.ancestors.length + 1}</span>
        </div>
        <nav className="scope-breadcrumbs" aria-label="Хлебные крошки DOM">
          {selection.ancestors.map((ancestor, idx) => {
            const stepsUp = selection.ancestors.length - idx;
            const ancestorPath =
              selection.nodePath.length >= stepsUp
                ? selection.nodePath.slice(0, selection.nodePath.length - stepsUp)
                : [];
            return (
              <span key={`${ancestor.selectorHint}-${idx}`} className="scope-row">
                <button
                  type="button"
                  className="scope-crumb"
                  onClick={() => onSelectByPath(ancestorPath)}
                  onMouseEnter={() => onHoverByPath(ancestorPath)}
                  onMouseLeave={() => onHoverByPath(null)}
                  title={`Выбрать ${ancestor.selectorHint}`}
                >
                  {ancestor.selectorHint}
                </button>
                <span className="scope-crumb-sep" aria-hidden="true">
                  /
                </span>
              </span>
            );
          })}
          <span className="scope-crumb scope-crumb--current" aria-current="location">
            {selection.summary.selectorHint}
          </span>
        </nav>
      </section>

      {/* Карточка выбранного узла */}
      <section className="scope-card" aria-label="Свойства выбранного элемента">
        <div className="scope-section-head">
          <h2 className="scope-section-title">Выбранный узел</h2>
          <span className="scope-badge scope-badge--accent">&lt;{selection.summary.tag}&gt;</span>
        </div>

        <div className="scope-row scope-row--wrap">
          {selection.summary.id ? (
            <span className="scope-badge scope-badge--success">#{selection.summary.id}</span>
          ) : null}
          {selection.summary.classes.map((cls) => (
            <span key={cls} className="scope-badge">
              .{cls}
            </span>
          ))}
        </div>

        {selection.summary.textPreview ? (
          <div className="scope-field">
            <span className="scope-label">Текст</span>
            <code className="scope-code">{selection.summary.textPreview}</code>
          </div>
        ) : null}

        {prioritizedAttributes.length > 0 ? (
          <div className="scope-field">
            <span className="scope-label">Атрибуты ({prioritizedAttributes.length})</span>
            <dl className="scope-dl">
              {prioritizedAttributes.map(([attrName, attrVal]) => (
                <div key={attrName} className="scope-dl-row">
                  <dt className="scope-dl-term">{attrName}</dt>
                  <dd className="scope-dl-desc">{attrVal || '(пусто)'}</dd>
                </div>
              ))}
            </dl>
          </div>
        ) : (
          <p className="scope-muted" style={{ margin: 0 }}>
            У элемента нет HTML-атрибутов.
          </p>
        )}
      </section>

      {/* Готовые CSS и XPath селекторы */}
      <section className="scope-card" aria-label="Сгенерированные селекторы">
        <div className="scope-section-head">
          <h2 className="scope-section-title">Селекторы</h2>
          <div className="scope-row" role="tablist" aria-label="Тип селектора">
            <button
              type="button"
              role="tab"
              aria-selected={selectorTab === 'css'}
              className={`scope-btn scope-btn--sm ${selectorTab === 'css' ? 'scope-btn--active' : ''}`}
              onClick={() => setSelectorTab('css')}
            >
              CSS ({selection.cssSelectors.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={selectorTab === 'xpath'}
              className={`scope-btn scope-btn--sm ${selectorTab === 'xpath' ? 'scope-btn--active' : ''}`}
              onClick={() => setSelectorTab('xpath')}
            >
              XPath ({selection.xpathSelectors.length})
            </button>
          </div>
        </div>

        {highlightFeedback ? (
          <p className="scope-secondary" role="status" style={{ margin: 0 }}>
            {highlightFeedback}
          </p>
        ) : null}

        {activeCandidates.length === 0 ? (
          <p className="scope-muted" style={{ margin: 0 }}>
            Подходящие селекторы не сгенерированы.
          </p>
        ) : (
          <div className="scope-stack">
            {activeCandidates.map((candidate, index) => {
              const key = `${candidate.type}-${index}`;
              const isCopied = copiedKey === key;
              return (
                <article key={key} className="scope-card scope-card--muted">
                  <div className="scope-row scope-row--between scope-row--wrap">
                    <span className="scope-label">{candidate.label}</span>
                    <div className="scope-row">
                      <span className="scope-badge">{STRATEGY_LABELS[candidate.strategy]}</span>
                      <span
                        className={`scope-badge ${
                          candidate.matchCount === 1
                            ? 'scope-badge--success'
                            : 'scope-badge--accent'
                        }`}
                      >
                        {candidate.matchCount} совп.
                      </span>
                    </div>
                  </div>
                  <code className="scope-code">{candidate.selector}</code>
                  <div className="scope-row scope-row--wrap">
                    <button
                      type="button"
                      className="scope-btn scope-btn--sm"
                      onClick={() => void handleCopy(key, candidate.selector)}
                    >
                      {isCopied ? 'Скопировано' : 'Копировать'}
                    </button>
                    <button
                      type="button"
                      className="scope-btn scope-btn--sm"
                      onClick={() => void handleHighlight(candidate)}
                    >
                      Подсветить
                    </button>
                    <button
                      type="button"
                      className="scope-btn scope-btn--sm scope-btn--active"
                      onClick={() => onCreateRuleFromSelector(candidate)}
                    >
                      В правило
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Интерактивное DOM-дерево */}
      <section className="scope-card" aria-label="Фрагмент DOM-дерева">
        <div className="scope-section-head">
          <h2 className="scope-section-title">DOM-дерево рядом</h2>
          <span className="scope-muted">Клик выбирает узел</span>
        </div>
        <div className="scope-tree" role="tree" aria-label="Окружение выбранного узла">
          <TreeBranch
            node={selection.tree}
            depth={0}
            onSelect={onSelectByPath}
            onHover={onHoverByPath}
          />
        </div>
      </section>
    </div>
  );
}
