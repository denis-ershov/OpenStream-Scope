import type Browser from 'webextension-polyfill';

type BrowserApi = typeof Browser;

/**
 * Возвращает активный объект WebExtension API (`browser` в Firefox или `chrome` в Chrome MV3).
 * В тестовом окружении Node/Vitest, где глобальные объекты расширения могут отсутствовать,
 * возвращает пустой объект-заглушку, предотвращая падение при импорте модуля.
 */
function resolveRuntimeBrowser(): BrowserApi {
  const globalScope = globalThis as Record<string, unknown>;
  const candidate = globalScope['browser'] ?? globalScope['chrome'];
  if (candidate && typeof candidate === 'object') {
    return candidate as BrowserApi;
  }
  return {} as BrowserApi;
}

/**
 * Типизированная кросс-браузерная обёртка над WebExtension API.
 * Использует Proxy, чтобы динамически обращаться к текущему `globalThis.browser` / `globalThis.chrome`
 * (включая моки в Vitest) и не падать при импорте вне контекста расширения.
 *
 * Важно: при обработке асинхронных сообщений через нативный Chrome MV3 `runtime.onMessage`
 * (без обёртки polyfill для слушателей) обработчик обязан вызывать `sendResponse(...)`
 * и синхронно возвращать `true` (`return true`), чтобы канал ответа оставался открытым.
 */
export const extBrowser: BrowserApi = new Proxy({} as BrowserApi, {
  get(_target, prop) {
    const api = resolveRuntimeBrowser() as unknown as Record<PropertyKey, unknown>;
    const value = Reflect.get(api, prop, api);
    if (typeof value === 'function') {
      return value.bind(api);
    }
    return value;
  },
  has(_target, prop) {
    const api = resolveRuntimeBrowser() as unknown as Record<PropertyKey, unknown>;
    return prop in api;
  },
  ownKeys() {
    const api = resolveRuntimeBrowser() as unknown as Record<PropertyKey, unknown>;
    return Reflect.ownKeys(api);
  },
  getOwnPropertyDescriptor(_target, prop) {
    const api = resolveRuntimeBrowser() as unknown as Record<PropertyKey, unknown>;
    return Object.getOwnPropertyDescriptor(api, prop);
  },
});

/**
 * Проверяет, доступен ли Chrome Side Panel API (`chrome.sidePanel.open`).
 * В Firefox MV3 вместо него используется `sidebar_action`.
 */
export function isChromeSidePanelAvailable(): boolean {
  const globalScope = globalThis as Record<string, unknown>;
  const chromeApi = globalScope['chrome'] as
    | { sidePanel?: { open?: unknown } }
    | undefined;
  return Boolean(chromeApi?.sidePanel && typeof chromeApi.sidePanel.open === 'function');
}
