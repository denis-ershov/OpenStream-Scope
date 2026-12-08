import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SCOPE_HOST_ATTR } from '../../src/core/dom/inspector';
import { getOrCreateScopeHost, ScopeOverlay } from '../../src/content/overlay';
import { ElementPicker } from '../../src/content/picker';
import { buildInspectPayload, initContentScript } from '../../src/content/index';
import type { ScopeMessage, ScopeResponse } from '../../src/shared/types';

describe('ElementPicker', () => {
  let overlay: ScopeOverlay;

  beforeEach(() => {
    document.body.innerHTML = `
      <main id="app">
        <section class="card">
          <h2 class="title">Заголовок</h2>
          <a class="link" href="https://example.com">Ссылка</a>
        </section>
      </main>
    `;
    document.querySelectorAll(`[${SCOPE_HOST_ATTR}]`).forEach((node) => node.remove());
    overlay = new ScopeOverlay(document, window);
  });

  afterEach(() => {
    overlay.unmount();
    vi.restoreAllMocks();
    document.querySelectorAll(`[${SCOPE_HOST_ATTR}]`).forEach((node) => node.remove());
  });

  it('отслеживает mousemove, обновляет hover и игнорирует внутренние элементы Scope', () => {
    const onHover = vi.fn();
    const picker = new ElementPicker(overlay, { onHover }, document);
    picker.start();

    expect(picker.isActive()).toBe(true);
    expect(overlay.isMounted()).toBe(true);

    const title = document.querySelector('.title')!;
    title.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

    expect(onHover).toHaveBeenCalledTimes(1);
    expect(onHover).toHaveBeenCalledWith(title);
    expect(picker.getCurrentElement()).toBe(title);

    // Событие внутри [data-openstream-scope-root] должно полностью игнорироваться
    const { host } = getOrCreateScopeHost(document);
    const internalChild = document.createElement('div');
    host.appendChild(internalChild);
    internalChild.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, cancelable: true }));

    expect(onHover).toHaveBeenCalledTimes(1);
    expect(picker.getCurrentElement()).toBe(title);

    picker.stop();
  });

  it('перехватывает click в фазе capture с preventDefault и stopPropagation и выбирает элемент', () => {
    const onSelect = vi.fn();
    const linkClickListener = vi.fn();
    const link = document.querySelector('.link')!;
    link.addEventListener('click', linkClickListener);

    const picker = new ElementPicker(overlay, { onSelect }, document);
    picker.start();

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(clickEvent);

    expect(clickEvent.defaultPrevented).toBe(true);
    expect(linkClickListener).not.toHaveBeenCalled();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(link);
    expect(picker.isActive()).toBe(false);
  });

  it('не перехватывает click по внутренним элементам Scope', () => {
    const onSelect = vi.fn();
    const picker = new ElementPicker(overlay, { onSelect }, document);
    picker.start();

    const { host } = getOrCreateScopeHost(document);
    const internalBtn = document.createElement('button');
    host.appendChild(internalBtn);

    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    internalBtn.dispatchEvent(clickEvent);

    expect(clickEvent.defaultPrevented).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    expect(picker.isActive()).toBe(true);

    picker.stop();
  });

  it('поддерживает навигацию клавиатурой ArrowUp, ArrowDown, Enter и отмену по Escape', () => {
    const onHover = vi.fn();
    const onSelect = vi.fn();
    const onCancel = vi.fn();

    const picker = new ElementPicker(overlay, { onHover, onSelect, onCancel }, document);
    picker.start();

    const title = document.querySelector('.title')!;
    const card = document.querySelector('.card')!;

    // Наводим на .title
    title.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    expect(picker.getCurrentElement()).toBe(title);

    // ArrowUp -> родитель (.card)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
    expect(picker.getCurrentElement()).toBe(card);
    expect(onHover).toHaveBeenLastCalledWith(card);

    // Добавим внутренний элемент как первого ребёнка .card, чтобы убедиться, что ArrowDown его пропускает
    const fakeInternal = document.createElement('div');
    fakeInternal.setAttribute(SCOPE_HOST_ATTR, 'true');
    card.prepend(fakeInternal);

    // ArrowDown -> первый не-внутренний ребёнок (.title)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
    expect(picker.getCurrentElement()).toBe(title);
    expect(onHover).toHaveBeenLastCalledWith(title);

    // Enter -> подтверждает текущий hover-элемент
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(title);
    expect(picker.isActive()).toBe(false);

    // Повторный запуск и Escape -> stop() + onCancel
    picker.start();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    expect(picker.isActive()).toBe(false);
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it('полностью снимает слушатели после stop()', () => {
    const onHover = vi.fn();
    const onSelect = vi.fn();
    const link = document.querySelector('.link')!;

    const picker = new ElementPicker(overlay, { onHover, onSelect }, document);
    picker.start();
    picker.stop();

    link.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    const clickEvent = new MouseEvent('click', { bubbles: true, cancelable: true });
    link.dispatchEvent(clickEvent);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));

    expect(onHover).not.toHaveBeenCalled();
    expect(onSelect).not.toHaveBeenCalled();
    expect(clickEvent.defaultPrevented).toBe(false);
  });

  it('сбрасывает hover-состояние между stop() и start(): повторный hover срабатывает, а Enter без hover не выбирает старый элемент', () => {
    const onHover = vi.fn();
    let activeInsideOnSelect: boolean | null = null;
    const onSelect = vi.fn(() => {
      activeInsideOnSelect = picker.isActive();
    });
    const title = document.querySelector('.title')!;

    const picker = new ElementPicker(overlay, { onHover, onSelect }, document);
    picker.start();

    // Первое наведение и остановка
    title.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    expect(onHover).toHaveBeenCalledTimes(1);
    picker.stop();

    // Повторный запуск: Enter без нового наведения не должен выбирать устаревший элемент
    picker.start();
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(onSelect).not.toHaveBeenCalled();
    expect(picker.isActive()).toBe(true);

    // Повторное наведение на тот же самый элемент должно снова вызвать onHover
    title.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    expect(onHover).toHaveBeenCalledTimes(2);
    expect(onHover).toHaveBeenLastCalledWith(title);

    // Подтверждение по Enter: внутри onSelect пикер уже остановлен (isActive() === false)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(activeInsideOnSelect).toBe(false);
  });

  it('игнорирует ArrowUp, ArrowDown и Enter, пришедшие изнутри [data-openstream-scope-root]', () => {
    const onHover = vi.fn();
    const onSelect = vi.fn();
    const title = document.querySelector('.title')!;

    const picker = new ElementPicker(overlay, { onHover, onSelect }, document);
    picker.start();

    title.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
    expect(onHover).toHaveBeenCalledTimes(1);

    const { host } = getOrCreateScopeHost(document);
    const panelInput = document.createElement('input');
    host.appendChild(panelInput);

    const arrowUpEvent = new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true });
    panelInput.dispatchEvent(arrowUpEvent);
    expect(arrowUpEvent.defaultPrevented).toBe(false);
    expect(onHover).toHaveBeenCalledTimes(1);

    const enterEvent = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    panelInput.dispatchEvent(enterEvent);
    expect(enterEvent.defaultPrevented).toBe(false);
    expect(onSelect).not.toHaveBeenCalled();
    expect(picker.isActive()).toBe(true);

    picker.stop();
  });

  it('в режиме multi (START_PATTERN_PICKER) не останавливается после клика и находит все совпадения по паттерну', () => {
    document.body.innerHTML = `
      <section id="feed">
        <article class="item-card"><a class="item-link" href="https://example.com/1">Один</a></article>
        <article class="item-card"><a class="item-link" href="https://example.com/2">Два</a></article>
        <article class="item-card"><a class="item-link" href="https://example.com/3">Три</a></article>
      </section>
    `;

    const onMultiSelect = vi.fn();
    const picker = new ElementPicker(overlay, { onMultiSelect }, document);
    picker.start('multi');

    const links = Array.from(document.querySelectorAll('.item-link'));
    links[0]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(picker.isActive()).toBe(true);
    expect(onMultiSelect).toHaveBeenCalledTimes(1);

    links[1]!.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(picker.isActive()).toBe(true);
    expect(onMultiSelect).toHaveBeenCalledTimes(2);

    picker.stop();
  });
});

describe('Content Script: buildInspectPayload и initContentScript', () => {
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
          <h2 class="title">Заголовок</h2>
          <a class="link" href="https://example.com/item">Ссылка</a>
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

  it('buildInspectPayload возвращает сводку, предков, дерево, путь и селекторы', () => {
    const link = document.querySelector('.link')!;
    const payload = buildInspectPayload(link);

    expect(payload.summary.tag).toBe('a');
    expect(payload.ancestors.length).toBeGreaterThan(0);
    expect(payload.nodePath.length).toBeGreaterThan(0);
    expect(payload.cssSelectors.length).toBeGreaterThan(0);
    expect(payload.xpathSelectors.length).toBeGreaterThan(0);
    expect(payload.tree.children.some((c) => c.isSelected)).toBe(true);
  });

  it('защищает от повторной инъекции и обрабатывает сообщения протокола ScopeMessage', () => {
    initContentScript();
    initContentScript();

    expect(listeners.length).toBe(1);

    const ping = dispatchRuntimeMessage({ type: 'PING' });
    expect(ping.ret).toBe(true);
    expect(ping.response).toEqual({
      ok: true,
      data: {
        ready: true,
        pickerActive: false,
        pickerMode: 'single',
        floatingPanelOpen: false,
        pattern: null,
      },
    });

    const start = dispatchRuntimeMessage({ type: 'START_PICKER' });
    expect(start.response).toEqual({ ok: true, data: { active: true, mode: 'single' } });
    expect(sendMessageMock).toHaveBeenCalledWith({
      type: 'PICKER_STATE_CHANGED',
      active: true,
      mode: 'single',
    });

    const link = document.querySelector('.link')!;
    link.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    expect(sendMessageMock).toHaveBeenCalledWith(
      expect.objectContaining({ type: 'ELEMENT_SELECTED' }),
    );

    const highlight = dispatchRuntimeMessage({
      type: 'HIGHLIGHT_SELECTOR',
      selector: '.card a',
      selectorType: 'css',
    });
    expect(highlight.response).toEqual({ ok: true, data: { totalMatched: 1 } });

    const badHighlight = dispatchRuntimeMessage({
      type: 'HIGHLIGHT_SELECTOR',
      selector: 'div >> ???',
      selectorType: 'css',
    });
    expect(badHighlight.response?.ok).toBe(false);

    const discover = dispatchRuntimeMessage({ type: 'DISCOVER_IN_SELECTION' });
    expect(discover.response?.ok).toBe(true);

    const ruleRes = dispatchRuntimeMessage({
      type: 'RUN_RULE',
      rule: {
        id: 'r1',
        name: 'Links',
        selector: '.link',
        selectorType: 'css',
        extractor: 'link',
        enabled: true,
      },
    });
    expect(ruleRes.response?.ok).toBe(true);

    const clearRes = dispatchRuntimeMessage({ type: 'CLEAR_HIGHLIGHTS' });
    expect(clearRes.response).toEqual({ ok: true, data: null });
  });
});
