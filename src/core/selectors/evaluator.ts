import type { SelectorType } from '../../shared/types';
import { isScopeInternalElement } from '../dom/inspector';

const ELEMENT_NODE = 1;
const DOCUMENT_NODE = 9;
const XPATH_NUMBER_TYPE = 1;
const XPATH_STRING_TYPE = 2;
const XPATH_BOOLEAN_TYPE = 3;
const XPATH_ORDERED_NODE_SNAPSHOT_TYPE = 7;

const ILLEGAL_TOP_LEVEL_CSS_CHARS = new Set([
  '?',
  '@',
  '{',
  '}',
  ';',
  '`',
  '$',
  '^',
  '%',
  '&',
  '!',
  '=',
]);

const XPATH_PRIMITIVE_FN_PATTERN =
  /^(count|string|concat|number|boolean|true|false|not|contains|starts-with|normalize-space|string-length|substring|substring-before|substring-after|sum|floor|ceiling|round|name|local-name|namespace-uri|position|last|translate)\s*\(/i;

const XPATH_ARITHMETIC_PATTERN = /^\d+(?:\.\d+)?(?:\s*(?:\+|-|\*|div|mod)\s*\d+(?:\.\d+)?)*$/i;

/**
 * Опции безопасного вычисления CSS/XPath-селектора.
 */
export interface EvaluateSelectorOptions {
  /** Контейнер, ограничивающий область поиска (по умолчанию `document`). */
  scope?: ParentNode;
  /** CSS-селектор для исключения нежелательных элементов из результата. */
  excludeSelector?: string;
  /** Максимальное число элементов в возвращаемом массиве `elements` (на `totalMatched` не влияет). */
  limit?: number;
}

/**
 * Результат безопасного вычисления селектора без неперехваченных исключений.
 */
export type EvaluateSelectorResult =
  | { ok: true; elements: Element[]; totalMatched: number }
  | { ok: false; error: string };

function formatError(prefix: string, err: unknown): string {
  if (err instanceof Error && err.message.trim().length > 0) {
    return `${prefix}: ${err.message.trim()}`;
  }
  return prefix;
}

function resolveOwnerDocument(scope: ParentNode): Document | null {
  const node = scope as Node;
  if (node.nodeType === DOCUMENT_NODE) {
    return node as Document;
  }
  return node.ownerDocument ?? (typeof document !== 'undefined' ? document : null);
}

/**
 * Базовая строгая проверка синтаксиса CSS-селектора.
 * Гарантирует отклонение заведомо невалидных конструкций (например, `div >> ???`),
 * даже если конкретный DOM-движок (например, happy-dom) парсит их снисходительно.
 */
function validateCssSelectorSyntax(selector: string): string | null {
  let quote: "'" | '"' | null = null;
  let bracketDepth = 0;
  let parenDepth = 0;
  let escaped = false;
  let lastSignificant: 'start' | 'combinator' | 'comma' | 'other' = 'start';

  for (let i = 0; i < selector.length; i++) {
    const ch = selector.charAt(i);

    if (escaped) {
      escaped = false;
      lastSignificant = 'other';
      continue;
    }

    if (ch === '\\') {
      escaped = true;
      continue;
    }

    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }

    if (ch === "'" || ch === '"') {
      if (bracketDepth === 0 && parenDepth === 0) {
        return 'Неожиданная кавычка в CSS-селекторе';
      }
      quote = ch;
      lastSignificant = 'other';
      continue;
    }

    if (ch === '[') {
      bracketDepth++;
      lastSignificant = 'other';
      continue;
    }

    if (ch === ']') {
      if (bracketDepth === 0) {
        return 'Несбалансированная закрывающая скобка ] в CSS-селекторе';
      }
      bracketDepth--;
      lastSignificant = 'other';
      continue;
    }

    if (bracketDepth > 0) {
      continue;
    }

    if (ch === '(') {
      parenDepth++;
      lastSignificant = 'other';
      continue;
    }

    if (ch === ')') {
      if (parenDepth === 0) {
        return 'Несбалансированная закрывающая скобка ) в CSS-селекторе';
      }
      parenDepth--;
      lastSignificant = 'other';
      continue;
    }

    if (parenDepth > 0) {
      continue;
    }

    if (/\s/.test(ch)) {
      continue;
    }

    if (ch === ',') {
      if (
        lastSignificant === 'start' ||
        lastSignificant === 'comma' ||
        lastSignificant === 'combinator'
      ) {
        return 'Пустой фрагмент в списке CSS-селекторов';
      }
      lastSignificant = 'comma';
      continue;
    }

    if (ch === '>' || ch === '+' || ch === '~') {
      if (
        lastSignificant === 'start' ||
        lastSignificant === 'comma' ||
        lastSignificant === 'combinator'
      ) {
        return 'Некорректное использование комбинатора в CSS-селекторе';
      }
      lastSignificant = 'combinator';
      continue;
    }

    if (ILLEGAL_TOP_LEVEL_CSS_CHARS.has(ch)) {
      return `Недопустимый символ "${ch}" в CSS-селекторе`;
    }

    lastSignificant = 'other';
  }

  if (escaped) {
    return 'Незавершённая escape-последовательность в CSS-селекторе';
  }
  if (quote !== null) {
    return 'Незакрытая кавычка в CSS-селекторе';
  }
  if (bracketDepth > 0) {
    return 'Незакрытая квадратная скобка [ в CSS-селекторе';
  }
  if (parenDepth > 0) {
    return 'Незакрытая круглая скобка ( в CSS-селекторе';
  }
  if (lastSignificant === 'combinator' || lastSignificant === 'comma') {
    return 'CSS-селектор не может заканчиваться комбинатором или запятой';
  }

  return null;
}

// ============================================================================
// Фоллбэк-вычислитель XPath 1.0 для DOM-окружений без document.evaluate (happy-dom)
// ============================================================================

interface XPathStep {
  axis: 'child' | 'descendant';
  nodeTest: string;
  predicates: string[];
}

function checkBalancedDelimiters(expr: string): string | null {
  let quote: "'" | '"' | null = null;
  let bracketDepth = 0;
  let parenDepth = 0;

  for (let i = 0; i < expr.length; i++) {
    const ch = expr.charAt(i);
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '[') {
      bracketDepth++;
    } else if (ch === ']') {
      if (bracketDepth === 0) {
        return 'Несбалансированная скобка ] в XPath';
      }
      bracketDepth--;
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      if (parenDepth === 0) {
        return 'Несбалансированная скобка ) в XPath';
      }
      parenDepth--;
    }
  }

  if (quote !== null) {
    return 'Незакрытая кавычка в XPath';
  }
  if (bracketDepth > 0) {
    return 'Незакрытая скобка [ в XPath';
  }
  if (parenDepth > 0) {
    return 'Незакрытая скобка ( в XPath';
  }
  return null;
}

function splitTopLevelByComma(input: string): string[] {
  const parts: string[] = [];
  let quote: "'" | '"' | null = null;
  let parenDepth = 0;
  let bracketDepth = 0;
  let start = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i);
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth--;
    } else if (ch === '[') {
      bracketDepth++;
    } else if (ch === ']') {
      bracketDepth--;
    } else if (ch === ',' && parenDepth === 0 && bracketDepth === 0) {
      parts.push(input.slice(start, i).trim());
      start = i + 1;
    }
  }

  parts.push(input.slice(start).trim());
  return parts;
}

function splitTopLevelByKeyword(input: string, keyword: 'and' | 'or'): string[] {
  const parts: string[] = [];
  let quote: "'" | '"' | null = null;
  let parenDepth = 0;
  let bracketDepth = 0;
  let start = 0;
  const kwLen = keyword.length;

  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i);
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth--;
    } else if (ch === '[') {
      bracketDepth++;
    } else if (ch === ']') {
      bracketDepth--;
    } else if (parenDepth === 0 && bracketDepth === 0) {
      if (
        input.slice(i, i + kwLen) === keyword &&
        (i === 0 || /\s|\)|\]/.test(input.charAt(i - 1))) &&
        (i + kwLen === input.length || /\s|\(|\[/.test(input.charAt(i + kwLen)))
      ) {
        parts.push(input.slice(start, i).trim());
        start = i + kwLen;
        i += kwLen - 1;
      }
    }
  }

  parts.push(input.slice(start).trim());
  return parts;
}

function findTopLevelOperator(input: string, operator: '!=' | '='): number {
  let quote: "'" | '"' | null = null;
  let parenDepth = 0;
  let bracketDepth = 0;

  for (let i = 0; i < input.length; i++) {
    const ch = input.charAt(i);
    if (quote !== null) {
      if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === "'" || ch === '"') {
      quote = ch;
    } else if (ch === '(') {
      parenDepth++;
    } else if (ch === ')') {
      parenDepth--;
    } else if (ch === '[') {
      bracketDepth++;
    } else if (ch === ']') {
      bracketDepth--;
    } else if (parenDepth === 0 && bracketDepth === 0) {
      if (operator === '!=' && input.slice(i, i + 2) === '!=') {
        return i;
      }
      if (
        operator === '=' &&
        ch === '=' &&
        input.charAt(i - 1) !== '!' &&
        input.charAt(i - 1) !== '<' &&
        input.charAt(i - 1) !== '>'
      ) {
        return i;
      }
    }
  }

  return -1;
}

function evalXPathStringExpr(expr: string, el: Element): string {
  const trimmed = expr.trim();

  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    return trimmed.slice(1, -1);
  }

  if (trimmed === '.') {
    return el.textContent ?? '';
  }

  if (trimmed.startsWith('@')) {
    return el.getAttribute(trimmed.slice(1).trim()) ?? '';
  }

  if (/^local-name\s*\(\s*\)$/.test(trimmed)) {
    return el.tagName.toLowerCase();
  }

  if (/^normalize-space\s*\([\s\S]*\)$/.test(trimmed)) {
    const inner = trimmed.slice(trimmed.indexOf('(') + 1, -1).trim();
    const raw = inner.length === 0 ? (el.textContent ?? '') : evalXPathStringExpr(inner, el);
    return raw.replace(/\s+/g, ' ').trim();
  }

  if (/^concat\s*\([\s\S]*\)$/.test(trimmed)) {
    const inner = trimmed.slice(trimmed.indexOf('(') + 1, -1);
    return splitTopLevelByComma(inner)
      .map((arg) => evalXPathStringExpr(arg, el))
      .join('');
  }

  return trimmed;
}

function evalXPathBoolExpr(expr: string, el: Element): boolean {
  const trimmed = expr.trim();
  if (trimmed.length === 0) {
    return false;
  }

  const orParts = splitTopLevelByKeyword(trimmed, 'or');
  if (orParts.length > 1) {
    return orParts.some((part) => evalXPathBoolExpr(part, el));
  }

  const andParts = splitTopLevelByKeyword(trimmed, 'and');
  if (andParts.length > 1) {
    return andParts.every((part) => evalXPathBoolExpr(part, el));
  }

  if (/^not\s*\([\s\S]*\)$/.test(trimmed)) {
    const inner = trimmed.slice(trimmed.indexOf('(') + 1, -1);
    return !evalXPathBoolExpr(inner, el);
  }

  if (/^contains\s*\([\s\S]*\)$/.test(trimmed)) {
    const inner = trimmed.slice(trimmed.indexOf('(') + 1, -1);
    const args = splitTopLevelByComma(inner);
    if (args.length !== 2) {
      return false;
    }
    return evalXPathStringExpr(args[0]!, el).includes(evalXPathStringExpr(args[1]!, el));
  }

  if (/^starts-with\s*\([\s\S]*\)$/.test(trimmed)) {
    const inner = trimmed.slice(trimmed.indexOf('(') + 1, -1);
    const args = splitTopLevelByComma(inner);
    if (args.length !== 2) {
      return false;
    }
    return evalXPathStringExpr(args[0]!, el).startsWith(evalXPathStringExpr(args[1]!, el));
  }

  const neqIdx = findTopLevelOperator(trimmed, '!=');
  if (neqIdx >= 0) {
    const lhs = trimmed.slice(0, neqIdx);
    const rhs = trimmed.slice(neqIdx + 2);
    return evalXPathStringExpr(lhs, el) !== evalXPathStringExpr(rhs, el);
  }

  const eqIdx = findTopLevelOperator(trimmed, '=');
  if (eqIdx >= 0) {
    const lhs = trimmed.slice(0, eqIdx);
    const rhs = trimmed.slice(eqIdx + 1);
    return evalXPathStringExpr(lhs, el) === evalXPathStringExpr(rhs, el);
  }

  if (trimmed.startsWith('@')) {
    return el.hasAttribute(trimmed.slice(1).trim());
  }

  return false;
}

function parseXPathSteps(
  expr: string,
): { ok: true; fromDocument: boolean; steps: XPathStep[] } | { ok: false; error: string } {
  const trimmed = expr.trim();

  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    XPATH_ARITHMETIC_PATTERN.test(trimmed) ||
    XPATH_PRIMITIVE_FN_PATTERN.test(trimmed)
  ) {
    return {
      ok: false,
      error: 'XPath-выражение должно возвращать DOM-узлы, а не примитивное значение',
    };
  }

  const balanceError = checkBalancedDelimiters(trimmed);
  if (balanceError) {
    return { ok: false, error: `Некорректный XPath-селектор: ${balanceError}` };
  }

  let cursor = 0;
  let fromDocument = false;

  if (trimmed.startsWith('.//') || trimmed.startsWith('./')) {
    fromDocument = false;
    cursor = 1;
  } else if (trimmed.startsWith('//') || trimmed.startsWith('/')) {
    fromDocument = true;
    cursor = 0;
  } else {
    return { ok: false, error: 'Некорректный XPath-селектор' };
  }

  const steps: XPathStep[] = [];

  while (cursor < trimmed.length) {
    let axis: 'child' | 'descendant' = 'child';
    if (trimmed.startsWith('//', cursor)) {
      axis = 'descendant';
      cursor += 2;
    } else if (trimmed.charAt(cursor) === '/') {
      axis = 'child';
      cursor += 1;
    } else {
      return { ok: false, error: 'Некорректный синтаксис шага XPath' };
    }

    if (cursor >= trimmed.length) {
      return { ok: false, error: 'Незавершённый путь в XPath-селекторе' };
    }

    const testStart = cursor;
    while (
      cursor < trimmed.length &&
      trimmed.charAt(cursor) !== '/' &&
      trimmed.charAt(cursor) !== '['
    ) {
      cursor++;
    }

    const nodeTest = trimmed.slice(testStart, cursor).trim();
    if (nodeTest.length === 0 || !/^(\*|[a-zA-Z_][\w-]*)$/.test(nodeTest)) {
      return { ok: false, error: `Некорректный узел "${nodeTest}" в XPath-селекторе` };
    }

    const predicates: string[] = [];
    while (cursor < trimmed.length && trimmed.charAt(cursor) === '[') {
      let depth = 0;
      let quote: "'" | '"' | null = null;
      const predStart = cursor + 1;

      while (cursor < trimmed.length) {
        const ch = trimmed.charAt(cursor);
        if (quote !== null) {
          if (ch === quote) {
            quote = null;
          }
        } else if (ch === "'" || ch === '"') {
          quote = ch;
        } else if (ch === '[') {
          depth++;
        } else if (ch === ']') {
          depth--;
          if (depth === 0) {
            break;
          }
        }
        cursor++;
      }

      const predContent = trimmed.slice(predStart, cursor).trim();
      if (predContent.length === 0) {
        return { ok: false, error: 'Пустой предикат [] в XPath-селекторе' };
      }
      predicates.push(predContent);
      cursor++; // пропускаем закрывающую ']'
    }

    steps.push({ axis, nodeTest, predicates });
  }

  if (steps.length === 0) {
    return { ok: false, error: 'Некорректный XPath-селектор' };
  }

  return { ok: true, fromDocument, steps };
}

function collectElementChildren(node: Node): Element[] {
  if (node.nodeType === DOCUMENT_NODE) {
    const docEl = (node as Document).documentElement;
    return docEl ? [docEl] : [];
  }
  if (node.nodeType === ELEMENT_NODE) {
    return Array.from((node as Element).children);
  }
  return [];
}

function collectElementDescendants(node: Node, acc: Element[]): void {
  const children = collectElementChildren(node);
  for (const child of children) {
    acc.push(child);
    collectElementDescendants(child, acc);
  }
}

function getOneBasedSameTagSiblingPosition(el: Element): number {
  const parent = el.parentElement;
  if (!parent) {
    return 1;
  }
  const tag = el.tagName.toLowerCase();
  let pos = 0;
  for (let i = 0; i < parent.children.length; i++) {
    const sibling = parent.children[i];
    if (sibling && sibling.tagName.toLowerCase() === tag) {
      pos++;
      if (sibling === el) {
        return pos;
      }
    }
  }
  return 1;
}

function evaluateXPathFallback(
  expr: string,
  scope: ParentNode,
  doc: Document,
): { ok: true; elements: Element[] } | { ok: false; error: string } {
  const parsed = parseXPathSteps(expr);
  if (!parsed.ok) {
    return parsed;
  }

  let currentNodes: Node[] = [parsed.fromDocument ? doc : (scope as Node)];

  for (const step of parsed.steps) {
    const nextNodes: Element[] = [];
    const seen = new Set<Element>();

    for (const ctxNode of currentNodes) {
      let candidates: Element[];
      if (step.axis === 'child') {
        candidates = collectElementChildren(ctxNode);
      } else {
        candidates = [];
        collectElementDescendants(ctxNode, candidates);
      }

      if (step.nodeTest !== '*') {
        const expectedTag = step.nodeTest.toLowerCase();
        candidates = candidates.filter((el) => el.tagName.toLowerCase() === expectedTag);
      }

      for (const pred of step.predicates) {
        if (/^\d+$/.test(pred)) {
          const targetPos = Number.parseInt(pred, 10);
          if (step.axis === 'child') {
            const matched = candidates[targetPos - 1];
            candidates = matched ? [matched] : [];
          } else {
            candidates = candidates.filter(
              (el) => getOneBasedSameTagSiblingPosition(el) === targetPos,
            );
          }
        } else {
          candidates = candidates.filter((el) => evalXPathBoolExpr(pred, el));
        }
      }

      for (const el of candidates) {
        if (!seen.has(el)) {
          seen.add(el);
          nextNodes.push(el);
        }
      }
    }

    currentNodes = nextNodes;
  }

  return { ok: true, elements: currentNodes as Element[] };
}

/**
 * Безопасно вычисляет CSS- или XPath-селектор в заданной области DOM.
 * Автоматически исключает внутренние элементы OpenStream Scope и перехватывает ошибки синтаксиса/типов.
 */
export function evaluateSelector(
  selector: string,
  type: SelectorType,
  options?: EvaluateSelectorOptions,
): EvaluateSelectorResult {
  const trimmedSelector = typeof selector === 'string' ? selector.trim() : '';
  if (trimmedSelector.length === 0) {
    return { ok: false, error: 'Селектор не может быть пустым' };
  }

  const scope: ParentNode | undefined =
    options?.scope ?? (typeof document !== 'undefined' ? document : undefined);
  if (!scope) {
    return { ok: false, error: 'Контекст DOM недоступен для вычисления селектора' };
  }

  const trimmedExclude =
    typeof options?.excludeSelector === 'string' ? options.excludeSelector.trim() : '';

  if (trimmedExclude.length > 0) {
    const excludeSyntaxError = validateCssSelectorSyntax(trimmedExclude);
    if (excludeSyntaxError) {
      return {
        ok: false,
        error: `Некорректный селектор исключения: ${excludeSyntaxError}`,
      };
    }

    try {
      scope.querySelectorAll(trimmedExclude);
    } catch (err) {
      return {
        ok: false,
        error: formatError('Некорректный селектор исключения', err),
      };
    }
  }

  let matchedElements: Element[];

  if (type === 'css') {
    const cssSyntaxError = validateCssSelectorSyntax(trimmedSelector);
    if (cssSyntaxError) {
      return {
        ok: false,
        error: `Некорректный CSS-селектор: ${cssSyntaxError}`,
      };
    }

    try {
      matchedElements = Array.from(scope.querySelectorAll(trimmedSelector));
    } catch (err) {
      return {
        ok: false,
        error: formatError('Некорректный CSS-селектор', err),
      };
    }
  } else if (type === 'xpath') {
    const doc = resolveOwnerDocument(scope);
    if (!doc) {
      return { ok: false, error: 'Контекст Document недоступен для вычисления XPath' };
    }

    if (typeof doc.evaluate === 'function') {
      let snapshot: XPathResult;
      try {
        snapshot = doc.evaluate(
          trimmedSelector,
          scope as Node,
          null,
          XPATH_ORDERED_NODE_SNAPSHOT_TYPE,
          null,
        );
      } catch (err) {
        return {
          ok: false,
          error: formatError('Некорректный XPath-селектор', err),
        };
      }

      if (
        snapshot.resultType === XPATH_NUMBER_TYPE ||
        snapshot.resultType === XPATH_STRING_TYPE ||
        snapshot.resultType === XPATH_BOOLEAN_TYPE
      ) {
        return {
          ok: false,
          error: 'XPath-выражение должно возвращать DOM-узлы, а не примитивное значение',
        };
      }

      if (snapshot.resultType !== XPATH_ORDERED_NODE_SNAPSHOT_TYPE) {
        return {
          ok: false,
          error: 'XPath-выражение не вернуло список DOM-узлов',
        };
      }

      matchedElements = [];
      for (let i = 0; i < snapshot.snapshotLength; i++) {
        const item = snapshot.snapshotItem(i);
        if (item && item.nodeType === ELEMENT_NODE) {
          matchedElements.push(item as Element);
        }
      }
    } else {
      const fallbackResult = evaluateXPathFallback(trimmedSelector, scope, doc);
      if (!fallbackResult.ok) {
        return fallbackResult;
      }
      matchedElements = fallbackResult.elements;
    }
  } else {
    return { ok: false, error: `Неподдерживаемый тип селектора: ${String(type)}` };
  }

  const filtered: Element[] = [];
  for (const el of matchedElements) {
    if (isScopeInternalElement(el)) {
      continue;
    }

    if (trimmedExclude.length > 0) {
      try {
        if (el.matches(trimmedExclude)) {
          continue;
        }
      } catch (err) {
        return {
          ok: false,
          error: formatError('Некорректный селектор исключения', err),
        };
      }
    }

    filtered.push(el);
  }

  const totalMatched = filtered.length;
  const hasLimit = typeof options?.limit === 'number' && Number.isFinite(options.limit);
  const elements = hasLimit
    ? filtered.slice(0, Math.max(0, Math.floor(options.limit!)))
    : filtered;

  return {
    ok: true,
    elements,
    totalMatched,
  };
}
