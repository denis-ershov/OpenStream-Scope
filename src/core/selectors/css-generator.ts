import type { SelectorCandidate } from '../../shared/types';
import { isScopeInternalElement } from '../dom/inspector';
import { evaluateSelector } from './evaluator';

const MAX_STABLE_ID_LENGTH = 64;
const MAX_STABLE_CLASS_LENGTH = 64;
const MAX_ATTR_VALUE_LENGTH = 120;
const MAX_PATH_DEPTH = 10;

const UUID_PATTERN = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
const REACT_USE_ID_PATTERN = /^(:[a-zA-Z0-9]+:|«[rR][0-9a-zA-Z]+»)$/;
const AUTO_ID_PREFIX_PATTERN =
  /^(ember\d+|radix-|headlessui-|mui-\d+|react-aria|cdk-[a-z-]+-\d+|downshift-\d+|rc_select_\d+|uid-\d+|guid-)/i;
const PURE_HEX_LONG_PATTERN = /^[0-9a-f]{8,}$/i;
const TRAILING_LONG_HASH_PATTERN = /[-_][0-9a-f]{8,}$/i;

const CSS_IN_JS_CLASS_PATTERN =
  /^(css-[a-z0-9]{4,}|sc-[a-zA-Z0-9]{5,}|jss\d+|makeStyles-|MuiBox-root-|emotion-)/;
const CSS_MODULES_HASH_PATTERN = /__([a-zA-Z0-9_-]{4,})$/;
const PURE_HEX_CLASS_PATTERN = /^[0-9a-f]{6,}$/i;

/**
 * Приоритетные атрибуты, предпочитаемые при построении устойчивых селекторов.
 */
const PRIORITY_ATTRIBUTES: ReadonlyArray<{ attr: string; label: string; includeTag: boolean }> = [
  { attr: 'data-testid', label: 'По data-testid', includeTag: false },
  { attr: 'data-qa', label: 'По data-qa', includeTag: false },
  { attr: 'data-cy', label: 'По data-cy', includeTag: false },
  { attr: 'aria-label', label: 'По aria-label', includeTag: true },
  { attr: 'name', label: 'По атрибуту name', includeTag: true },
];

/**
 * Экранирует CSS-идентификатор по спецификации CSSOM.
 * Использует нативный `CSS.escape`, а при его отсутствии — совместимый фоллбэк.
 */
export function escapeCssIdent(value: string): string {
  if (typeof globalThis.CSS !== 'undefined' && typeof globalThis.CSS.escape === 'function') {
    return globalThis.CSS.escape(value);
  }

  const str = String(value);
  const length = str.length;
  let result = '';

  for (let i = 0; i < length; i++) {
    const codeUnit = str.charCodeAt(i);

    if (codeUnit === 0x0000) {
      result += '\uFFFD';
      continue;
    }

    if (
      (codeUnit >= 0x0001 && codeUnit <= 0x001f) ||
      codeUnit === 0x007f ||
      (i === 0 && codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (i === 1 && codeUnit >= 0x0030 && codeUnit <= 0x0039 && str.charCodeAt(0) === 0x002d)
    ) {
      result += `\\${codeUnit.toString(16)} `;
      continue;
    }

    if (i === 0 && length === 1 && codeUnit === 0x002d) {
      result += `\\${str.charAt(i)}`;
      continue;
    }

    if (
      codeUnit >= 0x0080 ||
      codeUnit === 0x002d ||
      codeUnit === 0x005f ||
      (codeUnit >= 0x0030 && codeUnit <= 0x0039) ||
      (codeUnit >= 0x0041 && codeUnit <= 0x005a) ||
      (codeUnit >= 0x0061 && codeUnit <= 0x007a)
    ) {
      result += str.charAt(i);
      continue;
    }

    result += `\\${str.charAt(i)}`;
  }

  return result;
}

function escapeCssAttrValue(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ');
}

function looksLikeHashToken(token: string): boolean {
  if (token.length < 4) {
    return false;
  }
  if (/^[0-9a-f]{5,}$/i.test(token) && /\d/.test(token)) {
    return true;
  }
  const hasDigit = /\d/.test(token);
  const hasUpper = /[A-Z]/.test(token);
  const hasLower = /[a-z]/.test(token);
  return hasDigit && hasUpper && hasLower;
}

/**
 * Проверяет, является ли HTML `id` устойчивым для селекторов.
 * Отфильтровывает React `:r0:`, UUID, длинные хэши, `ember123`, `radix-...` и чисто числовые ID.
 */
export function isStableId(id: string): boolean {
  const trimmed = id.trim();
  if (trimmed.length === 0 || trimmed.length > MAX_STABLE_ID_LENGTH) {
    return false;
  }
  if (/\s/.test(trimmed)) {
    return false;
  }
  if (/^\d+$/.test(trimmed)) {
    return false;
  }
  if (REACT_USE_ID_PATTERN.test(trimmed)) {
    return false;
  }
  if (UUID_PATTERN.test(trimmed)) {
    return false;
  }
  if (AUTO_ID_PREFIX_PATTERN.test(trimmed)) {
    return false;
  }
  if (PURE_HEX_LONG_PATTERN.test(trimmed) || TRAILING_LONG_HASH_PATTERN.test(trimmed)) {
    return false;
  }
  if (trimmed.includes(':r') || trimmed.includes(':R')) {
    return false;
  }

  return true;
}

/**
 * Проверяет, является ли CSS-класс устойчивым и семантическим.
 * Отфильтровывает CSS-in-JS (`css-1a2b3c4`, `sc-bdfBwQ`), CSS Modules хэши (`styles_root__9xK2a`),
 * Tailwind arbitrary/псевдоклассы (`w-[120px]`, `hover:...`), однобуквенные и хэш-классы.
 */
export function isStableClass(cls: string): boolean {
  const trimmed = cls.trim();
  if (trimmed.length <= 1 || trimmed.length > MAX_STABLE_CLASS_LENGTH) {
    return false;
  }
  if (/\s/.test(trimmed)) {
    return false;
  }
  // Tailwind arbitrary values, псевдоклассы, модификаторы прозрачности и !important
  if (
    trimmed.includes('[') ||
    trimmed.includes(']') ||
    trimmed.includes(':') ||
    trimmed.includes('/') ||
    trimmed.startsWith('!')
  ) {
    return false;
  }
  // Числовые или начинающиеся с цифры хэши
  if (/^\d/.test(trimmed)) {
    return false;
  }
  // CSS-in-JS шаблоны
  if (CSS_IN_JS_CLASS_PATTERN.test(trimmed)) {
    return false;
  }
  // CSS Modules: суффикс после `__` с признаками хэша (но не обычный BEM вроде `card__title`)
  const cssModulesMatch = CSS_MODULES_HASH_PATTERN.exec(trimmed);
  if (cssModulesMatch?.[1] && looksLikeHashToken(cssModulesMatch[1])) {
    return false;
  }
  // CSS Modules с тройным подчёркиванием
  if (trimmed.includes('___')) {
    return false;
  }
  // Чистый hex-хэш достаточной длины
  if (PURE_HEX_CLASS_PATTERN.test(trimmed)) {
    return false;
  }
  // Короткие/средние случайные токены без разделителей со смесью регистра и цифр
  if (!trimmed.includes('-') && !trimmed.includes('_') && looksLikeHashToken(trimmed)) {
    return false;
  }

  return true;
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

function getSameTagIndex(el: Element): { index: number; total: number } {
  const parent = el.parentElement;
  if (!parent) {
    return { index: 1, total: 1 };
  }

  const tag = el.tagName.toLowerCase();
  let index = 0;
  let total = 0;

  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (!child) {
      continue;
    }
    if (child.tagName.toLowerCase() === tag) {
      total++;
      if (child === el) {
        index = total;
      }
    }
  }

  return { index: index || 1, total: total || 1 };
}

function buildElementSegment(el: Element, options?: { allowNth?: boolean; allowId?: boolean }): string {
  const allowNth = options?.allowNth ?? true;
  const allowId = options?.allowId ?? true;

  if (allowId) {
    const id = el.getAttribute('id')?.trim();
    if (id && isStableId(id)) {
      return `#${escapeCssIdent(id)}`;
    }
  }

  for (const attr of ['data-testid', 'data-qa', 'data-cy']) {
    const val = el.getAttribute(attr)?.trim();
    if (val && val.length <= MAX_ATTR_VALUE_LENGTH) {
      return `[${attr}="${escapeCssAttrValue(val)}"]`;
    }
  }

  const tag = escapeCssIdent(el.tagName.toLowerCase());
  const stableClasses = getStableClasses(el).slice(0, 2);
  const classPart = stableClasses.map((cls) => `.${escapeCssIdent(cls)}`).join('');
  const base = `${tag}${classPart}`;

  if (!allowNth) {
    return base;
  }

  const { index, total } = getSameTagIndex(el);
  if (total > 1) {
    // Проверяем, достаточно ли классов среди соседей того же тега
    const parent = el.parentElement;
    if (parent && stableClasses.length > 0) {
      let sameClassSiblings = 0;
      for (let i = 0; i < parent.children.length; i++) {
        const sibling = parent.children[i];
        if (!sibling || sibling.tagName.toLowerCase() !== el.tagName.toLowerCase()) {
          continue;
        }
        if (stableClasses.every((cls) => sibling.classList.contains(cls))) {
          sameClassSiblings++;
        }
      }
      if (sameClassSiblings === 1) {
        return base;
      }
    }
    return `${base}:nth-of-type(${index})`;
  }

  return base;
}

function buildAncestorPath(
  el: Element,
  scope: ParentNode,
  stopAt?: Element,
  allowNth: boolean = true,
): string | null {
  const segments: string[] = [];
  let current: Element | null = el;
  let depth = 0;

  while (current && current !== stopAt && depth < MAX_PATH_DEPTH) {
    const tagLower = current.tagName.toLowerCase();
    if (tagLower === 'html' || tagLower === 'body') {
      if (segments.length === 0) {
        segments.unshift(tagLower);
      }
      break;
    }

    const segment = buildElementSegment(current, {
      allowNth,
      allowId: allowNth,
    });
    segments.unshift(segment);
    depth++;

    const candidate = segments.join(' > ');
    if (allowNth) {
      const evaluated = evaluateSelector(candidate, 'css', { scope });
      if (evaluated.ok && evaluated.totalMatched === 1 && evaluated.elements[0] === el) {
        return candidate;
      }
    }

    // Если дошли до якорного ID, дальше подниматься не нужно
    if (segment.startsWith('#')) {
      break;
    }

    current = current.parentElement;
  }

  return segments.length > 0 ? segments.join(' > ') : null;
}

/**
 * Генерирует ранжированный список устойчивых CSS-селекторов для элемента:
 * уникальные (`unique`), относительные от `root` (`relative`) и обобщённые (`general`).
 */
export function generateCssSelectors(el: Element, root?: Element): SelectorCandidate[] {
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

    const evaluated = evaluateSelector(normalized, 'css', { scope });
    if (!evaluated.ok || evaluated.totalMatched === 0 || !evaluated.elements.includes(el)) {
      return false;
    }

    seen.add(normalized);
    seen.add(`${strategy}:${normalized}`);
    candidates.push({
      type: 'css',
      selector: normalized,
      strategy,
      matchCount: evaluated.totalMatched,
      label,
    });
    return true;
  };

  const tag = escapeCssIdent(el.tagName.toLowerCase());

  // 1. Приоритетные тестовые и семантические атрибуты (data-testid, data-qa, data-cy)
  for (const { attr, label, includeTag } of PRIORITY_ATTRIBUTES.slice(0, 3)) {
    const raw = el.getAttribute(attr)?.trim();
    if (raw && raw.length <= MAX_ATTR_VALUE_LENGTH) {
      const sel = includeTag
        ? `${tag}[${attr}="${escapeCssAttrValue(raw)}"]`
        : `[${attr}="${escapeCssAttrValue(raw)}"]`;
      const evaluated = evaluateSelector(sel, 'css', { scope: docScope });
      if (evaluated.ok && evaluated.totalMatched > 0 && evaluated.elements.includes(el)) {
        addCandidate(sel, evaluated.totalMatched === 1 ? 'unique' : 'general', label, docScope);
      }
    }
  }

  // 2. Устойчивый ID
  const rawId = el.getAttribute('id')?.trim();
  if (rawId && isStableId(rawId)) {
    const idSelector = `#${escapeCssIdent(rawId)}`;
    const evaluated = evaluateSelector(idSelector, 'css', { scope: docScope });
    if (evaluated.ok && evaluated.totalMatched > 0 && evaluated.elements.includes(el)) {
      addCandidate(
        idSelector,
        evaluated.totalMatched === 1 ? 'unique' : 'general',
        'По устойчивому ID',
        docScope,
      );
    }
  }

  // 3. Доступные семантические атрибуты (aria-label, name)
  for (const { attr, label, includeTag } of PRIORITY_ATTRIBUTES.slice(3)) {
    const raw = el.getAttribute(attr)?.trim();
    if (raw && raw.length <= MAX_ATTR_VALUE_LENGTH) {
      const sel = includeTag
        ? `${tag}[${attr}="${escapeCssAttrValue(raw)}"]`
        : `[${attr}="${escapeCssAttrValue(raw)}"]`;
      const evaluated = evaluateSelector(sel, 'css', { scope: docScope });
      if (evaluated.ok && evaluated.totalMatched > 0 && evaluated.elements.includes(el)) {
        addCandidate(sel, evaluated.totalMatched === 1 ? 'unique' : 'general', label, docScope);
      }
    }
  }

  // 4. Семантические классы (tag.class1.class2 и tag.class1)
  const stableClasses = getStableClasses(el);
  if (stableClasses.length > 0) {
    const fullClassSelector = `${tag}${stableClasses
      .slice(0, 2)
      .map((cls) => `.${escapeCssIdent(cls)}`)
      .join('')}`;
    const evaluated = evaluateSelector(fullClassSelector, 'css', { scope: docScope });
    if (evaluated.ok && evaluated.totalMatched > 0 && evaluated.elements.includes(el)) {
      addCandidate(
        fullClassSelector,
        evaluated.totalMatched === 1 ? 'unique' : 'general',
        evaluated.totalMatched === 1 ? 'По семантическим классам' : 'Обобщённый по классам',
        docScope,
      );
    }

    if (stableClasses.length > 1) {
      const singleClassSelector = `${tag}.${escapeCssIdent(stableClasses[0]!)}`;
      const singleEval = evaluateSelector(singleClassSelector, 'css', { scope: docScope });
      if (singleEval.ok && singleEval.totalMatched > 0 && singleEval.elements.includes(el)) {
        addCandidate(
          singleClassSelector,
          singleEval.totalMatched === 1 ? 'unique' : 'general',
          'Обобщённый по классу',
          docScope,
        );
      }
    }
  }

  // 5. Уникальный структурный путь (если ещё нет уникального кандидата или для полноты выбора)
  const hasUnique = candidates.some((c) => c.strategy === 'unique');
  const uniquePath = buildAncestorPath(el, docScope, undefined, true);
  if (uniquePath && !hasUnique) {
    addCandidate(uniquePath, 'unique', 'Уникальный структурный путь', docScope);
  } else if (uniquePath) {
    addCandidate(uniquePath, 'unique', 'Структурный путь', docScope);
  }

  // 6. Относительный селектор от root (если root задан и содержит el)
  if (root && root !== el && root.contains(el) && !isScopeInternalElement(root)) {
    let addedRelative = false;

    if (stableClasses.length > 0) {
      const relClassSel = `${tag}${stableClasses
        .slice(0, 2)
        .map((cls) => `.${escapeCssIdent(cls)}`)
        .join('')}`;
      const relEval = evaluateSelector(relClassSel, 'css', { scope: root });
      if (relEval.ok && relEval.totalMatched === 1 && relEval.elements[0] === el) {
        if (!seen.has(`relative:${relClassSel}`)) {
          seen.add(`relative:${relClassSel}`);
          candidates.push({
            type: 'css',
            selector: relClassSel,
            strategy: 'relative',
            matchCount: relEval.totalMatched,
            label: 'Относительный селектор',
          });
          addedRelative = true;
        }
      }
    }

    if (!addedRelative) {
      const relPath = buildAncestorPath(el, root, root, true);
      if (relPath) {
        const relEval = evaluateSelector(relPath, 'css', { scope: root });
        if (relEval.ok && relEval.totalMatched > 0 && relEval.elements.includes(el)) {
          seen.add(`relative:${relPath}`);
          candidates.push({
            type: 'css',
            selector: relPath,
            strategy: 'relative',
            matchCount: relEval.totalMatched,
            label: 'Относительный путь от контейнера',
          });
        }
      }
    }
  }

  // 7. Обобщённый путь без :nth-of-type (для списков и карточек)
  const hasGeneral = candidates.some((c) => c.strategy === 'general');
  if (!hasGeneral) {
    const generalPath = buildAncestorPath(el, docScope, undefined, false);
    if (generalPath) {
      addCandidate(generalPath, 'general', 'Обобщённый структурный путь', docScope);
    }
  }

  return candidates;
}
