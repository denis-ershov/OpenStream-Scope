import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCOPE_HOST_ATTR } from '../../src/core/dom/inspector';
import { getOrCreateScopeHost, ScopeOverlay } from '../../src/content/overlay';
import { FloatingPanel } from '../../src/content/floating-panel';
import { initContentScript } from '../../src/content/index';
import type { InspectPayload, ScopeMessage, ScopeResponse } from '../../src/shared/types';

function makeInspectPayload(overrides?: Partial<InspectPayload>): InspectPayload {
  return {
    summary: {
      tag: 'a',
      id: 'hero-link',
      classes: ['card-link', 'primary'],
      attributes: { id: 'hero-link', class: 'card-link primary', href: 'https://example.com' },
      textPreview: 'Подробнее',
      childCount: 0,
      pathIndex: 0,
      selectorHint: 'a#hero-link.card-link',
    },
    ancestors: [],
    tree: {
      summary: {
        tag: 'a',
        id: 'hero-link',
        classes: ['card-link', 'primary'],
        attributes: {},
        textPreview: 'Подробнее',
        childCount: 0,
        pathIndex: 0,
        selectorHint: 'a#hero-link.card-link',
      },
      nodePath: [1, 0],
      isSelected: true,
      children: [],
    },
    nodePath: [1, 0],
    cssSelectors: [
      {
        type: 'css',
        selector: '#hero-link',
        strategy: 'unique',
        matchCount: 1,
        label: 'Уникальный по ID',
      },
      {
        type: 'css',
        selector: 'a.card-link',
        strategy: 'general',
        matchCount: 4,
        label: 'По классу',
      },
    ],
    xpathSelectors: [
      {
        type: 'xpath',
        selector: "//a[@id='hero-link']",
        strategy: 'unique',
        matchCount: 1,
        label: 'По ID',
      },
    ],
    ...overrides,
  };
}

describe('FloatingPanel', () => {
  let writeTextMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '<main id="app"><button id="page-btn">Кнопка страницы</button></main>';
    document.querySelectorAll(`[${SCOPE_HOST_ATTR}]`).forEach((node) => node.remove());

    writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 });
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: 720 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.querySelectorAll(`[${SCOPE_HOST_ATTR}]`).forEach((node) => node.remove());
  });

  it('монтируется в общий Shadow DOM хост с pointer-events: auto только на панели и не трогает DOM страницы', () => {
    const pageHtmlBefore = document.body.innerHTML;
    const panel = new FloatingPanel({}, document, window);

    expect(panel.isOpen()).toBe(false);
    panel.open();
    expect(panel.isOpen()).toBe(true);

    // Повторный вызов open() идемпотентен
    panel.open();

    const { host, shadow } = getOrCreateScopeHost(document);
    expect(host.style.pointerEvents).toBe('none');

    const layers = shadow.querySelectorAll('[data-scope-layer="floating-panel"]');
    expect(layers.length).toBe(1);

    const card = shadow.querySelector('[data-scope-floating-panel="true"]') as HTMLElement | null;
    expect(card).not.toBeNull();
    expect(card?.style.pointerEvents).toBe('auto');

    // DOM страницы не изменился (хост смонтирован в documentElement)
    expect(document.body.innerHTML).toBe(pageHtmlBefore);

    panel.close();
    expect(panel.isOpen()).toBe(false);
    expect(document.querySelector(`[${SCOPE_HOST_ATTR}]`)).toBeNull();
  });

  it('сохраняет общий Shadow DOM хост при закрытии, если смонтирован другой слой (ScopeOverlay)', () => {
    const overlay = new ScopeOverlay(document, window);
    overlay.mount();

    const panel = new FloatingPanel({}, document, window);
    panel.open();

    const { host, shadow } = getOrCreateScopeHost(document);
    expect(shadow.querySelector('[data-scope-layer="overlay"]')).not.toBeNull();
    expect(shadow.querySelector('[data-scope-layer="floating-panel"]')).not.toBeNull();

    panel.close();
    expect(shadow.querySelector('[data-scope-layer="floating-panel"]')).toBeNull();
    expect(shadow.querySelector('[data-scope-layer="overlay"]')).not.toBeNull();
    expect(document.documentElement.contains(host)).toBe(true);

    overlay.unmount();
    expect(document.querySelector(`[${SCOPE_HOST_ATTR}]`)).toBeNull();
  });

  it('отображает заголовок, кнопку закрытия с aria-label, кнопки действий и синхронизирует состояние пикера', () => {
    const onTogglePicker = vi.fn();
    const onClearHighlights = vi.fn();
    const onOpenSidePanel = vi.fn();
    const onClose = vi.fn();

    const panel = new FloatingPanel(
      { onTogglePicker, onClearHighlights, onOpenSidePanel, onClose },
      document,
      window,
    );

    // Состояние пикера, заданное до открытия, должно примениться при open()
    panel.setPickerActive(true);
    panel.open();

    const { shadow } = getOrCreateScopeHost(document);
    const titleEl = shadow.querySelector('[data-scope-panel-title="true"]');
    expect(titleEl?.textContent).toBe('OpenStream Scope');

    const toggleBtn = shadow.querySelector('[data-scope-action="toggle-picker"]') as HTMLButtonElement;
    expect(toggleBtn.textContent).toBe('Стоп');
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('true');

    panel.setPickerActive(false);
    expect(toggleBtn.textContent).toBe('Выбрать');
    expect(toggleBtn.getAttribute('aria-pressed')).toBe('false');

    toggleBtn.click();
    expect(onTogglePicker).toHaveBeenCalledTimes(1);

    const clearBtn = shadow.querySelector('[data-scope-action="clear-highlights"]') as HTMLButtonElement;
    expect(clearBtn.textContent).toBe('Очистить');
    clearBtn.click();
    expect(onClearHighlights).toHaveBeenCalledTimes(1);

    const sidePanelBtn = shadow.querySelector('[data-scope-action="open-sidepanel"]') as HTMLButtonElement;
    expect(sidePanelBtn.textContent).toBe('Боковая панель');
    sidePanelBtn.click();
    expect(onOpenSidePanel).toHaveBeenCalledTimes(1);

    const closeBtn = shadow.querySelector('button[aria-label="Закрыть плавающую панель"]') as HTMLButtonElement;
    expect(closeBtn).not.toBeNull();
    closeBtn.click();

    expect(panel.isOpen()).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);

    // Повторное открытие и закрытие клавишей Escape внутри панели
    panel.open();
    const { shadow: reopenedShadow } = getOrCreateScopeHost(document);
    const card = reopenedShadow.querySelector('[data-scope-floating-panel="true"]') as HTMLElement;
    const escEvent = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    card.dispatchEvent(escEvent);
    expect(escEvent.defaultPrevented).toBe(true);
    expect(panel.isOpen()).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('отображает выбранный элемент, число совпадений, лучшие селекторы и копирует их в буфер обмена', async () => {
    const panel = new FloatingPanel({}, document, window);
    panel.open();

    const { shadow } = getOrCreateScopeHost(document);
    const emptyEl = shadow.querySelector('[data-scope-empty="true"]') as HTMLElement;
    expect(emptyEl.style.display).not.toBe('none');

    const payload = makeInspectPayload();
    panel.updateSelection(payload, 3);

    expect(emptyEl.style.display).toBe('none');
    expect(shadow.querySelector('[data-scope-tag="true"]')?.textContent).toBe('<a>');
    expect(shadow.querySelector('[data-scope-hint="true"]')?.textContent).toBe('a#hero-link.card-link');
    expect(shadow.querySelector('[data-scope-matches="true"]')?.textContent).toContain('3');
    expect(shadow.querySelector('[data-scope-css-code="true"]')?.textContent).toBe('#hero-link');
    expect(shadow.querySelector('[data-scope-xpath-code="true"]')?.textContent).toBe("//a[@id='hero-link']");

    const copyCssBtn = shadow.querySelector('[data-scope-action="copy-css"]') as HTMLButtonElement;
    const copyXpathBtn = shadow.querySelector('[data-scope-action="copy-xpath"]') as HTMLButtonElement;

    copyCssBtn.click();
    await vi.runAllTicks();
    expect(writeTextMock).toHaveBeenCalledWith('#hero-link');
    expect(copyCssBtn.textContent).toBe('Скопировано');

    vi.advanceTimersByTime(1600);
    expect(copyCssBtn.textContent).toBe('Копировать CSS');

    copyXpathBtn.click();
    await vi.runAllTicks();
    expect(writeTextMock).toHaveBeenCalledWith("//a[@id='hero-link']");
    expect(copyXpathBtn.textContent).toBe('Скопировано');

    // Сброс выделения возвращает empty state
    panel.updateSelection(null);
    expect(emptyEl.style.display).not.toBe('none');

    panel.close();
  });

  it('поддерживает перетаскивание за заголовок с ограничением в пределах viewport и снимает слушатели при close()', () => {
    const removeWinListenerSpy = vi.spyOn(window, 'removeEventListener');

    const panel = new FloatingPanel({}, document, window);
    panel.open();

    const { shadow } = getOrCreateScopeHost(document);
    const card = shadow.querySelector('[data-scope-floating-panel="true"]') as HTMLElement;
    const header = shadow.querySelector('[data-scope-drag-handle="true"]') as HTMLElement;

    vi.spyOn(card, 'getBoundingClientRect').mockReturnValue({
      x: 964,
      y: 440,
      left: 964,
      top: 440,
      right: 1264,
      bottom: 704,
      width: 300,
      height: 264,
      toJSON: () => ({}),
    });

    header.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 1000, clientY: 455 }),
    );

    // Пытаемся утащить далеко за левый верхний край — должен сработать clamp
    window.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: -500, clientY: -500 }),
    );
    expect(Number.parseFloat(card.style.left)).toBeGreaterThanOrEqual(8);
    expect(Number.parseFloat(card.style.top)).toBeGreaterThanOrEqual(8);

    // Пытаемся утащить далеко за правый нижний край — должен сработать clamp
    window.dispatchEvent(
      new MouseEvent('mousemove', { bubbles: true, clientX: 5000, clientY: 5000 }),
    );
    expect(Number.parseFloat(card.style.left)).toBeLessThanOrEqual(1280 - 300 - 8);
    expect(Number.parseFloat(card.style.top)).toBeLessThanOrEqual(720 - 264 - 8);

    window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));

    // Mousedown на кнопке закрытия внутри заголовка не должен начинать перетаскивание
    const leftAfterDrag = card.style.left;
    const closeBtn = shadow.querySelector('button[aria-label="Закрыть плавающую панель"]') as HTMLButtonElement;
    closeBtn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, clientX: 50, clientY: 50 }));
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 200, clientY: 200 }));
    expect(card.style.left).toBe(leftAfterDrag);

    panel.close();
    expect(removeWinListenerSpy).toHaveBeenCalled();

    // После close() повторные события mousemove не должны менять позицию
    const leftBefore = card.style.left;
    window.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX: 100, clientY: 100 }));
    expect(card.style.left).toBe(leftBefore);
  });

  it('безопасно рендерит потенциально опасные XSS-строки со страницы строго через textContent', () => {
    const xssPayload = makeInspectPayload({
      summary: {
        tag: '<script>alert(1)</script>',
        id: null,
        classes: [],
        attributes: {},
        textPreview: '',
        childCount: 0,
        pathIndex: 0,
        selectorHint: '<img src=x onerror=alert(1)>',
      },
      cssSelectors: [
        {
          type: 'css',
          selector: 'div[data-x="<svg onload=alert(1)>"]',
          strategy: 'unique',
          matchCount: 1,
          label: 'XSS',
        },
      ],
      xpathSelectors: [
        {
          type: 'xpath',
          selector: "//div[@data-x='<iframe src=javascript:alert(1)>']",
          strategy: 'unique',
          matchCount: 1,
          label: 'XSS XPath',
        },
      ],
    });

    const panel = new FloatingPanel({}, document, window);
    panel.open();
    panel.updateSelection(xssPayload, 1);

    const { shadow } = getOrCreateScopeHost(document);
    expect(shadow.querySelectorAll('script, img, svg, iframe').length).toBe(0);
    expect(shadow.querySelector('[data-scope-hint="true"]')?.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(shadow.querySelector('[data-scope-css-code="true"]')?.textContent).toBe(
      'div[data-x="<svg onload=alert(1)>"]',
    );
    expect(shadow.querySelector('[data-scope-xpath-code="true"]')?.textContent).toBe(
      "//div[@data-x='<iframe src=javascript:alert(1)>']",
    );

    panel.close();
  });
});

describe('Content Script: интеграция FloatingPanel с TOGGLE_FLOATING_PANEL', () => {
  type MessageListener = (
    message: unknown,
    sender: unknown,
    sendResponse: (res: ScopeResponse) => void,
  ) => boolean | void;

  let listeners: MessageListener[];
  let sendMessageMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    document.body.innerHTML = `
      <main id="app">
        <section class="card">
          <a id="target-link" class="link" href="https://example.com/item">Ссылка</a>
        </section>
      </main>
    `;
    document.querySelectorAll(`[${SCOPE_HOST_ATTR}]`).forEach((node) => node.remove());
    delete window.__OPENSTREAM_SCOPE_CONTENT_INIT__;

    listeners = [];
    sendMessageMock = vi.fn().mockResolvedValue(undefined);
    (globalThis as Record<string, unknown>)['chrome'] = {
      runtime: {
        sendMessage: sendMessageMock,
        onMessage: {
          addListener: (fn: MessageListener) => {
            listeners.push(fn);
          },
        },
      },
    };
  });

  afterEach(() => {
    delete window.__OPENSTREAM_SCOPE_CONTENT_INIT__;
    delete (globalThis as Record<string, unknown>)['chrome'];
    document.querySelectorAll(`[${SCOPE_HOST_ATTR}]`).forEach((node) => node.remove());
    vi.restoreAllMocks();
  });

  function dispatchRuntimeMessage(msg: ScopeMessage): { ret: boolean | void; response?: ScopeResponse } {
    let response: ScopeResponse | undefined;
    const listener = listeners[0]!;
    const ret = listener(msg, {}, (res) => {
      response = res;
    });
    return { ret, response };
  }

  it('обрабатывает TOGGLE_FLOATING_PANEL (open/close/toggle) и синхронизирует пикер и выбранный элемент', () => {
    initContentScript();

    // 1. Открываем панель явно (open: true)
    const openRes = dispatchRuntimeMessage({ type: 'TOGGLE_FLOATING_PANEL', open: true });
    expect(openRes.ret).toBe(true);
    expect(openRes.response).toEqual({ ok: true, data: { open: true } });

    const { shadow } = getOrCreateScopeHost(document);
    expect(shadow.querySelector('[data-scope-floating-panel="true"]')).not.toBeNull();

    // 2. Нажимаем «Выбрать» в панели -> запускает пикер и меняет кнопку на «Стоп»
    const toggleBtn = shadow.querySelector('[data-scope-action="toggle-picker"]') as HTMLButtonElement;
    toggleBtn.click();
    expect(toggleBtn.textContent).toBe('Стоп');
    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'PICKER_STATE_CHANGED',
      active: true,
      mode: 'single',
    });

    // 3. Кликаем по элементу страницы -> обновляется выбор в панели и кнопка возвращается к «Выбрать»
    const link = document.querySelector('#target-link')!;
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(toggleBtn.textContent).toBe('Выбрать');
    expect(shadow.querySelector('[data-scope-css-code="true"]')?.textContent).toBe('#target-link');

    // 4. Нажимаем «Боковая панель» -> отправляет OPEN_SIDEPANEL
    const sidePanelBtn = shadow.querySelector('[data-scope-action="open-sidepanel"]') as HTMLButtonElement;
    sidePanelBtn.click();
    expect(sendMessageMock).toHaveBeenCalledWith({ type: 'OPEN_SIDEPANEL' });

    // 5. Переключаем без параметра (open: undefined) -> закрывает
    const toggleOffRes = dispatchRuntimeMessage({ type: 'TOGGLE_FLOATING_PANEL' });
    expect(toggleOffRes.response).toEqual({ ok: true, data: { open: false } });

    // 6. Переключаем без параметра -> снова открывает с сохранённым выбором
    const toggleOnRes = dispatchRuntimeMessage({ type: 'TOGGLE_FLOATING_PANEL' });
    expect(toggleOnRes.response).toEqual({ ok: true, data: { open: true } });
    expect(shadow.querySelector('[data-scope-css-code="true"]')?.textContent).toBe('#target-link');

    // 7. SELECT_BY_PATH обновляет выбранный элемент в плавающей панели
    const selectPathRes = dispatchRuntimeMessage({ type: 'SELECT_BY_PATH', nodePath: [1, 0, 0] });
    expect(selectPathRes.response?.ok).toBe(true);
    expect(shadow.querySelector('[data-scope-tag="true"]')?.textContent).toBe('<section>');

    // 8. Нажатие «Очистить» очищает подсветку оверлея
    const clearBtn = shadow.querySelector('[data-scope-action="clear-highlights"]') as HTMLButtonElement;
    clearBtn.click();

    // 9. Явно закрываем (open: false)
    const closeRes = dispatchRuntimeMessage({ type: 'TOGGLE_FLOATING_PANEL', open: false });
    expect(closeRes.response).toEqual({ ok: true, data: { open: false } });
  });

  it('отправляет FLOATING_PANEL_STATE_CHANGED при закрытии панели пользователем и отражает состояние в PING', () => {
    initContentScript();

    // Изначально панель закрыта — PING возвращает floatingPanelOpen: false
    const pingClosed = dispatchRuntimeMessage({ type: 'PING' });
    expect(pingClosed.response).toEqual({
      ok: true,
      data: {
        ready: true,
        pickerActive: false,
        pickerMode: 'single',
        floatingPanelOpen: false,
        pattern: null,
      },
    });

    // Открываем панель — PING возвращает floatingPanelOpen: true
    dispatchRuntimeMessage({ type: 'TOGGLE_FLOATING_PANEL', open: true });
    const pingOpen = dispatchRuntimeMessage({ type: 'PING' });
    expect(pingOpen.response).toEqual({
      ok: true,
      data: {
        ready: true,
        pickerActive: false,
        pickerMode: 'single',
        floatingPanelOpen: true,
        pattern: null,
      },
    });

    // Пользователь нажимает кнопку закрытия «×» — Content Script отправляет FLOATING_PANEL_STATE_CHANGED
    const { shadow } = getOrCreateScopeHost(document);
    const closeBtn = shadow.querySelector(
      'button[aria-label="Закрыть плавающую панель"]',
    ) as HTMLButtonElement;
    closeBtn.click();

    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'FLOATING_PANEL_STATE_CHANGED',
      open: false,
    });

    const pingAfterClose = dispatchRuntimeMessage({ type: 'PING' });
    expect(pingAfterClose.response).toEqual({
      ok: true,
      data: {
        ready: true,
        pickerActive: false,
        pickerMode: 'single',
        floatingPanelOpen: false,
        pattern: null,
      },
    });
  });
});
