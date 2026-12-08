import type { ExtractionResultItem } from '../../shared/types';
import { getElementNodePath, isScopeInternalElement } from '../dom/inspector';
import type { ExtractorContext, ExtractorPlugin } from './registry';

/**
 * Лимит элементов по умолчанию при автоматическом сборе данных в контейнере.
 */
export const DEFAULT_DISCOVER_LIMIT = 200;

const CONTROL_CHARS_PATTERN = /[\u0000-\u001F\u007F]/g;
const DANGEROUS_SCHEME_PATTERN = /^(?:javascript|vbscript):/i;
const DANGEROUS_DATA_HTML_PATTERN = /^data:\s*text\/html(?:$|[;,/\s])/i;
const DATA_HTML_PATH_PATTERN = /^text\/html(?:$|[;,/\s])/i;

/**
 * Нормализует пробельные символы в тексте и удаляет краевые отступы.
 */
export function normalizeExtractedText(raw: string | null | undefined): string {
  if (typeof raw !== 'string') {
    return '';
  }
  return raw.replace(/\s+/g, ' ').trim();
}

/**
 * Применяет ограничение количества элементов, сохраняя поддержку `Infinity`.
 */
export function sliceItemsWithLimit<T>(
  items: readonly T[],
  limit?: number,
  defaultLimit = DEFAULT_DISCOVER_LIMIT,
): T[] {
  if (limit === undefined) {
    return items.slice(0, defaultLimit);
  }
  if (limit === Number.POSITIVE_INFINITY) {
    return items.slice();
  }
  if (typeof limit !== 'number' || Number.isNaN(limit)) {
    return items.slice(0, defaultLimit);
  }
  if (!Number.isFinite(limit)) {
    return limit > 0 ? items.slice() : [];
  }
  const safeLimit = Math.max(0, Math.floor(limit));
  return items.slice(0, safeLimit);
}

/**
 * Безопасно разрешает относительный или абсолютный URL относительно `baseUrl`.
 * Отклоняет опасные протоколы (`javascript:`, `vbscript:`, `data:text/html`) и пустые значения.
 */
export function resolveSafeUrl(rawUrl: string, baseUrl: string): string | null {
  if (typeof rawUrl !== 'string') {
    return null;
  }

  // Удаляем управляющие ASCII-символы, которыми часто маскируют `javascript:`
  const cleaned = rawUrl.replace(CONTROL_CHARS_PATTERN, '').trim();
  if (cleaned.length === 0) {
    return null;
  }

  if (DANGEROUS_SCHEME_PATTERN.test(cleaned) || DANGEROUS_DATA_HTML_PATTERN.test(cleaned)) {
    return null;
  }

  let parsed: URL | null = null;
  try {
    parsed = baseUrl && baseUrl.trim().length > 0 ? new URL(cleaned, baseUrl) : new URL(cleaned);
  } catch {
    try {
      parsed = new URL(cleaned);
    } catch {
      return null;
    }
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol === 'javascript:' || protocol === 'vbscript:') {
    return null;
  }

  if (protocol === 'data:') {
    const dataBody = parsed.pathname.trim();
    if (DATA_HTML_PATH_PATTERN.test(dataBody) || DANGEROUS_DATA_HTML_PATTERN.test(parsed.href)) {
      return null;
    }
  }

  return parsed.href;
}

function findTargetLinkElement(el: Element): Element | null {
  const tag = el.tagName.toLowerCase();
  if (tag === 'a' || tag === 'area') {
    return el;
  }

  const candidates = el.querySelectorAll('a[href], area[href]');
  for (let i = 0; i < candidates.length; i++) {
    const candidate = candidates[i];
    if (candidate && !isScopeInternalElement(candidate)) {
      return candidate;
    }
  }

  return null;
}

/**
 * Плагин извлечения безопасных ссылок из `<a>`/`<area>` или ближайшей вложенной ссылки.
 */
export const linkExtractorPlugin: ExtractorPlugin = {
  type: 'link',
  extract(el: Element, ctx: ExtractorContext): ExtractionResultItem | null {
    if (!el || isScopeInternalElement(el)) {
      return null;
    }

    const targetEl = findTargetLinkElement(el);
    if (!targetEl) {
      return null;
    }

    const rawHref = targetEl.getAttribute('href');
    if (rawHref === null) {
      return null;
    }

    const resolvedUrl = resolveSafeUrl(rawHref, ctx.baseUrl);
    if (!resolvedUrl) {
      return null;
    }

    const label =
      normalizeExtractedText(targetEl.textContent) ||
      normalizeExtractedText(targetEl.getAttribute('aria-label')) ||
      normalizeExtractedText(targetEl.getAttribute('title'));

    const item: ExtractionResultItem = {
      value: resolvedUrl,
      href: resolvedUrl,
      tag: targetEl.tagName.toLowerCase(),
      nodePath: getElementNodePath(targetEl),
    };

    if (label.length > 0) {
      item.label = label;
    }

    return item;
  },
};

/**
 * Находит все уникальные безопасные ссылки `a[href]` внутри контейнера `container`,
 * исключая внутренний Shadow DOM хост `[data-openstream-scope-root]`.
 */
export function discoverLinksInContainer(
  container: Element,
  baseUrl: string,
  limit?: number,
): { items: ExtractionResultItem[]; total: number } {
  if (!container || isScopeInternalElement(container)) {
    return { items: [], total: 0 };
  }

  const anchors: Element[] = [];
  if (container.matches('a[href]')) {
    anchors.push(container);
  }
  const nested = container.querySelectorAll('a[href]');
  for (let i = 0; i < nested.length; i++) {
    const el = nested[i];
    if (el) {
      anchors.push(el);
    }
  }

  const seenHrefs = new Set<string>();
  const uniqueItems: ExtractionResultItem[] = [];

  for (const anchor of anchors) {
    if (isScopeInternalElement(anchor)) {
      continue;
    }

    const extracted = linkExtractorPlugin.extract(anchor, { baseUrl });
    if (!extracted || !extracted.href || seenHrefs.has(extracted.href)) {
      continue;
    }

    seenHrefs.add(extracted.href);
    uniqueItems.push(extracted);
  }

  return {
    items: sliceItemsWithLimit(uniqueItems, limit),
    total: uniqueItems.length,
  };
}
