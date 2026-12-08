import { beforeEach, describe, expect, it } from 'vitest';
import { SCOPE_HOST_ATTR } from '../../src/core/dom/inspector';
import {
  escapeXPathLiteral,
  generateXPathSelectors,
} from '../../src/core/selectors/xpath-generator';

describe('xpath-generator: escapeXPathLiteral', () => {
  it('оборачивает обычные строки в одинарные кавычки', () => {
    expect(escapeXPathLiteral('checkout-btn')).toBe("'checkout-btn'");
    expect(escapeXPathLiteral('Он сказал "привет"')).toBe('\'Он сказал "привет"\'');
  });

  it('оборачивает строки с одинарной кавычкой в двойные кавычки', () => {
    expect(escapeXPathLiteral("it's ok")).toBe('"it\'s ok"');
  });

  it('использует concat(...) при наличии обоих типов кавычек', () => {
    expect(escapeXPathLiteral(`It's "great"`)).toBe(`concat('It', "'", 's "great"')`);
    expect(escapeXPathLiteral(`'"'`)).toBe(`concat("'", '"', "'")`);
  });
});

describe('xpath-generator: generateXPathSelectors', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('генерирует короткие XPath по приоритетным атрибутам и игнорирует хэш-классы и нестабильные ID', () => {
    document.body.innerHTML = `
      <main>
        <button
          id="ember123"
          class="css-1a2b3c4 sc-bdfBwQ styles_root__9xK2a action-btn"
          data-testid="buy-now"
          aria-label="Купить сейчас"
        >
          Купить
        </button>
      </main>
    `;

    const btn = document.querySelector('button')!;
    const candidates = generateXPathSelectors(btn);

    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0]!.type).toBe('xpath');
    expect(candidates[0]!.selector).toBe("//*[@data-testid='buy-now']");
    expect(candidates[0]!.strategy).toBe('unique');
    expect(candidates[0]!.matchCount).toBe(1);

    const selectors = candidates.map((c) => c.selector);
    expect(selectors.some((s) => s.includes("@aria-label='Купить сейчас'"))).toBe(true);
    // Структурный путь с позициями [n]
    expect(selectors.some((s) => s.startsWith('/html/') && /\[\d+\]/.test(s))).toBe(true);

    for (const candidate of candidates) {
      expect(candidate.selector).not.toContain('ember123');
      expect(candidate.selector).not.toContain('css-1a2b3c4');
      expect(candidate.selector).not.toContain('sc-bdfBwQ');
      expect(candidate.selector).not.toContain('styles_root__9xK2a');
      expect(candidate.matchCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('использует устойчивый ID и экранирует кавычки в атрибутах', () => {
    document.body.innerHTML = `
      <section>
        <a id="promo-link">Акция</a>
      </section>
    `;

    const link = document.getElementById('promo-link')!;
    link.setAttribute('aria-label', `It's "promo"`);
    const candidates = generateXPathSelectors(link);
    const selectors = candidates.map((c) => c.selector);

    expect(selectors).toContain("//*[@id='promo-link']");
    expect(selectors.some((s) => s.includes(`concat('It', "'", 's "promo"')`))).toBe(true);
  });

  it('генерирует относительный XPath (.//...) при переданном root и корректный структурный путь с [n]', () => {
    document.body.innerHTML = `
      <section id="feed">
        <article class="post"><h2 class="post-title">Первый</h2></article>
        <article class="post"><h2 class="post-title">Второй</h2></article>
      </section>
    `;

    const feed = document.getElementById('feed')!;
    const secondTitle = feed.querySelectorAll('h2')[1]!;
    const candidates = generateXPathSelectors(secondTitle, feed);

    const relative = candidates.find((c) => c.strategy === 'relative');
    expect(relative).toBeDefined();
    expect(relative!.selector.startsWith('.//')).toBe(true);
    expect(relative!.matchCount).toBeGreaterThanOrEqual(1);

    const structural = candidates.find((c) => c.selector.startsWith('/html/'));
    expect(structural).toBeDefined();
    expect(structural!.selector).toContain('article[2]');
    expect(structural!.matchCount).toBe(1);
  });

  it('не учитывает внутренние элементы расширения в matchCount', () => {
    document.body.innerHTML = `
      <div ${SCOPE_HOST_ATTR}=""><span data-testid="badge">UI</span></div>
      <main><span data-testid="badge">Страница</span></main>
    `;

    const pageBadge = document.querySelector('main [data-testid="badge"]')!;
    const candidates = generateXPathSelectors(pageBadge);
    const byTestId = candidates.find((c) => c.selector === "//*[@data-testid='badge']");

    expect(byTestId).toBeDefined();
    expect(byTestId!.matchCount).toBe(1);
  });
});
