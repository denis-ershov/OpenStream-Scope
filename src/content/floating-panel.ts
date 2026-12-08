import { SCOPE_HOST_ATTR } from '../core/dom/inspector';
import type { InspectPayload, SelectorCandidate } from '../shared/types';
import { getOrCreateScopeHost } from './overlay';

const PANEL_LAYER_ATTR = 'data-scope-layer';
const PANEL_LAYER_VALUE = 'floating-panel';
const PANEL_DEFAULT_WIDTH = 300;
const PANEL_DEFAULT_HEIGHT = 260;
const VIEWPORT_MARGIN = 8;
const COPY_FEEDBACK_MS = 1500;

const FLOATING_PANEL_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
}

[data-scope-layer="floating-panel"] {
  position: fixed;
  inset: 0;
  pointer-events: none;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, "Helvetica Neue", Arial, sans-serif;
  color: #f3f5f8;
}

[data-scope-floating-panel="true"] {
  position: fixed;
  right: 16px;
  bottom: 16px;
  width: 300px;
  max-width: calc(100vw - 16px);
  max-height: calc(100vh - 16px);
  overflow-y: auto;
  box-sizing: border-box;
  pointer-events: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 12px;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: rgba(18, 21, 29, 0.96);
  backdrop-filter: blur(12px);
  box-shadow: 0 20px 45px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(255, 255, 255, 0.04);
  color: #f3f5f8;
  font-size: 12px;
  line-height: 1.4;
}

[data-scope-floating-panel="true"] *,
[data-scope-floating-panel="true"] *::before,
[data-scope-floating-panel="true"] *::after {
  box-sizing: border-box;
}

[data-scope-floating-panel="true"] button:focus-visible {
  outline: 2px solid #3b82f6;
  outline-offset: 2px;
}

[data-scope-drag-handle="true"] {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding-bottom: 8px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.08);
  cursor: grab;
  user-select: none;
}

[data-scope-drag-handle="true"]:active {
  cursor: grabbing;
}

[data-scope-panel-brand="true"] {
  display: flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
}

[data-scope-panel-mark="true"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 20px;
  height: 20px;
  flex-shrink: 0;
  border-radius: 6px;
  background: rgba(59, 130, 246, 0.18);
  border: 1px solid rgba(59, 130, 246, 0.42);
  color: #93c5fd;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 700;
}

[data-scope-panel-title="true"] {
  font-size: 12.5px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: #f3f5f8;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

[data-scope-action="close"] {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 36px;
  height: 36px;
  flex-shrink: 0;
  padding: 0;
  border: 1px solid transparent;
  border-radius: 7px;
  background: transparent;
  color: #a8b0c2;
  font-size: 16px;
  line-height: 1;
  cursor: pointer;
  transition: background-color 150ms ease, color 150ms ease, border-color 150ms ease;
}

[data-scope-action="close"]:hover {
  background: rgba(255, 255, 255, 0.08);
  border-color: rgba(255, 255, 255, 0.12);
  color: #f3f5f8;
}

[data-scope-actions="true"] {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 6px;
}

[data-scope-action="open-sidepanel"] {
  grid-column: 1 / -1;
}

.scope-fp-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 36px;
  padding: 0 10px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  background: #171b26;
  color: #f3f5f8;
  font-family: inherit;
  font-size: 12px;
  font-weight: 500;
  cursor: pointer;
  transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;
}

.scope-fp-btn:hover:not(:disabled) {
  background: #1e2433;
  border-color: rgba(255, 255, 255, 0.24);
}

.scope-fp-btn:disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.scope-fp-btn--primary {
  background: #3b82f6;
  border-color: #3b82f6;
  color: #ffffff;
}

.scope-fp-btn--primary:hover:not(:disabled) {
  background: #2563eb;
  border-color: #2563eb;
}

.scope-fp-btn--active {
  background: rgba(239, 68, 68, 0.16);
  border-color: rgba(239, 68, 68, 0.45);
  color: #fca5a5;
}

.scope-fp-btn--active:hover:not(:disabled) {
  background: rgba(239, 68, 68, 0.25);
  border-color: rgba(239, 68, 68, 0.65);
}

.scope-fp-btn--sm {
  min-height: 32px;
  padding: 0 8px;
  font-size: 11px;
}

[data-scope-empty="true"] {
  padding: 10px;
  border-radius: 8px;
  border: 1px dashed rgba(255, 255, 255, 0.14);
  background: rgba(23, 27, 38, 0.65);
  color: #a8b0c2;
  font-size: 11.5px;
  line-height: 1.45;
}

[data-scope-selection="true"] {
  display: none;
  flex-direction: column;
  gap: 8px;
  padding: 10px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: #0e1118;
}

[data-scope-selection-head="true"] {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
  min-width: 0;
}

[data-scope-tag="true"] {
  display: inline-flex;
  align-items: center;
  padding: 2px 6px;
  border-radius: 5px;
  border: 1px solid rgba(59, 130, 246, 0.35);
  background: rgba(59, 130, 246, 0.16);
  color: #93c5fd;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  font-weight: 600;
  flex-shrink: 0;
}

[data-scope-matches="true"] {
  font-size: 11px;
  color: #86efac;
  background: rgba(34, 197, 94, 0.12);
  border: 1px solid rgba(34, 197, 94, 0.32);
  border-radius: 9999px;
  padding: 1px 7px;
  white-space: nowrap;
}

[data-scope-hint="true"] {
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11.5px;
  color: #f3f5f8;
  overflow-wrap: anywhere;
  word-break: break-word;
}

.scope-fp-selector-box {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.scope-fp-selector-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 6px;
}

.scope-fp-selector-label {
  font-size: 10.5px;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.04em;
  color: #848da2;
}

.scope-fp-code {
  display: block;
  margin: 0;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.08);
  background: #12151d;
  color: #e2e8f0;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
  font-size: 11px;
  line-height: 1.4;
  overflow-wrap: anywhere;
  word-break: break-word;
  max-height: 60px;
  overflow-y: auto;
}
`;

/**
 * Колбэки пользовательских действий внутри плавающей панели.
 */
export interface FloatingPanelCallbacks {
  onTogglePicker?: () => void;
  onClearHighlights?: () => void;
  onOpenSidePanel?: () => void;
  onClose?: () => void;
}

interface PanelPosition {
  left: number;
  top: number;
}

interface DragState {
  startMouseX: number;
  startMouseY: number;
  startLeft: number;
  startTop: number;
}

function pickBestCandidate(candidates: SelectorCandidate[]): SelectorCandidate | null {
  if (!Array.isArray(candidates) || candidates.length === 0) {
    return null;
  }
  return candidates.find((candidate) => candidate.strategy === 'unique') ?? candidates[0] ?? null;
}

/**
 * Изолированная плавающая панель быстрого инспектирования в Shadow DOM `[data-openstream-scope-root]`.
 * Поддерживает перетаскивание за заголовок в границах viewport, переключение пикера,
 * копирование CSS/XPath селекторов и защиту от XSS через строгое использование `textContent`.
 */
export class FloatingPanel {
  private readonly callbacks: FloatingPanelCallbacks;
  private readonly doc: Document;
  private readonly win: Window;

  private host: HTMLElement | null = null;
  private shadow: ShadowRoot | null = null;
  private layerRoot: HTMLDivElement | null = null;
  private panelEl: HTMLElement | null = null;
  private headerEl: HTMLElement | null = null;

  private togglePickerBtn: HTMLButtonElement | null = null;
  private emptyEl: HTMLDivElement | null = null;
  private selectionEl: HTMLDivElement | null = null;
  private tagEl: HTMLSpanElement | null = null;
  private matchesEl: HTMLSpanElement | null = null;
  private hintEl: HTMLDivElement | null = null;
  private cssCodeEl: HTMLElement | null = null;
  private xpathCodeEl: HTMLElement | null = null;
  private copyCssBtn: HTMLButtonElement | null = null;
  private copyXpathBtn: HTMLButtonElement | null = null;

  private opened = false;
  private pickerActive = false;
  private selection: InspectPayload | null = null;
  private explicitMatchCount: number | undefined;

  private bestCssSelector = '';
  private bestXpathSelector = '';
  private position: PanelPosition | null = null;
  private dragState: DragState | null = null;

  private copyTimers: { css: number | null; xpath: number | null } = {
    css: null,
    xpath: null,
  };

  constructor(callbacks?: FloatingPanelCallbacks, doc?: Document, win?: Window) {
    this.callbacks = callbacks ?? {};
    this.doc = doc ?? document;
    this.win = win ?? this.doc.defaultView ?? window;
  }

  /**
   * Монтирует плавающую панель внутрь общего Shadow DOM хоста и регистрирует слушатели перетаскивания/клавиатуры.
   */
  public open(): void {
    if (this.opened) {
      return;
    }

    const { host, shadow } = getOrCreateScopeHost(this.doc);
    this.host = host;
    this.shadow = shadow;

    // Удаляем возможный осиротевший слой плавающей панели перед повторным монтированием
    const staleLayer = shadow.querySelector(`[${PANEL_LAYER_ATTR}="${PANEL_LAYER_VALUE}"]`);
    staleLayer?.remove();

    this.buildDom(shadow);
    this.applyStoredPosition();
    this.renderPickerState();
    this.renderSelection();

    this.headerEl?.addEventListener('mousedown', this.handleDragStart);
    this.panelEl?.addEventListener('keydown', this.handlePanelKeyDown);
    this.win.addEventListener('resize', this.handleWindowResize);

    this.opened = true;
  }

  /**
   * Удаляет плавающую панель из Shadow DOM, снимает все слушатели перетаскивания, клавиатуры и таймеры,
   * а также удаляет хост `[data-openstream-scope-root]`, если в нём не осталось других слоёв.
   */
  public close(): void {
    if (!this.opened) {
      return;
    }

    this.stopDragging();
    this.clearCopyTimers();

    this.headerEl?.removeEventListener('mousedown', this.handleDragStart);
    this.panelEl?.removeEventListener('keydown', this.handlePanelKeyDown);
    this.win.removeEventListener('resize', this.handleWindowResize);

    this.layerRoot?.remove();

    if (this.shadow && this.shadow.childElementCount === 0) {
      this.host?.remove();
    } else if (this.host && !this.host.shadowRoot) {
      // На случай нестандартного окружения без shadowRoot
      const remaining = this.doc.querySelector(`[${SCOPE_HOST_ATTR}="true"]`);
      if (remaining && remaining.childElementCount === 0) {
        remaining.remove();
      }
    }

    this.layerRoot = null;
    this.panelEl = null;
    this.headerEl = null;
    this.togglePickerBtn = null;
    this.emptyEl = null;
    this.selectionEl = null;
    this.tagEl = null;
    this.matchesEl = null;
    this.hintEl = null;
    this.cssCodeEl = null;
    this.xpathCodeEl = null;
    this.copyCssBtn = null;
    this.copyXpathBtn = null;
    this.shadow = null;
    this.host = null;
    this.opened = false;
  }

  public isOpen(): boolean {
    return this.opened;
  }

  /**
   * Синхронизирует визуальное состояние кнопки выбора элемента («Выбрать» / «Стоп»).
   */
  public setPickerActive(active: boolean): void {
    this.pickerActive = active;
    if (this.opened) {
      this.renderPickerState();
    }
  }

  /**
   * Обновляет блок информации о выбранном элементе и лучших CSS/XPath селекторах.
   */
  public updateSelection(payload: InspectPayload | null, matchCount?: number): void {
    this.selection = payload;
    this.explicitMatchCount = matchCount;
    if (this.opened) {
      this.renderSelection();
    }
  }

  private buildDom(shadow: ShadowRoot): void {
    const layerRoot = this.doc.createElement('div');
    layerRoot.setAttribute(PANEL_LAYER_ATTR, PANEL_LAYER_VALUE);

    const styleEl = this.doc.createElement('style');
    styleEl.textContent = FLOATING_PANEL_STYLES;
    layerRoot.appendChild(styleEl);

    const panel = this.doc.createElement('section');
    panel.setAttribute('data-scope-floating-panel', 'true');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'OpenStream Scope');
    // Явно задаём pointer-events: auto на самой карточке при pointer-events: none у хоста
    panel.style.pointerEvents = 'auto';

    // Заголовок и область перетаскивания
    const header = this.doc.createElement('header');
    header.setAttribute('data-scope-drag-handle', 'true');

    const brand = this.doc.createElement('div');
    brand.setAttribute('data-scope-panel-brand', 'true');

    const mark = this.doc.createElement('span');
    mark.setAttribute('data-scope-panel-mark', 'true');
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = '<>';

    const title = this.doc.createElement('span');
    title.setAttribute('data-scope-panel-title', 'true');
    title.textContent = 'OpenStream Scope';

    brand.append(mark, title);

    const closeBtn = this.doc.createElement('button');
    closeBtn.type = 'button';
    closeBtn.setAttribute('data-scope-action', 'close');
    closeBtn.setAttribute('aria-label', 'Закрыть плавающую панель');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', this.handleCloseTrigger);

    header.append(brand, closeBtn);

    // Кнопки основных действий
    const actions = this.doc.createElement('div');
    actions.setAttribute('data-scope-actions', 'true');

    const togglePickerBtn = this.doc.createElement('button');
    togglePickerBtn.type = 'button';
    togglePickerBtn.className = 'scope-fp-btn scope-fp-btn--primary';
    togglePickerBtn.setAttribute('data-scope-action', 'toggle-picker');
    togglePickerBtn.addEventListener('click', () => {
      this.callbacks.onTogglePicker?.();
    });

    const clearBtn = this.doc.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'scope-fp-btn';
    clearBtn.setAttribute('data-scope-action', 'clear-highlights');
    clearBtn.textContent = 'Очистить';
    clearBtn.addEventListener('click', () => {
      this.callbacks.onClearHighlights?.();
    });

    const sidePanelBtn = this.doc.createElement('button');
    sidePanelBtn.type = 'button';
    sidePanelBtn.className = 'scope-fp-btn';
    sidePanelBtn.setAttribute('data-scope-action', 'open-sidepanel');
    sidePanelBtn.textContent = 'Боковая панель';
    sidePanelBtn.addEventListener('click', () => {
      this.callbacks.onOpenSidePanel?.();
    });

    actions.append(togglePickerBtn, clearBtn, sidePanelBtn);

    // Состояние без выбранного элемента
    const emptyEl = this.doc.createElement('div');
    emptyEl.setAttribute('data-scope-empty', 'true');
    emptyEl.textContent =
      'Элемент не выбран. Нажмите «Выбрать» и кликните по нужному элементу на странице.';

    // Блок выбранного элемента
    const selectionEl = this.doc.createElement('div');
    selectionEl.setAttribute('data-scope-selection', 'true');

    const selectionHead = this.doc.createElement('div');
    selectionHead.setAttribute('data-scope-selection-head', 'true');

    const tagEl = this.doc.createElement('span');
    tagEl.setAttribute('data-scope-tag', 'true');

    const matchesEl = this.doc.createElement('span');
    matchesEl.setAttribute('data-scope-matches', 'true');

    selectionHead.append(tagEl, matchesEl);

    const hintEl = this.doc.createElement('div');
    hintEl.setAttribute('data-scope-hint', 'true');

    const cssGroup = this.createSelectorGroup('css', 'CSS-селектор', 'Копировать CSS');
    const xpathGroup = this.createSelectorGroup('xpath', 'XPath-селектор', 'Копировать XPath');

    selectionEl.append(selectionHead, hintEl, cssGroup.box, xpathGroup.box);

    panel.append(header, actions, emptyEl, selectionEl);
    layerRoot.appendChild(panel);
    shadow.appendChild(layerRoot);

    this.layerRoot = layerRoot;
    this.panelEl = panel;
    this.headerEl = header;
    this.togglePickerBtn = togglePickerBtn;
    this.emptyEl = emptyEl;
    this.selectionEl = selectionEl;
    this.tagEl = tagEl;
    this.matchesEl = matchesEl;
    this.hintEl = hintEl;
    this.cssCodeEl = cssGroup.codeEl;
    this.copyCssBtn = cssGroup.copyBtn;
    this.xpathCodeEl = xpathGroup.codeEl;
    this.copyXpathBtn = xpathGroup.copyBtn;
  }

  private createSelectorGroup(
    kind: 'css' | 'xpath',
    titleText: string,
    copyLabel: string,
  ): { box: HTMLDivElement; codeEl: HTMLElement; copyBtn: HTMLButtonElement } {
    const box = this.doc.createElement('div');
    box.className = 'scope-fp-selector-box';

    const row = this.doc.createElement('div');
    row.className = 'scope-fp-selector-row';

    const label = this.doc.createElement('span');
    label.className = 'scope-fp-selector-label';
    label.textContent = titleText;

    const copyBtn = this.doc.createElement('button');
    copyBtn.type = 'button';
    copyBtn.className = 'scope-fp-btn scope-fp-btn--sm';
    copyBtn.setAttribute('data-scope-action', kind === 'css' ? 'copy-css' : 'copy-xpath');
    copyBtn.textContent = copyLabel;
    copyBtn.addEventListener('click', () => {
      const value = kind === 'css' ? this.bestCssSelector : this.bestXpathSelector;
      void this.copyToClipboard(kind, value, copyBtn, copyLabel);
    });

    row.append(label, copyBtn);

    const codeEl = this.doc.createElement('code');
    codeEl.className = 'scope-fp-code';
    codeEl.setAttribute(kind === 'css' ? 'data-scope-css-code' : 'data-scope-xpath-code', 'true');

    box.append(row, codeEl);
    return { box, codeEl, copyBtn };
  }

  private renderPickerState(): void {
    if (!this.togglePickerBtn) {
      return;
    }

    this.togglePickerBtn.textContent = this.pickerActive ? 'Стоп' : 'Выбрать';
    this.togglePickerBtn.setAttribute('aria-pressed', this.pickerActive ? 'true' : 'false');
    this.togglePickerBtn.className = this.pickerActive
      ? 'scope-fp-btn scope-fp-btn--active'
      : 'scope-fp-btn scope-fp-btn--primary';
  }

  private renderSelection(): void {
    if (
      !this.emptyEl ||
      !this.selectionEl ||
      !this.tagEl ||
      !this.matchesEl ||
      !this.hintEl ||
      !this.cssCodeEl ||
      !this.xpathCodeEl ||
      !this.copyCssBtn ||
      !this.copyXpathBtn
    ) {
      return;
    }

    if (!this.selection) {
      this.bestCssSelector = '';
      this.bestXpathSelector = '';
      this.emptyEl.style.display = 'block';
      this.selectionEl.style.display = 'none';
      this.tagEl.textContent = '';
      this.matchesEl.textContent = '';
      this.hintEl.textContent = '';
      this.cssCodeEl.textContent = '';
      this.xpathCodeEl.textContent = '';
      return;
    }

    const bestCss = pickBestCandidate(this.selection.cssSelectors);
    const bestXpath = pickBestCandidate(this.selection.xpathSelectors);
    const resolvedMatchCount =
      typeof this.explicitMatchCount === 'number' && Number.isFinite(this.explicitMatchCount)
        ? Math.max(0, Math.floor(this.explicitMatchCount))
        : (bestCss?.matchCount ?? bestXpath?.matchCount ?? 0);

    this.bestCssSelector = bestCss?.selector ?? '';
    this.bestXpathSelector = bestXpath?.selector ?? '';

    this.emptyEl.style.display = 'none';
    this.selectionEl.style.display = 'flex';

    // Все данные со страницы вставляются строго через textContent (защита от XSS)
    this.tagEl.textContent = `<${this.selection.summary.tag}>`;
    this.matchesEl.textContent = `Совпадений: ${resolvedMatchCount}`;
    this.hintEl.textContent = this.selection.summary.selectorHint || this.selection.summary.tag;

    this.cssCodeEl.textContent = this.bestCssSelector || '—';
    this.xpathCodeEl.textContent = this.bestXpathSelector || '—';
    this.copyCssBtn.disabled = this.bestCssSelector.length === 0;
    this.copyXpathBtn.disabled = this.bestXpathSelector.length === 0;
  }

  private async copyToClipboard(
    kind: 'css' | 'xpath',
    value: string,
    button: HTMLButtonElement,
    defaultLabel: string,
  ): Promise<void> {
    if (!value) {
      return;
    }

    let copied = false;
    try {
      const clipboard = this.win.navigator?.clipboard ?? globalThis.navigator?.clipboard;
      if (clipboard && typeof clipboard.writeText === 'function') {
        await clipboard.writeText(value);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied || !this.opened) {
      return;
    }

    const existingTimer = this.copyTimers[kind];
    if (existingTimer !== null) {
      this.win.clearTimeout(existingTimer);
    }

    button.textContent = 'Скопировано';
    this.copyTimers[kind] = this.win.setTimeout(() => {
      this.copyTimers[kind] = null;
      if (this.opened) {
        button.textContent = defaultLabel;
      }
    }, COPY_FEEDBACK_MS);
  }

  private clearCopyTimers(): void {
    if (this.copyTimers.css !== null) {
      this.win.clearTimeout(this.copyTimers.css);
      this.copyTimers.css = null;
    }
    if (this.copyTimers.xpath !== null) {
      this.win.clearTimeout(this.copyTimers.xpath);
      this.copyTimers.xpath = null;
    }
  }

  private clampPosition(left: number, top: number): PanelPosition {
    const rect = this.panelEl?.getBoundingClientRect();
    const width = rect && rect.width > 0 ? rect.width : PANEL_DEFAULT_WIDTH;
    const height = rect && rect.height > 0 ? rect.height : PANEL_DEFAULT_HEIGHT;

    const viewportWidth = this.win.innerWidth > 0 ? this.win.innerWidth : 1024;
    const viewportHeight = this.win.innerHeight > 0 ? this.win.innerHeight : 768;

    const maxLeft = Math.max(VIEWPORT_MARGIN, viewportWidth - width - VIEWPORT_MARGIN);
    const maxTop = Math.max(VIEWPORT_MARGIN, viewportHeight - height - VIEWPORT_MARGIN);

    return {
      left: Math.min(Math.max(VIEWPORT_MARGIN, left), maxLeft),
      top: Math.min(Math.max(VIEWPORT_MARGIN, top), maxTop),
    };
  }

  private applyStoredPosition(): void {
    if (!this.panelEl || !this.position) {
      return;
    }
    const clamped = this.clampPosition(this.position.left, this.position.top);
    this.position = clamped;
    this.panelEl.style.left = `${clamped.left}px`;
    this.panelEl.style.top = `${clamped.top}px`;
    this.panelEl.style.right = 'auto';
    this.panelEl.style.bottom = 'auto';
  }

  private stopDragging(): void {
    if (!this.dragState) {
      return;
    }
    this.dragState = null;
    this.win.removeEventListener('mousemove', this.handleDragMove);
    this.win.removeEventListener('mouseup', this.handleDragEnd);
    this.win.removeEventListener('blur', this.handleDragEnd);
  }

  private readonly handleCloseTrigger = (): void => {
    this.close();
    this.callbacks.onClose?.();
  };

  private readonly handlePanelKeyDown = (event: KeyboardEvent): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.handleCloseTrigger();
    }
  };

  private readonly handleDragStart = (event: MouseEvent): void => {
    if (!this.panelEl || event.button !== 0) {
      return;
    }

    const rawTarget = event.target;
    if (
      rawTarget &&
      typeof rawTarget === 'object' &&
      'closest' in rawTarget &&
      typeof (rawTarget as Element).closest === 'function' &&
      (rawTarget as Element).closest('button') !== null
    ) {
      return;
    }

    event.preventDefault();

    const rect = this.panelEl.getBoundingClientRect();
    const viewportWidth = this.win.innerWidth > 0 ? this.win.innerWidth : 1024;
    const viewportHeight = this.win.innerHeight > 0 ? this.win.innerHeight : 768;

    const startLeft =
      this.position?.left ??
      (rect.width > 0 ? rect.left : Math.max(VIEWPORT_MARGIN, viewportWidth - PANEL_DEFAULT_WIDTH - 16));
    const startTop =
      this.position?.top ??
      (rect.height > 0 ? rect.top : Math.max(VIEWPORT_MARGIN, viewportHeight - PANEL_DEFAULT_HEIGHT - 16));

    this.dragState = {
      startMouseX: event.clientX,
      startMouseY: event.clientY,
      startLeft,
      startTop,
    };

    this.win.addEventListener('mousemove', this.handleDragMove);
    this.win.addEventListener('mouseup', this.handleDragEnd);
    this.win.addEventListener('blur', this.handleDragEnd);
  };

  private readonly handleDragMove = (event: MouseEvent): void => {
    if (!this.dragState || !this.panelEl) {
      return;
    }

    const deltaX = event.clientX - this.dragState.startMouseX;
    const deltaY = event.clientY - this.dragState.startMouseY;
    const next = this.clampPosition(this.dragState.startLeft + deltaX, this.dragState.startTop + deltaY);

    this.position = next;
    this.panelEl.style.left = `${next.left}px`;
    this.panelEl.style.top = `${next.top}px`;
    this.panelEl.style.right = 'auto';
    this.panelEl.style.bottom = 'auto';
  };

  private readonly handleDragEnd = (): void => {
    this.stopDragging();
  };

  private readonly handleWindowResize = (): void => {
    this.applyStoredPosition();
  };
}
