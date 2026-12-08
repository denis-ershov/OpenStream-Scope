import type { DiscoverPayload, ExtractionResultItem } from '../../shared/types';
import { getElementNodePath, isScopeInternalElement } from '../dom/inspector';
import {
  discoverLinksInContainer,
  normalizeExtractedText,
  resolveSafeUrl,
  sliceItemsWithLimit,
} from './link-extractor';
import type { ExtractorContext, ExtractorPlugin } from './registry';

const MAX_HTML_SIZE_BYTES = 50 * 1024;
const HTML_TRUNCATION_MARKER = '\n<!-- [обрезано: превышен лимит 50 КБ] -->';

const TEXT_NODE = 3;
const ELEMENT_NODE = 1;
const FORBIDDEN_ATTR_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const SKIPPED_TEXT_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'svg',
  'a',
  'area',
  'img',
]);
const BLOCK_TEXT_TAGS = new Set([
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'p',
  'li',
  'blockquote',
  'figcaption',
  'dt',
  'dd',
  'pre',
  'summary',
  'td',
  'th',
]);

function extractFirstSrcsetUrl(rawSrcset: string | null): string | null {
  if (!rawSrcset) {
    return null;
  }

  const trimmed = rawSrcset.trim();
  if (trimmed.length === 0) {
    return null;
  }

  if (/^data:/i.test(trimmed)) {
    const match = trimmed.match(/^(data:[^\s]+)/i);
    return match?.[1] ?? null;
  }

  // Первый кандидат до запятой, затем URL до дескриптора ширины/плотности (400w, 2x)
  const firstCandidate = trimmed.split(',')[0]?.trim() ?? '';
  const urlPart = firstCandidate.split(/\s+/)[0]?.trim() ?? '';
  return urlPart.length > 0 ? urlPart : null;
}

function truncateHtmlSafe(rawHtml: string): string {
  const encoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  const currentSize = encoder ? encoder.encode(rawHtml).byteLength : rawHtml.length;

  if (currentSize <= MAX_HTML_SIZE_BYTES) {
    return rawHtml;
  }

  if (!encoder) {
    return `${rawHtml.slice(0, MAX_HTML_SIZE_BYTES)}${HTML_TRUNCATION_MARKER}`;
  }

  // Подбираем срез по символам так, чтобы итоговый UTF-8 размер с маркером не превышал 50 КБ
  const markerBytes = encoder.encode(HTML_TRUNCATION_MARKER).byteLength;
  const budget = Math.max(0, MAX_HTML_SIZE_BYTES - markerBytes);

  let low = 0;
  let high = Math.min(rawHtml.length, budget);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const byteLen = encoder.encode(rawHtml.slice(0, mid)).byteLength;
    if (byteLen <= budget) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  // Не разрываем суррогатную пару UTF-16 на границе среза
  if (low > 0) {
    const lastCode = rawHtml.charCodeAt(low - 1);
    if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
      low -= 1;
    }
  }

  return `${rawHtml.slice(0, low)}${HTML_TRUNCATION_MARKER}`;
}

function hasDirectNonWhitespaceText(el: Element): boolean {
  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child && child.nodeType === TEXT_NODE && (child.textContent ?? '').trim().length > 0) {
      return true;
    }
  }
  return false;
}

/**
 * Плагин извлечения изображений (`src` или первый URL из `srcset`) с безопасным разрешением URL.
 */
export const imageExtractorPlugin: ExtractorPlugin = {
  type: 'image',
  extract(el: Element, ctx: ExtractorContext): ExtractionResultItem | null {
    if (!el || isScopeInternalElement(el)) {
      return null;
    }

    let targetEl: Element = el;
    if (el.tagName.toLowerCase() === 'picture') {
      const nestedImg = el.querySelector('img');
      if (nestedImg && !isScopeInternalElement(nestedImg)) {
        targetEl = nestedImg;
      }
    }

    const rawSrc = targetEl.getAttribute('src');
    const candidateUrl =
      rawSrc !== null && rawSrc.trim().length > 0
        ? rawSrc
        : extractFirstSrcsetUrl(targetEl.getAttribute('srcset'));

    if (!candidateUrl) {
      return null;
    }

    const resolvedUrl = resolveSafeUrl(candidateUrl, ctx.baseUrl);
    if (!resolvedUrl) {
      return null;
    }

    const alt = normalizeExtractedText(targetEl.getAttribute('alt'));
    const item: ExtractionResultItem = {
      value: resolvedUrl,
      src: resolvedUrl,
      tag: targetEl.tagName.toLowerCase(),
      nodePath: getElementNodePath(targetEl),
    };

    if (alt.length > 0) {
      item.label = alt;
    }

    return item;
  },
};

/**
 * Плагин извлечения нормализованного текста из элемента (пропускает пустые строки).
 */
export const textExtractorPlugin: ExtractorPlugin = {
  type: 'text',
  extract(el: Element): ExtractionResultItem | null {
    if (!el || isScopeInternalElement(el)) {
      return null;
    }

    const text = normalizeExtractedText(el.textContent);
    if (text.length === 0) {
      return null;
    }

    return {
      value: text,
      tag: el.tagName.toLowerCase(),
      nodePath: getElementNodePath(el),
    };
  },
};

/**
 * Плагин извлечения значения конкретного HTML-атрибута `ctx.attributeName`.
 */
export const attributeExtractorPlugin: ExtractorPlugin = {
  type: 'attribute',
  extract(el: Element, ctx: ExtractorContext): ExtractionResultItem | null {
    if (!el || isScopeInternalElement(el)) {
      return null;
    }

    const attrName = ctx.attributeName?.trim();
    if (!attrName) {
      return null;
    }

    const attrValue = el.getAttribute(attrName);
    if (attrValue === null) {
      return null;
    }

    return {
      value: attrValue,
      label: attrName,
      tag: el.tagName.toLowerCase(),
      nodePath: getElementNodePath(el),
    };
  },
};

/**
 * Плагин извлечения одного `data-*` атрибута (если задан `ctx.attributeName`)
 * или словаря всех `data-*` атрибутов элемента.
 */
export const dataAttributeExtractorPlugin: ExtractorPlugin = {
  type: 'data-attribute',
  extract(el: Element, ctx: ExtractorContext): ExtractionResultItem | null {
    if (!el || isScopeInternalElement(el)) {
      return null;
    }

    const rawAttrName = ctx.attributeName?.trim();
    if (rawAttrName) {
      const normalizedName = rawAttrName.toLowerCase().startsWith('data-')
        ? rawAttrName
        : `data-${rawAttrName}`;
      const value = el.getAttribute(rawAttrName) ?? el.getAttribute(normalizedName);
      if (value === null) {
        return null;
      }

      return {
        value,
        label: normalizedName,
        tag: el.tagName.toLowerCase(),
        nodePath: getElementNodePath(el),
      };
    }

    const dataMap: Record<string, string> = {};
    let count = 0;

    for (let i = 0; i < el.attributes.length; i++) {
      const attr = el.attributes[i];
      if (!attr || !attr.name.toLowerCase().startsWith('data-')) {
        continue;
      }
      if (FORBIDDEN_ATTR_KEYS.has(attr.name)) {
        continue;
      }
      Object.defineProperty(dataMap, attr.name, {
        value: attr.value,
        enumerable: true,
        configurable: true,
        writable: true,
      });
      count++;
    }

    if (count === 0) {
      return null;
    }

    return {
      value: dataMap,
      tag: el.tagName.toLowerCase(),
      nodePath: getElementNodePath(el),
    };
  },
};

/**
 * Плагин извлечения сырого `outerHTML` элемента в виде строки (без исполнения),
 * с безопасной обрезкой свыше 50 КБ.
 */
export const htmlExtractorPlugin: ExtractorPlugin = {
  type: 'html',
  extract(el: Element): ExtractionResultItem | null {
    if (!el || isScopeInternalElement(el)) {
      return null;
    }

    const rawHtml = el.outerHTML;
    if (!rawHtml) {
      return null;
    }

    return {
      value: truncateHtmlSafe(rawHtml),
      tag: el.tagName.toLowerCase(),
      nodePath: getElementNodePath(el),
    };
  },
};

function discoverImagesInContainer(
  container: Element,
  baseUrl: string,
  limit?: number,
): { items: ExtractionResultItem[]; total: number } {
  const candidates: Element[] = [];
  if (container.matches('img, picture')) {
    candidates.push(container);
  }
  const nested = container.querySelectorAll('img');
  for (let i = 0; i < nested.length; i++) {
    const el = nested[i];
    if (el) {
      candidates.push(el);
    }
  }

  const seenSrcs = new Set<string>();
  const uniqueImages: ExtractionResultItem[] = [];

  for (const imgEl of candidates) {
    if (isScopeInternalElement(imgEl)) {
      continue;
    }
    const item = imageExtractorPlugin.extract(imgEl, { baseUrl });
    if (!item || !item.src || seenSrcs.has(item.src)) {
      continue;
    }
    seenSrcs.add(item.src);
    uniqueImages.push(item);
  }

  return {
    items: sliceItemsWithLimit(uniqueImages, limit),
    total: uniqueImages.length,
  };
}

function discoverTextsInContainer(
  container: Element,
  baseUrl: string,
  limit?: number,
): { items: ExtractionResultItem[]; total: number } {
  const seenTexts = new Set<string>();
  const uniqueTexts: ExtractionResultItem[] = [];

  function walk(el: Element, insideCollectedBlock: boolean): void {
    if (isScopeInternalElement(el)) {
      return;
    }

    const tag = el.tagName.toLowerCase();
    if (SKIPPED_TEXT_TAGS.has(tag)) {
      return;
    }

    const isBlockTag = BLOCK_TEXT_TAGS.has(tag);
    let collectedHere = false;

    if (isBlockTag || (!insideCollectedBlock && hasDirectNonWhitespaceText(el))) {
      const item = textExtractorPlugin.extract(el, { baseUrl });
      if (item && typeof item.value === 'string' && !seenTexts.has(item.value)) {
        seenTexts.add(item.value);
        uniqueTexts.push(item);
        collectedHere = isBlockTag;
      }
    }

    const nextBlockState = insideCollectedBlock || collectedHere;
    for (let i = 0; i < el.children.length; i++) {
      const child = el.children[i];
      if (child && child.nodeType === ELEMENT_NODE) {
        walk(child, nextBlockState);
      }
    }
  }

  walk(container, false);

  return {
    items: sliceItemsWithLimit(uniqueTexts, limit),
    total: uniqueTexts.length,
  };
}

/**
 * Автоматически собирает ссылки, изображения и текстовые блоки внутри выбранного контейнера
 * для вкладки Discover, исключая внутренний Shadow DOM хост `[data-openstream-scope-root]`.
 */
export function discoverInContainer(
  container: Element,
  baseUrl: string,
  limit?: number,
): DiscoverPayload {
  if (!container || isScopeInternalElement(container)) {
    return {
      links: [],
      images: [],
      texts: [],
      totalLinks: 0,
      totalImages: 0,
      totalTexts: 0,
    };
  }

  const linksResult = discoverLinksInContainer(container, baseUrl, limit);
  const imagesResult = discoverImagesInContainer(container, baseUrl, limit);
  const textsResult = discoverTextsInContainer(container, baseUrl, limit);

  return {
    links: linksResult.items,
    images: imagesResult.items,
    texts: textsResult.items,
    totalLinks: linksResult.total,
    totalImages: imagesResult.total,
    totalTexts: textsResult.total,
  };
}
