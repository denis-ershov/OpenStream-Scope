import { useCallback, useRef, useState } from 'react';
import type { SelectorCandidate } from '../../shared/types';
import { DiscoverTab, type DiscoverRuleDraftSeed } from './components/DiscoverTab';
import { InspectTab } from './components/InspectTab';
import { RulesTab, type RuleDraftSeed } from './components/RulesTab';
import {
  ErrorState,
  LoadingState,
  NoPermissionsState,
  RestrictedPageState,
} from './components/StatusStates';
import { useScopeBridge } from './hooks/useScopeBridge';

/**
 * Корневой компонент Side Panel OpenStream Scope.
 * Объединяет шапку управления, навигацию по режимам (Inspect / Discover / Rules)
 * и обработку состояний подключения к активной вкладке.
 */
export function App() {
  const bridge = useScopeBridge();
  const [ruleDraftSeed, setRuleDraftSeed] = useState<RuleDraftSeed | null>(null);
  const draftCounterRef = useRef(0);

  const handleTogglePicker = useCallback(() => {
    if (bridge.pickerActive) {
      void bridge.stopPicker();
    } else {
      void bridge.startPicker();
    }
  }, [bridge]);

  const handleCreateRuleFromSelector = useCallback(
    (candidate: SelectorCandidate) => {
      draftCounterRef.current += 1;
      setRuleDraftSeed({
        key: draftCounterRef.current,
        name: candidate.label || 'Правило из инспектора',
        selector: candidate.selector,
        selectorType: candidate.type,
        extractor: 'text',
      });
      bridge.setMode('rules');
    },
    [bridge],
  );

  const handleCreateRuleFromDiscover = useCallback(
    (seed: DiscoverRuleDraftSeed) => {
      draftCounterRef.current += 1;
      setRuleDraftSeed({
        key: draftCounterRef.current,
        name: seed.name,
        selector: seed.selector,
        selectorType: seed.selectorType,
        extractor: seed.extractor,
        scopeSelector: seed.scopeSelector,
      });
      bridge.setMode('rules');
    },
    [bridge],
  );

  const handleConsumeDraftSeed = useCallback(() => {
    setRuleDraftSeed(null);
  }, []);

  const statusDotClass =
    bridge.status === 'ready'
      ? 'scope-status-dot--ready'
      : bridge.status === 'no-permission' || bridge.status === 'restricted'
        ? 'scope-status-dot--warning'
        : bridge.status === 'error'
          ? 'scope-status-dot--error'
          : '';

  const statusLabel =
    bridge.status === 'ready'
      ? bridge.hostname || 'Подключено'
      : bridge.status === 'loading'
        ? 'Подключение…'
        : bridge.status === 'no-permission'
          ? 'Нет прав'
          : bridge.status === 'restricted'
            ? 'Системная'
            : 'Ошибка';

  return (
    <div className="scope-shell">
      <header className="scope-header">
        <div className="scope-header-top">
          <div className="scope-brand">
            <span className="scope-brand-mark" aria-hidden="true">
              OS
            </span>
            <h1 className="scope-brand-title">OpenStream Scope</h1>
          </div>
          <div className="scope-status-pill" title={bridge.tabUrl || statusLabel}>
            <span className={`scope-status-dot ${statusDotClass}`} aria-hidden="true" />
            <span>{statusLabel}</span>
          </div>
        </div>

        {bridge.status === 'ready' ? (
          <>
            <div className="scope-toolbar" role="toolbar" aria-label="Инструменты страницы">
              <button
                type="button"
                className={`scope-btn scope-btn--sm ${
                  bridge.pickerActive ? 'scope-btn--primary' : ''
                }`}
                onClick={handleTogglePicker}
                aria-pressed={bridge.pickerActive}
              >
                {bridge.pickerActive ? 'Остановить выбор' : 'Выбрать элемент'}
              </button>
              <button
                type="button"
                className={`scope-btn scope-btn--sm ${
                  bridge.floatingPanelOpen ? 'scope-btn--active' : ''
                }`}
                onClick={() => void bridge.toggleFloatingPanel()}
                aria-pressed={bridge.floatingPanelOpen}
              >
                Плавающая панель
              </button>
              <button
                type="button"
                className="scope-btn scope-btn--sm scope-btn--ghost"
                onClick={() => void bridge.clearHighlights()}
                aria-label="Очистить подсветку на странице"
              >
                Очистить подсветку
              </button>
            </div>

            <nav className="scope-tabs" role="tablist" aria-label="Режимы работы">
              <button
                type="button"
                role="tab"
                aria-selected={bridge.activeMode === 'inspect'}
                className="scope-tab"
                onClick={() => bridge.setMode('inspect')}
              >
                Inspect
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={bridge.activeMode === 'discover'}
                className="scope-tab"
                onClick={() => bridge.setMode('discover')}
              >
                Discover
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={bridge.activeMode === 'rules'}
                className="scope-tab"
                onClick={() => bridge.setMode('rules')}
              >
                Rules
              </button>
            </nav>
          </>
        ) : null}
      </header>

      <main className="scope-main">
        {bridge.status === 'loading' ? <LoadingState /> : null}

        {bridge.status === 'restricted' ? <RestrictedPageState url={bridge.tabUrl} /> : null}

        {bridge.status === 'no-permission' ? (
          <NoPermissionsState
            originPattern={bridge.originPattern ?? 'https://*/*'}
            hostname={bridge.hostname}
            onRequestPermission={bridge.requestOriginPermission}
            isRequesting={bridge.isRequestingPermission}
            errorMessage={bridge.errorMessage}
          />
        ) : null}

        {bridge.status === 'error' ? (
          <ErrorState
            title="Ошибка подключения к вкладке"
            message={bridge.errorMessage ?? 'Не удалось связаться с активной вкладкой.'}
            onRetry={() => void bridge.reconnect()}
          />
        ) : null}

        {bridge.status === 'ready' ? (
          <>
            <div hidden={bridge.activeMode !== 'inspect'}>
              <InspectTab
                selection={bridge.selection}
                pickerActive={bridge.pickerActive}
                onStartPicker={() => void bridge.startPicker()}
                onSelectByPath={(nodePath) => void bridge.selectByPath(nodePath)}
                onHoverByPath={(nodePath) => void bridge.hoverByPath(nodePath)}
                onHighlightSelector={bridge.highlightSelector}
                onCreateRuleFromSelector={handleCreateRuleFromSelector}
              />
            </div>

            <div hidden={bridge.activeMode !== 'discover'}>
              <DiscoverTab
                selection={bridge.selection}
                pattern={bridge.pattern}
                patternPickerActive={bridge.pickerActive && bridge.pickerMode === 'multi'}
                onStartPatternPicker={() => void bridge.startPatternPicker()}
                onStopPatternPicker={() => void bridge.stopPatternPicker()}
                onRemovePatternSample={(nodePath) => void bridge.removePatternSample(nodePath)}
                onClearPatternSamples={() => void bridge.clearPatternSamples()}
                onApplyPatternCandidate={bridge.applyPatternCandidate}
                onDiscover={bridge.discoverInSelection}
                onHoverByPath={(nodePath) => void bridge.hoverByPath(nodePath)}
                onCreateRule={handleCreateRuleFromDiscover}
              />
            </div>

            <div hidden={bridge.activeMode !== 'rules'}>
              <RulesTab
                tabUrl={bridge.tabUrl}
                hostname={bridge.hostname}
                draftSeed={ruleDraftSeed}
                onConsumeDraftSeed={handleConsumeDraftSeed}
                onRunRule={bridge.runRule}
                onRunSchema={bridge.runSchema}
                onHighlightSelector={bridge.highlightSelector}
                onHoverByPath={(nodePath) => void bridge.hoverByPath(nodePath)}
              />
            </div>
          </>
        ) : null}
      </main>
    </div>
  );
}
