import { extBrowser } from './browser';
import { validateExtractionSchema } from './schema-validation';
import type { ExtractionSchema, ScopeMode, TabSessionState } from './types';

/** Ключ хранения списка пользовательских схем правил в `storage.local`. */
export const SCHEMAS_STORAGE_KEY = 'openstream_scope_schemas_v1';

/** Префикс ключей эфемерного состояния вкладок в `storage.session` (с фоллбэком на `storage.local`). */
export const SESSION_STATE_PREFIX = 'openstream_scope_tab_';

const VALID_SCOPE_MODES: ReadonlySet<ScopeMode> = new Set(['inspect', 'discover', 'rules']);

/** Очереди последовательных операций чтения-записи состояния сессии по идентификатору вкладки. */
const tabSessionQueues = new Map<number, Promise<unknown>>();

function enqueueTabSessionOperation<T>(tabId: number, operation: () => Promise<T>): Promise<T> {
  const previous = tabSessionQueues.get(tabId) ?? Promise.resolve();
  const current = previous.catch(() => undefined).then(() => operation());
  const cleanup = current.then(
    () => undefined,
    () => undefined,
  );
  tabSessionQueues.set(tabId, cleanup);
  void cleanup.finally(() => {
    if (tabSessionQueues.get(tabId) === cleanup) {
      tabSessionQueues.delete(tabId);
    }
  });
  return current;
}

interface AsyncStorageArea {
  get: (keys?: string | string[] | Record<string, unknown> | null) => Promise<Record<string, unknown>>;
  set: (items: Record<string, unknown>) => Promise<void>;
  remove: (keys: string | string[]) => Promise<void>;
}

function isStorageArea(candidate: unknown): candidate is AsyncStorageArea {
  if (!candidate || typeof candidate !== 'object') {
    return false;
  }
  const area = candidate as Record<string, unknown>;
  return (
    typeof area['get'] === 'function' &&
    typeof area['set'] === 'function' &&
    typeof area['remove'] === 'function'
  );
}

function getLocalStorageArea(): AsyncStorageArea {
  const storage = extBrowser.storage as unknown as { local?: unknown } | undefined;
  if (isStorageArea(storage?.local)) {
    return storage.local;
  }
  throw new Error('Локальное хранилище расширения (storage.local) недоступно.');
}

function getSessionStorageArea(): AsyncStorageArea {
  const storage = extBrowser.storage as unknown as
    | { session?: unknown; local?: unknown }
    | undefined;
  if (isStorageArea(storage?.session)) {
    return storage.session;
  }
  if (isStorageArea(storage?.local)) {
    return storage.local;
  }
  throw new Error('Хранилище сессии расширения (storage.session / storage.local) недоступно.');
}

function createDefaultTabSessionState(): TabSessionState {
  return {
    activeMode: 'inspect',
    pickerActive: false,
    floatingPanelOpen: false,
  };
}

function normalizeTabSessionState(raw: unknown): TabSessionState {
  const defaults = createDefaultTabSessionState();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return defaults;
  }

  const record = raw as Record<string, unknown>;
  const activeMode =
    typeof record['activeMode'] === 'string' &&
    VALID_SCOPE_MODES.has(record['activeMode'] as ScopeMode)
      ? (record['activeMode'] as ScopeMode)
      : defaults.activeMode;

  const pickerActive =
    typeof record['pickerActive'] === 'boolean' ? record['pickerActive'] : defaults.pickerActive;

  const floatingPanelOpen =
    typeof record['floatingPanelOpen'] === 'boolean'
      ? record['floatingPanelOpen']
      : defaults.floatingPanelOpen;

  const state: TabSessionState = {
    activeMode,
    pickerActive,
    floatingPanelOpen,
  };

  if (record['lastSelection'] && typeof record['lastSelection'] === 'object') {
    state.lastSelection = record['lastSelection'] as TabSessionState['lastSelection'];
  }

  if (typeof record['url'] === 'string' && record['url'].length > 0) {
    state.url = record['url'];
  }

  return state;
}

/**
 * Проверяет, соответствует ли URL шаблону домена:
 * - пустой паттерн (`undefined`, `""`, пробелы, `"*"`) — подходит для любого сайта;
 * - `example.com` — точное совпадение хоста без учёта регистра;
 * - `*.example.com` — сам домен `example.com` и любые его поддомены.
 */
export function matchesDomainPattern(url: string, pattern?: string): boolean {
  const normalizedPattern = typeof pattern === 'string' ? pattern.trim().toLowerCase() : '';
  if (normalizedPattern.length === 0 || normalizedPattern === '*') {
    return true;
  }

  let hostname: string;
  try {
    hostname = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }

  if (hostname.length === 0) {
    return false;
  }

  if (normalizedPattern.startsWith('*.')) {
    const baseDomain = normalizedPattern.slice(2);
    if (baseDomain.length === 0) {
      return false;
    }
    return hostname === baseDomain || hostname.endsWith(`.${baseDomain}`);
  }

  return hostname === normalizedPattern;
}

/**
 * Возвращает список всех валидных сохранённых схем правил из `storage.local`.
 */
export async function listSchemas(): Promise<ExtractionSchema[]> {
  const storage = getLocalStorageArea();
  const data = await storage.get(SCHEMAS_STORAGE_KEY);
  const rawList = data[SCHEMAS_STORAGE_KEY];

  if (!Array.isArray(rawList)) {
    return [];
  }

  const validSchemas: ExtractionSchema[] = [];
  for (const item of rawList) {
    const validated = validateExtractionSchema(item);
    if (validated.ok) {
      validSchemas.push(validated.data);
    }
  }
  return validSchemas;
}

/**
 * Возвращает список сохранённых схем, подходящих под указанный URL страницы.
 */
export async function listSchemasForUrl(url: string): Promise<ExtractionSchema[]> {
  const schemas = await listSchemas();
  return schemas.filter((schema) => matchesDomainPattern(url, schema.domainPattern));
}

/**
 * Валидирует схему через `validateExtractionSchema`, обновляет `updatedAt`
 * и сохраняет её в `storage.local` (создаёт новую или заменяет существующую по `id`).
 */
export async function saveSchema(schema: ExtractionSchema): Promise<ExtractionSchema> {
  const validated = validateExtractionSchema(schema);
  if (!validated.ok) {
    throw new Error(`Некорректная схема правил: ${validated.errors.join(' ')}`);
  }

  const storage = getLocalStorageArea();
  const existingList = await listSchemas();
  const existingIndex = existingList.findIndex((item) => item.id === validated.data.id);
  const existingItem = existingIndex >= 0 ? existingList[existingIndex] : undefined;

  const now = new Date().toISOString();
  const normalizedSchema: ExtractionSchema = {
    ...validated.data,
    createdAt: validated.data.createdAt ?? existingItem?.createdAt ?? now,
    updatedAt: now,
  };

  const nextList = [...existingList];
  if (existingIndex >= 0) {
    nextList[existingIndex] = normalizedSchema;
  } else {
    nextList.push(normalizedSchema);
  }

  await storage.set({ [SCHEMAS_STORAGE_KEY]: nextList });
  return normalizedSchema;
}

/**
 * Удаляет схему из `storage.local` по её идентификатору `id`.
 * Возвращает `true`, если схема была найдена и удалена, иначе `false`.
 */
export async function deleteSchema(id: string): Promise<boolean> {
  const storage = getLocalStorageArea();
  const existingList = await listSchemas();
  const nextList = existingList.filter((item) => item.id !== id);

  if (nextList.length === existingList.length) {
    return false;
  }

  await storage.set({ [SCHEMAS_STORAGE_KEY]: nextList });
  return true;
}

/**
 * Читает эфемерное состояние сессии вкладки из `storage.session`
 * (или `storage.local`, если `storage.session` недоступен).
 */
export async function getTabSessionState(tabId: number): Promise<TabSessionState> {
  const storage = getSessionStorageArea();
  const key = `${SESSION_STATE_PREFIX}${tabId}`;
  const data = await storage.get(key);
  return normalizeTabSessionState(data[key]);
}

/**
 * Частично обновляет состояние сессии вкладки в `storage.session`
 * (или `storage.local`, если `storage.session` недоступен).
 */
export async function setTabSessionState(
  tabId: number,
  patch: Partial<TabSessionState>,
): Promise<TabSessionState> {
  return enqueueTabSessionOperation(tabId, async () => {
    const storage = getSessionStorageArea();
    const key = `${SESSION_STATE_PREFIX}${tabId}`;
    const current = await getTabSessionState(tabId);
    const next = normalizeTabSessionState({ ...current, ...patch });
    await storage.set({ [key]: next });
    return next;
  });
}

/**
 * Удаляет сохранённое состояние сессии закрытой вкладки.
 */
export async function clearTabSessionState(tabId: number): Promise<void> {
  return enqueueTabSessionOperation(tabId, async () => {
    const storage = getSessionStorageArea();
    const key = `${SESSION_STATE_PREFIX}${tabId}`;
    await storage.remove(key);
  });
}
