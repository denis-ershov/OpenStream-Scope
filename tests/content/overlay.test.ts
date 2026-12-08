import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import { SCOPE_HOST_ATTR } from '../../src/core/dom/inspector';
import { getOrCreateScopeHost, ScopeOverlay } from '../../src/content/overlay';

function mockRect(el: Element, rect: Partial<DOMRect>): void {
  const fullRect: DOMRect = {
    x: rect.left ?? 0,
    y: rect.top ?? 0,
    top: rect.top ?? 0,
    left: rect.left ?? 0,
    width: rect.width ?? 100,
    height: rect.height ?? 40,
    right: (rect.left ?? 0) + (rect.width ?? 100),
    bottom: (rect.top ?? 0) + (rect.height ?? 40),
    toJSON: () => ({}),
  };
  vi.spyOn(el, 'getBoundingClientRect').mockReturnValue(fullRect);
}

describe('getOrCreateScopeHost и ScopeOverlay', () => {
  let rafQueue: Array<{ id: number; cb: FrameRequestCallback }>;
  let nextRafId: number;
  let rafSpy: MockInstance<typeof window.requestAnimationFrame>;
  let cafSpy: MockInstance<typeof window.cancelAnimationFrame>;

  function flushRaf(): void {
    const batch = rafQueue.splice(0, rafQueue.length);
    for (const item of batch) {
      item.cb(16);
    }
  }

  beforeEach(() => {
    document.body.innerHTML = '';
    document.querySelectorAll(`[${SCOPE_HOST_ATTR}]`).forEach((node) => node.remove());

    rafQueue = [];
    nextRafId = 1;

    rafSpy = vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      const id = nextRafId++;
      rafQueue.push({ id, cb });
      return id;
    });

    cafSpy = vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => {
      rafQueue = rafQueue.filter((item) => item.id !== id);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    document.querySelectorAll(`[${SCOPE_HOST_ATTR}]`).forEach((node) => node.remove());
  });

  it('создаёт единый хост Shadow DOM с фиксированным позиционированием и переиспользует его', () => {
    const first = getOrCreateScopeHost(document);
    const second = getOrCreateScopeHost(document);

    expect(first.host).toBe(second.host);
    expect(first.shadow).toBe(second.shadow);
    expect(first.host.getAttribute(SCOPE_HOST_ATTR)).toBe('true');
    expect(first.host.parentElement).toBe(document.documentElement);
    expect(first.host.style.position).toBe('fixed');
    expect(first.host.style.zIndex).toBe('2147483647');
    expect(first.host.style.pointerEvents).toBe('none');
    expect(first.host.shadowRoot).toBe(first.shadow);
  });

  it('монтирует и размонтирует слой подсветки, сохраняя хост при наличии других слоёв', () => {
    const overlay = new ScopeOverlay(document, window);
    expect(overlay.isMounted()).toBe(false);

    overlay.mount();
    expect(overlay.isMounted()).toBe(true);

    const { host, shadow } = getOrCreateScopeHost(document);
    expect(shadow.querySelector('[data-scope-layer="overlay"]')).not.toBeNull();

    // Симулируем наличие второго слоя (например, плавающей панели из Task 9)
    const panelLayer = document.createElement('div');
    panelLayer.setAttribute('data-scope-layer', 'floating-panel');
    shadow.appendChild(panelLayer);

    overlay.unmount();
    expect(overlay.isMounted()).toBe(false);
    expect(shadow.querySelector('[data-scope-layer="overlay"]')).toBeNull();
    expect(document.documentElement.contains(host)).toBe(true);

    // Если других слоёв нет — unmount удаляет и сам хост
    panelLayer.remove();
    overlay.mount();
    overlay.unmount();
    expect(document.querySelector(`[${SCOPE_HOST_ATTR}]`)).toBeNull();
  });

  it('никогда не изменяет DOM, стили, классы и атрибуты целевых элементов страницы', () => {
    const target = document.createElement('button');
    target.id = 'cta-btn';
    target.className = 'btn primary';
    target.setAttribute('data-test', 'keep');
    target.textContent = 'Купить';
    document.body.appendChild(target);
    mockRect(target, { top: 20, left: 30, width: 120, height: 44 });

    const beforeOuterHtml = target.outerHTML;
    const beforeStyle = target.getAttribute('style');

    const overlay = new ScopeOverlay(document, window);
    overlay.mount();
    overlay.setHoverTarget(target);
    overlay.setSelectedTarget(target);
    overlay.setMatchedTargets([target]);
    flushRaf();

    expect(target.outerHTML).toBe(beforeOuterHtml);
    expect(target.getAttribute('style')).toBe(beforeStyle);
    expect(target.className).toBe('btn primary');

    overlay.unmount();
  });

  it('батчирует множественные обновления в один requestAnimationFrame и отменяет rAF при unmount', () => {
    const a = document.createElement('div');
    const b = document.createElement('div');
    document.body.append(a, b);
    mockRect(a, { top: 10, left: 10, width: 80, height: 30 });
    mockRect(b, { top: 60, left: 10, width: 90, height: 35 });

    const overlay = new ScopeOverlay(document, window);
    overlay.mount();

    overlay.setHoverTarget(a);
    overlay.setHoverTarget(b);
    overlay.setSelectedTarget(a);
    overlay.setMatchedTargets([a, b]);

    // В пределах одного кадра должен быть запланирован ровно один rAF
    expect(rafSpy).toHaveBeenCalledTimes(1);
    flushRaf();

    // Планируем ещё один кадр и отменяем через unmount
    overlay.setHoverTarget(a);
    expect(rafSpy).toHaveBeenCalledTimes(2);
    overlay.unmount();
    expect(cafSpy).toHaveBeenCalledTimes(1);
  });

  it('ограничивает отрисовку совпадений до 250 прямоугольников', () => {
    const items: HTMLElement[] = [];
    for (let i = 0; i < 400; i++) {
      const el = document.createElement('div');
      document.body.appendChild(el);
      mockRect(el, { top: (i % 20) * 20, left: 10, width: 50, height: 15 });
      items.push(el);
    }

    const overlay = new ScopeOverlay(document, window);
    overlay.mount();
    overlay.setMatchedTargets(items);
    flushRaf();

    const { shadow } = getOrCreateScopeHost(document);
    const rects = shadow.querySelectorAll('svg rect');
    expect(rects.length).toBe(250);

    overlay.unmount();
  });

  it('рендерит текст бейджа строго через textContent без HTML-инъекции', () => {
    const target = document.createElement('div');
    target.setAttribute('id', '<img src=x onerror=alert(1)>');
    target.setAttribute('class', '<b>evil</b> safe-class');
    document.body.appendChild(target);
    mockRect(target, { top: 40, left: 20, width: 140, height: 30 });

    const overlay = new ScopeOverlay(document, window);
    overlay.mount();
    overlay.setHoverTarget(target);
    flushRaf();

    const { shadow } = getOrCreateScopeHost(document);
    const badge = shadow.querySelector('[data-scope-hover-badge="true"]');
    expect(badge).not.toBeNull();
    expect(badge?.children.length).toBe(0);
    expect(badge?.textContent).toContain('<img src=x onerror=alert(1)>');

    overlay.clear();
    flushRaf();
    expect((badge as HTMLElement).style.display).toBe('none');

    overlay.unmount();
  });
});
