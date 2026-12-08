import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { SCOPE_HOST_ATTR } from '../../src/core/dom/inspector';
import {
  escapeCssIdent,
  generateCssSelectors,
  isStableClass,
  isStableId,
} from '../../src/core/selectors/css-generator';

describe('css-generator: escapeCssIdent', () => {
  const originalCss = globalThis.CSS;

  afterEach(() => {
    Object.defineProperty(globalThis, 'CSS', {
      value: originalCss,
      configurable: true,
      writable: true,
    });
  });

  it('экранирует спецсимволы, двоеточия и ведущие цифры', () => {
    expect(escapeCssIdent('simple-name_1')).toBe('simple-name_1');
    expect(escapeCssIdent('foo:bar.baz')).toBe('foo\\:bar\\.baz');
    expect(escapeCssIdent('123abc')).toBe('\\31 23abc');
    expect(escapeCssIdent('-9item')).toBe('-\\39 item');
  });

  it('работает через фоллбэк, если globalThis.CSS.escape недоступен', () => {
    Object.defineProperty(globalThis, 'CSS', {
      value: undefined,
      configurable: true,
      writable: true,
    });

    expect(escapeCssIdent('a:b[c]')).toBe('a\\:b\\[c\\]');
    expect(escapeCssIdent('0starts-with-digit')).toBe('\\30 starts-with-digit');
    expect(escapeCssIdent('-')).toBe('\\-');
    expect(escapeCssIdent('card_title-2')).toBe('card_title-2');
  });
});

describe('css-generator: isStableId', () => {
  it('принимает семантические устойчивые ID', () => {
    expect(isStableId('hero')).toBe(true);
    expect(isStableId('main-navigation')).toBe(true);
    expect(isStableId('product_card_1')).toBe(true);
    expect(isStableId('searchInput')).toBe(true);
  });

  it('отфильтровывает React useId, UUID, хэши, ember/radix и чисто числовые ID', () => {
    expect(isStableId('')).toBe(false);
    expect(isStableId('   ')).toBe(false);
    expect(isStableId(':r0:')).toBe(false);
    expect(isStableId(':R1a2b:')).toBe(false);
    expect(isStableId('ember123')).toBe(false);
    expect(isStableId('radix-:r4:')).toBe(false);
    expect(isStableId('radix-12')).toBe(false);
    expect(isStableId('123456')).toBe(false);
    expect(isStableId('550e8400-e29b-41d4-a716-446655440000')).toBe(false);
    expect(isStableId('a1b2c3d4e5f6a7b8')).toBe(false);
  });
});

describe('css-generator: isStableClass', () => {
  it('принимает семантические и BEM-классы', () => {
    expect(isStableClass('card')).toBe(true);
    expect(isStableClass('card-link')).toBe(true);
    expect(isStableClass('product-card__title')).toBe(true);
    expect(isStableClass('nav__item--active')).toBe(true);
    expect(isStableClass('btn-primary')).toBe(true);
  });

  it('отфильтровывает CSS-in-JS, CSS Modules хэши, Tailwind arbitrary/псевдоклассы и однобуквенные классы', () => {
    expect(isStableClass('')).toBe(false);
    expect(isStableClass('css-1a2b3c4')).toBe(false);
    expect(isStableClass('sc-bdfBwQ')).toBe(false);
    expect(isStableClass('styles_root__9xK2a')).toBe(false);
    expect(isStableClass('Button_primary__2f3a1')).toBe(false);
    expect(isStableClass('w-[120px]')).toBe(false);
    expect(isStableClass('hover:bg-blue-500')).toBe(false);
    expect(isStableClass('md:flex')).toBe(false);
    expect(isStableClass('bg-black/50')).toBe(false);
    expect(isStableClass('a')).toBe(false);
    expect(isStableClass('9f8e7d6c')).toBe(false);
  });
});

describe('css-generator: generateCssSelectors', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('отдаёт приоритет data-testid, data-qa, data-cy и игнорирует хэш-классы и нестабильные ID', () => {
    document.body.innerHTML = `
      <main>
        <button
          id=":r0:"
          class="css-1a2b3c4 sc-bdfBwQ styles_root__9xK2a btn-submit"
          data-testid="checkout-btn"
          aria-label="Оформить заказ"
        >
          Оформить
        </button>
      </main>
    `;

    const btn = document.querySelector('button')!;
    const candidates = generateCssSelectors(btn);

    expect(candidates.length).toBeGreaterThan(0);
    expect(candidates[0]!.type).toBe('css');
    expect(candidates[0]!.selector).toBe('[data-testid="checkout-btn"]');
    expect(candidates[0]!.strategy).toBe('unique');
    expect(candidates[0]!.matchCount).toBe(1);

    for (const candidate of candidates) {
      expect(candidate.selector).not.toContain('css-1a2b3c4');
      expect(candidate.selector).not.toContain('sc-bdfBwQ');
      expect(candidate.selector).not.toContain('styles_root__9xK2a');
      expect(candidate.selector).not.toContain(':r0:');
      expect(candidate.matchCount).toBeGreaterThanOrEqual(1);
    }
  });

  it('поддерживает data-qa, data-cy, устойчивый id, aria-label и name', () => {
    document.body.innerHTML = `
      <form id="checkout-form">
        <input id="email-input" name="email" data-qa="email-field" aria-label="Почта" />
        <button data-cy="submit-order">Отправить</button>
      </form>
    `;

    const input = document.getElementById('email-input')!;
    const inputCandidates = generateCssSelectors(input);
    const inputSelectors = inputCandidates.map((c) => c.selector);

    expect(inputSelectors[0]).toBe('[data-qa="email-field"]');
    expect(inputSelectors).toContain('#email-input');
    expect(inputSelectors.some((s) => s.includes('aria-label="Почта"'))).toBe(true);
    expect(inputSelectors.some((s) => s.includes('name="email"'))).toBe(true);

    const submitBtn = document.querySelector('[data-cy="submit-order"]')!;
    const btnCandidates = generateCssSelectors(submitBtn);
    expect(btnCandidates[0]!.selector).toBe('[data-cy="submit-order"]');
  });

  it('генерирует относительный селектор при переданном root и обобщённый для повторяющихся карточек', () => {
    document.body.innerHTML = `
      <section id="catalog">
        <article class="product-card"><a class="card-link" href="/1">Товар 1</a></article>
        <article class="product-card"><a class="card-link" href="/2">Товар 2</a></article>
        <article class="product-card"><a class="card-link" href="/3">Товар 3</a></article>
      </section>
    `;

    const catalog = document.getElementById('catalog')!;
    const secondLink = catalog.querySelectorAll('a.card-link')[1]!;
    const candidates = generateCssSelectors(secondLink, catalog);

    const unique = candidates.find((c) => c.strategy === 'unique');
    const relative = candidates.find((c) => c.strategy === 'relative');
    const general = candidates.find((c) => c.strategy === 'general');

    expect(unique).toBeDefined();
    expect(unique!.matchCount).toBe(1);
    expect(document.querySelector(unique!.selector)).toBe(secondLink);

    expect(relative).toBeDefined();
    expect(relative!.selector).not.toContain('#catalog');
    expect(catalog.querySelectorAll(relative!.selector).length).toBe(relative!.matchCount);
    expect(Array.from(catalog.querySelectorAll(relative!.selector))).toContain(secondLink);

    expect(general).toBeDefined();
    expect(general!.matchCount).toBe(3);
    expect(document.querySelectorAll(general!.selector)).toHaveLength(3);
  });

  it('не учитывает внутренние элементы OpenStream Scope при подсчёте matchCount', () => {
    document.body.innerHTML = `
      <div ${SCOPE_HOST_ATTR}=""><a class="card-link">Внутренняя</a></div>
      <main><a class="card-link" href="/real">Реальная</a></main>
    `;

    const realLink = document.querySelector('main a.card-link')!;
    const candidates = generateCssSelectors(realLink);
    const byClass = candidates.find((c) => c.selector === 'a.card-link');

    expect(byClass).toBeDefined();
    expect(byClass!.matchCount).toBe(1);
  });
});
