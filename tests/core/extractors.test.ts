import { beforeEach, describe, expect, it } from 'vitest';
import { SCOPE_HOST_ATTR } from '../../src/core/dom/inspector';
import {
  attributeExtractorPlugin,
  dataAttributeExtractorPlugin,
  discoverInContainer,
  htmlExtractorPlugin,
  imageExtractorPlugin,
  textExtractorPlugin,
} from '../../src/core/extractors/basic-extractors';
import {
  discoverLinksInContainer,
  linkExtractorPlugin,
  resolveSafeUrl,
} from '../../src/core/extractors/link-extractor';
import {
  createDefaultExtractorRegistry,
  ExtractorRegistry,
  type ExtractorPlugin,
} from '../../src/core/extractors/registry';
import {
  runExtractionRule,
  runExtractionSchema,
} from '../../src/core/extractors/runner';
import type { ExtractionRule, ExtractionSchema } from '../../src/shared/types';

const BASE_URL = 'https://shop.example.com/catalog/index.html';

describe('resolveSafeUrl: разрешение URL и фильтрация опасных протоколов', () => {
  it('разрешает относительные и протокольно-относительные URL относительно baseUrl', () => {
    expect(resolveSafeUrl('/product/1', BASE_URL)).toBe('https://shop.example.com/product/1');
    expect(resolveSafeUrl('item.html?ref=nav', BASE_URL)).toBe(
      'https://shop.example.com/catalog/item.html?ref=nav',
    );
    expect(resolveSafeUrl('//cdn.example.com/img/a.png', BASE_URL)).toBe(
      'https://cdn.example.com/img/a.png',
    );
    expect(resolveSafeUrl('#details', BASE_URL)).toBe(
      'https://shop.example.com/catalog/index.html#details',
    );
  });

  it('отклоняет javascript:, vbscript:, data:text/html и пустые строки', () => {
    expect(resolveSafeUrl('javascript:alert(1)', BASE_URL)).toBeNull();
    expect(resolveSafeUrl('  JaVaScRiPt:alert(1) ', BASE_URL)).toBeNull();
    expect(resolveSafeUrl('java\tscript:alert(1)', BASE_URL)).toBeNull();
    expect(resolveSafeUrl('vbscript:msgbox("xss")', BASE_URL)).toBeNull();
    expect(resolveSafeUrl('data:text/html,<script>alert(1)</script>', BASE_URL)).toBeNull();
    expect(resolveSafeUrl('DATA:text/html;charset=utf-8,<h1>XSS</h1>', BASE_URL)).toBeNull();
    expect(resolveSafeUrl('   ', BASE_URL)).toBeNull();
  });

  it('разрешает безопасные схемы mailto:, tel: и data:image/*', () => {
    expect(resolveSafeUrl('mailto:support@example.com', BASE_URL)).toBe(
      'mailto:support@example.com',
    );
    expect(resolveSafeUrl('tel:+79990001122', BASE_URL)).toBe('tel:+79990001122');
    expect(resolveSafeUrl('data:image/png;base64,iVBORw0KGgo=', BASE_URL)).toBe(
      'data:image/png;base64,iVBORw0KGgo=',
    );
  });
});

describe('discoverLinksInContainer: поиск, нормализация, безопасность и дедупликация ссылок', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <div id="container">
        <a href="/product/1">  Товар   1 </a>
        <a href="sub/page.html">Подраздел</a>
        <a href="/product/1">Дубликат товара 1</a>
        <a href="https://shop.example.com/product/1">Абсолютный дубликат</a>
        <a href="javascript:alert(1)">Опасная JS-ссылка</a>
        <a href="vbscript:msgbox(1)">Опасная VBS-ссылка</a>
        <a href="data:text/html,<script>alert(1)</script>">Опасный data HTML</a>
        <a href="">Пустая ссылка</a>
        <div ${SCOPE_HOST_ATTR}="">
          <a href="/internal-ui-link">Ссылка внутри Scope UI</a>
        </div>
      </div>
    `;
  });

  it('преобразует относительные ссылки, фильтрует опасные, дедуплицирует и исключает Scope UI', () => {
    const container = document.getElementById('container')!;
    const result = discoverLinksInContainer(container, BASE_URL);

    expect(result.total).toBe(2);
    expect(result.items).toHaveLength(2);
    expect(result.items[0]).toMatchObject({
      value: 'https://shop.example.com/product/1',
      href: 'https://shop.example.com/product/1',
      label: 'Товар 1',
      tag: 'a',
    });
    expect(result.items[0]!.nodePath?.length).toBeGreaterThan(0);
    expect(result.items[1]).toMatchObject({
      value: 'https://shop.example.com/catalog/sub/page.html',
      href: 'https://shop.example.com/catalog/sub/page.html',
      label: 'Подраздел',
      tag: 'a',
    });
  });

  it('применяет limit с сохранением точного общего числа в total', () => {
    const container = document.getElementById('container')!;
    const result = discoverLinksInContainer(container, BASE_URL, 1);

    expect(result.total).toBe(2);
    expect(result.items).toHaveLength(1);
    expect(result.items[0]!.href).toBe('https://shop.example.com/product/1');
  });
});

describe('Базовые экстракторы и ExtractorRegistry', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <main id="root">
        <div class="card">
          <h3><a href="/item/42">  Смартфон   Pro  </a></h3>
        </div>
        <img id="img-src" src="/media/phone.jpg" alt="  Фото   смартфона ">
        <img id="img-srcset" srcset="/media/small.webp 400w, /media/large.webp 800w" alt="Превью">
        <img id="img-xss" src="javascript:alert(1)" alt="Bad">
        <p id="text-el">  Привет,   <span>мир</span>!  </p>
        <p id="empty-text">   \n\t  </p>
        <button id="attr-el" title="Добавить в корзину" aria-label="Купить"></button>
        <div id="data-el" data-id="9001" data-price="19990" data-currency="RUB">Товар</div>
        <div id="no-data-el">Без data-атрибутов</div>
        <div id="html-el"><span class="badge">Хит</span></div>
      </main>
    `;
  });

  it('createDefaultExtractorRegistry регистрирует все 6 встроенных типов', () => {
    const registry = createDefaultExtractorRegistry();
    expect(registry.listTypes().sort()).toEqual([
      'attribute',
      'data-attribute',
      'html',
      'image',
      'link',
      'text',
    ]);
    for (const type of ['link', 'image', 'text', 'attribute', 'data-attribute', 'html']) {
      expect(registry.has(type)).toBe(true);
      expect(registry.get(type)?.type).toBe(type);
    }
  });

  it('linkExtractorPlugin извлекает href у <a> и ближайшей вложенной ссылки в контейнере', () => {
    const card = document.querySelector('.card')!;
    const item = linkExtractorPlugin.extract(card, { baseUrl: BASE_URL });
    expect(item).not.toBeNull();
    expect(item).toMatchObject({
      value: 'https://shop.example.com/item/42',
      href: 'https://shop.example.com/item/42',
      label: 'Смартфон Pro',
      tag: 'a',
    });
    expect(item!.nodePath?.length).toBeGreaterThan(0);
  });

  it('imageExtractorPlugin извлекает src и первый URL из srcset, разрешает URL и ставит alt в label', () => {
    const imgSrc = document.getElementById('img-src')!;
    expect(imageExtractorPlugin.extract(imgSrc, { baseUrl: BASE_URL })).toMatchObject({
      value: 'https://shop.example.com/media/phone.jpg',
      src: 'https://shop.example.com/media/phone.jpg',
      label: 'Фото смартфона',
      tag: 'img',
    });

    const imgSrcset = document.getElementById('img-srcset')!;
    expect(imageExtractorPlugin.extract(imgSrcset, { baseUrl: BASE_URL })).toMatchObject({
      value: 'https://shop.example.com/media/small.webp',
      src: 'https://shop.example.com/media/small.webp',
      label: 'Превью',
      tag: 'img',
    });

    const imgDataSrcset = document.createElement('img');
    imgDataSrcset.setAttribute(
      'srcset',
      'data:image/png;base64,iVBORw0KGgo= 1x, data:image/png;base64,AAAA 2x',
    );
    expect(imageExtractorPlugin.extract(imgDataSrcset, { baseUrl: BASE_URL })).toMatchObject({
      value: 'data:image/png;base64,iVBORw0KGgo=',
      src: 'data:image/png;base64,iVBORw0KGgo=',
      tag: 'img',
    });

    const imgXss = document.getElementById('img-xss')!;
    expect(imageExtractorPlugin.extract(imgXss, { baseUrl: BASE_URL })).toBeNull();
  });

  it('textExtractorPlugin нормализует пробелы и пропускает пустой текст', () => {
    const textEl = document.getElementById('text-el')!;
    expect(textExtractorPlugin.extract(textEl, { baseUrl: BASE_URL })).toMatchObject({
      value: 'Привет, мир!',
      tag: 'p',
    });

    const emptyEl = document.getElementById('empty-text')!;
    expect(textExtractorPlugin.extract(emptyEl, { baseUrl: BASE_URL })).toBeNull();
  });

  it('attributeExtractorPlugin извлекает указанный атрибут или возвращает null', () => {
    const btn = document.getElementById('attr-el')!;
    expect(
      attributeExtractorPlugin.extract(btn, { baseUrl: BASE_URL, attributeName: 'title' }),
    ).toMatchObject({
      value: 'Добавить в корзину',
      label: 'title',
      tag: 'button',
    });
    expect(
      attributeExtractorPlugin.extract(btn, { baseUrl: BASE_URL, attributeName: 'data-missing' }),
    ).toBeNull();
    expect(attributeExtractorPlugin.extract(btn, { baseUrl: BASE_URL })).toBeNull();
  });

  it('dataAttributeExtractorPlugin извлекает конкретный data-* или все data-* атрибуты в объект', () => {
    const dataEl = document.getElementById('data-el')!;
    expect(
      dataAttributeExtractorPlugin.extract(dataEl, {
        baseUrl: BASE_URL,
        attributeName: 'data-price',
      }),
    ).toMatchObject({
      value: '19990',
      tag: 'div',
    });

    expect(
      dataAttributeExtractorPlugin.extract(dataEl, {
        baseUrl: BASE_URL,
        attributeName: 'price',
      }),
    ).toMatchObject({
      value: '19990',
      tag: 'div',
    });

    expect(dataAttributeExtractorPlugin.extract(dataEl, { baseUrl: BASE_URL })).toMatchObject({
      value: {
        'data-id': '9001',
        'data-price': '19990',
        'data-currency': 'RUB',
      },
      tag: 'div',
    });

    const noDataEl = document.getElementById('no-data-el')!;
    expect(dataAttributeExtractorPlugin.extract(noDataEl, { baseUrl: BASE_URL })).toBeNull();
  });

  it('htmlExtractorPlugin возвращает сырой outerHTML и обрезает содержимое свыше 50 КБ с маркером', () => {
    const htmlEl = document.getElementById('html-el')!;
    expect(htmlExtractorPlugin.extract(htmlEl, { baseUrl: BASE_URL })).toMatchObject({
      value: '<div id="html-el"><span class="badge">Хит</span></div>',
      tag: 'div',
    });

    const hugeEl = document.createElement('div');
    hugeEl.textContent = 'A'.repeat(60 * 1024);
    const hugeResult = htmlExtractorPlugin.extract(hugeEl, { baseUrl: BASE_URL });
    expect(hugeResult).not.toBeNull();
    expect(typeof hugeResult!.value).toBe('string');
    const htmlStr = hugeResult!.value as string;
    expect(htmlStr.length).toBeLessThan(55 * 1024);
    expect(htmlStr).toContain('обрезано');
  });

  it('discoverInContainer находит ссылки, изображения и тексты, исключая Scope UI', () => {
    const root = document.getElementById('root')!;
    const internal = document.createElement('div');
    internal.setAttribute(SCOPE_HOST_ATTR, '');
    internal.innerHTML = '<a href="/secret">Internal</a><img src="/secret.png"><p>Internal text</p>';
    root.appendChild(internal);

    const payload = discoverInContainer(root, BASE_URL);
    expect(payload.totalLinks).toBe(1);
    expect(payload.links[0]!.href).toBe('https://shop.example.com/item/42');
    expect(payload.totalImages).toBe(2);
    expect(payload.images.map((i) => i.src)).toEqual([
      'https://shop.example.com/media/phone.jpg',
      'https://shop.example.com/media/small.webp',
    ]);
    expect(payload.totalTexts).toBeGreaterThanOrEqual(2);
    expect(payload.texts.some((t) => t.value === 'Привет, мир!')).toBe(true);
    expect(payload.texts.some((t) => t.value === 'Internal text')).toBe(false);
  });

  it('поддерживает регистрацию и выполнение кастомного экстрактора через ExtractorRegistry', () => {
    const registry = new ExtractorRegistry();
    const upperTextPlugin: ExtractorPlugin = {
      type: 'upper-text',
      extract(el) {
        const text = (el.textContent ?? '').replace(/\s+/g, ' ').trim().toUpperCase();
        return text ? { value: text, tag: el.tagName.toLowerCase() } : null;
      },
    };

    registry.register(upperTextPlugin);
    expect(registry.has('upper-text')).toBe(true);
    expect(() =>
      registry.register({ type: '   ', extract: () => null }),
    ).toThrow();

    const rule = {
      id: 'r-custom',
      name: 'Верхний регистр',
      selector: '#text-el',
      selectorType: 'css',
      extractor: 'upper-text',
      enabled: true,
    } as unknown as ExtractionRule;

    const preview = runExtractionRule(rule, document, BASE_URL, { registry });
    expect(preview.ok).toBe(true);
    expect(preview.totalMatched).toBe(1);
    expect(preview.items[0]!.value).toBe('ПРИВЕТ, МИР!');
  });
});

describe('runExtractionRule и runExtractionSchema (включая Review Focus #5)', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <section id="featured">
        <a class="prod" href="/f1">Featured 1</a>
        <a class="prod skip" href="/f2">Featured 2</a>
        <a class="prod" href="/f3">Featured 3</a>
      </section>
      <section id="archive">
        <a class="prod" href="/a1">Archive 1</a>
      </section>
    `;
  });

  it('поддерживает scopeSelector и excludeSelector для CSS и XPath', () => {
    const cssRule: ExtractionRule = {
      id: 'r1',
      name: 'Featured links',
      selector: 'a.prod',
      selectorType: 'css',
      extractor: 'link',
      scopeSelector: '#featured',
      excludeSelector: '.skip',
      enabled: true,
    };

    const resCss = runExtractionRule(cssRule, document, BASE_URL);
    expect(resCss.ok).toBe(true);
    expect(resCss.totalMatched).toBe(2);
    expect(resCss.truncated).toBe(false);
    expect(resCss.items.map((i) => i.href)).toEqual([
      'https://shop.example.com/f1',
      'https://shop.example.com/f3',
    ]);

    const xpathRule: ExtractionRule = {
      id: 'r2',
      name: 'Featured XPath',
      selector: '//a',
      selectorType: 'xpath',
      extractor: 'text',
      scopeSelector: '#featured',
      excludeSelector: '.skip',
      enabled: true,
    };

    const resXpath = runExtractionRule(xpathRule, document, BASE_URL);
    expect(resXpath.ok).toBe(true);
    expect(resXpath.totalMatched).toBe(2);
    expect(resXpath.items.map((i) => i.value)).toEqual(['Featured 1', 'Featured 3']);
  });

  it('возвращает ok: false при невалидном селекторе, scopeSelector или отсутствии attributeName', () => {
    const badSelectorRule: ExtractionRule = {
      id: 'bad-sel',
      name: 'Bad',
      selector: 'div >> ???',
      selectorType: 'css',
      extractor: 'text',
      enabled: true,
    };
    const r1 = runExtractionRule(badSelectorRule, document, BASE_URL);
    expect(r1.ok).toBe(false);
    expect(r1.error).toBeTruthy();

    const badScopeRule: ExtractionRule = {
      id: 'bad-scope',
      name: 'Bad Scope',
      selector: 'a',
      selectorType: 'css',
      extractor: 'text',
      scopeSelector: '[unclosed',
      enabled: true,
    };
    const r2 = runExtractionRule(badScopeRule, document, BASE_URL);
    expect(r2.ok).toBe(false);
    expect(r2.error).toBeTruthy();

    const missingAttrRule: ExtractionRule = {
      id: 'no-attr',
      name: 'Missing attr',
      selector: 'a',
      selectorType: 'css',
      extractor: 'attribute',
      enabled: true,
    };
    const r3 = runExtractionRule(missingAttrRule, document, BASE_URL);
    expect(r3.ok).toBe(false);
    expect(r3.error).toBeTruthy();
  });

  it('Review Focus #5: при 500 элементах сохраняет totalMatched === 500, ограничивает items, ставит truncated === true и хранит XSS-HTML как строку', () => {
    const container = document.createElement('div');
    container.id = 'bulk-500';
    const fragments: string[] = [];
    for (let i = 1; i <= 500; i++) {
      fragments.push(
        `<div class="bulk-item"><img src="x" onerror="window.__xssExecuted=true"><script>window.__xssExecuted=true</script><span>Элемент ${i}</span></div>`,
      );
    }
    container.innerHTML = fragments.join('');
    document.body.innerHTML = '';
    document.body.appendChild(container);

    const htmlRule: ExtractionRule = {
      id: 'bulk-html',
      name: 'Bulk HTML',
      selector: '.bulk-item',
      selectorType: 'css',
      extractor: 'html',
      enabled: true,
    };

    const defaultPreview = runExtractionRule(htmlRule, document, BASE_URL);
    expect(defaultPreview.ok).toBe(true);
    expect(defaultPreview.totalMatched).toBe(500);
    expect(defaultPreview.items.length).toBeLessThanOrEqual(200);
    expect(defaultPreview.items).toHaveLength(200);
    expect(defaultPreview.truncated).toBe(true);
    expect(typeof defaultPreview.items[0]!.value).toBe('string');
    expect(defaultPreview.items[0]!.value as string).toContain('<script>window.__xssExecuted=true</script>');
    expect((window as unknown as { __xssExecuted?: boolean }).__xssExecuted).toBeUndefined();

    const customLimitPreview = runExtractionRule(htmlRule, document, BASE_URL, { limit: 25 });
    expect(customLimitPreview.ok).toBe(true);
    expect(customLimitPreview.totalMatched).toBe(500);
    expect(customLimitPreview.items.length).toBeLessThanOrEqual(25);
    expect(customLimitPreview.items).toHaveLength(25);
    expect(customLimitPreview.truncated).toBe(true);
  });

  it('не ставит truncated === true, если число валидных извлечённых элементов не превышает limit', () => {
    document.body.innerHTML = `
      <a class="mix" href="/ok1">OK 1</a>
      <a class="mix" href="javascript:alert(1)">Bad</a>
      <a class="mix" href="/ok2">OK 2</a>
    `;
    const rule: ExtractionRule = {
      id: 'mix-rule',
      name: 'Mix',
      selector: 'a.mix',
      selectorType: 'css',
      extractor: 'link',
      enabled: true,
    };

    const result = runExtractionRule(rule, document, BASE_URL, { limit: 10 });
    expect(result.ok).toBe(true);
    expect(result.totalMatched).toBe(3);
    expect(result.items).toHaveLength(2);
    expect(result.truncated).toBe(false);
  });

  it('runExtractionSchema выполняет только правила с enabled: true и пропускает enabled: false', () => {
    const schema: ExtractionSchema = {
      schemaVersion: 1,
      id: 'schema-1',
      name: 'Тестовая схема',
      rules: [
        {
          id: 'r-enabled',
          name: 'Включённое правило',
          selector: '#archive a.prod',
          selectorType: 'css',
          extractor: 'link',
          enabled: true,
        },
        {
          id: 'r-disabled',
          name: 'Отключённое правило',
          selector: '#featured a.prod',
          selectorType: 'css',
          extractor: 'text',
          enabled: false,
        },
      ],
    };

    const results = runExtractionSchema(schema, document, BASE_URL);
    expect(Object.keys(results)).toEqual(['r-enabled']);
    expect(results['r-enabled']?.ok).toBe(true);
    expect(results['r-enabled']?.items).toHaveLength(1);
    expect(results['r-enabled']?.items[0]!.href).toBe('https://shop.example.com/a1');
    expect(results['r-disabled']).toBeUndefined();
  });
});
