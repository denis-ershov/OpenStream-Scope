import type { SelectorCandidate } from '../../shared/types';
import { isScopeInternalElement } from '../dom/inspector';
import { isStableClass, isStableId } from './css-generator';
import { evaluateSelector } from './evaluator';

const MAX_ATTR_VALUE_LENGTH = 120;

const XPATH_PRIORITY_ATTRIBUTES: ReadonlyArray<{
  attr: string;
  label: string;
  includeTag: boolean;
}> = [
  { attr: 'data-testid', label: 'По data-testid', includeTag: false },
  { attr: 'data-qa', label: 'По data-qa', includeTag: false },
  { attr: 'data-cy', label: 'По data-cy', includeTag: false },
  { attr: 'aria-label', label: 'По aria-label', includeTag: true },
  { attr: 'name', label: 'По атрибуту name', includeTag: true },
];

/**
 * Экранирует строковый литерал для безопасного использования в XPath 1.0.
 * Использует одинарные кавычки, двойные кавычки или `concat(...)` при наличии обоих видов кавычек.
 */
export function escapeXPathLiteral(value: string): string {
  if (!value.includes("'")) {
    return `'${value}'`;
  }
  if (!value.includes('"')) {
    return `"${value}"`;
  }

  const parts = value.split("'");
  const tokens: string[] = [];

  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] ?? '';
    if (part.length > 0) {
      tokens.push(`'${part}'`);
    }
    if (i < parts.length - 1) {
      tokens.push(`"'"`);
    }
  }

  return `concat(${tokens.join(', ')})`;
}

function getSearchScope(el: Element): ParentNode {
  if (el.ownerDocument) {
    return el.ownerDocument;
  }
  let current: Node = el;
  while (current.parentNode) {
    current = current.parentNode;
  }
  return current as ParentNode;
}

function getStableClasses(el: Element): string[] {
  const rawClass = el.getAttribute('class');
  if (!rawClass) {
    return [];
  }

  const result: string[] = [];
  for (const cls of rawClass.trim().split(/\s+/)) {
    if (isStableClass(cls)) {
      result.push(cls);
    }
  }
  return result;
}

function getXPathTagName(el: Element): string {
  const tag = el.tagName.toLowerCase();
  // Для SVG и не-HTML пространств имён используем local-name()
  if (el.namespaceURI && el.namespaceURI !== 'http://www.w3.org/1999/xhtml') {
    return `*[local-name()=${escapeXPathLiteral(tag)}]`;
  }
  return tag;
}

function getSameTagPosition(el: Element): number {
  const parent = el.parentElement;
  if (!parent) {
    return 1;
  }

  const tag = el.tagName.toLowerCase();
  let position = 0;

  for (let i = 0; i < parent.children.length; i++) {
    const sibling = parent.children[i];
    if (!sibling) {
      continue;
    }
    if (sibling.tagName.toLowerCase() === tag) {
      position++;
      if (sibling === el) {
        return position;
      }
    }
  }

  return 1;
}

function buildAbsoluteStructuralXPath(el: Element): string {
  const segments: string[] = [];
  let current: Element | null = el;

  while (current) {
    const tagLower = current.tagName.toLowerCase();
    const tagExpr = getXPathTagName(current);

    if (tagLower === 'html') {
      segments.unshift('html');
      break;
    }

    if (tagLower === 'body') {
      segments.unshift('body');
    } else {
      const pos = getSameTagPosition(current);
      segments.unshift(`${tagExpr}[${pos}]`);
    }

    current = current.parentElement;
  }

  return `/${segments.join('/')}`;
}

function buildRelativeStructuralXPath(el: Element, root: Element): string {
  const segments: string[] = [];
  let current: Element | null = el;

  while (current && current !== root) {
    const tagExpr = getXPathTagName(current);
    const pos = getSameTagPosition(current);
    segments.unshift(`${tagExpr}[${pos}]`);
    current = current.parentElement;
  }

  return `.//${segments.join('/')}`;
}

/**
 * Генерирует ранжированный список устойчивых XPath-селекторов для элемента:
 * короткие по приоритетным атрибутам, относительный (`.//...`) при заданном `root`
 * и структурный путь с позициями `[n]`.
 */
export function generateXPathSelectors(el: Element, root?: Element): SelectorCandidate[] {
  if (!el || isScopeInternalElement(el)) {
    return [];
  }

  const docScope = getSearchScope(el);
  const candidates: SelectorCandidate[] = [];
  const seen = new Set<string>();

  const addCandidate = (
    selector: string,
    strategy: SelectorCandidate['strategy'],
    label: string,
    scope: ParentNode = docScope,
  ): boolean => {
    const normalized = selector.trim();
    if (normalized.length === 0 || seen.has(`${strategy}:${normalized}`) || seen.has(normalized)) {
      return false;
    }

    const evaluated = evaluateSelector(normalized, 'xpath', { scope });
    if (!evaluated.ok || evaluated.totalMatched === 0 || !evaluated.elements.includes(el)) {
      return false;
    }

    seen.add(normalized);
    seen.add(`${strategy}:${normalized}`);
    candidates.push({
      type: 'xpath',
      selector: normalized,
      strategy,
      matchCount: evaluated.totalMatched,
      label,
    });
    return true;
  };

  const tagExpr = getXPathTagName(el);

  // 1. Приоритетные тестовые атрибуты (data-testid, data-qa, data-cy)
  for (const { attr, label } of XPATH_PRIORITY_ATTRIBUTES.slice(0, 3)) {
    const raw = el.getAttribute(attr)?.trim();
    if (raw && raw.length <= MAX_ATTR_VALUE_LENGTH) {
      const sel = `//*[@${attr}=${escapeXPathLiteral(raw)}]`;
      const evaluated = evaluateSelector(sel, 'xpath', { scope: docScope });
      if (evaluated.ok && evaluated.totalMatched > 0 && evaluated.elements.includes(el)) {
        addCandidate(sel, evaluated.totalMatched === 1 ? 'unique' : 'general', label, docScope);
      }
    }
  }

  // 2. Устойчивый ID
  const rawId = el.getAttribute('id')?.trim();
  if (rawId && isStableId(rawId)) {
    const idXPath = `//*[@id=${escapeXPathLiteral(rawId)}]`;
    const evaluated = evaluateSelector(idXPath, 'xpath', { scope: docScope });
    if (evaluated.ok && evaluated.totalMatched > 0 && evaluated.elements.includes(el)) {
      addCandidate(
        idXPath,
        evaluated.totalMatched === 1 ? 'unique' : 'general',
        'По устойчивому ID',
        docScope,
      );
    }
  }

  // 3. Доступные семантические атрибуты (aria-label, name)
  for (const { attr, label } of XPATH_PRIORITY_ATTRIBUTES.slice(3)) {
    const raw = el.getAttribute(attr)?.trim();
    if (raw && raw.length <= MAX_ATTR_VALUE_LENGTH) {
      const sel = `//${tagExpr}[@${attr}=${escapeXPathLiteral(raw)}]`;
      const evaluated = evaluateSelector(sel, 'xpath', { scope: docScope });
      if (evaluated.ok && evaluated.totalMatched > 0 && evaluated.elements.includes(el)) {
        addCandidate(sel, evaluated.totalMatched === 1 ? 'unique' : 'general', label, docScope);
      }
    }
  }

  // 4. Семантический класс (без хэш-классов)
  const stableClasses = getStableClasses(el);
  if (stableClasses.length > 0) {
    const cls = stableClasses[0]!;
    const classXPath = `//${tagExpr}[contains(concat(' ', normalize-space(@class), ' '), ${escapeXPathLiteral(` ${cls} `)})]`;
    const evaluated = evaluateSelector(classXPath, 'xpath', { scope: docScope });
    if (evaluated.ok && evaluated.totalMatched > 0 && evaluated.elements.includes(el)) {
      addCandidate(
        classXPath,
        evaluated.totalMatched === 1 ? 'unique' : 'general',
        evaluated.totalMatched === 1 ? 'По семантическому классу' : 'Обобщённый по классу',
        docScope,
      );
    }
  }

  // 5. Относительный XPath (.//...) от root, если задан
  if (root && root !== el && root.contains(el) && !isScopeInternalElement(root)) {
    let addedRelative = false;

    for (const { attr } of XPATH_PRIORITY_ATTRIBUTES.slice(0, 3)) {
      const raw = el.getAttribute(attr)?.trim();
      if (raw && raw.length <= MAX_ATTR_VALUE_LENGTH) {
        const relAttr = `.//*[@${attr}=${escapeXPathLiteral(raw)}]`;
        if (addCandidate(relAttr, 'relative', 'Относительный по атрибуту', root)) {
          addedRelative = true;
          break;
        }
      }
    }

    if (!addedRelative && stableClasses.length > 0) {
      const cls = stableClasses[0]!;
      const relClass = `.//${tagExpr}[contains(concat(' ', normalize-space(@class), ' '), ${escapeXPathLiteral(` ${cls} `)})]`;
      const relEval = evaluateSelector(relClass, 'xpath', { scope: root });
      if (relEval.ok && relEval.totalMatched === 1 && relEval.elements[0] === el) {
        addedRelative = addCandidate(relClass, 'relative', 'Относительный по классу', root);
      }
    }

    if (!addedRelative) {
      const relStructural = buildRelativeStructuralXPath(el, root);
      addCandidate(relStructural, 'relative', 'Относительный путь от контейнера', root);
    }
  }

  // 6. Структурный путь с позициями [n]
  const structural = buildAbsoluteStructuralXPath(el);
  addCandidate(structural, 'unique', 'Структурный XPath', docScope);

  return candidates;
}
