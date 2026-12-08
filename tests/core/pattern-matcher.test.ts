import { describe, expect, it, beforeEach } from 'vitest';
import {
  discoverPatternFromSamples,
  evaluatePatternSelector,
} from '../../src/core/discovery/pattern-matcher';
import { SCOPE_HOST_ATTR } from '../../src/core/dom/inspector';

describe('pattern-matcher', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('возвращает ошибку при пустом списке примеров', () => {
    const res = discoverPatternFromSamples([], document, { baseUrl: 'https://shop.test' });
    expect(res.ok).toBe(false);
  });

  it('обобщает 2 выбранные ссылки карточек и находит все 4 карточки, не захватывая меню', () => {
    document.body.innerHTML = `
      <nav class="top-nav">
        <a class="nav-link" href="/home">Главная</a>
        <a class="nav-link" href="/about">О нас</a>
      </nav>
      <main id="catalog">
        <div class="product-grid">
          <article class="product-card"><a class="card-title css-1a2b3c4" href="/p/1">Товар 1</a></article>
          <article class="product-card"><a class="card-title css-9z8y7x6" href="/p/2">Товар 2</a></article>
          <article class="product-card"><a class="card-title css-4m5n6p7" href="/p/3">Товар 3</a></article>
          <article class="product-card"><a class="card-title css-8q9w0e1" href="/p/4">Товар 4</a></article>
        </div>
      </main>
    `;

    const links = Array.from(document.querySelectorAll('#catalog a'));
    const res = discoverPatternFromSamples([links[0]!, links[2]!], document, {
      baseUrl: 'https://shop.test',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.payload.sampleCount).toBe(2);
    expect(res.payload.totalMatched).toBe(4);
    expect(res.payload.suggestedExtractor).toBe('link');
    expect(res.payload.cssSelector).not.toContain('css-');
    expect(res.payload.items.map((item) => item.href)).toEqual([
      'https://shop.test/p/1',
      'https://shop.test/p/2',
      'https://shop.test/p/3',
      'https://shop.test/p/4',
    ]);
    expect(res.matchedElements).toHaveLength(4);
  });

  it('строит структурный паттерн от общего контейнера при отсутствии устойчивых классов', () => {
    document.body.innerHTML = `
      <aside>
        <ul>
          <li><span>Сторонний элемент</span></li>
        </ul>
      </aside>
      <section id="news-feed">
        <div><div><h3 class="sc-bdfBwQ">Новость 1</h3></div></div>
        <div><div><h3 class="sc-xyz123">Новость 2</h3></div></div>
        <div><div><h3 class="sc-999aaa">Новость 3</h3></div></div>
      </section>
    `;

    const headings = Array.from(document.querySelectorAll('#news-feed h3'));
    const res = discoverPatternFromSamples([headings[0]!, headings[1]!], document, {
      baseUrl: 'https://news.test',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.payload.totalMatched).toBe(3);
    expect(res.payload.suggestedExtractor).toBe('text');
    expect(res.payload.cssSelector).not.toContain('sc-');
    expect(res.payload.items.map((item) => item.value)).toEqual([
      'Новость 1',
      'Новость 2',
      'Новость 3',
    ]);
  });

  it('поддерживает элементы разных тегов с общим устойчивым классом', () => {
    document.body.innerHTML = `
      <div class="board">
        <div class="promo-item">Баннер 1</div>
        <section class="promo-item">Баннер 2</section>
        <article class="promo-item">Баннер 3</article>
      </div>
    `;

    const first = document.querySelector('div.promo-item')!;
    const second = document.querySelector('section.promo-item')!;
    const res = discoverPatternFromSamples([first, second], document, {
      baseUrl: 'https://example.com',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.payload.totalMatched).toBe(3);
    expect(res.payload.cssSelector).toContain('.promo-item');
  });

  it('определяет suggestedExtractor = image для изображений и исключает Scope UI', () => {
    document.body.innerHTML = `
      <div class="gallery">
        <img class="thumb" src="/img/1.jpg" alt="Фото 1" />
        <img class="thumb" src="/img/2.jpg" alt="Фото 2" />
        <img class="thumb" src="/img/3.jpg" alt="Фото 3" />
      </div>
      <div ${SCOPE_HOST_ATTR}="true">
        <img class="thumb" src="/img/internal.jpg" alt="Внутреннее" />
      </div>
    `;

    const imgs = Array.from(document.querySelectorAll('.gallery img'));
    const res = discoverPatternFromSamples([imgs[0]!, imgs[1]!], document, {
      baseUrl: 'https://gallery.test',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.payload.suggestedExtractor).toBe('image');
    expect(res.payload.totalMatched).toBe(3);
  });

  it('ограничивает предпросмотр через limit и выставляет truncated = true', () => {
    const itemsHtml = Array.from(
      { length: 25 },
      (_, idx) => `<li class="row-item">Элемент ${idx + 1}</li>`,
    ).join('');
    document.body.innerHTML = `<ul id="big-list">${itemsHtml}</ul>`;

    const rows = Array.from(document.querySelectorAll('#big-list .row-item'));
    const res = discoverPatternFromSamples([rows[0]!, rows[1]!], document, {
      baseUrl: 'https://list.test',
      limit: 10,
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.payload.totalMatched).toBe(25);
    expect(res.payload.items).toHaveLength(10);
    expect(res.payload.truncated).toBe(true);
  });

  it('позволяет переключить кандидат селектора через evaluatePatternSelector', () => {
    document.body.innerHTML = `
      <ul class="list-a">
        <li class="item">A1</li>
        <li class="item">A2</li>
      </ul>
      <ul class="list-b">
        <li class="item">B1</li>
      </ul>
    `;

    const itemsA = Array.from(document.querySelectorAll('.list-a .item'));
    const res = evaluatePatternSelector('.item', itemsA, document, {
      baseUrl: 'https://example.com',
    });

    expect(res.ok).toBe(true);
    if (!res.ok) return;

    expect(res.payload.totalMatched).toBe(3);
    expect(res.payload.cssSelector).toBe('.item');
  });
});
