import { useCallback, useEffect, useRef, useState } from 'react';
import { extBrowser } from '../../../shared/browser';
import { getTabSessionState, setTabSessionState } from '../../../shared/storage';
import type {
  DiscoverPayload,
  ExtractionRule,
  ExtractionSchema,
  InspectPayload,
  PatternMatchPayload,
  RulePreviewResult,
  ScopeMessage,
  ScopeMode,
  ScopeResponse,
  SelectorType,
} from '../../../shared/types';

export type BridgeStatus = 'loading' | 'ready' | 'no-permission' | 'restricted' | 'error';

interface BrowserTabInfo {
  id?: number;
  url?: string;
  windowId?: number;
}

interface RuntimeMessageSender {
  tab?: {
    id?: number;
  };
}

interface SidePanelBrowserApis {
  tabs?: {
    query?: (queryInfo: { active: boolean; currentWindow: boolean }) => Promise<BrowserTabInfo[]>;
    sendMessage?: (tabId: number, message: ScopeMessage) => Promise<unknown>;
    onActivated?: {
      addListener?: (listener: (activeInfo: { tabId: number }) => void) => void;
      removeListener?: (listener: (activeInfo: { tabId: number }) => void) => void;
    };
    onUpdated?: {
      addListener?: (
        listener: (
          tabId: number,
          changeInfo: { status?: string; url?: string },
          tab: BrowserTabInfo,
        ) => void,
      ) => void;
      removeListener?: (
        listener: (
          tabId: number,
          changeInfo: { status?: string; url?: string },
          tab: BrowserTabInfo,
        ) => void,
      ) => void;
    };
  };
  scripting?: {
    executeScript?: (injection: { target: { tabId: number }; files: string[] }) => Promise<unknown>;
  };
  permissions?: {
    request?: (permissions: { origins: string[] }) => Promise<boolean>;
  };
  runtime?: {
    onMessage?: {
      addListener?: (
        listener: (message: unknown, sender: RuntimeMessageSender) => void,
      ) => void;
      removeListener?: (
        listener: (message: unknown, sender: RuntimeMessageSender) => void,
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
  'host permission',
];

function getBrowserApis(): SidePanelBrowserApis {
  return extBrowser as unknown as SidePanelBrowserApis;
}

/**
 * Проверяет, доступен ли URL для инспектирования расширением (только http/https, без системных страниц и магазинов).
 */
export function isInspectablePageUrl(url?: string): boolean {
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
 * Строит origin-паттерн для `permissions.request` без порта (вида `https://example.com/*`),
 * чтобы запрос разрешений корректно работал в Firefox MV3 на `localhost:3000` и нестандартных портах.
 */
export function buildOriginPattern(url?: string): string | null {
  if (!url) {
    return null;
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return `${parsed.protocol}//${parsed.hostname}/*`;
  } catch {
    return null;
  }
}

function extractHostname(url?: string): string {
  if (!url) {
    return '';
  }
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

function isPermissionErrorMessage(message: string): boolean {
  const lowered = message.toLowerCase();
  return NO_PERMISSION_PATTERNS.some((pattern) => lowered.includes(pattern));
}

function isScopeMessage(value: unknown): value is ScopeMessage {
  return Boolean(
    value &&
      typeof value === 'object' &&
      'type' in value &&
      typeof (value as { type: unknown }).type === 'string',
  );
}

function normalizeScopeResponse<T>(raw: unknown, fallbackError: string): ScopeResponse<T> {
  if (raw && typeof raw === 'object' && 'ok' in raw) {
    const record = raw as { ok?: unknown; data?: unknown; error?: unknown; code?: unknown };
    if (record.ok === true) {
      return { ok: true, data: record.data as T };
    }
    return {
      ok: false,
      error: typeof record.error === 'string' ? record.error : fallbackError,
      code: typeof record.code === 'string' ? record.code : undefined,
    };
  }
  return { ok: false, error: fallbackError };
}

export interface ScopeBridgeState {
  status: BridgeStatus;
  tabId: number | null;
  tabUrl: string;
  hostname: string;
  originPattern: string | null;
  errorMessage: string | null;
  activeMode: ScopeMode;
  pickerActive: boolean;
  pickerMode: 'single' | 'multi';
  floatingPanelOpen: boolean;
  selection: InspectPayload | null;
  pattern: PatternMatchPayload | null;
  isRequestingPermission: boolean;
  setMode: (mode: ScopeMode) => void;
  reconnect: () => Promise<void>;
  startPicker: () => Promise<void>;
  stopPicker: () => Promise<void>;
  startPatternPicker: () => Promise<void>;
  stopPatternPicker: () => Promise<void>;
  removePatternSample: (nodePath: number[]) => Promise<void>;
  clearPatternSamples: () => Promise<void>;
  applyPatternCandidate: (selector: string) => Promise<ScopeResponse<PatternMatchPayload>>;
  selectByPath: (nodePath: number[]) => Promise<void>;
  hoverByPath: (nodePath: number[] | null) => Promise<void>;
  highlightSelector: (params: {
    selector: string;
    selectorType: SelectorType;
    scopeSelector?: string;
    excludeSelector?: string;
  }) => Promise<ScopeResponse<{ totalMatched: number }>>;
  clearHighlights: () => Promise<void>;
  discoverInSelection: (nodePath?: number[]) => Promise<ScopeResponse<DiscoverPayload>>;
  runRule: (rule: ExtractionRule) => Promise<ScopeResponse<RulePreviewResult>>;
  runSchema: (schema: ExtractionSchema) => Promise<ScopeResponse<Record<string, RulePreviewResult>>>;
  toggleFloatingPanel: (open?: boolean) => Promise<void>;
  requestOriginPermission: () => void;
}

/**
 * Хук-мост между Side Panel UI и активной вкладкой браузера.
 * Управляет проверкой URL, инъекцией Content Script, синхронизацией `storage.session`,
 * подпиской на события выбора элемента и синхронным запросом `permissions.request`.
 */
export function useScopeBridge(): ScopeBridgeState {
  const [status, setStatus] = useState<BridgeStatus>('loading');
  const [tabId, setTabId] = useState<number | null>(null);
  const [tabUrl, setTabUrl] = useState<string>('');
  const [hostname, setHostname] = useState<string>('');
  const [originPattern, setOriginPattern] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [activeMode, setActiveMode] = useState<ScopeMode>('inspect');
  const [pickerActive, setPickerActive] = useState<boolean>(false);
  const [pickerMode, setPickerMode] = useState<'single' | 'multi'>('single');
  const [floatingPanelOpen, setFloatingPanelOpen] = useState<boolean>(false);
  const [selection, setSelection] = useState<InspectPayload | null>(null);
  const [pattern, setPattern] = useState<PatternMatchPayload | null>(null);
  const [isRequestingPermission, setIsRequestingPermission] = useState<boolean>(false);

  const activeTabIdRef = useRef<number | null>(null);
  const activeTabUrlRef = useRef<string>('');
  const statusRef = useRef<BridgeStatus>('loading');
  const connectRequestIdRef = useRef<number>(0);

  const updateStatus = useCallback((nextStatus: BridgeStatus) => {
    statusRef.current = nextStatus;
    setStatus(nextStatus);
  }, []);

  const persistSessionPatch = useCallback(
    (patch: Parameters<typeof setTabSessionState>[1]) => {
      const currentTabId = activeTabIdRef.current;
      if (currentTabId === null) {
        return;
      }
      void setTabSessionState(currentTabId, patch).catch(() => {
        // Не прерываем работу UI, если storage.session временно недоступен
      });
    },
    [],
  );

  const sendToActiveTab = useCallback(
    async <T,>(message: ScopeMessage): Promise<ScopeResponse<T>> => {
      const currentTabId = activeTabIdRef.current;
      if (currentTabId === null) {
        return { ok: false, error: 'Активная вкладка не определена.' };
      }

      const apis = getBrowserApis();
      if (typeof apis.tabs?.sendMessage !== 'function') {
        return { ok: false, error: 'API отправки сообщений вкладке недоступно.' };
      }

      try {
        const raw = await apis.tabs.sendMessage(currentTabId, message);
        return normalizeScopeResponse<T>(raw, 'Не удалось получить корректный ответ от страницы.');
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        if (isPermissionErrorMessage(detail)) {
          updateStatus('no-permission');
          setErrorMessage(detail);
        }
        return { ok: false, error: detail };
      }
    },
    [updateStatus],
  );

  const connectToActiveTab = useCallback(
    async (options?: { silent?: boolean }) => {
      const requestId = ++connectRequestIdRef.current;
      const shouldKeepReady = options?.silent === true && statusRef.current === 'ready';
      if (!shouldKeepReady) {
        updateStatus('loading');
      }
      setErrorMessage(null);

      const apis = getBrowserApis();
      if (typeof apis.tabs?.query !== 'function') {
        if (requestId !== connectRequestIdRef.current) {
          return;
        }
        updateStatus('error');
        setErrorMessage('API вкладок браузера (tabs.query) недоступно.');
        return;
      }

      let activeTab: BrowserTabInfo | undefined;
      try {
        const tabs = await apis.tabs.query({ active: true, currentWindow: true });
        activeTab = tabs[0];
      } catch (error) {
        if (requestId !== connectRequestIdRef.current) {
          return;
        }
        updateStatus('error');
        setErrorMessage(error instanceof Error ? error.message : String(error));
        return;
      }

      if (requestId !== connectRequestIdRef.current) {
        return;
      }

      const nextTabId = typeof activeTab?.id === 'number' ? activeTab.id : null;
      const nextUrl = typeof activeTab?.url === 'string' ? activeTab.url : '';

      activeTabIdRef.current = nextTabId;
      activeTabUrlRef.current = nextUrl;
      setTabId(nextTabId);
      setTabUrl(nextUrl);
      setHostname(extractHostname(nextUrl));
      setOriginPattern(buildOriginPattern(nextUrl));

      if (nextTabId === null || !isInspectablePageUrl(nextUrl)) {
        setSelection(null);
        setPickerActive(false);
        setFloatingPanelOpen(false);
        updateStatus('restricted');
        return;
      }

      // Восстанавливаем сохранённое состояние сессии текущей вкладки (selection — только для того же URL)
      try {
        const session = await getTabSessionState(nextTabId);
        if (requestId !== connectRequestIdRef.current) {
          return;
        }
        setActiveMode(session.activeMode);
        setPickerActive(session.pickerActive);
        setFloatingPanelOpen(session.floatingPanelOpen);
        const canRestoreSelection = !session.url || session.url === nextUrl;
        setSelection(canRestoreSelection ? (session.lastSelection ?? null) : null);
      } catch {
        if (requestId !== connectRequestIdRef.current) {
          return;
        }
        setSelection(null);
        setPickerActive(false);
        setFloatingPanelOpen(false);
      }

      // Проверяем, загружен ли Content Script (PING)
      let isReady = false;
      if (typeof apis.tabs?.sendMessage === 'function') {
        try {
          const pingRaw = await apis.tabs.sendMessage(nextTabId, { type: 'PING' });
          if (requestId !== connectRequestIdRef.current) {
            return;
          }
          const ping = normalizeScopeResponse<{
            ready?: boolean;
            pickerActive?: boolean;
            pickerMode?: 'single' | 'multi';
            floatingPanelOpen?: boolean;
            pattern?: PatternMatchPayload | null;
          }>(pingRaw, 'Нет ответа на PING');
          if (ping.ok) {
            isReady = true;
            if (typeof ping.data?.pickerActive === 'boolean') {
              setPickerActive(ping.data.pickerActive);
            }
            if (ping.data?.pickerMode === 'single' || ping.data?.pickerMode === 'multi') {
              setPickerMode(ping.data.pickerMode);
            }
            if (typeof ping.data?.floatingPanelOpen === 'boolean') {
              setFloatingPanelOpen(ping.data.floatingPanelOpen);
            }
            if (ping.data && 'pattern' in ping.data) {
              setPattern(ping.data.pattern ?? null);
            }
          }
        } catch {
          // Content Script ещё не подключён — попробуем инжектировать
        }
      }

      if (!isReady) {
        if (typeof apis.scripting?.executeScript !== 'function') {
          if (requestId !== connectRequestIdRef.current) {
            return;
          }
          updateStatus('error');
          setErrorMessage('API scripting.executeScript недоступно в текущем окружении.');
          return;
        }

        try {
          await apis.scripting.executeScript({
            target: { tabId: nextTabId },
            files: ['content/index.js'],
          });
          if (requestId !== connectRequestIdRef.current) {
            return;
          }
          setPickerActive(false);
          setFloatingPanelOpen(false);
          isReady = true;
        } catch (error) {
          if (requestId !== connectRequestIdRef.current) {
            return;
          }
          const detail = error instanceof Error ? error.message : String(error);
          if (isPermissionErrorMessage(detail)) {
            updateStatus('no-permission');
            setErrorMessage(null);
          } else {
            updateStatus('error');
            setErrorMessage(`Не удалось подключиться к странице: ${detail}`);
          }
          return;
        }
      }

      if (requestId === connectRequestIdRef.current && isReady) {
        updateStatus('ready');
      }
    },
    [updateStatus],
  );

  useEffect(() => {
    void connectToActiveTab();

    const apis = getBrowserApis();

    const handleRuntimeMessage = (rawMessage: unknown, sender: RuntimeMessageSender) => {
      if (!isScopeMessage(rawMessage)) {
        return;
      }
      const senderTabId = sender?.tab?.id;
      if (
        typeof senderTabId === 'number' &&
        activeTabIdRef.current !== null &&
        senderTabId !== activeTabIdRef.current
      ) {
        return;
      }

      // Фоновый скрипт уже сохраняет события состояния в storage.session,
      // поэтому здесь обновляем только локальное React-состояние.
      if (rawMessage.type === 'ELEMENT_SELECTED') {
        setSelection(rawMessage.payload);
      } else if (rawMessage.type === 'PICKER_STATE_CHANGED') {
        setPickerActive(rawMessage.active);
        if (rawMessage.mode) {
          setPickerMode(rawMessage.mode);
        }
      } else if (rawMessage.type === 'PATTERN_UPDATED') {
        setPattern(rawMessage.payload);
      } else if (rawMessage.type === 'FLOATING_PANEL_STATE_CHANGED') {
        setFloatingPanelOpen(rawMessage.open);
      }
    };

    const handleTabActivated = () => {
      void connectToActiveTab();
    };

    const handleTabUpdated = (
      updatedTabId: number,
      changeInfo: { status?: string; url?: string },
    ) => {
      if (updatedTabId !== activeTabIdRef.current) {
        return;
      }
      if (changeInfo.status === 'complete' || typeof changeInfo.url === 'string') {
        void connectToActiveTab({ silent: true });
      }
    };

    apis.runtime?.onMessage?.addListener?.(handleRuntimeMessage);
    apis.tabs?.onActivated?.addListener?.(handleTabActivated);
    apis.tabs?.onUpdated?.addListener?.(handleTabUpdated);

    return () => {
      apis.runtime?.onMessage?.removeListener?.(handleRuntimeMessage);
      apis.tabs?.onActivated?.removeListener?.(handleTabActivated);
      apis.tabs?.onUpdated?.removeListener?.(handleTabUpdated);
    };
  }, [connectToActiveTab, persistSessionPatch]);

  const setMode = useCallback(
    (mode: ScopeMode) => {
      setActiveMode(mode);
      persistSessionPatch({ activeMode: mode });
    },
    [persistSessionPatch],
  );

  const startPicker = useCallback(async () => {
    const res = await sendToActiveTab<{ active: boolean }>({ type: 'START_PICKER' });
    if (res.ok) {
      setPickerActive(true);
      setPickerMode('single');
    }
  }, [sendToActiveTab]);

  const stopPicker = useCallback(async () => {
    const res = await sendToActiveTab<{ active: boolean }>({ type: 'STOP_PICKER' });
    if (res.ok) {
      setPickerActive(false);
    }
  }, [sendToActiveTab]);

  const startPatternPicker = useCallback(async () => {
    const res = await sendToActiveTab<{ active: boolean; pattern?: PatternMatchPayload | null }>({
      type: 'START_PATTERN_PICKER',
    });
    if (res.ok) {
      setPickerActive(true);
      setPickerMode('multi');
      if (res.data && 'pattern' in res.data) {
        setPattern(res.data.pattern ?? null);
      }
    }
  }, [sendToActiveTab]);

  const stopPatternPicker = useCallback(async () => {
    const res = await sendToActiveTab<{ active: boolean; pattern?: PatternMatchPayload | null }>({
      type: 'STOP_PATTERN_PICKER',
    });
    if (res.ok) {
      setPickerActive(false);
      if (res.data && 'pattern' in res.data) {
        setPattern(res.data.pattern ?? null);
      }
    }
  }, [sendToActiveTab]);

  const removePatternSample = useCallback(
    async (nodePath: number[]) => {
      const res = await sendToActiveTab<PatternMatchPayload | null>({
        type: 'REMOVE_PATTERN_SAMPLE',
        nodePath,
      });
      if (res.ok) {
        setPattern(res.data ?? null);
      }
    },
    [sendToActiveTab],
  );

  const clearPatternSamples = useCallback(async () => {
    const res = await sendToActiveTab<PatternMatchPayload | null>({
      type: 'CLEAR_PATTERN_SAMPLES',
    });
    if (res.ok) {
      setPattern(null);
    }
  }, [sendToActiveTab]);

  const applyPatternCandidate = useCallback(
    async (selector: string) => {
      const res = await sendToActiveTab<PatternMatchPayload>({
        type: 'APPLY_PATTERN_CANDIDATE',
        selector,
      });
      if (res.ok) {
        setPattern(res.data);
      }
      return res;
    },
    [sendToActiveTab],
  );

  const selectByPath = useCallback(
    async (nodePath: number[]) => {
      const res = await sendToActiveTab<InspectPayload>({
        type: 'SELECT_BY_PATH',
        nodePath,
      });
      if (res.ok) {
        setSelection(res.data);
        persistSessionPatch({
          lastSelection: res.data,
          ...(activeTabUrlRef.current ? { url: activeTabUrlRef.current } : {}),
        });
      }
    },
    [sendToActiveTab, persistSessionPatch],
  );

  const hoverByPath = useCallback(
    async (nodePath: number[] | null) => {
      await sendToActiveTab({ type: 'HOVER_BY_PATH', nodePath });
    },
    [sendToActiveTab],
  );

  const highlightSelector = useCallback(
    async (params: {
      selector: string;
      selectorType: SelectorType;
      scopeSelector?: string;
      excludeSelector?: string;
    }) => {
      return sendToActiveTab<{ totalMatched: number }>({
        type: 'HIGHLIGHT_SELECTOR',
        selector: params.selector,
        selectorType: params.selectorType,
        scopeSelector: params.scopeSelector,
        excludeSelector: params.excludeSelector,
      });
    },
    [sendToActiveTab],
  );

  const clearHighlights = useCallback(async () => {
    await sendToActiveTab({ type: 'CLEAR_HIGHLIGHTS' });
  }, [sendToActiveTab]);

  const discoverInSelection = useCallback(
    async (nodePath?: number[]) => {
      return sendToActiveTab<DiscoverPayload>({
        type: 'DISCOVER_IN_SELECTION',
        nodePath,
      });
    },
    [sendToActiveTab],
  );

  const runRule = useCallback(
    async (rule: ExtractionRule) => {
      return sendToActiveTab<RulePreviewResult>({
        type: 'RUN_RULE',
        rule,
      });
    },
    [sendToActiveTab],
  );

  const runSchema = useCallback(
    async (schema: ExtractionSchema) => {
      return sendToActiveTab<Record<string, RulePreviewResult>>({
        type: 'RUN_SCHEMA',
        schema,
      });
    },
    [sendToActiveTab],
  );

  const toggleFloatingPanel = useCallback(
    async (open?: boolean) => {
      const targetState = open ?? !floatingPanelOpen;
      const res = await sendToActiveTab<{ open?: boolean }>({
        type: 'TOGGLE_FLOATING_PANEL',
        open: targetState,
      });
      if (res.ok) {
        const nextOpen = typeof res.data?.open === 'boolean' ? res.data.open : targetState;
        setFloatingPanelOpen(nextOpen);
        persistSessionPatch({ floatingPanelOpen: nextOpen });
      }
    },
    [floatingPanelOpen, sendToActiveTab, persistSessionPatch],
  );

  /**
   * Синхронно запускает `permissions.request` в обработчике пользовательского клика
   * (без предшествующего `await`, чтобы не потерять user gesture).
   */
  const requestOriginPermission = useCallback(() => {
    if (!originPattern) {
      return;
    }

    const apis = getBrowserApis();
    if (typeof apis.permissions?.request !== 'function') {
      setErrorMessage('API запроса разрешений (permissions.request) недоступно.');
      return;
    }

    const requestPromise = apis.permissions.request({
      origins: ['http://*/*', 'https://*/*'],
    });
    setIsRequestingPermission(true);
    setErrorMessage(null);

    void Promise.resolve(requestPromise)
      .then((granted) => {
        setIsRequestingPermission(false);
        if (granted) {
          void connectToActiveTab();
        } else {
          setErrorMessage('Разрешение не было выдано. Нажмите кнопку снова, чтобы повторить.');
        }
      })
      .catch((error) => {
        setIsRequestingPermission(false);
        setErrorMessage(error instanceof Error ? error.message : String(error));
      });
  }, [originPattern, connectToActiveTab]);

  const reconnect = useCallback(() => connectToActiveTab(), [connectToActiveTab]);

  return {
    status,
    tabId,
    tabUrl,
    hostname,
    originPattern,
    errorMessage,
    activeMode,
    pickerActive,
    pickerMode,
    floatingPanelOpen,
    selection,
    pattern,
    isRequestingPermission,
    setMode,
    reconnect,
    startPicker,
    stopPicker,
    startPatternPicker,
    stopPatternPicker,
    removePatternSample,
    clearPatternSamples,
    applyPatternCandidate,
    selectByPath,
    hoverByPath,
    highlightSelector,
    clearHighlights,
    discoverInSelection,
    runRule,
    runSchema,
    toggleFloatingPanel,
    requestOriginPermission,
  };
}
