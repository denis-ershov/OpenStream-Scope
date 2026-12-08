import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ensureContentScript,
  initBackground,
  isInspectableUrl,
} from '../../src/background/index';
import { getTabSessionState, SESSION_STATE_PREFIX } from '../../src/shared/storage';
import type { InspectPayload, ScopeResponse } from '../../src/shared/types';

function createStorageMock() {
  const store = new Map<string, unknown>();
  return {
    store,
    get: vi.fn(async (key: string) => (store.has(key) ? { [key]: store.get(key) } : {})),
    set: vi.fn(async (items: Record<string, unknown>) => {
      for (const [k, v] of Object.entries(items)) {
        store.set(k, v);
      }
    }),
    remove: vi.fn(async (key: string) => {
      store.delete(key);
    }),
  };
}

describe('isInspectableUrl (Review Focus #4)', () => {
  it('отклоняет системные и ограниченные URL браузеров и магазинов расширений', () => {
    expect(isInspectableUrl(undefined)).toBe(false);
    expect(isInspectableUrl('')).toBe(false);
    expect(isInspectableUrl('chrome://extensions')).toBe(false);
    expect(isInspectableUrl('about:blank')).toBe(false);
    expect(isInspectableUrl('edge://settings')).toBe(false);
    expect(isInspectableUrl('moz-extension://id')).toBe(false);
    expect(isInspectableUrl('chrome-extension://abcdef/popup.html')).toBe(false);
    expect(isInspectableUrl('file:///C:/test.html')).toBe(false);
    expect(isInspectableUrl('https://chromewebstore.google.com/detail/test/abcdef')).toBe(false);
    expect(isInspectableUrl('https://chrome.google.com/webstore/detail/test/abcdef')).toBe(false);
    expect(isInspectableUrl('https://addons.mozilla.org/en-US/firefox/addon/test/')).toBe(false);
  });

  it('разрешает обычные http и https страницы', () => {
    expect(isInspectableUrl('https://example.com/catalog')).toBe(true);
    expect(isInspectableUrl('http://localhost:3000')).toBe(true);
    expect(isInspectableUrl('https://chrome.google.com/docs')).toBe(true);
  });
});

describe('ensureContentScript', () => {
  let sendMessageMock: ReturnType<typeof vi.fn>;
  let executeScriptMock: ReturnType<typeof vi.fn>;
  let tabsGetMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    sendMessageMock = vi.fn();
    executeScriptMock = vi.fn();
    tabsGetMock = vi.fn();
    (globalThis as Record<string, unknown>)['chrome'] = {
      tabs: {
        sendMessage: sendMessageMock,
        get: tabsGetMock,
      },
      scripting: {
        executeScript: executeScriptMock,
      },
    };
    delete (globalThis as Record<string, unknown>)['browser'];
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['chrome'];
    delete (globalThis as Record<string, unknown>)['browser'];
  });

  it('возвращает restricted-url для системных страниц без попытки инъекции', async () => {
    const res = await ensureContentScript(1, 'chrome://extensions');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('restricted-url');
    }
    expect(sendMessageMock).not.toHaveBeenCalled();
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('не выполняет повторную инъекцию, если Content Script отвечает на PING', async () => {
    sendMessageMock.mockResolvedValue({ ok: true, data: { ready: true } });

    const res = await ensureContentScript(5, 'https://example.com/catalog');
    expect(res).toEqual({ ok: true });
    expect(sendMessageMock).toHaveBeenCalledWith(5, { type: 'PING' });
    expect(executeScriptMock).not.toHaveBeenCalled();
  });

  it('инжектирует content/index.js, если PING завершился ошибкой', async () => {
    sendMessageMock.mockRejectedValue(new Error('Could not establish connection. Receiving end does not exist.'));
    executeScriptMock.mockResolvedValue([]);

    const res = await ensureContentScript(8, 'https://example.com/page');
    expect(res).toEqual({ ok: true });
    expect(executeScriptMock).toHaveBeenCalledWith({
      target: { tabId: 8 },
      files: ['content/index.js'],
    });
  });

  it('возвращает reason: no-permission при ошибке Cannot access contents of url или Missing host permission', async () => {
    sendMessageMock.mockRejectedValue(new Error('Receiving end does not exist'));
    executeScriptMock.mockRejectedValue(
      new Error('Cannot access contents of url "https://private.example.com". Extension manifest must request permission.'),
    );

    const res1 = await ensureContentScript(9, 'https://private.example.com');
    expect(res1.ok).toBe(false);
    if (!res1.ok) {
      expect(res1.reason).toBe('no-permission');
    }

    executeScriptMock.mockRejectedValue(new Error('Missing host permission for the tab'));
    const res2 = await ensureContentScript(10, 'https://private.example.com');
    expect(res2.ok).toBe(false);
    if (!res2.ok) {
      expect(res2.reason).toBe('no-permission');
    }
  });

  it('возвращает reason: inject-failed при прочих ошибках инъекции', async () => {
    sendMessageMock.mockRejectedValue(new Error('No receiver'));
    executeScriptMock.mockRejectedValue(new Error('Tab was closed'));

    const res = await ensureContentScript(11, 'https://example.com');
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.reason).toBe('inject-failed');
    }
  });
});

describe('initBackground', () => {
  let localMock: ReturnType<typeof createStorageMock>;
  let sessionMock: ReturnType<typeof createStorageMock>;
  let setPanelBehaviorMock: ReturnType<typeof vi.fn>;
  let sidePanelOpenMock: ReturnType<typeof vi.fn>;
  let actionOnClickedListener: ((tab: { id?: number; windowId?: number }) => void) | undefined;
  let tabsOnRemovedListener: ((tabId: number) => void) | undefined;
  let tabsOnUpdatedListener:
    | ((
        tabId: number,
        changeInfo: { status?: string; url?: string },
        tab?: { id?: number; url?: string },
      ) => void)
    | undefined;
  let onMessageListener:
    | ((
        message: unknown,
        sender: { tab?: { id?: number; windowId?: number; url?: string } },
        sendResponse: (res: ScopeResponse) => void,
      ) => boolean | void)
    | undefined;

  beforeEach(() => {
    localMock = createStorageMock();
    sessionMock = createStorageMock();
    setPanelBehaviorMock = vi.fn().mockResolvedValue(undefined);
    sidePanelOpenMock = vi.fn().mockResolvedValue(undefined);
    actionOnClickedListener = undefined;
    tabsOnRemovedListener = undefined;
    tabsOnUpdatedListener = undefined;
    onMessageListener = undefined;

    (globalThis as Record<string, unknown>)['chrome'] = {
      storage: {
        local: localMock,
        session: sessionMock,
      },
      sidePanel: {
        setPanelBehavior: setPanelBehaviorMock,
        open: sidePanelOpenMock,
      },
      action: {
        onClicked: {
          addListener: vi.fn((fn) => {
            actionOnClickedListener = fn;
          }),
        },
      },
      tabs: {
        onRemoved: {
          addListener: vi.fn((fn) => {
            tabsOnRemovedListener = fn;
          }),
        },
        onUpdated: {
          addListener: vi.fn((fn) => {
            tabsOnUpdatedListener = fn;
          }),
        },
      },
      runtime: {
        onMessage: {
          addListener: vi.fn((fn) => {
            onMessageListener = fn;
          }),
        },
      },
    };
    delete (globalThis as Record<string, unknown>)['browser'];
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['chrome'];
    delete (globalThis as Record<string, unknown>)['browser'];
  });

  it('настраивает sidePanel.setPanelBehavior с openPanelOnActionClick: true', async () => {
    initBackground();
    await vi.waitFor(() => {
      expect(setPanelBehaviorMock).toHaveBeenCalledWith({ openPanelOnActionClick: true });
    });
  });

  it('открывает Chrome Side Panel по action.onClicked', async () => {
    initBackground();
    expect(actionOnClickedListener).toBeTypeOf('function');

    actionOnClickedListener?.({ id: 12, windowId: 3 });
    await vi.waitFor(() => {
      expect(sidePanelOpenMock).toHaveBeenCalledWith({ windowId: 3 });
    });
  });

  it('открывает Firefox sidebarAction по action.onClicked, если Chrome sidePanel отсутствует', async () => {
    const sidebarOpenMock = vi.fn().mockResolvedValue(undefined);
    delete (globalThis as Record<string, unknown>)['chrome'];
    (globalThis as Record<string, unknown>)['browser'] = {
      storage: { local: localMock, session: sessionMock },
      sidebarAction: { open: sidebarOpenMock },
      action: {
        onClicked: {
          addListener: vi.fn((fn) => {
            actionOnClickedListener = fn;
          }),
        },
      },
      tabs: {
        onRemoved: {
          addListener: vi.fn((fn) => {
            tabsOnRemovedListener = fn;
          }),
        },
      },
      runtime: {
        onMessage: {
          addListener: vi.fn((fn) => {
            onMessageListener = fn;
          }),
        },
      },
    };

    initBackground();
    actionOnClickedListener?.({ id: 5, windowId: 1 });
    await vi.waitFor(() => {
      expect(sidebarOpenMock).toHaveBeenCalled();
    });
  });

  it('очищает состояние вкладки в storage.session при закрытии вкладки (tabs.onRemoved)', async () => {
    initBackground();
    sessionMock.store.set(`${SESSION_STATE_PREFIX}55`, {
      activeMode: 'inspect',
      pickerActive: true,
      floatingPanelOpen: false,
    });

    tabsOnRemovedListener?.(55);
    await vi.waitFor(() => {
      expect(sessionMock.store.has(`${SESSION_STATE_PREFIX}55`)).toBe(false);
    });
  });

  it('обрабатывает ELEMENT_SELECTED, PICKER_STATE_CHANGED и OPEN_SIDEPANEL через runtime.onMessage с return true', async () => {
    initBackground();
    expect(onMessageListener).toBeTypeOf('function');

    const payload: InspectPayload = {
      summary: {
        tag: 'div',
        id: 'card',
        classes: ['item'],
        attributes: {},
        textPreview: 'Товар',
        childCount: 1,
        pathIndex: 0,
        selectorHint: 'div#card.item',
      },
      ancestors: [],
      tree: {
        summary: {
          tag: 'div',
          id: 'card',
          classes: ['item'],
          attributes: {},
          textPreview: 'Товар',
          childCount: 1,
          pathIndex: 0,
          selectorHint: 'div#card.item',
        },
        nodePath: [0],
        isSelected: true,
        children: [],
      },
      nodePath: [0],
      cssSelectors: [],
      xpathSelectors: [],
    };

    const sendResponse1 = vi.fn();
    const keepAlive1 = onMessageListener?.(
      { type: 'ELEMENT_SELECTED', payload },
      { tab: { id: 21, windowId: 2 } },
      sendResponse1,
    );
    expect(keepAlive1).toBe(true);
    await vi.waitFor(() => {
      expect(sendResponse1).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    });

    const sendResponse2 = vi.fn();
    const keepAlive2 = onMessageListener?.(
      { type: 'PICKER_STATE_CHANGED', active: true },
      { tab: { id: 21, windowId: 2 } },
      sendResponse2,
    );
    expect(keepAlive2).toBe(true);
    await vi.waitFor(() => {
      expect(sendResponse2).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    });

    const state = await getTabSessionState(21);
    expect(state.lastSelection?.summary.id).toBe('card');
    expect(state.pickerActive).toBe(true);

    const sendResponse3 = vi.fn();
    const keepAlive3 = onMessageListener?.(
      { type: 'OPEN_SIDEPANEL' },
      { tab: { id: 21, windowId: 2 } },
      sendResponse3,
    );
    expect(keepAlive3).toBe(true);
    await vi.waitFor(() => {
      expect(sidePanelOpenMock).toHaveBeenCalledWith({ windowId: 2 });
      expect(sendResponse3).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    });
  });

  it('синхронизирует FLOATING_PANEL_STATE_CHANGED и сбрасывает устаревшее состояние вкладки при навигации (tabs.onUpdated)', async () => {
    initBackground();
    expect(tabsOnUpdatedListener).toBeTypeOf('function');

    const payload: InspectPayload = {
      summary: {
        tag: 'a',
        id: 'nav-link',
        classes: [],
        attributes: {},
        textPreview: 'Ссылка',
        childCount: 0,
        pathIndex: 0,
        selectorHint: 'a#nav-link',
      },
      ancestors: [],
      tree: {
        summary: {
          tag: 'a',
          id: 'nav-link',
          classes: [],
          attributes: {},
          textPreview: 'Ссылка',
          childCount: 0,
          pathIndex: 0,
          selectorHint: 'a#nav-link',
        },
        nodePath: [0],
        isSelected: true,
        children: [],
      },
      nodePath: [0],
      cssSelectors: [],
      xpathSelectors: [],
    };

    const sendResponse1 = vi.fn();
    onMessageListener?.(
      { type: 'ELEMENT_SELECTED', payload },
      { tab: { id: 33, windowId: 1, url: 'https://example.com/page-1' } },
      sendResponse1,
    );
    const sendResponse2 = vi.fn();
    const keepAliveFp = onMessageListener?.(
      { type: 'FLOATING_PANEL_STATE_CHANGED', open: true },
      { tab: { id: 33, windowId: 1, url: 'https://example.com/page-1' } },
      sendResponse2,
    );
    expect(keepAliveFp).toBe(true);

    await vi.waitFor(() => {
      expect(sendResponse1).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
      expect(sendResponse2).toHaveBeenCalledWith(expect.objectContaining({ ok: true }));
    });

    const beforeNav = await getTabSessionState(33);
    expect(beforeNav.floatingPanelOpen).toBe(true);
    expect(beforeNav.lastSelection?.summary.id).toBe('nav-link');
    expect(beforeNav.url).toBe('https://example.com/page-1');

    // Переход на новый URL (status: 'loading') сбрасывает выбор, пикер и плавающую панель
    tabsOnUpdatedListener?.(
      33,
      { status: 'loading', url: 'https://example.com/page-2' },
      { id: 33, url: 'https://example.com/page-2' },
    );

    await vi.waitFor(async () => {
      const afterNav = await getTabSessionState(33);
      expect(afterNav.lastSelection).toBeUndefined();
      expect(afterNav.pickerActive).toBe(false);
      expect(afterNav.floatingPanelOpen).toBe(false);
      expect(afterNav.url).toBe('https://example.com/page-2');
    });
  });
});
