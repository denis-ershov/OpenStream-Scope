import type {
  ExtractionResultItem,
  ExtractionRule,
  ExtractionSchema,
  RulePreviewResult,
} from '../../shared/types';
import { evaluateSelector } from '../selectors/evaluator';
import { createDefaultExtractorRegistry, type ExtractorRegistry } from './registry';

/**
 * Лимит элементов предпросмотра по умолчанию при выполнении правила извлечения.
 */
export const DEFAULT_PREVIEW_LIMIT = 200;

const FORBIDDEN_RESULT_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

let cachedDefaultRegistry: ExtractorRegistry | null = null;

function getDefaultRegistry(): ExtractorRegistry {
  if (!cachedDefaultRegistry) {
    cachedDefaultRegistry = createDefaultExtractorRegistry();
  }
  return cachedDefaultRegistry;
}

/**
 * Опции запуска правила или схемы извлечения.
 */
export interface RunRuleOptions {
  limit?: number;
  registry?: ExtractorRegistry;
}

function resolveLimit(rawLimit: number | undefined): number {
  if (rawLimit === undefined) {
    return DEFAULT_PREVIEW_LIMIT;
  }
  if (rawLimit === Number.POSITIVE_INFINITY) {
    return Number.POSITIVE_INFINITY;
  }
  if (typeof rawLimit !== 'number' || Number.isNaN(rawLimit)) {
    return DEFAULT_PREVIEW_LIMIT;
  }
  if (!Number.isFinite(rawLimit)) {
    return rawLimit > 0 ? Number.POSITIVE_INFINITY : 0;
  }
  return Math.max(0, Math.floor(rawLimit));
}

function buildErrorResult(ruleId: string, error: string): RulePreviewResult {
  return {
    ruleId,
    ok: false,
    error,
    totalMatched: 0,
    truncated: false,
    items: [],
  };
}

function collectMatchedElements(
  rule: ExtractionRule,
  doc: Document,
): { ok: true; elements: Element[] } | { ok: false; error: string } {
  const trimmedScope = typeof rule.scopeSelector === 'string' ? rule.scopeSelector.trim() : '';

  if (trimmedScope.length === 0) {
    const res = evaluateSelector(rule.selector, rule.selectorType, {
      scope: doc,
      excludeSelector: rule.excludeSelector,
    });
    if (!res.ok) {
      return res;
    }
    return { ok: true, elements: res.elements };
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
    const res = evaluateSelector(rule.selector, rule.selectorType, {
      scope: scopeEl,
      excludeSelector: rule.excludeSelector,
    });
    if (!res.ok) {
      return res;
    }

    for (const el of res.elements) {
      // Для XPath с абсолютным путём `//...` гарантируем ограничение областью scopeEl
      if (rule.selectorType === 'xpath' && !scopeEl.contains(el)) {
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

/**
 * Безопасно выполняет одно правило извлечения `rule` в переданном DOM-документе,
 * возвращая предпросмотр результатов с учётом `scopeSelector`, `excludeSelector` и `limit`.
 */
export function runExtractionRule(
  rule: ExtractionRule,
  doc: Document,
  baseUrl: string,
  options?: RunRuleOptions,
): RulePreviewResult {
  if (!doc) {
    return buildErrorResult(rule.id, 'Документ DOM недоступен для выполнения правила');
  }

  const registry = options?.registry ?? getDefaultRegistry();
  const plugin = registry.get(rule.extractor);
  if (!plugin) {
    return buildErrorResult(rule.id, `Неизвестный тип экстрактора: "${rule.extractor}"`);
  }

  if (
    rule.extractor === 'attribute' &&
    (typeof rule.attributeName !== 'string' || rule.attributeName.trim().length === 0)
  ) {
    return buildErrorResult(
      rule.id,
      'Для экстрактора "attribute" необходимо указать имя атрибута (attributeName)',
    );
  }

  const matchResult = collectMatchedElements(rule, doc);
  if (!matchResult.ok) {
    return buildErrorResult(rule.id, matchResult.error);
  }

  const matchedElements = matchResult.elements;
  const totalMatched = matchedElements.length;
  const limit = resolveLimit(options?.limit);

  const items: ExtractionResultItem[] = [];
  let truncated = false;
  const ctx = {
    baseUrl,
    attributeName: rule.attributeName,
  };

  for (const el of matchedElements) {
    const item = plugin.extract(el, ctx);
    if (item === null) {
      continue;
    }

    if (items.length < limit) {
      items.push(item);
    } else {
      truncated = true;
      break;
    }
  }

  return {
    ruleId: rule.id,
    ok: true,
    totalMatched,
    truncated,
    items,
  };
}

/**
 * Выполняет все активные (`enabled: true`) правила из схемы извлечения `schema`.
 */
export function runExtractionSchema(
  schema: ExtractionSchema,
  doc: Document,
  baseUrl: string,
  options?: RunRuleOptions,
): Record<string, RulePreviewResult> {
  const results: Record<string, RulePreviewResult> = {};
  const resolvedOptions: RunRuleOptions = {
    limit: options?.limit,
    registry: options?.registry ?? getDefaultRegistry(),
  };

  for (const rule of schema.rules) {
    if (!rule.enabled) {
      continue;
    }
    if (FORBIDDEN_RESULT_KEYS.has(rule.id)) {
      continue;
    }

    const preview = runExtractionRule(rule, doc, baseUrl, resolvedOptions);
    Object.defineProperty(results, rule.id, {
      value: preview,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }

  return results;
}
