import type {
  ExtractionResultItem,
  ExtractorType,
  PatternMatchPayload,
  PatternSampleSummary,
  SelectorCandidate,
} from '../../shared/types';
import {
  getElementNodePath,
  inspectElement,
  isScopeInternalElement,
} from '../dom/inspector';
import { imageExtractorPlugin, textExtractorPlugin } from '../extractors/basic-extractors';
import { linkExtractorPlugin } from '../extractors/link-extractor';
import { escapeCssIdent, isStableClass, isStableId } from '../selectors/css-generator';
import { evaluateSelector } from '../selectors/evaluator';
import { escapeXPathLiteral } from '../selectors/xpath-generator';

const DEFAULT_PREVIEW_LIMIT = 200;
const SEMANTIC_ATTRIBUTES = ['itemprop', 'role', 'data-type', 'name'] as const;
const ANCHOR_ATTRIBUTES = ['data-testid', 'data-qa', 'data-cy'] as const;

export interface PatternMatchOptions {
  baseUrl?: string;
  limit?: number;
}

export type PatternMatchResult =
  | { ok: true; payload: PatternMatchPayload; matchedElements: Element[] }
  | { ok: false; error: string };

interface ScoredCandidate {
  candidate: SelectorCandidate;
  elements: Element[];
  score: number;
}

function getTagLower(el: Element): string {
  return el.tagName.toLowerCase();
}

function getStableClasses(el: Element): string[] {
  const raw = el.getAttribute('class');
  if (!raw) {
    return [];
  }
  const seen = new Set<string>();
  const result: string[] = [];
  for (const token of raw.trim().split(/\s+/)) {
    if (token && !seen.has(token) && isStableClass(token)) {
      seen.add(token);
      result.push(token);
    }
  }
  return result;
}

function intersectStrings(lists: string[][]): string[] {
  const first = lists[0];
  if (!first || first.length === 0) {
    return [];
  }
  return first.filter((item) => lists.every((list) => list.includes(item)));
}

function getAncestorsChain(el: Element): Element[] {
  const chain: Element[] = [];
  let current: Element | null = el;
  while (current) {
    chain.unshift(current);
    current = current.parentElement;
  }
  return chain;
}

function findLowestCommonAncestor(elements: Element[], doc: Document): Element {
  const first = elements[0];
  if (!first) {
    return doc.body ?? doc.documentElement;
  }
  if (elements.length === 1) {
    return first.parentElement ?? doc.body ?? doc.documentElement;
  }

  const chains = elements.map(getAncestorsChain);
  const minLen = Math.min(...chains.map((chain) => chain.length));
  let lca: Element = doc.body ?? doc.documentElement;

  for (let i = 0; i < minLen; i++) {
    const candidate = chains[0]?.[i];
    if (!candidate) {
      break;
    }
    if (chains.every((chain) => chain[i] === candidate)) {
      lca = candidate;
    } else {
      break;
    }
  }

  // Если один пример является предком другого, поднимаемся на уровень выше
  if (elements.includes(lca) && lca.parentElement) {
    return lca.parentElement;
  }

  return lca;
}

function buildContainerAnchor(container: Element): string | null {
  const tag = getTagLower(container);
  if (tag === 'html' || tag === 'body') {
    return null;
  }

  const id = container.getAttribute('id')?.trim();
  if (id && isStableId(id)) {
    return `#${escapeCssIdent(id)}`;
  }

  for (const attr of ANCHOR_ATTRIBUTES) {
    const val = container.getAttribute(attr)?.trim();
    if (val) {
      return `[${attr}="${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
    }
  }

  const stableClasses = getStableClasses(container).slice(0, 2);
  if (stableClasses.length > 0) {
    return `${tag}.${stableClasses.map(escapeCssIdent).join('.')}`;
  }

  return tag;
}

/**
 * Находит ближайший контейнер с устойчивым якорем (ID, data-testid или класс),
 * начиная с `lca` и поднимаясь не более чем на 3 уровня вверх.
 */
function findAnchoredContainer(lca: Element): { container: Element; anchor: string } | null {
  let current: Element | null = lca;
  for (let depth = 0; depth < 4 && current; depth++) {
    const tag = getTagLower(current);
    if (tag === 'html' || tag === 'body') {
      break;
    }

    const id = current.getAttribute('id')?.trim();
    if (id && isStableId(id)) {
      return { container: current, anchor: `#${escapeCssIdent(id)}` };
    }

    for (const attr of ANCHOR_ATTRIBUTES) {
      const val = current.getAttribute(attr)?.trim();
      if (val) {
        return {
          container: current,
          anchor: `[${attr}="${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`,
        };
      }
    }

    const classes = getStableClasses(current).slice(0, 2);
    if (classes.length > 0) {
      return {
        container: current,
        anchor: `${tag}.${classes.map(escapeCssIdent).join('.')}`,
      };
    }

    current = current.parentElement;
  }

  const fallbackAnchor = buildContainerAnchor(lca);
  return fallbackAnchor ? { container: lca, anchor: fallbackAnchor } : null;
}

function getRelativePathFrom(container: Element, target: Element): Element[] | null {
  const path: Element[] = [];
  let current: Element | null = target;
  while (current && current !== container) {
    path.unshift(current);
    current = current.parentElement;
  }
  return current === container ? path : null;
}

function buildStepToken(elementsAtLevel: Element[], includeClasses: boolean): string {
  const tags = new Set(elementsAtLevel.map(getTagLower));
  const commonTag = tags.size === 1 ? getTagLower(elementsAtLevel[0]!) : '';
  const commonClasses = includeClasses
    ? intersectStrings(elementsAtLevel.map(getStableClasses)).slice(0, 2)
    : [];

  if (commonTag && commonClasses.length > 0) {
    return `${commonTag}.${commonClasses.map(escapeCssIdent).join('.')}`;
  }
  if (commonClasses.length > 0) {
    return `.${commonClasses.map(escapeCssIdent).join('.')}`;
  }
  return commonTag || '*';
}

function buildStructuralSelectors(samples: Element[], container: Element, anchor: string | null): string[] {
  const paths = samples.map((sample) => getRelativePathFrom(container, sample));
  if (paths.some((p) => !p || p.length === 0)) {
    return [];
  }

  const validPaths = paths as Element[][];
  const depth = validPaths[0]!.length;
  const sameDepth = validPaths.every((p) => p.length === depth);
  const selectors: string[] = [];

  if (sameDepth && depth > 0 && depth <= 8) {
    const stepsWithClasses: string[] = [];
    const stepsTagsOnly: string[] = [];

    for (let i = 0; i < depth; i++) {
      const levelElements = validPaths.map((p) => p[i]!);
      stepsWithClasses.push(buildStepToken(levelElements, true));
      stepsTagsOnly.push(buildStepToken(levelElements, false));
    }

    const directWithClasses = stepsWithClasses.join(' > ');
    const directTagsOnly = stepsTagsOnly.join(' > ');

    if (anchor) {
      selectors.push(`${anchor} > ${directWithClasses}`);
      if (directTagsOnly !== directWithClasses) {
        selectors.push(`${anchor} > ${directTagsOnly}`);
      }
    } else {
      selectors.push(directWithClasses);
      if (directTagsOnly !== directWithClasses) {
        selectors.push(directTagsOnly);
      }
    }
  }

  return selectors;
}

function detectSuggestedExtractor(elements: Element[]): ExtractorType {
  if (elements.length === 0) {
    return 'text';
  }

  let links = 0;
  let images = 0;

  for (const el of elements) {
    const tag = getTagLower(el);
    if ((tag === 'a' || tag === 'area') && el.getAttribute('href')) {
      links += 1;
    } else if (tag === 'img' || (tag === 'picture' && el.querySelector('img'))) {
      images += 1;
    } else if (el.querySelector('a[href]') && el.children.length <= 2 && tag !== 'div' && tag !== 'article') {
      links += 1;
    }
  }

  const threshold = Math.ceil(elements.length / 2);
  if (links >= threshold) {
    return 'link';
  }
  if (images >= threshold) {
    return 'image';
  }
  return 'text';
}

function buildXPathForSamples(samples: Element[], container: Element): string {
  const tags = new Set(samples.map(getTagLower));
  const commonTag = tags.size === 1 ? getTagLower(samples[0]!) : '*';
  const commonClasses = intersectStrings(samples.map(getStableClasses)).slice(0, 2);

  const containerId = container.getAttribute('id')?.trim();
  const prefix =
    containerId && isStableId(containerId)
      ? `//*[@id=${escapeXPathLiteral(containerId)}]`
      : '';

  if (commonClasses.length > 0) {
    const classPredicates = commonClasses
      .map(
        (cls) =>
          `contains(concat(' ', normalize-space(@class), ' '), ${escapeXPathLiteral(` ${cls} `)})`,
      )
      .join(' and ');
    return `${prefix}//${commonTag}[${classPredicates}]`;
  }

  return `${prefix}//${commonTag}`;
}

function extractItemsForPattern(
  elements: Element[],
  extractorType: ExtractorType,
  baseUrl: string,
  limit: number,
): ExtractionResultItem[] {
  const plugin =
    extractorType === 'link'
      ? linkExtractorPlugin
      : extractorType === 'image'
        ? imageExtractorPlugin
        : textExtractorPlugin;

  const items: ExtractionResultItem[] = [];
  for (const el of elements) {
    if (items.length >= limit) {
      break;
    }
    const extracted = plugin.extract(el, { baseUrl });
    if (extracted) {
      items.push(extracted);
      continue;
    }
    // Если основной экстрактор вернул null (например, пустой элемент), отдаём компактную сводку узла
    const summary = inspectElement(el);
    items.push({
      value: summary.textPreview || summary.selectorHint,
      label: summary.selectorHint,
      tag: summary.tag,
      nodePath: getElementNodePath(el),
    });
  }
  return items;
}

function buildSampleSummaries(samples: Element[]): PatternSampleSummary[] {
  return samples.map((el) => ({
    nodePath: getElementNodePath(el),
    summary: inspectElement(el),
  }));
}

function collectCandidateSelectors(samples: Element[], lca: Element): Array<{ selector: string; label: string; bonus: number }> {
  const rawList: Array<{ selector: string; label: string; bonus: number }> = [];
  const seen = new Set<string>();

  const add = (selector: string, label: string, bonus: number): void => {
    const trimmed = selector.trim();
    if (!trimmed || seen.has(trimmed)) {
      return;
    }
    seen.add(trimmed);
    rawList.push({ selector: trimmed, label, bonus });
  };

  const tags = new Set(samples.map(getTagLower));
  const commonTag = tags.size === 1 ? getTagLower(samples[0]!) : '';
  const commonClasses = intersectStrings(samples.map(getStableClasses));
  const anchored = findAnchoredContainer(lca);

  // 1. Структурный путь от LCA и от ближайшего якорного контейнера
  const lcaAnchor = buildContainerAnchor(lca);
  for (const selector of buildStructuralSelectors(samples, lca, lcaAnchor)) {
    add(selector, 'Структурный паттерн в контейнере', 25);
  }
  if (anchored && anchored.container !== lca) {
    for (const selector of buildStructuralSelectors(samples, anchored.container, anchored.anchor)) {
      add(selector, 'Структурный путь от якорного блока', 28);
    }
  }

  // 2. Общие устойчивые классы (в контейнере и глобально)
  if (commonClasses.length > 0) {
    const classPart = `.${commonClasses.slice(0, 2).map(escapeCssIdent).join('.')}`;
    const targetToken = commonTag ? `${commonTag}${classPart}` : classPart;

    if (anchored) {
      add(`${anchored.anchor} ${targetToken}`, 'По общему классу в контейнере', 22);
    }
    add(targetToken, 'По общему классу на странице', 18);

    // Также проверяем по первому самому специфичному классу, если классов несколько
    if (commonClasses.length > 1) {
      const singleClass = commonTag
        ? `${commonTag}.${escapeCssIdent(commonClasses[0]!)}`
        : `.${escapeCssIdent(commonClasses[0]!)}`;
      if (anchored) {
        add(`${anchored.anchor} ${singleClass}`, 'По основному классу в контейнере', 16);
      }
      add(singleClass, 'По основному классу на странице', 14);
    }
  }

  // 3. Общие семантические атрибуты
  for (const attr of SEMANTIC_ATTRIBUTES) {
    const values = samples.map((el) => el.getAttribute(attr)?.trim() ?? '');
    if (values[0] && values.every((v) => v === values[0])) {
      const escaped = values[0].replace(/\\/g, '\\\\').replace(/"/g, '\\"');
      const attrSel = commonTag ? `${commonTag}[${attr}="${escaped}"]` : `[${attr}="${escaped}"]`;
      if (anchored) {
        add(`${anchored.anchor} ${attrSel}`, `По атрибуту ${attr} в контейнере`, 15);
      }
      add(attrSel, `По атрибуту ${attr}`, 12);
    }
  }

  // 4. Общий тег внутри якорного контейнера
  if (commonTag && anchored) {
    add(`${anchored.anchor} ${commonTag}`, 'По тегу внутри контейнера', 8);
  }

  // 5. Фоллбэк: просто общий тег (самый низкий приоритет)
  if (commonTag) {
    add(commonTag, 'Все элементы этого тега', 1);
  }

  return rawList;
}

/**
 * Обобщает набор выбранных пользователем DOM-элементов в устойчивый паттерн (CSS + XPath)
 * и находит все аналогичные элементы на странице.
 */
export function discoverPatternFromSamples(
  rawSamples: Element[],
  doc: Document,
  options?: PatternMatchOptions,
): PatternMatchResult {
  const uniqueSamples: Element[] = [];
  const sampleSet = new Set<Element>();

  for (const el of rawSamples) {
    if (!el || !el.isConnected || isScopeInternalElement(el) || sampleSet.has(el)) {
      continue;
    }
    sampleSet.add(el);
    uniqueSamples.push(el);
  }

  if (uniqueSamples.length === 0) {
    return { ok: false, error: 'Выберите хотя бы один элемент на странице' };
  }

  const limit = Math.max(1, options?.limit ?? DEFAULT_PREVIEW_LIMIT);
  const baseUrl = options?.baseUrl || doc.URL || 'https://localhost/';
  const lca = findLowestCommonAncestor(uniqueSamples, doc);
  const rawCandidates = collectCandidateSelectors(uniqueSamples, lca);

  const scored: ScoredCandidate[] = [];

  for (const entry of rawCandidates) {
    const evalRes = evaluateSelector(entry.selector, 'css', { scope: doc });
    if (!evalRes.ok || evalRes.elements.length === 0) {
      continue;
    }

    const matchedSet = new Set(evalRes.elements);
    // Жёсткий инвариант: паттерн обязан покрывать все выбранные пользователем примеры
    const coversAllSamples = uniqueSamples.every((sample) => matchedSet.has(sample));
    if (!coversAllSamples) {
      continue;
    }

    const matchCount = evalRes.totalMatched;
    // Чем ближе число совпадений к реальной группе (без захвата всей страницы), тем выше точность.
    // При 1 примере поощряем обобщение (matchCount > 1), при 2+ примерах предпочитаем наименьший
    // «лишний» охват (максимальную специфичность среди паттернов, покрывающих все примеры).
    const generalizationBonus =
      uniqueSamples.length === 1 && matchCount > 1 ? 15 : 0;
    const overmatchPenalty = Math.log2(Math.max(1, matchCount - uniqueSamples.length + 1)) * 4;
    const complexityPenalty = Math.min(10, entry.selector.split('>').length * 0.5);

    const score = entry.bonus + generalizationBonus - overmatchPenalty - complexityPenalty;

    scored.push({
      candidate: {
        type: 'css',
        selector: entry.selector,
        strategy: 'general',
        matchCount,
        label: entry.label,
      },
      elements: evalRes.elements,
      score,
    });
  }

  if (scored.length === 0) {
    return {
      ok: false,
      error: 'Не удалось построить общий паттерн для выбранных элементов',
    };
  }

  scored.sort((a, b) => b.score - a.score);

  // Убираем дубликаты кандидатов с одинаковым селектором и оставляем до 5 лучших вариантов
  const best = scored[0]!;
  const topCandidates = scored.slice(0, 5).map((item) => item.candidate);
  const suggestedExtractor = detectSuggestedExtractor(best.elements);
  const items = extractItemsForPattern(best.elements, suggestedExtractor, baseUrl, limit);

  const payload: PatternMatchPayload = {
    sampleCount: uniqueSamples.length,
    samples: buildSampleSummaries(uniqueSamples),
    cssSelector: best.candidate.selector,
    xpathSelector: buildXPathForSamples(uniqueSamples, lca),
    candidates: topCandidates,
    totalMatched: best.elements.length,
    truncated: best.elements.length > limit,
    suggestedExtractor,
    items,
  };

  return {
    ok: true,
    payload,
    matchedElements: best.elements,
  };
}

/**
 * Применяет конкретный выбранный пользователем кандидат CSS-селектора к текущим примерам.
 */
export function evaluatePatternSelector(
  selector: string,
  rawSamples: Element[],
  doc: Document,
  options?: PatternMatchOptions,
): PatternMatchResult {
  const uniqueSamples = rawSamples.filter((el) => el && el.isConnected && !isScopeInternalElement(el));
  const evalRes = evaluateSelector(selector, 'css', { scope: doc });

  if (!evalRes.ok) {
    return { ok: false, error: evalRes.error };
  }

  const limit = Math.max(1, options?.limit ?? DEFAULT_PREVIEW_LIMIT);
  const baseUrl = options?.baseUrl || doc.URL || 'https://localhost/';
  const baseDiscovery =
    uniqueSamples.length > 0 ? discoverPatternFromSamples(uniqueSamples, doc, options) : null;
  const candidates = baseDiscovery && baseDiscovery.ok ? baseDiscovery.payload.candidates : [];
  const xpathSelector =
    baseDiscovery && baseDiscovery.ok ? baseDiscovery.payload.xpathSelector : `//*`;

  const suggestedExtractor = detectSuggestedExtractor(evalRes.elements);
  const items = extractItemsForPattern(evalRes.elements, suggestedExtractor, baseUrl, limit);

  return {
    ok: true,
    matchedElements: evalRes.elements,
    payload: {
      sampleCount: uniqueSamples.length,
      samples: buildSampleSummaries(uniqueSamples),
      cssSelector: selector.trim(),
      xpathSelector,
      candidates,
      totalMatched: evalRes.totalMatched,
      truncated: evalRes.totalMatched > limit,
      suggestedExtractor,
      items,
    },
  };
}
