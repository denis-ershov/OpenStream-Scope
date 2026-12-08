import { beforeEach, describe, expect, it } from 'vitest';
import { SCOPE_HOST_ATTR } from '../../src/core/dom/inspector';
import { evaluateSelector } from '../../src/core/selectors/evaluator';

describe('evaluator: валидация и безопасная обработка ошибок', () => {
  beforeEach(() => {
    document.body.innerHTML = '<main><a href="/1">Один</a><a href="/2">Два</a></main>';
  });

  it('возвращает ошибку для пустого или состоящего из пробелов селектора', () => {
    expect(evaluateSelector('', 'css')).toEqual({
      ok: false,
      error: 'Селектор не может быть пустым',
    });
    expect(evaluateSelector('   \t\n ', 'xpath')).toEqual({
      ok: false,
      error: 'Селектор не может быть пустым',
    });
  });

  it('безопасно перехватывает невалидный CSS-селектор', () => {
    const result = evaluateSelector('div >> ???', 'css');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.length).toBeGreaterThan(0);
    }
  });

  it('безопасно перехватывает невалидный XPath', () => {
    const result = evaluateSelector('//div[', 'xpath');
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.length).toBeGreaterThan(0);
    }
  });

  it('возвращает ошибку для XPath, возвращающего примитивные значения вместо узлов', () => {
    for (const expr of ['count(//a)', "'hello'", '1 + 1', 'true()']) {
      const result = evaluateSelector(expr, 'xpath');
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.length).toBeGreaterThan(0);
      }
    }
  });

  it('возвращает ошибку для невалидного excludeSelector (даже при 0 совпадениях)', () => {
    const result1 = evaluateSelector('a', 'css', { excludeSelector: 'div >> ???' });
    expect(result1.ok).toBe(false);

    const result2 = evaluateSelector('.non-existent', 'css', { excludeSelector: '[unclosed' });
    expect(result2.ok).toBe(false);

    const result3 = evaluateSelector('//a', 'xpath', { excludeSelector: 'div >> ???' });
    expect(result3.ok).toBe(false);
  });
});

describe('evaluator: вычисление CSS и XPath, scope, excludeSelector, limit и защита от Scope UI', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div ${SCOPE_HOST_ATTR}="">
        <a class="item" href="/internal">Внутренняя ссылка</a>
      </div>
      <section id="scope-a">
        <a class="item" href="/a1">A1</a>
        <a class="item skip" href="/a2">A2</a>
        <a class="item" href="/a3">A3</a>
      </section>
      <section id="scope-b">
        <a class="item" href="/b1">B1</a>
      </section>
    `;
  });

  it('всегда исключает внутренние элементы OpenStream Scope для CSS и XPath', () => {
    const cssResult = evaluateSelector('a.item', 'css');
    expect(cssResult.ok).toBe(true);
    if (cssResult.ok) {
      expect(cssResult.totalMatched).toBe(4);
      expect(cssResult.elements).toHaveLength(4);
      expect(cssResult.elements.every((el) => el.getAttribute('href') !== '/internal')).toBe(true);
    }

    const xpathResult = evaluateSelector("//a[contains(@class, 'item')]", 'xpath');
    expect(xpathResult.ok).toBe(true);
    if (xpathResult.ok) {
      expect(xpathResult.totalMatched).toBe(4);
      expect(xpathResult.elements).toHaveLength(4);
      expect(xpathResult.elements.every((el) => el.getAttribute('href') !== '/internal')).toBe(
        true,
      );
    }
  });

  it('ограничивает поиск областью scope и применяет excludeSelector', () => {
    const scopeA = document.getElementById('scope-a')!;

    const cssResult = evaluateSelector('a.item', 'css', {
      scope: scopeA,
      excludeSelector: '.skip',
    });
    expect(cssResult.ok).toBe(true);
    if (cssResult.ok) {
      expect(cssResult.totalMatched).toBe(2);
      expect(cssResult.elements.map((el) => el.textContent)).toEqual(['A1', 'A3']);
    }

    const xpathResult = evaluateSelector(".//a[contains(@class, 'item')]", 'xpath', {
      scope: scopeA,
      excludeSelector: '.skip',
    });
    expect(xpathResult.ok).toBe(true);
    if (xpathResult.ok) {
      expect(xpathResult.totalMatched).toBe(2);
      expect(xpathResult.elements.map((el) => el.textContent)).toEqual(['A1', 'A3']);
    }
  });

  it('применяет limit к elements, сохраняя полное число неисключённых совпадений в totalMatched', () => {
    const cssResult = evaluateSelector('a.item', 'css', { limit: 2 });
    expect(cssResult.ok).toBe(true);
    if (cssResult.ok) {
      expect(cssResult.totalMatched).toBe(4);
      expect(cssResult.elements).toHaveLength(2);
      expect(cssResult.elements.map((el) => el.textContent)).toEqual(['A1', 'A2']);
    }

    const xpathResult = evaluateSelector('//a', 'xpath', {
      excludeSelector: '.skip',
      limit: 1,
    });
    expect(xpathResult.ok).toBe(true);
    if (xpathResult.ok) {
      expect(xpathResult.totalMatched).toBe(3);
      expect(xpathResult.elements).toHaveLength(1);
      expect(xpathResult.elements[0]!.textContent).toBe('A1');
    }
  });

  it('корректно использует нативный document.evaluate при его наличии и отсеивает примитивные результаты', () => {
    const links = Array.from(document.querySelectorAll('a.item'));
    const originalEvaluate = (document as { evaluate?: Document['evaluate'] }).evaluate;

    try {
      // Эмуляция нативного браузерного document.evaluate, возвращающего ORDERED_NODE_SNAPSHOT_TYPE (7)
      (document as { evaluate?: unknown }).evaluate = (expr: string) => {
        if (expr === 'count(//a)') {
          return { resultType: 1, numberValue: links.length, snapshotLength: 0, snapshotItem: () => null };
        }
        return {
          resultType: 7,
          snapshotLength: links.length,
          snapshotItem: (idx: number) => links[idx] ?? null,
        };
      };

      const okResult = evaluateSelector('//a', 'xpath', { excludeSelector: '.skip', limit: 2 });
      expect(okResult.ok).toBe(true);
      if (okResult.ok) {
        expect(okResult.totalMatched).toBe(3);
        expect(okResult.elements).toHaveLength(2);
      }

      const primitiveResult = evaluateSelector('count(//a)', 'xpath');
      expect(primitiveResult.ok).toBe(false);
    } finally {
      if (originalEvaluate === undefined) {
        delete (document as { evaluate?: Document['evaluate'] }).evaluate;
      } else {
        (document as { evaluate?: Document['evaluate'] }).evaluate = originalEvaluate;
      }
    }
  });
});
