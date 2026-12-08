import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { InspectPayload, RulePreviewResult } from '../../src/shared/types';
import { SESSION_STATE_PREFIX } from '../../src/shared/storage';
import { RulesTab } from '../../src/ui/sidepanel/components/RulesTab';
import {
  buildOriginPattern,
  useScopeBridge,
  type ScopeBridgeState,
} from '../../src/ui/sidepanel/hooks/useScopeBridge';
import {
  EmptyState,
  ErrorState,
  LoadingState,
  NoPermissionsState,
  RestrictedPageState,
} from '../../src/ui/sidepanel/components/StatusStates';

// Включаем поддержку React `act` в тестовом окружении happy-dom
(globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true;

function createMockStorageArea() {
  const store = new Map<string, unknown>();
  return {
    get: vi.fn(async (keys?: string | string[] | Record<string, unknown> | null) => {
      if (typeof keys === 'string') {
        return { [keys]: store.get(keys) };
      }
      const result: Record<string, unknown> = {};
      for (const [k, v] of store.entries()) {
        result[k] = v;
      }
      return result;
    }),
    set: vi.fn(async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) {
        store.set(k, v);
      }
    }),
    remove: vi.fn(async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) {
        store.delete(k);
      }
    }),
  };
}

describe('Side Panel UI (StatusStates и RulesTab)', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);

    const localArea = createMockStorageArea();
    const sessionArea = createMockStorageArea();
    (globalThis as Record<string, unknown>)['browser'] = {
      storage: {
        local: localArea,
        session: sessionArea,
      },
      permissions: {
        request: vi.fn(async () => true),
      },
    };
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    delete (globalThis as Record<string, unknown>)['browser'];
    vi.restoreAllMocks();
  });

  it('рендерит XSS-строку в предпросмотре RulesTab строго как текст без <script> и <img> в DOM', async () => {
    const xssPayload = '<script>alert(1)</script><img onerror=alert(1)>';
    const preview: RulePreviewResult = {
      ruleId: 'rule-xss',
      ok: true,
      totalMatched: 1,
      truncated: false,
      items: [
        {
          tag: 'div',
          value: xssPayload,
          label: 'HTML-блок',
        },
      ],
    };

    await act(async () => {
      root.render(
        <RulesTab
          tabUrl="https://example.com/page"
          hostname="example.com"
          initialPreview={preview}
          onRunRule={vi.fn(async () => ({ ok: true as const, data: preview }))}
          onRunSchema={vi.fn(async () => ({ ok: true as const, data: {} }))}
          onHighlightSelector={vi.fn(async () => ({ ok: true as const, data: { totalMatched: 1 } }))}
          onHoverByPath={vi.fn()}
        />,
      );
    });

    // В DOM не должно появиться ни одного <script>, <img> или <table>
    expect(container.querySelectorAll('script').length).toBe(0);
    expect(container.querySelectorAll('img').length).toBe(0);
    expect(container.querySelectorAll('table').length).toBe(0);

    // Опасная строка отображается буквально как текст внутри <code>
    const codeNodes = Array.from(container.querySelectorAll('code'));
    expect(codeNodes.some((node) => node.textContent === xssPayload)).toBe(true);
  });

  it('валидирует импорт некорректного JSON в RulesTab и показывает ошибки на русском', async () => {
    await act(async () => {
      root.render(
        <RulesTab
          tabUrl="https://example.com/page"
          hostname="example.com"
          onRunRule={vi.fn(async () => ({ ok: false as const, error: 'noop' }))}
          onRunSchema={vi.fn(async () => ({ ok: false as const, error: 'noop' }))}
          onHighlightSelector={vi.fn(async () => ({ ok: true as const, data: { totalMatched: 0 } }))}
          onHoverByPath={vi.fn()}
        />,
      );
    });

    // Открываем панель импорта JSON
    const importToggleBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Импорт JSON'),
    );
    expect(importToggleBtn).toBeDefined();

    await act(async () => {
      importToggleBtn?.click();
    });

    const textarea = container.querySelector('#scope-import-json') as HTMLTextAreaElement | null;
    expect(textarea).not.toBeNull();

    // Вставляем JSON с неподдерживаемой версией схемы
    const nativeSetter = Object.getOwnPropertyDescriptor(
      HTMLTextAreaElement.prototype,
      'value',
    )?.set;

    await act(async () => {
      nativeSetter?.call(
        textarea,
        JSON.stringify({ schemaVersion: 99, id: 'bad', name: 'Bad', rules: [] }),
      );
      textarea?.dispatchEvent(new Event('input', { bubbles: true }));
    });

    const submitImportBtn = Array.from(container.querySelectorAll('button')).find((btn) =>
      btn.textContent?.includes('Проверить и импортировать'),
    );
    expect(submitImportBtn).toBeDefined();

    await act(async () => {
      submitImportBtn?.click();
    });

    const alertBox = container.querySelector('[role="alert"]');
    expect(alertBox).not.toBeNull();
    expect(alertBox?.textContent).toContain('Ошибки валидации JSON');
    expect(alertBox?.textContent).toContain('schemaVersion');
  });

  it('отображает NoPermissionsState и синхронно вызывает permissions.request при клике', async () => {
    const requestMock = vi.fn(async () => true);
    (globalThis as Record<string, unknown>)['browser'] = {
      permissions: {
        request: requestMock,
      },
    };

    await act(async () => {
      root.render(
        <NoPermissionsState
          originPattern="https://example.com/*"
          hostname="example.com"
        />,
      );
    });

    expect(container.textContent).toContain('Требуется доступ к сайту');
    expect(container.textContent).toContain('example.com');

    const grantBtn = container.querySelector('button');
    expect(grantBtn?.textContent).toContain('Предоставить доступ к сайту');

    // Проверяем синхронный вызов permissions.request прямо в обработчике клика (без await до вызова)
    act(() => {
      grantBtn?.click();
    });
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock).toHaveBeenCalledWith({ origins: ['https://example.com/*'] });
  });

  it('отображает RestrictedPageState, LoadingState, EmptyState и ErrorState', async () => {
    const onRetry = vi.fn();
    const onAction = vi.fn();

    await act(async () => {
      root.render(
        <div>
          <RestrictedPageState url="chrome://extensions" />
          <LoadingState />
          <EmptyState
            title="Ничего не выбрано"
            description="Выберите элемент"
            actionLabel="Выбрать элемент"
            onAction={onAction}
          />
          <ErrorState message="Сетевой сбой" onRetry={onRetry} />
        </div>,
      );
    });

    expect(container.textContent).toContain('Страница недоступна для инспектирования');
    expect(container.textContent).toContain('chrome://extensions');
    expect(container.querySelector('[role="status"][aria-busy="true"]')).not.toBeNull();
    expect(container.querySelector('[role="alert"]')?.textContent).toContain('Сетевой сбой');

    const buttons = Array.from(container.querySelectorAll('button'));
    const actionBtn = buttons.find((b) => b.textContent === 'Выбрать элемент');
    const retryBtn = buttons.find((b) => b.textContent === 'Повторить');

    await act(async () => {
      actionBtn?.click();
      retryBtn?.click();
    });

    expect(onAction).toHaveBeenCalledTimes(1);
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('потребляет draftSeed один раз, сбрасывает preview при смене tabUrl и позволяет добавить второе правило через «Новое правило»', async () => {
    const onConsumeDraftSeed = vi.fn();
    const initialPreview: RulePreviewResult = {
      ruleId: 'r-1',
      ok: true,
      totalMatched: 1,
      truncated: false,
      items: [{ tag: 'a', value: 'https://example.com/a' }],
    };

    const seed = {
      key: 1,
      name: 'Первое правило',
      selector: 'a.item',
      selectorType: 'css' as const,
      extractor: 'link' as const,
    };

    await act(async () => {
      root.render(
        <RulesTab
          tabUrl="https://example.com/page-1"
          hostname="example.com"
          draftSeed={seed}
          onConsumeDraftSeed={onConsumeDraftSeed}
          initialPreview={initialPreview}
          onRunRule={vi.fn(async () => ({ ok: true as const, data: initialPreview }))}
          onRunSchema={vi.fn(async () => ({ ok: true as const, data: {} }))}
          onHighlightSelector={vi.fn(async () => ({ ok: true as const, data: { totalMatched: 1 } }))}
          onHoverByPath={vi.fn()}
        />,
      );
    });

    expect(onConsumeDraftSeed).toHaveBeenCalledTimes(1);
    const selectorInput = container.querySelector('#scope-rule-selector') as HTMLInputElement;
    expect(selectorInput.value).toBe('a.item');
    expect(container.textContent).toContain('https://example.com/a');

    // Сохраняем первое правило в схему
    const saveBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Сохранить в схему'),
    );
    await act(async () => {
      saveBtn?.click();
    });
    expect(container.textContent).toContain('1 прав.');

    // Нажимаем «Новое правило», вводим второй селектор и сохраняем в ту же схему
    const newRuleBtn = Array.from(container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Новое правило'),
    );
    await act(async () => {
      newRuleBtn?.click();
    });
    expect(selectorInput.value).toBe('');

    const inputSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    await act(async () => {
      inputSetter?.call(selectorInput, 'h1.title');
      selectorInput.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      saveBtn?.click();
    });
    expect(container.textContent).toContain('2 прав.');

    // При смене tabUrl на другой домен preview сбрасывается
    await act(async () => {
      root.render(
        <RulesTab
          tabUrl="https://other-site.org/home"
          hostname="other-site.org"
          draftSeed={null}
          onConsumeDraftSeed={onConsumeDraftSeed}
          onRunRule={vi.fn(async () => ({ ok: true as const, data: initialPreview }))}
          onRunSchema={vi.fn(async () => ({ ok: true as const, data: {} }))}
          onHighlightSelector={vi.fn(async () => ({ ok: true as const, data: { totalMatched: 1 } }))}
          onHoverByPath={vi.fn()}
        />,
      );
    });
    expect(container.textContent).not.toContain('https://example.com/a');
  });
});

describe('useScopeBridge и buildOriginPattern', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    delete (globalThis as Record<string, unknown>)['browser'];
    delete (globalThis as Record<string, unknown>)['chrome'];
    vi.restoreAllMocks();
  });

  it('строит origin-паттерн без порта для совместимости с Firefox MV3 permissions.request', () => {
    expect(buildOriginPattern('http://localhost:3000/dashboard')).toBe('http://localhost/*');
    expect(buildOriginPattern('https://example.com:8443/catalog?a=1')).toBe('https://example.com/*');
    expect(buildOriginPattern('https://sub.example.com/path')).toBe('https://sub.example.com/*');
    expect(buildOriginPattern('chrome://extensions')).toBeNull();
  });

  it('синхронизирует floatingPanelOpen из PING и FLOATING_PANEL_STATE_CHANGED, не восстанавливает selection чужого URL и не сбрасывает status в loading при tabs.onUpdated', async () => {
    const localArea = createMockStorageArea();
    const sessionArea = createMockStorageArea();
    const staleSelection: InspectPayload = {
      summary: {
        tag: 'h1',
        id: 'old-title',
        classes: [],
        attributes: {},
        textPreview: 'Старый заголовок',
        childCount: 0,
        pathIndex: 0,
        selectorHint: 'h1#old-title',
      },
      ancestors: [],
      tree: {
        summary: {
          tag: 'h1',
          id: 'old-title',
          classes: [],
          attributes: {},
          textPreview: 'Старый заголовок',
          childCount: 0,
          pathIndex: 0,
          selectorHint: 'h1#old-title',
        },
        nodePath: [0],
        isSelected: true,
        children: [],
      },
      nodePath: [0],
      cssSelectors: [],
      xpathSelectors: [],
    };

    await sessionArea.set({
      [`${SESSION_STATE_PREFIX}10`]: {
        activeMode: 'inspect',
        pickerActive: false,
        floatingPanelOpen: false,
        lastSelection: staleSelection,
        url: 'https://example.com/old-page',
      },
    });

    let currentTabUrl = 'https://example.com/new-page';
    let runtimeListener:
      | ((message: unknown, sender: { tab?: { id?: number } }) => void)
      | undefined;
    let tabUpdatedListener:
      | ((tabId: number, changeInfo: { status?: string; url?: string }) => void)
      | undefined;

    (globalThis as Record<string, unknown>)['browser'] = {
      storage: { local: localArea, session: sessionArea },
      tabs: {
        query: vi.fn(async () => [{ id: 10, url: currentTabUrl, windowId: 1 }]),
        sendMessage: vi.fn(async () => ({
          ok: true,
          data: { ready: true, pickerActive: false, floatingPanelOpen: true },
        })),
        onActivated: { addListener: vi.fn(), removeListener: vi.fn() },
        onUpdated: {
          addListener: vi.fn((fn) => {
            tabUpdatedListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
      runtime: {
        onMessage: {
          addListener: vi.fn((fn) => {
            runtimeListener = fn;
          }),
          removeListener: vi.fn(),
        },
      },
    };

    const observedStatuses: string[] = [];
    let latestState: ScopeBridgeState | null = null;

    function BridgeProbe() {
      const state = useScopeBridge();
      latestState = state;
      observedStatuses.push(state.status);
      return <div data-status={state.status} />;
    }

    await act(async () => {
      root.render(<BridgeProbe />);
    });

    // 1. После подключения: status === 'ready', floatingPanelOpen синхронизирован из PING,
    //    а устаревший selection от другого URL не восстановлен
    expect(latestState!.status).toBe('ready');
    expect(latestState!.floatingPanelOpen).toBe(true);
    expect(latestState!.selection).toBeNull();

    // 2. FLOATING_PANEL_STATE_CHANGED (open: false) обновляет floatingPanelOpen в Side Panel
    await act(async () => {
      runtimeListener?.({ type: 'FLOATING_PANEL_STATE_CHANGED', open: false }, { tab: { id: 10 } });
    });
    expect(latestState!.floatingPanelOpen).toBe(false);

    // 3. SPA-навигация (tabs.onUpdated) на уже готовой вкладке не переводит status обратно в 'loading'
    observedStatuses.length = 0;
    currentTabUrl = 'https://example.com/new-page#section';
    await act(async () => {
      tabUpdatedListener?.(10, { url: currentTabUrl });
    });

    expect(latestState!.status).toBe('ready');
    expect(latestState!.tabUrl).toBe('https://example.com/new-page#section');
    expect(observedStatuses).not.toContain('loading');
  });
});
