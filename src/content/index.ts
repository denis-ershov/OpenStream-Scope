import {
  discoverPatternFromSamples,
  evaluatePatternSelector,
} from '../core/discovery/pattern-matcher';
import {
  getDomAncestors,
  getDomTreeAround,
  getElementNodePath,
  inspectElement,
  resolveElementByPath,
} from '../core/dom/inspector';
import { discoverInContainer } from '../core/extractors/basic-extractors';
import { runExtractionRule, runExtractionSchema } from '../core/extractors/runner';
import { generateCssSelectors } from '../core/selectors/css-generator';
import { evaluateSelector } from '../core/selectors/evaluator';
import { generateXPathSelectors } from '../core/selectors/xpath-generator';
import { extBrowser } from '../shared/browser';
import type {
  DiscoverPayload,
  InspectPayload,
  PatternMatchPayload,
  RulePreviewResult,
  ScopeMessage,
  ScopeResponse,
  SelectorType,
} from '../shared/types';
import { FloatingPanel } from './floating-panel';
import { ScopeOverlay } from './overlay';
import { ElementPicker } from './picker';

declare global {
  interface Window {
    __OPENSTREAM_SCOPE_CONTENT_INIT__?: boolean;
  }
}

/**
 * Формирует полный снимок инспектируемого DOM-элемента для передачи в Side Panel / Floating Panel.
 */
export function buildInspectPayload(el: Element): InspectPayload {
  return {
    summary: inspectElement(el),
    ancestors: getDomAncestors(el),
    tree: getDomTreeAround(el),
    nodePath: getElementNodePath(el),
    cssSelectors: generateCssSelectors(el),
    xpathSelectors: generateXPathSelectors(el),
  };
}

async function sendRuntimeNotification(message: ScopeMessage): Promise<void> {
  try {
    const runtimeApi = extBrowser.runtime as unknown as {
      sendMessage?: (msg: ScopeMessage) => unknown;
    };
    if (typeof runtimeApi?.sendMessage !== 'function') {
      return;
    }
    await runtimeApi.sendMessage(message);
  } catch {
    // Side Panel может быть закрыт или контекст расширения перезагружен — игнорируем
  }
}

function collectElementsForHighlight(
  doc: Document,
  selector: string,
  selectorType: SelectorType,
  scopeSelector?: string,
  excludeSelector?: string,
): { ok: true; elements: Element[] } | { ok: false; error: string } {
  const trimmedScope = typeof scopeSelector === 'string' ? scopeSelector.trim() : '';

  if (trimmedScope.length === 0) {
    const evaluated = evaluateSelector(selector, selectorType, {
      scope: doc,
      excludeSelector,
    });
    if (!evaluated.ok) {
      return evaluated;
    }
    return { ok: true, elements: evaluated.elements };
  }

  const scopeResult = evaluateSelector(trimmedScope, 'css', { scope: doc });
  if (!scopeResult.ok) {
    return { ok: false, error: `Некорректный scopeSelector: ${scopeResult.error}` };
  }

  if (scopeResult.elements.length === 0) {
    return { ok: true, elements: [] };
  }

  const uniqueElements: Element[] = [];
  const seen = new Set<Element>();

  for (const scopeEl of scopeResult.elements) {
    const evaluated = evaluateSelector(selector, selectorType, {
      scope: scopeEl,
      excludeSelector,
    });
    if (!evaluated.ok) {
      return evaluated;
    }

    for (const el of evaluated.elements) {
      if (selectorType === 'xpath' && !scopeEl.contains(el)) {
        continue;
      }
      if (!seen.has(el)) {
        seen.add(el);
        uniqueElements.push(el);
      }
    }
  }

  return { ok: true, elements: uniqueElements };
}

function isScopeMessage(value: unknown): value is ScopeMessage {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'type' in value &&
      typeof (value as { type: unknown }).type === 'string',
  );
}

/**
 * Инициализирует Content Script на странице с защитой от повторной инъекции.
 * Подписывается на сообщения `ScopeMessage` через `extBrowser.runtime.onMessage`.
 */
export function initContentScript(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return;
  }

  if (window.__OPENSTREAM_SCOPE_CONTENT_INIT__) {
    return;
  }
  window.__OPENSTREAM_SCOPE_CONTENT_INIT__ = true;

  const overlay = new ScopeOverlay(document, window);
  let selectedElement: Element | null = null;
  let picker: ElementPicker | null = null;
  let patternSamples: Element[] = [];
  let lastPatternPayload: PatternMatchPayload | null = null;

  const recomputePattern = (): PatternMatchPayload | null => {
    patternSamples = patternSamples.filter((el) => el.isConnected);
    if (patternSamples.length === 0) {
      lastPatternPayload = null;
      overlay.setMatchedTargets([]);
      overlay.setSelectedTarget(null);
      void sendRuntimeNotification({ type: 'PATTERN_UPDATED', payload: null });
      return null;
    }

    const result = discoverPatternFromSamples(patternSamples, document, {
      baseUrl: window.location.href,
    });
    if (!result.ok) {
      lastPatternPayload = null;
      overlay.setMatchedTargets(patternSamples);
      void sendRuntimeNotification({ type: 'PATTERN_UPDATED', payload: null });
      return null;
    }

    lastPatternPayload = result.payload;
    overlay.mount();
    overlay.setMatchedTargets(result.matchedElements);
    overlay.setSelectedTarget(patternSamples[patternSamples.length - 1] ?? null);
    void sendRuntimeNotification({ type: 'PATTERN_UPDATED', payload: result.payload });
    return result.payload;
  };

  const startPickerFlow = (): void => {
    overlay.mount();
    picker?.start('single');
    floatingPanel.setPickerActive(true);
    void sendRuntimeNotification({ type: 'PICKER_STATE_CHANGED', active: true, mode: 'single' });
  };

  const startPatternPickerFlow = (): void => {
    overlay.mount();
    picker?.start('multi');
    floatingPanel.setPickerActive(true);
    void sendRuntimeNotification({ type: 'PICKER_STATE_CHANGED', active: true, mode: 'multi' });
  };

  const stopPickerFlow = (): void => {
    const mode = picker?.getMode() ?? 'single';
    picker?.stop();
    floatingPanel.setPickerActive(false);
    void sendRuntimeNotification({ type: 'PICKER_STATE_CHANGED', active: false, mode });
  };

  const floatingPanel = new FloatingPanel(
    {
      onTogglePicker: () => {
        if (picker?.isActive()) {
          stopPickerFlow();
        } else {
          startPickerFlow();
        }
      },
      onClearHighlights: () => {
        overlay.clear();
      },
      onOpenSidePanel: () => {
        void sendRuntimeNotification({ type: 'OPEN_SIDEPANEL' });
      },
      onClose: () => {
        void sendRuntimeNotification({ type: 'FLOATING_PANEL_STATE_CHANGED', open: false });
      },
    },
    document,
    window,
  );

  picker = new ElementPicker(
    overlay,
    {
      onSelect: (el) => {
        selectedElement = el;
        const payload = buildInspectPayload(el);
        floatingPanel.setPickerActive(false);
        floatingPanel.updateSelection(payload);
        void sendRuntimeNotification({ type: 'ELEMENT_SELECTED', payload });
        void sendRuntimeNotification({ type: 'PICKER_STATE_CHANGED', active: false, mode: 'single' });
      },
      onMultiSelect: (el) => {
        const existingIndex = patternSamples.indexOf(el);
        if (existingIndex >= 0) {
          patternSamples.splice(existingIndex, 1);
        } else {
          patternSamples.push(el);
        }
        recomputePattern();
      },
      onCancel: () => {
        const mode = picker?.getMode() ?? 'single';
        floatingPanel.setPickerActive(false);
        void sendRuntimeNotification({ type: 'PICKER_STATE_CHANGED', active: false, mode });
      },
    },
    document,
  );

  const onMessageApi = extBrowser.runtime?.onMessage as unknown as
    | {
        addListener?: (
          listener: (
            message: unknown,
            sender: unknown,
            sendResponse: (response: ScopeResponse) => void,
          ) => boolean | void,
        ) => void;
      }
    | undefined;

  if (typeof onMessageApi?.addListener !== 'function') {
    return;
  }

  onMessageApi.addListener((rawMessage, _sender, sendResponse) => {
    if (!isScopeMessage(rawMessage)) {
      return false;
    }

    try {
      switch (rawMessage.type) {
        case 'PING': {
          sendResponse({
            ok: true,
            data: {
              ready: true,
              pickerActive: picker?.isActive() ?? false,
              pickerMode: picker?.getMode() ?? 'single',
              floatingPanelOpen: floatingPanel.isOpen(),
              pattern: lastPatternPayload,
            },
          });
          return true;
        }

        case 'START_PICKER': {
          startPickerFlow();
          sendResponse({ ok: true, data: { active: true, mode: 'single' } });
          return true;
        }

        case 'STOP_PICKER': {
          stopPickerFlow();
          sendResponse({ ok: true, data: { active: false } });
          return true;
        }

        case 'START_PATTERN_PICKER': {
          startPatternPickerFlow();
          sendResponse({ ok: true, data: { active: true, mode: 'multi', pattern: lastPatternPayload } });
          return true;
        }

        case 'STOP_PATTERN_PICKER': {
          stopPickerFlow();
          sendResponse({ ok: true, data: { active: false, pattern: lastPatternPayload } });
          return true;
        }

        case 'REMOVE_PATTERN_SAMPLE': {
          const targetEl = resolveElementByPath(document, rawMessage.nodePath);
          if (targetEl) {
            patternSamples = patternSamples.filter((el) => el !== targetEl);
          } else {
            const pathKey = rawMessage.nodePath.join(',');
            patternSamples = patternSamples.filter(
              (el) => getElementNodePath(el).join(',') !== pathKey,
            );
          }
          const updated = recomputePattern();
          sendResponse({ ok: true, data: updated });
          return true;
        }

        case 'CLEAR_PATTERN_SAMPLES': {
          patternSamples = [];
          const updated = recomputePattern();
          sendResponse({ ok: true, data: updated });
          return true;
        }

        case 'APPLY_PATTERN_CANDIDATE': {
          const applied = evaluatePatternSelector(rawMessage.selector, patternSamples, document, {
            baseUrl: window.location.href,
          });
          if (!applied.ok) {
            sendResponse({ ok: false, error: applied.error });
            return true;
          }
          lastPatternPayload = applied.payload;
          overlay.mount();
          overlay.setMatchedTargets(applied.matchedElements);
          void sendRuntimeNotification({ type: 'PATTERN_UPDATED', payload: applied.payload });
          sendResponse({ ok: true, data: applied.payload });
          return true;
        }

        case 'TOGGLE_FLOATING_PANEL': {
          if (rawMessage.open === true) {
            floatingPanel.open();
          } else if (rawMessage.open === false) {
            floatingPanel.close();
          } else if (floatingPanel.isOpen()) {
            floatingPanel.close();
          } else {
            floatingPanel.open();
          }
          sendResponse({ ok: true, data: { open: floatingPanel.isOpen() } });
          return true;
        }

        case 'SELECT_BY_PATH': {
          const el = resolveElementByPath(document, rawMessage.nodePath);
          if (!el) {
            sendResponse({
              ok: false,
              error: 'Элемент по указанному пути не найден в DOM',
              code: 'NOT_FOUND',
            });
            return true;
          }

          overlay.mount();
          selectedElement = el;
          overlay.setSelectedTarget(el);
          const payload = buildInspectPayload(el);
          floatingPanel.updateSelection(payload);
          sendResponse({ ok: true, data: payload });
          return true;
        }

        case 'HOVER_BY_PATH': {
          if (rawMessage.nodePath === null) {
            overlay.setHoverTarget(null);
            sendResponse({ ok: true, data: null });
            return true;
          }

          const el = resolveElementByPath(document, rawMessage.nodePath);
          if (el) {
            overlay.mount();
          }
          overlay.setHoverTarget(el);
          sendResponse({ ok: true, data: { found: Boolean(el) } });
          return true;
        }

        case 'HIGHLIGHT_SELECTOR': {
          const matched = collectElementsForHighlight(
            document,
            rawMessage.selector,
            rawMessage.selectorType,
            rawMessage.scopeSelector,
            rawMessage.excludeSelector,
          );
          if (!matched.ok) {
            sendResponse({
              ok: false,
              error: matched.error,
              code: 'INVALID_SELECTOR',
            });
            return true;
          }

          overlay.mount();
          overlay.setMatchedTargets(matched.elements);
          sendResponse({ ok: true, data: { totalMatched: matched.elements.length } });
          return true;
        }

        case 'CLEAR_HIGHLIGHTS': {
          overlay.clear();
          sendResponse({ ok: true, data: null });
          return true;
        }

        case 'DISCOVER_IN_SELECTION': {
          const activeSelected =
            selectedElement && selectedElement.isConnected ? selectedElement : null;
          const container = rawMessage.nodePath
            ? resolveElementByPath(document, rawMessage.nodePath)
            : (activeSelected ?? document.body ?? document.documentElement);

          if (!container) {
            sendResponse({
              ok: false,
              error: 'Контейнер для поиска данных не найден в DOM',
              code: 'NOT_FOUND',
            });
            return true;
          }

          const payload: DiscoverPayload = discoverInContainer(container, window.location.href);
          sendResponse({ ok: true, data: payload });
          return true;
        }

        case 'RUN_RULE': {
          const result: RulePreviewResult = runExtractionRule(
            rawMessage.rule,
            document,
            window.location.href,
          );
          sendResponse({ ok: true, data: result });
          return true;
        }

        case 'RUN_SCHEMA': {
          const results = runExtractionSchema(
            rawMessage.schema,
            document,
            window.location.href,
          );
          sendResponse({ ok: true, data: results });
          return true;
        }

        default:
          return false;
      }
    } catch (err) {
      const messageText = err instanceof Error ? err.message : String(err);
      sendResponse({
        ok: false,
        error: `Ошибка обработки сообщения ${rawMessage.type}: ${messageText}`,
        code: 'INTERNAL_ERROR',
      });
      return true;
    }
  });
}

// Автоматическая инициализация при загрузке Content Script в браузере (вне Vitest)
const isTestEnv = Boolean(
  (import.meta as unknown as { env?: { VITEST?: unknown } }).env?.VITEST,
);
if (typeof window !== 'undefined' && typeof document !== 'undefined' && !isTestEnv) {
  initContentScript();
}
