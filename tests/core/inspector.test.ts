import { beforeEach, describe, expect, it } from 'vitest';
import {
  SCOPE_HOST_ATTR,
  getDomAncestors,
  getDomTreeAround,
  getElementNodePath,
  inspectElement,
  isScopeInternalElement,
  resolveElementByPath,
} from '../../src/core/dom/inspector';

describe('inspector: защита от внутреннего Shadow DOM расширения', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('экспортирует константу SCOPE_HOST_ATTR', () => {
    expect(SCOPE_HOST_ATTR).toBe('data-openstream-scope-root');
  });

  it('isScopeInternalElement возвращает false для null и обычных элементов страницы', () => {
    document.body.innerHTML = '<main><button id="btn">Кнопка</button></main>';
    const btn = document.getElementById('btn');

    expect(isScopeInternalElement(null)).toBe(false);
    expect(isScopeInternalElement(document.body)).toBe(false);
    expect(isScopeInternalElement(btn)).toBe(false);
  });

  it('isScopeInternalElement возвращает true для хоста и всех его потомков в Light и Shadow DOM', () => {
    const host = document.createElement('div');
    host.setAttribute(SCOPE_HOST_ATTR, '');
    const lightChild = document.createElement('span');
    host.appendChild(lightChild);
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: 'open' });
    const shadowWrapper = document.createElement('section');
    const shadowButton = document.createElement('button');
    shadowWrapper.appendChild(shadowButton);
    shadow.appendChild(shadowWrapper);

    // Вложенный Shadow DOM внутри внутреннего хоста
    const nestedHost = document.createElement('div');
    shadowWrapper.appendChild(nestedHost);
    const nestedShadow = nestedHost.attachShadow({ mode: 'open' });
    const nestedLeaf = document.createElement('p');
    nestedShadow.appendChild(nestedLeaf);

    expect(isScopeInternalElement(host)).toBe(true);
    expect(isScopeInternalElement(lightChild)).toBe(true);
    expect(isScopeInternalElement(shadowWrapper)).toBe(true);
    expect(isScopeInternalElement(shadowButton)).toBe(true);
    expect(isScopeInternalElement(nestedLeaf)).toBe(true);
  });

  it('isScopeInternalElement возвращает false для стороннего Shadow DOM на странице', () => {
    const widget = document.createElement('div');
    document.body.appendChild(widget);
    const widgetShadow = widget.attachShadow({ mode: 'open' });
    const innerBtn = document.createElement('button');
    widgetShadow.appendChild(innerBtn);

    expect(isScopeInternalElement(widget)).toBe(false);
    expect(isScopeInternalElement(innerBtn)).toBe(false);
  });
});

describe('inspector: getElementNodePath и resolveElementByPath', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('корректно адресует documentElement и вложенные элементы страницы', () => {
    document.body.innerHTML = `
      <header><nav><a href="/home">Главная</a></nav></header>
      <main>
        <section>
          <p id="target">Целевой абзац</p>
        </section>
      </main>
    `;

    expect(getElementNodePath(document.documentElement)).toEqual([]);
    expect(resolveElementByPath(document, [])).toBe(document.documentElement);

    const target = document.getElementById('target')!;
    const path = getElementNodePath(target);
    expect(path.length).toBeGreaterThan(0);
    expect(resolveElementByPath(document, path)).toBe(target);
  });

  it('сохраняет корректный round-trip при наличии внутреннего хоста и не разрешает путь во внутренние узлы', () => {
    document.body.innerHTML = `
      <div ${SCOPE_HOST_ATTR}=""><span id="internal-child">UI</span></div>
      <main><p id="page-target">Контент</p></main>
    `;

    const pageTarget = document.getElementById('page-target')!;
    const pagePath = getElementNodePath(pageTarget);
    expect(resolveElementByPath(document, pagePath)).toBe(pageTarget);

    const internalHost = document.querySelector(`[${SCOPE_HOST_ATTR}]`)!;
    const internalChild = document.getElementById('internal-child')!;
    expect(resolveElementByPath(document, getElementNodePath(internalHost))).toBeNull();
    expect(resolveElementByPath(document, getElementNodePath(internalChild))).toBeNull();
  });

  it('возвращает null для отрицательных, дробных, NaN и выходящих за пределы индексов', () => {
    document.body.innerHTML = '<div><span>1</span></div>';

    expect(resolveElementByPath(document, [-1])).toBeNull();
    expect(resolveElementByPath(document, [999])).toBeNull();
    expect(resolveElementByPath(document, [1, 0, 1.5])).toBeNull();
    expect(resolveElementByPath(document, [1, Number.NaN])).toBeNull();
    expect(resolveElementByPath(document, [1, 0, 0, 0, 0])).toBeNull();
  });
});

describe('inspector: inspectElement', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('извлекает тег, id, классы, атрибуты, textPreview, childCount, pathIndex и selectorHint без мутации DOM', () => {
    document.body.innerHTML = `
      <section>
        <a class="other">Другая</a>
        <a id="hero" class="card-link primary extra-class" href="https://example.com/item" data-id="42" aria-label="Товар">
          <span>  Привет,   мир! </span>
          <strong>Товар</strong>
        </a>
      </section>
    `;

    const link = document.getElementById('hero')!;
    const htmlBefore = document.body.innerHTML;

    const summary = inspectElement(link);

    expect(summary.tag).toBe('a');
    expect(summary.id).toBe('hero');
    expect(summary.classes).toEqual(['card-link', 'primary', 'extra-class']);
    expect(summary.attributes).toEqual({
      id: 'hero',
      class: 'card-link primary extra-class',
      href: 'https://example.com/item',
      'data-id': '42',
      'aria-label': 'Товар',
    });
    expect(summary.textPreview).toBe('Привет, мир! Товар');
    expect(summary.childCount).toBe(2);
    expect(summary.pathIndex).toBe(1);
    expect(summary.selectorHint).toBe('a#hero.card-link.primary');

    // DOM не должен изменяться
    expect(document.body.innerHTML).toBe(htmlBefore);
  });

  it('обрезает длинный textPreview с нормализацией пробелов до 120 символов + …', () => {
    const longText = `  ${'слово '.repeat(40)}  `;
    document.body.innerHTML = `<p id="long">${longText}</p>`;
    const p = document.getElementById('long')!;

    const summary = inspectElement(p);
    expect(summary.textPreview.endsWith('…')).toBe(true);
    expect(summary.textPreview.length).toBe(121);
    expect(summary.textPreview.startsWith('слово слово')).toBe(true);
  });

  it('корректно работает с <svg> и <path>, где className является SVGAnimatedString', () => {
    document.body.innerHTML = `
      <svg id="icon" class="icon-svg size-lg extra" viewBox="0 0 24 24">
        <path class="icon-path stroke-main" d="M0 0h24v24H0z"></path>
      </svg>
    `;
    const svg = document.getElementById('icon')!;
    const path = svg.querySelector('path')!;

    const svgSummary = inspectElement(svg);
    expect(svgSummary.tag).toBe('svg');
    expect(svgSummary.classes).toEqual(['icon-svg', 'size-lg', 'extra']);
    expect(svgSummary.selectorHint).toBe('svg#icon.icon-svg.size-lg');

    const pathSummary = inspectElement(path);
    expect(pathSummary.tag).toBe('path');
    expect(pathSummary.id).toBeNull();
    expect(pathSummary.classes).toEqual(['icon-path', 'stroke-main']);
    expect(pathSummary.selectorHint).toBe('path.icon-path.stroke-main');
  });

  it('исключает внутренний хост [data-openstream-scope-root] из childCount, textPreview и pathIndex', () => {
    document.body.innerHTML = `
      <div ${SCOPE_HOST_ATTR}="">Панель расширения</div>
      <div id="real-1">Первый</div>
      <div id="real-2">Второй</div>
    `;

    const bodySummary = inspectElement(document.body);
    expect(bodySummary.childCount).toBe(2);
    expect(bodySummary.textPreview).toBe('Первый Второй');

    const real1 = document.getElementById('real-1')!;
    expect(inspectElement(real1).pathIndex).toBe(0);
  });

  it('возвращает pathIndex = -1 для detached-элемента и documentElement', () => {
    const detached = document.createElement('div');
    expect(inspectElement(detached).pathIndex).toBe(-1);
    expect(inspectElement(document.documentElement).pathIndex).toBe(-1);
  });
});

describe('inspector: getDomAncestors', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('возвращает предков от верхнего узла до непосредственного родителя без самого элемента', () => {
    document.body.innerHTML = `
      <main id="app">
        <section class="wrap">
          <ul class="list">
            <li id="item">Элемент</li>
          </ul>
        </section>
      </main>
    `;

    const item = document.getElementById('item')!;
    const ancestors = getDomAncestors(item);
    const tags = ancestors.map((a) => a.tag);

    expect(tags).toEqual(['html', 'body', 'main', 'section', 'ul']);
    expect(ancestors[ancestors.length - 1]?.classes).toEqual(['list']);
  });

  it('ограничивает глубину цепочки предков параметром maxDepth', () => {
    document.body.innerHTML = `
      <main>
        <section>
          <div>
            <span id="leaf">Лист</span>
          </div>
        </section>
      </main>
    `;

    const leaf = document.getElementById('leaf')!;
    const ancestors = getDomAncestors(leaf, 2);

    expect(ancestors.map((a) => a.tag)).toEqual(['section', 'div']);
  });

  it('возвращает пустой массив для documentElement и detached-элемента', () => {
    const detached = document.createElement('span');
    expect(getDomAncestors(detached)).toEqual([]);
    expect(getDomAncestors(document.documentElement)).toEqual([]);
  });
});

describe('inspector: getDomTreeAround', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
  });

  it('строит дерево от родителя выбранного узла, помечает selected и разворачивает детей до maxChildDepth = 2', () => {
    document.body.innerHTML = `
      <main id="main">
        <header id="hdr"><h1>Заголовок</h1></header>
        <section id="selected">
          <div class="row">
            <span class="badge">Новое</span>
            <p><strong>Глубокий</strong></p>
          </div>
        </section>
        <div ${SCOPE_HOST_ATTR}=""><span>Внутренний</span></div>
      </main>
    `;

    const selected = document.getElementById('selected')!;
    const tree = getDomTreeAround(selected);

    expect(tree.summary.tag).toBe('main');
    expect(tree.summary.id).toBe('main');
    expect(tree.isSelected).toBe(false);
    expect(tree.nodePath).toEqual(getElementNodePath(document.getElementById('main')!));

    // Внутренний хост должен быть исключён из детей main
    expect(tree.children.map((c) => c.summary.id)).toEqual(['hdr', 'selected']);

    const hdrNode = tree.children[0]!;
    expect(hdrNode.isSelected).toBe(false);
    expect(hdrNode.children).toEqual([]);

    const selectedNode = tree.children[1]!;
    expect(selectedNode.isSelected).toBe(true);
    expect(selectedNode.nodePath).toEqual(getElementNodePath(selected));

    // depth 1: div.row
    expect(selectedNode.children).toHaveLength(1);
    const rowNode = selectedNode.children[0]!;
    expect(rowNode.summary.classes).toEqual(['row']);

    // depth 2: span.badge и p
    expect(rowNode.children.map((c) => c.summary.tag)).toEqual(['span', 'p']);
    // depth 3 (strong внутри p) уже обрезан при maxChildDepth = 2
    expect(rowNode.children[1]!.children).toEqual([]);
  });

  it('использует сам элемент как корень, если у него нет родителя', () => {
    const root = document.createElement('div');
    root.innerHTML = '<span>A</span><p><b>B</b></p>';

    const tree = getDomTreeAround(root, { maxChildDepth: 1 });
    expect(tree.summary.tag).toBe('div');
    expect(tree.isSelected).toBe(true);
    expect(tree.children.map((c) => c.summary.tag)).toEqual(['span', 'p']);
    expect(tree.children[1]!.children).toEqual([]);
  });

  it('соблюдает maxChildrenPerNode и сохраняет выбранный элемент в дереве при большом количестве соседей', () => {
    const ul = document.createElement('ul');
    for (let i = 0; i < 60; i++) {
      const li = document.createElement('li');
      li.id = `item-${i}`;
      li.textContent = `Элемент ${i}`;
      ul.appendChild(li);
    }
    document.body.appendChild(ul);

    const lateSelected = document.getElementById('item-55')!;
    const tree = getDomTreeAround(lateSelected, { maxChildrenPerNode: 10 });

    expect(tree.children).toHaveLength(10);
    expect(tree.children.some((node) => node.isSelected && node.summary.id === 'item-55')).toBe(
      true,
    );
  });
});
