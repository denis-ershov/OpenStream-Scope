import { extBrowser, isChromeSidePanelAvailable } from '../shared/browser';
import { clearTabSessionState, setTabSessionState } from '../shared/storage';
import type { ScopeMessage, ScopeResponse } from '../shared/types';

/**
 * Результат проверки наличия или инъекции Content Script во вкладку.
 */
export type EnsureContentScriptResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'restricted-url' | 'no-permission' | 'inject-failed';
      error: string;
    };

interface ChromeSidePanelApi {
  setPanelBehavior?: (options: { openPanelOnActionClick: boolean }) => Promise<void>;
  open?: (options: { windowId?: number; tabId?: number }) => Promise<void>;
}

interface FirefoxSidebarActionApi {
  open?: () => Promise<void>;
}

interface RuntimeMessageSender {
  tab?: {
    id?: number;
    windowId?: number;
    url?: string;
  };
}

interface BackgroundBrowserApis {
  sidePanel?: ChromeSidePanelApi;
  sidebarAction?: FirefoxSidebarActionApi;
  action?: {
    onClicked?: {
      addListener?: (listener: (tab: { id?: number; windowId?: number }) => void) => void;
    };
  };
  tabs?: {
    get?: (tabId: number) => Promise<{ id?: number; url?: string; windowId?: number }>;
    sendMessage?: (tabId: number, message: ScopeMessage) => Promise<unknown>;
    onRemoved?: {
      addListener?: (listener: (tabId: number) => void) => void;
    };
    onUpdated?: {
      addListener?: (
        listener: (
          tabId: number,
          changeInfo: { status?: string; url?: string },
          tab?: { id?: number; url?: string },
        ) => void,
      ) => void;
    };
  };
  scripting?: {
    executeScript?: (injection: {
      target: { tabId: number };
      files: string[];
    }) => Promise<unknown>;
  };
  runtime?: {
    onMessage?: {
      addListener?: (
        listener: (
          message: unknown,
          sender: RuntimeMessageSender,
          sendResponse: (response: ScopeResponse) => void,
        ) => boolean | void,
      ) => void;
    };
  };
}

const RESTRICTED_STORE_HOSTS: ReadonlySet<string> = new Set([
  'chromewebstore.google.com',
  'addons.mozilla.org',
]);

const NO_PERMISSION_PATTERNS = [
  'cannot access contents of url',
  'missing host permission',
  'extension manifest must request permission',
];

function getBrowserApis(): BackgroundBrowserApis {
  return extBrowser as unknown as BackgroundBrowserApis;
}

function isScopeMessage(value: unknown): value is ScopeMessage {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'type' in value &&
      typeof (value as { type: unknown }).type === 'string',
  );
}

function isPermissionErrorMessage(message: string): boolean {
  const lowered = message.toLowerCase();
  return NO_PERMISSION_PATTERNS.some((pattern) => lowered.includes(pattern));
}

/**
 * Проверяет, разрешено ли инспектировать указанный URL.
 * Возвращает `true` только для `http:` и `https:`, исключая системные страницы браузеров
 * и защищённые магазины расширений (`chromewebstore.google.com`, `chrome.google.com/webstore`,
 * `addons.mozilla.org`, `microsoftedge.microsoft.com/addons`).
 */
export function isInspectableUrl(url?: string): boolean {
  if (!url || typeof url !== 'string') {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return false;
  }

  const hostname = parsed.hostname.toLowerCase();
  if (RESTRICTED_STORE_HOSTS.has(hostname)) {
    return false;
  }

  if (hostname === 'chrome.google.com' && parsed.pathname.toLowerCase().startsWith('/webstore')) {
    return false;
  }

  if (
    hostname === 'microsoftedge.microsoft.com' &&
    parsed.pathname.toLowerCase().startsWith('/addons')
  ) {
    return false;
  }

  return true;
}

/**
 * Гарантирует, что Content Script загружен в указанную вкладку:
 * 1) проверяет допустимость URL через `isInspectableUrl`;
 * 2) проверяет готовность скрипта через `PING`;
 * 3) при необходимости программно инжектирует `content/index.js` через `scripting.executeScript`.
 */
export async function ensureContentScript(
  tabId: number,
  tabUrl?: string,
): Promise<EnsureContentScriptResult> {
  const apis = getBrowserApis();

  let resolvedUrl = tabUrl;
  if (resolvedUrl === undefined && typeof apis.tabs?.get === 'function') {
    try {
      const tab = await apis.tabs.get(tabId);
      resolvedUrl = tab?.url;
    } catch {
      // Если метаданные вкладки недоступны, дальнейшая проверка isInspectableUrl вернёт restricted-url
    }
  }

  if (!isInspectableUrl(resolvedUrl)) {
    return {
      ok: false,
      reason: 'restricted-url',
      error: 'Эта системная или защищённая страница недоступна для инспектирования расширением.',
    };
  }

  if (typeof apis.tabs?.sendMessage === 'function') {
    try {
      const pingResponse = await apis.tabs.sendMessage(tabId, { type: 'PING' });
      if (
        pingResponse &&
        typeof pingResponse === 'object' &&
        (pingResponse as { ok?: unknown }).ok === true
      ) {
        return { ok: true };
      }
    } catch {
      // Content Script ещё не загружен во вкладку — переходим к программной инъекции
    }
  }

  if (typeof apis.scripting?.executeScript !== 'function') {
    return {
      ok: false,
      reason: 'inject-failed',
      error: 'API scripting.executeScript недоступно в текущем окружении браузера.',
    };
  }

  try {
    await apis.scripting.executeScript({
      target: { tabId },
      files: ['content/index.js'],
    });
    return { ok: true };
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    if (isPermissionErrorMessage(detail)) {
      return {
        ok: false,
        reason: 'no-permission',
        error: `Недостаточно прав доступа к сайту для инъекции Content Script: ${detail}`,
      };
    }
    return {
      ok: false,
      reason: 'inject-failed',
      error: `Не удалось подключить Content Script к вкладке: ${detail}`,
    };
  }
}

async function openPanelForTab(tab?: { id?: number; windowId?: number }): Promise<boolean> {
  const apis = getBrowserApis();

  if (isChromeSidePanelAvailable() && typeof apis.sidePanel?.open === 'function') {
    if (typeof tab?.windowId === 'number') {
      await apis.sidePanel.open({ windowId: tab.windowId });
      return true;
    }
    if (typeof tab?.id === 'number') {
      await apis.sidePanel.open({ tabId: tab.id });
      return true;
    }
  }

  if (typeof apis.sidebarAction?.open === 'function') {
    await apis.sidebarAction.open();
    return true;
  }

  return false;
}

async function handleBackgroundMessage(
  message: ScopeMessage,
  sender: RuntimeMessageSender,
): Promise<ScopeResponse | null> {
  const tabId = sender.tab?.id;

  switch (message.type) {
    case 'OPEN_SIDEPANEL': {
      const opened = await openPanelForTab(sender.tab);
      if (!opened) {
        return {
          ok: false,
          error: 'Не удалось открыть боковую панель: API панели недоступно.',
          code: 'PANEL_UNAVAILABLE',
        };
      }
      return { ok: true, data: { opened: true } };
    }

    case 'ELEMENT_SELECTED': {
      if (typeof tabId === 'number') {
        await setTabSessionState(tabId, {
          lastSelection: message.payload,
          ...(typeof sender.tab?.url === 'string' ? { url: sender.tab.url } : {}),
        });
      }
      return { ok: true, data: { saved: typeof tabId === 'number' } };
    }

    case 'PICKER_STATE_CHANGED': {
      if (typeof tabId === 'number') {
        await setTabSessionState(tabId, { pickerActive: message.active });
      }
      return { ok: true, data: { active: message.active } };
    }

    case 'FLOATING_PANEL_STATE_CHANGED': {
      if (typeof tabId === 'number') {
        await setTabSessionState(tabId, { floatingPanelOpen: message.open });
      }
      return { ok: true, data: { open: message.open } };
    }

    default:
      return null;
  }
}

/**
 * Инициализирует stateless Background Service Worker (Chrome MV3) / Background Script (Firefox MV3).
 * Не хранит изменяемое состояние в памяти процесса — всё состояние читается и пишется в `storage.session` / `storage.local`.
 */
export function initBackground(): void {
  const apis = getBrowserApis();

  // Настройка открытия Chrome Side Panel по клику на иконку расширения
  if (typeof apis.sidePanel?.setPanelBehavior === 'function') {
    void (async () => {
      try {
        await apis.sidePanel?.setPanelBehavior?.({ openPanelOnActionClick: true });
      } catch {
        // Если браузер не поддерживает setPanelBehavior, сработает фоллбэк action.onClicked
      }
    })();
  }

  // Обработка клика на иконку расширения (фоллбэк для Chrome и основной триггер для Firefox Sidebar)
  if (typeof apis.action?.onClicked?.addListener === 'function') {
    apis.action.onClicked.addListener((tab) => {
      void (async () => {
        try {
          await openPanelForTab(tab);
        } catch {
          // Игнорируем ошибку, если панель уже открыта или контекст вкладки недоступен
        }
      })();
    });
  }

  // Очистка эфемерного состояния закрытой вкладки в storage.session
  if (typeof apis.tabs?.onRemoved?.addListener === 'function') {
    apis.tabs.onRemoved.addListener((tabId) => {
      void (async () => {
        try {
          await clearTabSessionState(tabId);
        } catch {
          // Игнорируем ошибку очистки при перезапуске воркера или недоступном хранилище
        }
      })();
    });
  }

  // Сброс устаревшего выбора и состояния инструментов при перезагрузке или переходе на новый URL
  if (typeof apis.tabs?.onUpdated?.addListener === 'function') {
    apis.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
      if (changeInfo.status !== 'loading') {
        return;
      }
      const nextUrl = typeof changeInfo.url === 'string' ? changeInfo.url : tab?.url;
      void (async () => {
        try {
          await setTabSessionState(tabId, {
            lastSelection: undefined,
            pickerActive: false,
            floatingPanelOpen: false,
            url: nextUrl,
          });
        } catch {
          // Игнорируем ошибку сброса состояния при перезапуске воркера или недоступном хранилище
        }
      })();
    });
  }

  // Маршрутизация runtime-сообщений с контрактом sendResponse + return true (async/await без .then)
  if (typeof apis.runtime?.onMessage?.addListener === 'function') {
    apis.runtime.onMessage.addListener((rawMessage, sender, sendResponse) => {
      if (!isScopeMessage(rawMessage)) {
        return false;
      }

      if (
        rawMessage.type !== 'OPEN_SIDEPANEL' &&
        rawMessage.type !== 'ELEMENT_SELECTED' &&
        rawMessage.type !== 'PICKER_STATE_CHANGED' &&
        rawMessage.type !== 'FLOATING_PANEL_STATE_CHANGED'
      ) {
        return false;
      }

      void (async () => {
        try {
          const response = await handleBackgroundMessage(rawMessage, sender);
          if (response) {
            sendResponse(response);
          }
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error);
          sendResponse({
            ok: false,
            error: `Ошибка фонового обработчика (${rawMessage.type}): ${detail}`,
            code: 'INTERNAL_ERROR',
          });
        }
      })();

      return true;
    });
  }
}

// Автоматическая инициализация при запуске фонового воркера в браузере (вне Vitest)
const isTestEnv = Boolean(
  (import.meta as unknown as { env?: { VITEST?: unknown } }).env?.VITEST,
);
if (!isTestEnv) {
  initBackground();
}
