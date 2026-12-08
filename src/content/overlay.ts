import { isScopeInternalElement, SCOPE_HOST_ATTR } from '../core/dom/inspector';

const SVG_NS = 'http://www.w3.org/2000/svg';
const OVERLAY_LAYER_ATTR = 'data-scope-layer';
const OVERLAY_LAYER_VALUE = 'overlay';
const MAX_MATCHED_RECTS = 250;
const BADGE_HEIGHT_PX = 24;
const BADGE_GAP_PX = 6;

const OVERLAY_STYLES = `
:host {
  all: initial;
  position: fixed;
  inset: 0;
  z-index: 2147483647;
  pointer-events: none;
}

[data-scope-layer="overlay"] {
  position: fixed;
  inset: 0;
  pointer-events: none;
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
}

[data-scope-matched-svg="true"] {
  position: fixed;
  inset: 0;
  width: 100vw;
  height: 100vh;
  pointer-events: none;
  overflow: visible;
}

[data-scope-selected-box="true"] {
  position: fixed;
  box-sizing: border-box;
  border: 2px solid #8b5cf6;
  background: rgba(139, 92, 246, 0.12);
  border-radius: 3px;
  pointer-events: none;
  display: none;
}

[data-scope-hover-box="true"] {
  position: fixed;
  box-sizing: border-box;
  border: 2px solid #3b82f6;
  background: rgba(59, 130, 246, 0.14);
  border-radius: 3px;
  pointer-events: none;
  display: none;
}

[data-scope-hover-badge="true"] {
  position: fixed;
  box-sizing: border-box;
  max-width: min(360px, calc(100vw - 16px));
  padding: 2px 7px;
  border-radius: 4px;
  background: #0f172a;
  color: #f8fafc;
  border: 1px solid rgba(59, 130, 246, 0.7);
  font-size: 11px;
  line-height: 18px;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  box-shadow: 0 2px 8px rgba(15, 23, 42, 0.28);
  pointer-events: none;
  display: none;
}
`;

/**
 * Возвращает существующий или создаёт единый изолированный Shadow DOM хост
 * `<div data-openstream-scope-root="true">` в `document.documentElement`.
 * Используется слоем подсветки (`ScopeOverlay`) и плавающей панелью (Task 9).
 */
export function getOrCreateScopeHost(doc: Document = document): {
  host: HTMLElement;
  shadow: ShadowRoot;
} {
  const existing = doc.querySelector(`[${SCOPE_HOST_ATTR}="true"]`);
  if (existing && existing.nodeType === 1) {
    const hostEl = existing as HTMLElement;
    const shadow = hostEl.shadowRoot ?? hostEl.attachShadow({ mode: 'open' });
    return { host: hostEl, shadow };
  }

  const host = doc.createElement('div');
  host.setAttribute(SCOPE_HOST_ATTR, 'true');
  host.style.position = 'fixed';
  host.style.inset = '0';
  host.style.zIndex = '2147483647';
  host.style.pointerEvents = 'none';
  host.style.margin = '0';
  host.style.padding = '0';
  host.style.border = '0';
  host.style.background = 'transparent';

  const container = doc.documentElement ?? doc.body;
  container.appendChild(host);

  const shadow = host.attachShadow({ mode: 'open' });
  return { host, shadow };
}

function buildHoverBadgeLabel(el: Element, rect: DOMRect): string {
  const tag = el.tagName.toLowerCase();
  const rawId = el.getAttribute('id')?.trim() ?? '';
  const idPart = rawId.length > 0 ? `#${rawId}` : '';

  const rawClass = el.getAttribute('class') ?? '';
  const classes = rawClass
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0)
    .slice(0, 2);
  const classPart = classes.map((cls) => `.${cls}`).join('');

  const width = Math.round(rect.width);
  const height = Math.round(rect.height);

  return `${tag}${idPart}${classPart} ${width}×${height}`;
}

function applyBoxRect(box: HTMLDivElement, rect: DOMRect): void {
  if (rect.width <= 0 && rect.height <= 0) {
    box.style.display = 'none';
    return;
  }

  box.style.display = 'block';
  box.style.top = `${rect.top}px`;
  box.style.left = `${rect.left}px`;
  box.style.width = `${rect.width}px`;
  box.style.height = `${rect.height}px`;
}

/**
 * Изолированный слой визуальной подсветки DOM-элементов внутри Shadow DOM.
 * Никогда не модифицирует DOM, атрибуты, классы и inline-стили целевых элементов страницы.
 * Все перерисовки геометрии батчируются через `requestAnimationFrame`.
 */
export class ScopeOverlay {
  private readonly doc: Document;
  private readonly win: Window;

  private host: HTMLElement | null = null;
  private shadow: ShadowRoot | null = null;
  private layerRoot: HTMLDivElement | null = null;
  private matchedSvg: SVGSVGElement | null = null;
  private selectedBox: HTMLDivElement | null = null;
  private hoverBox: HTMLDivElement | null = null;
  private hoverBadge: HTMLDivElement | null = null;

  private hoverTarget: Element | null = null;
  private selectedTarget: Element | null = null;
  private matchedTargets: Element[] = [];

  private rafId: number | null = null;
  private mounted = false;

  private readonly handleViewportChange = (): void => {
    this.scheduleRender();
  };

  constructor(doc?: Document, win?: Window) {
    this.doc = doc ?? document;
    this.win = win ?? this.doc.defaultView ?? window;
  }

  /**
   * Монтирует слой подсветки внутрь единого Shadow DOM хоста и подписывается на scroll/resize.
   */
  public mount(): void {
    if (this.mounted) {
      return;
    }

    const { host, shadow } = getOrCreateScopeHost(this.doc);
    this.host = host;
    this.shadow = shadow;

    // Удаляем возможный осиротевший слой подсветки перед повторным монтированием
    const staleLayer = shadow.querySelector(`[${OVERLAY_LAYER_ATTR}="${OVERLAY_LAYER_VALUE}"]`);
    staleLayer?.remove();

    const layerRoot = this.doc.createElement('div');
    layerRoot.setAttribute(OVERLAY_LAYER_ATTR, OVERLAY_LAYER_VALUE);

    const styleEl = this.doc.createElement('style');
    styleEl.textContent = OVERLAY_STYLES;
    layerRoot.appendChild(styleEl);

    const matchedSvg = this.doc.createElementNS(SVG_NS, 'svg');
    matchedSvg.setAttribute('data-scope-matched-svg', 'true');
    matchedSvg.setAttribute('aria-hidden', 'true');
    layerRoot.appendChild(matchedSvg);

    const selectedBox = this.doc.createElement('div');
    selectedBox.setAttribute('data-scope-selected-box', 'true');
    layerRoot.appendChild(selectedBox);

    const hoverBox = this.doc.createElement('div');
    hoverBox.setAttribute('data-scope-hover-box', 'true');
    layerRoot.appendChild(hoverBox);

    const hoverBadge = this.doc.createElement('div');
    hoverBadge.setAttribute('data-scope-hover-badge', 'true');
    layerRoot.appendChild(hoverBadge);

    shadow.appendChild(layerRoot);

    this.layerRoot = layerRoot;
    this.matchedSvg = matchedSvg;
    this.selectedBox = selectedBox;
    this.hoverBox = hoverBox;
    this.hoverBadge = hoverBadge;

    this.win.addEventListener('scroll', this.handleViewportChange, { capture: true, passive: true });
    this.win.addEventListener('resize', this.handleViewportChange, { passive: true });

    this.mounted = true;

    if (this.hoverTarget || this.selectedTarget || this.matchedTargets.length > 0) {
      this.scheduleRender();
    }
  }

  /**
   * Удаляет слой подсветки, отменяет запланированный rAF и снимает слушатели scroll/resize.
   * Если в Shadow DOM хосте не осталось других слоёв (например, плавающей панели), удаляет сам хост.
   */
  public unmount(): void {
    if (!this.mounted) {
      return;
    }

    if (this.rafId !== null) {
      this.cancelFrame(this.rafId);
      this.rafId = null;
    }

    this.win.removeEventListener('scroll', this.handleViewportChange, true);
    this.win.removeEventListener('resize', this.handleViewportChange);

    this.layerRoot?.remove();

    if (this.shadow && this.shadow.childElementCount === 0) {
      this.host?.remove();
    }

    this.layerRoot = null;
    this.matchedSvg = null;
    this.selectedBox = null;
    this.hoverBox = null;
    this.hoverBadge = null;
    this.shadow = null;
    this.host = null;
    this.mounted = false;
  }

  public isMounted(): boolean {
    return this.mounted;
  }

  /**
   * Устанавливает элемент под курсором (синяя рамка + информационный бейдж).
   */
  public setHoverTarget(el: Element | null): void {
    const normalized = el && !isScopeInternalElement(el) ? el : null;
    if (this.hoverTarget === normalized) {
      return;
    }
    this.hoverTarget = normalized;
    this.scheduleRender();
  }

  /**
   * Устанавливает выбранный элемент (фиолетовая акцентная рамка).
   */
  public setSelectedTarget(el: Element | null): void {
    const normalized = el && !isScopeInternalElement(el) ? el : null;
    if (this.selectedTarget === normalized) {
      return;
    }
    this.selectedTarget = normalized;
    this.scheduleRender();
  }

  /**
   * Устанавливает список совпадений по селектору (отрисовывается не более 250 видимых прямоугольников).
   */
  public setMatchedTargets(elements: Element[]): void {
    this.matchedTargets = elements.filter((el) => Boolean(el) && !isScopeInternalElement(el));
    this.scheduleRender();
  }

  /**
   * Очищает все активные подсветки (hover, selected и matched).
   */
  public clear(): void {
    this.hoverTarget = null;
    this.selectedTarget = null;
    this.matchedTargets = [];
    this.scheduleRender();
  }

  private scheduleRender(): void {
    if (!this.mounted || this.rafId !== null) {
      return;
    }

    this.rafId = this.requestFrame(() => {
      this.rafId = null;
      this.render();
    });
  }

  private requestFrame(cb: FrameRequestCallback): number {
    if (typeof this.win.requestAnimationFrame === 'function') {
      return this.win.requestAnimationFrame(cb);
    }
    return globalThis.requestAnimationFrame(cb);
  }

  private cancelFrame(id: number): void {
    if (typeof this.win.cancelAnimationFrame === 'function') {
      this.win.cancelAnimationFrame(id);
      return;
    }
    globalThis.cancelAnimationFrame(id);
  }

  private render(): void {
    if (!this.mounted || !this.hoverBox || !this.hoverBadge || !this.selectedBox || !this.matchedSvg) {
      return;
    }

    this.renderSelected();
    this.renderHover();
    this.renderMatched();
  }

  private renderSelected(): void {
    if (!this.selectedBox) {
      return;
    }

    if (!this.selectedTarget || !this.selectedTarget.isConnected) {
      this.selectedBox.style.display = 'none';
      return;
    }

    const rect = this.selectedTarget.getBoundingClientRect();
    applyBoxRect(this.selectedBox, rect);
  }

  private renderHover(): void {
    if (!this.hoverBox || !this.hoverBadge) {
      return;
    }

    if (!this.hoverTarget || !this.hoverTarget.isConnected) {
      this.hoverBox.style.display = 'none';
      this.hoverBadge.style.display = 'none';
      this.hoverBadge.textContent = '';
      return;
    }

    const rect = this.hoverTarget.getBoundingClientRect();
    if (rect.width <= 0 && rect.height <= 0) {
      this.hoverBox.style.display = 'none';
      this.hoverBadge.style.display = 'none';
      this.hoverBadge.textContent = '';
      return;
    }

    applyBoxRect(this.hoverBox, rect);

    // Строго через textContent для защиты от XSS при произвольных id/class на странице
    this.hoverBadge.textContent = buildHoverBadgeLabel(this.hoverTarget, rect);
    this.hoverBadge.style.display = 'block';

    const viewportWidth = this.win.innerWidth > 0 ? this.win.innerWidth : 1024;
    const viewportHeight = this.win.innerHeight > 0 ? this.win.innerHeight : 768;

    let badgeTop = rect.top - BADGE_HEIGHT_PX - BADGE_GAP_PX;
    if (badgeTop < 4) {
      const belowTop = rect.bottom + BADGE_GAP_PX;
      badgeTop = belowTop + BADGE_HEIGHT_PX <= viewportHeight - 4 ? belowTop : 4;
    }

    const badgeLeft = Math.max(4, Math.min(rect.left, viewportWidth - 40));
    this.hoverBadge.style.top = `${badgeTop}px`;
    this.hoverBadge.style.left = `${badgeLeft}px`;
  }

  private renderMatched(): void {
    if (!this.matchedSvg) {
      return;
    }

    this.matchedSvg.replaceChildren();

    if (this.matchedTargets.length === 0) {
      return;
    }

    const viewportWidth = this.win.innerWidth > 0 ? this.win.innerWidth : 1024;
    const viewportHeight = this.win.innerHeight > 0 ? this.win.innerHeight : 768;

    const fragment = this.doc.createDocumentFragment();
    let rendered = 0;

    for (const el of this.matchedTargets) {
      if (rendered >= MAX_MATCHED_RECTS) {
        break;
      }
      if (!el.isConnected) {
        continue;
      }

      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        continue;
      }
      if (
        rect.bottom < 0 ||
        rect.top > viewportHeight ||
        rect.right < 0 ||
        rect.left > viewportWidth
      ) {
        continue;
      }

      const rectEl = this.doc.createElementNS(SVG_NS, 'rect');
      rectEl.setAttribute('x', String(rect.left));
      rectEl.setAttribute('y', String(rect.top));
      rectEl.setAttribute('width', String(rect.width));
      rectEl.setAttribute('height', String(rect.height));
      rectEl.setAttribute('rx', '2');
      rectEl.setAttribute('fill', 'rgba(16, 185, 129, 0.16)');
      rectEl.setAttribute('stroke', '#10b981');
      rectEl.setAttribute('stroke-width', '1.5');
      fragment.appendChild(rectEl);

      rendered++;
    }

    this.matchedSvg.appendChild(fragment);
  }
}
