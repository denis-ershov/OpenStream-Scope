import { isScopeInternalElement } from '../core/dom/inspector';
import type { ScopeOverlay } from './overlay';

/**
 * Колбэки жизненного цикла визуального выбора DOM-элемента.
 */
export interface ElementPickerCallbacks {
  onHover?: (el: Element | null) => void;
  onSelect?: (el: Element) => void;
  onCancel?: () => void;
}

function isElementNode(node: EventTarget | Node | null | undefined): node is Element {
  return Boolean(node && typeof node === 'object' && 'nodeType' in node && (node as Node).nodeType === 1);
}

/**
 * Интерактивный визуальный пикер DOM-элементов на странице.
 * Перехватывает `mousemove`, `click` (в фазе capture) и клавиатурную навигацию
 * (`ArrowUp`, `ArrowDown`, `Enter`, `Escape`), полностью игнорируя внутренний UI OpenStream Scope.
 */
export class ElementPicker {
  private readonly overlay: ScopeOverlay;
  private readonly callbacks: ElementPickerCallbacks;
  private readonly doc: Document;

  private active = false;
  private currentElement: Element | null = null;

  constructor(overlay: ScopeOverlay, callbacks?: ElementPickerCallbacks, doc?: Document) {
    this.overlay = overlay;
    this.callbacks = callbacks ?? {};
    this.doc = doc ?? document;
  }

  /**
   * Активирует режим выбора элемента и регистрирует слушатели событий в фазе capture.
   */
  public start(): void {
    if (this.active) {
      return;
    }

    this.active = true;
    if (!this.overlay.isMounted()) {
      this.overlay.mount();
    }

    this.doc.addEventListener('mousemove', this.handleMouseMove, { capture: true, passive: true });
    this.doc.addEventListener('click', this.handleClick, true);
    this.doc.addEventListener('keydown', this.handleKeyDown, true);
  }

  /**
   * Выключает режим выбора элемента и полностью снимает все слушатели событий.
   */
  public stop(): void {
    if (!this.active) {
      return;
    }

    this.active = false;
    this.doc.removeEventListener('mousemove', this.handleMouseMove, true);
    this.doc.removeEventListener('click', this.handleClick, true);
    this.doc.removeEventListener('keydown', this.handleKeyDown, true);
    this.overlay.setHoverTarget(null);
  }

  public isActive(): boolean {
    return this.active;
  }

  public getCurrentElement(): Element | null {
    return this.currentElement;
  }

  /**
   * Программно выбирает указанный элемент, обновляет подсветку и уведомляет `onSelect`.
   */
  public selectElement(el: Element): void {
    if (!el || isScopeInternalElement(el)) {
      return;
    }

    this.currentElement = el;
    this.overlay.setHoverTarget(null);
    this.overlay.setSelectedTarget(el);
    this.callbacks.onSelect?.(el);
  }

  private isEventFromScopeInternal(event: Event): boolean {
    if (typeof event.composedPath === 'function') {
      const path = event.composedPath();
      for (const node of path) {
        if (isElementNode(node) && isScopeInternalElement(node)) {
          return true;
        }
      }
    }

    const rawTarget = event.target;
    if (isElementNode(rawTarget)) {
      return isScopeInternalElement(rawTarget);
    }

    if (rawTarget && typeof rawTarget === 'object' && 'parentElement' in rawTarget) {
      const parent = (rawTarget as Node).parentElement;
      return isScopeInternalElement(parent);
    }

    return false;
  }

  private resolvePageElement(event: Event): Element | null {
    if (this.isEventFromScopeInternal(event)) {
      return null;
    }

    const rawTarget = event.target;
    if (isElementNode(rawTarget)) {
      return isScopeInternalElement(rawTarget) ? null : rawTarget;
    }

    if (rawTarget && typeof rawTarget === 'object' && 'parentElement' in rawTarget) {
      const parent = (rawTarget as Node).parentElement;
      return parent && !isScopeInternalElement(parent) ? parent : null;
    }

    return null;
  }

  private setHoverElement(el: Element): void {
    if (this.currentElement === el) {
      return;
    }

    this.currentElement = el;
    this.overlay.setHoverTarget(el);
    this.callbacks.onHover?.(el);
  }

  private readonly handleMouseMove = (event: MouseEvent): void => {
    if (!this.active) {
      return;
    }

    const target = this.resolvePageElement(event);
    if (!target) {
      return;
    }

    this.setHoverElement(target);
  };

  private readonly handleClick = (event: MouseEvent): void => {
    if (!this.active) {
      return;
    }

    // Не блокируем клики по внутреннему UI расширения (например, плавающей панели)
    if (this.isEventFromScopeInternal(event)) {
      return;
    }

    event.preventDefault();
    event.stopPropagation();
    if (typeof event.stopImmediatePropagation === 'function') {
      event.stopImmediatePropagation();
    }

    const target = this.resolvePageElement(event) ?? this.currentElement;
    if (!target || isScopeInternalElement(target)) {
      return;
    }

    this.selectElement(target);
    this.stop();
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) {
      return;
    }

    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      this.stop();
      this.callbacks.onCancel?.();
      return;
    }

    if (event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      const parent = this.currentElement?.parentElement ?? null;
      if (parent && !isScopeInternalElement(parent)) {
        this.setHoverElement(parent);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      if (!this.currentElement) {
        return;
      }

      for (let i = 0; i < this.currentElement.children.length; i++) {
        const child = this.currentElement.children[i];
        if (child && !isScopeInternalElement(child)) {
          this.setHoverElement(child);
          break;
        }
      }
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      if (this.currentElement && !isScopeInternalElement(this.currentElement)) {
        const chosen = this.currentElement;
        this.selectElement(chosen);
        this.stop();
      }
    }
  };
}
