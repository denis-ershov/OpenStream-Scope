import type { DomNodeSummary, DomTreeNode } from '../../shared/types';

/**
 * Атрибут корневого хоста Shadow DOM, внутри которого изолирован UI OpenStream Scope.
 */
export const SCOPE_HOST_ATTR = 'data-openstream-scope-root';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const DEFAULT_MAX_ANCESTOR_DEPTH = 16;
const DEFAULT_MAX_CHILD_DEPTH = 2;
const DEFAULT_MAX_CHILDREN_PER_NODE = 50;
const MAX_TEXT_PREVIEW_LENGTH = 120;
const SKIPPED_TEXT_TAGS = new Set(['script', 'style', 'noscript', 'template']);

function isElementNode(node: Node | null | undefined): node is Element {
  return Boolean(node && node.nodeType === ELEMENT_NODE);
}

/**
 * Проверяет, является ли узел внутренним хостом OpenStream Scope или его потомком
 * (включая элементы внутри открытого/вложенного Shadow DOM).
 */
export function isScopeInternalElement(el: Element | null): boolean {
  if (!el) {
    return false;
  }

  let current: Node | null = el;
  const visited = new Set<Node>();

  while (current && !visited.has(current)) {
    visited.add(current);

    if (isElementNode(current)) {
      if (current.hasAttribute(SCOPE_HOST_ATTR)) {
        return true;
      }
      if (typeof current.closest === 'function' && current.closest(`[${SCOPE_HOST_ATTR}]`) !== null) {
        return true;
      }
    }

    const root: Node | null = typeof current.getRootNode === 'function' ? current.getRootNode() : null;
    if (root && root !== current && 'host' in root && isElementNode((root as ShadowRoot).host)) {
      current = (root as ShadowRoot).host;
      continue;
    }

    break;
  }

  return false;
}

/**
 * Вычисляет индексный путь по `children` от `document.documentElement` до `el`.
 */
export function getElementNodePath(el: Element): number[] {
  const root = el.ownerDocument?.documentElement;
  if (!root || el === root) {
    return [];
  }

  const reversedPath: number[] = [];
  let current: Element | null = el;

  while (current && current !== root) {
    const parent: Element | null = current.parentElement;
    if (!parent) {
      // Отсоединённый элемент или узел внутри Shadow DOM
      return [];
    }

    let childIndex = -1;
    for (let i = 0; i < parent.children.length; i++) {
      if (parent.children[i] === current) {
        childIndex = i;
        break;
      }
    }

    if (childIndex < 0) {
      return [];
    }

    reversedPath.push(childIndex);
    current = parent;
  }

  return current === root ? reversedPath.reverse() : [];
}

/**
 * Безопасно разрешает путь индексов от `doc.documentElement`.
 * Возвращает `null` при выходе за границы, невалидных индексах или попадании во внутренний UI расширения.
 */
export function resolveElementByPath(doc: Document, nodePath: number[]): Element | null {
  if (!doc || !Array.isArray(nodePath)) {
    return null;
  }

  let current: Element | null = doc.documentElement;
  if (!current || isScopeInternalElement(current)) {
    return null;
  }

  for (const index of nodePath) {
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0) {
      return null;
    }

    const next: Element | undefined = current.children[index];
    if (!next || isScopeInternalElement(next)) {
      return null;
    }

    current = next;
  }

  return current;
}

function getElementClasses(el: Element): string[] {
  // Читаем через getAttribute('class'), так как у SVG-элементов className — это SVGAnimatedString
  const rawClass = el.getAttribute('class');
  if (!rawClass) {
    return [];
  }

  return rawClass
    .trim()
    .split(/\s+/)
    .filter((cls) => cls.length > 0);
}

function getElementAttributes(el: Element): Record<string, string> {
  const attributes: Record<string, string> = {};
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    if (!attr) {
      continue;
    }
    // Защита от prototype pollution при экзотических именах атрибутов
    Object.defineProperty(attributes, attr.name, {
      value: attr.value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return attributes;
}

function collectVisibleText(node: Element, chunks: string[]): void {
  for (let i = 0; i < node.childNodes.length; i++) {
    const child = node.childNodes[i];
    if (!child) {
      continue;
    }

    if (child.nodeType === TEXT_NODE) {
      if (child.nodeValue) {
        chunks.push(child.nodeValue);
      }
      continue;
    }

    if (isElementNode(child) && !isScopeInternalElement(child)) {
      const childTag = child.tagName.toLowerCase();
      if (!SKIPPED_TEXT_TAGS.has(childTag)) {
        collectVisibleText(child, chunks);
      }
    }
  }
}

function extractTextPreview(el: Element): string {
  const chunks: string[] = [];
  collectVisibleText(el, chunks);
  const normalized = chunks.join('').replace(/\s+/g, ' ').trim();

  if (normalized.length <= MAX_TEXT_PREVIEW_LENGTH) {
    return normalized;
  }

  return `${normalized.slice(0, MAX_TEXT_PREVIEW_LENGTH)}…`;
}

function getNonInternalChildren(el: Element): Element[] {
  const result: Element[] = [];
  for (let i = 0; i < el.children.length; i++) {
    const child = el.children[i];
    if (child && !isScopeInternalElement(child)) {
      result.push(child);
    }
  }
  return result;
}

function getSameTagSiblingIndex(el: Element, tagLower: string): number {
  const parent = el.parentElement;
  if (!parent || isScopeInternalElement(el)) {
    return -1;
  }

  let sameTagCount = 0;
  for (let i = 0; i < parent.children.length; i++) {
    const sibling = parent.children[i];
    if (!sibling || isScopeInternalElement(sibling)) {
      continue;
    }
    if (sibling === el) {
      return sameTagCount;
    }
    if (sibling.tagName.toLowerCase() === tagLower) {
      sameTagCount++;
    }
  }

  return -1;
}

function buildSelectorHint(tag: string, id: string | null, classes: string[]): string {
  const idPart = id ? `#${id}` : '';
  const classPart = classes
    .slice(0, 2)
    .map((cls) => `.${cls}`)
    .join('');
  return `${tag}${idPart}${classPart}`;
}

/**
 * Формирует неизменяемую сводку о DOM-элементе без ссылки на живой узел.
 */
export function inspectElement(el: Element): DomNodeSummary {
  const tag = el.tagName.toLowerCase();
  const rawId = el.getAttribute('id');
  const id = rawId && rawId.trim().length > 0 ? rawId.trim() : null;
  const classes = getElementClasses(el);
  const attributes = getElementAttributes(el);
  const textPreview = extractTextPreview(el);
  const childCount = getNonInternalChildren(el).length;
  const pathIndex = getSameTagSiblingIndex(el, tag);
  const selectorHint = buildSelectorHint(tag, id, classes);

  return {
    tag,
    id,
    classes,
    attributes,
    textPreview,
    childCount,
    pathIndex,
    selectorHint,
  };
}

/**
 * Возвращает список сводок предков от верхнего узла к непосредственному родителю `el`
 * (не включая сам `el`).
 */
export function getDomAncestors(
  el: Element,
  maxDepth: number = DEFAULT_MAX_ANCESTOR_DEPTH,
): DomNodeSummary[] {
  const limit = Number.isFinite(maxDepth) ? Math.max(0, Math.floor(maxDepth)) : DEFAULT_MAX_ANCESTOR_DEPTH;
  if (limit === 0) {
    return [];
  }

  const ancestors: DomNodeSummary[] = [];
  let current: Element | null = el.parentElement;

  while (current && ancestors.length < limit) {
    if (isScopeInternalElement(current)) {
      break;
    }
    ancestors.push(inspectElement(current));
    current = current.parentElement;
  }

  return ancestors.reverse();
}

function selectChildrenWindow(
  children: Element[],
  maxChildren: number,
  targetChild?: Element,
): Element[] {
  if (maxChildren <= 0 || children.length === 0) {
    return [];
  }
  if (children.length <= maxChildren) {
    return children;
  }

  if (targetChild) {
    const targetIndex = children.indexOf(targetChild);
    if (targetIndex >= maxChildren) {
      const halfWindow = Math.floor(maxChildren / 2);
      const start = Math.max(
        0,
        Math.min(targetIndex - halfWindow, children.length - maxChildren),
      );
      return children.slice(start, start + maxChildren);
    }
  }

  return children.slice(0, maxChildren);
}

/**
 * Строит снимок DOM-дерева вокруг выбранного элемента `el`:
 * начиная с его родителя (или самого `el`, если родителя нет),
 * отмечая `isSelected: true` на `el` и раскрывая его потомков до `maxChildDepth`.
 */
export function getDomTreeAround(
  el: Element,
  options?: { maxChildDepth?: number; maxChildrenPerNode?: number },
): DomTreeNode {
  const rawMaxDepth = options?.maxChildDepth ?? DEFAULT_MAX_CHILD_DEPTH;
  const maxChildDepth = Number.isFinite(rawMaxDepth) ? Math.max(0, Math.floor(rawMaxDepth)) : DEFAULT_MAX_CHILD_DEPTH;

  const rawMaxChildren = options?.maxChildrenPerNode ?? DEFAULT_MAX_CHILDREN_PER_NODE;
  const maxChildrenPerNode = Number.isFinite(rawMaxChildren)
    ? Math.max(0, Math.floor(rawMaxChildren))
    : DEFAULT_MAX_CHILDREN_PER_NODE;

  const parent = el.parentElement;
  const hasUsableParent = Boolean(parent && !isScopeInternalElement(parent));
  const rootEl = hasUsableParent && parent ? parent : el;

  const buildSubtree = (node: Element, isSelected: boolean, remainingDepth: number): DomTreeNode => {
    const children: DomTreeNode[] = [];

    if (remainingDepth > 0 && maxChildrenPerNode > 0) {
      const nonInternal = getNonInternalChildren(node);
      const visibleChildren = selectChildrenWindow(
        nonInternal,
        maxChildrenPerNode,
        node === rootEl && hasUsableParent ? el : undefined,
      );

      for (const child of visibleChildren) {
        if (node === rootEl && hasUsableParent) {
          const childIsSelected = child === el;
          children.push(buildSubtree(child, childIsSelected, childIsSelected ? maxChildDepth : 0));
        } else {
          children.push(buildSubtree(child, false, remainingDepth - 1));
        }
      }
    }

    return {
      summary: inspectElement(node),
      nodePath: getElementNodePath(node),
      isSelected,
      children,
    };
  };

  if (hasUsableParent) {
    return buildSubtree(rootEl, false, 1);
  }

  return buildSubtree(el, true, maxChildDepth);
}
