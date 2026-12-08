import { isScopeInternalElement } from '../core/dom/inspector';
import type { ScopeOverlay } from './overlay';

/**
 * Режим работы визуального пикера: одиночный выбор или мультивыбор примеров для паттерна.
 */
export type PickerMode = 'single' | 'multi';

/**
 * Колбэки жизненного цикла визуального выбора DOM-элемента.
 */
export interface ElementPickerCallbacks {
  onHover?: (el: Element | null) => void;
  onSelect?: (el: Element) => void;
  onMultiSelect?: (el: Element) => void;
  onCancel?: () => void;
}

function isElementNode(node: EventTarget | Node | null | undefined): node is Element {
  return Boolean(node && typeof node === 'object' && 'nodeType' in node && (node as Node).nodeType === 1);
}

function isEditableElement(el: Element | null): boolean {
  if (!el) {
    return false;
  }
  const tag = el.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') {
    return true;
  }
  return Boolean((el as HTMLElement).isContentEditable);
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
  private mode: PickerMode = 'single';
  private hoveredElement: Element | null = null;
  private selectedElement: Element | null = null;

  constructor(overlay: ScopeOverlay, callbacks?: ElementPickerCallbacks, doc?: Document) {
    this.overlay = overlay;
    this.callbacks = callbacks ?? {};
    this.doc = doc ?? document;
  }

  /**
   * Активирует режим выбора элемента, сбрасывает устаревший hover и регистрирует слушатели в фазе capture.
   */
  public start(mode: PickerMode = 'single'): void {
    this.mode = mode;

    if (this.active) {
      return;
    }

    this.active = true;
    this.hoveredElement = null;

    if (!this.overlay.isMounted()) {
      this.overlay.mount();
    }

    this.doc.addEventListener('mousemove', this.handleMouseMove, { capture: true, passive: true });
    this.doc.addEventListener('click', this.handleClick, true);
    this.doc.addEventListener('keydown', this.handleKeyDown, true);
  }

  /**
   * Выключает режим выбора элемента, сбрасывает hover-состояние и полностью снимает все слушатели.
   */
  public stop(): void {
    if (!this.active) {
      return;
    }

    this.active = false;
    this.hoveredElement = null;

    this.doc.removeEventListener('mousemove', this.handleMouseMove, true);
    this.doc.removeEventListener('click', this.handleClick, true);
    this.doc.removeEventListener('keydown', this.handleKeyDown, true);
    this.overlay.setHoverTarget(null);
  }

  public isActive(): boolean {
    return this.active;
  }

  public getMode(): PickerMode {
    return this.mode;
  }

  public getCurrentElement(): Element | null {
    return this.hoveredElement ?? this.selectedElement;
  }

  /**
   * Программно выбирает указанный элемент, обновляет подсветку и уведомляет `onSelect`.
   */
  public selectElement(el: Element): void {
    if (!el || isScopeInternalElement(el)) {
      return;
    }

    this.hoveredElement = null;
    this.selectedElement = el;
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
    if (this.hoveredElement === el) {
      return;
    }

    this.hoveredElement = el;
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

    const target = this.resolvePageElement(event) ?? this.hoveredElement;
    if (!target || isScopeInternalElement(target)) {
      return;
    }

    if (this.mode === 'multi') {
      this.callbacks.onMultiSelect?.(target);
      return;
    }

    // Останавливаем пикер до вызова onSelect, чтобы picker.isActive() === false внутри колбэка
    this.stop();
    this.selectElement(target);
  };

  private readonly handleKeyDown = (event: KeyboardEvent): void => {
    if (!this.active) {
      return;
    }

    // Игнорируем клавиши навигации и подтверждения внутри внутреннего UI расширения (Floating Panel)
    if (this.isEventFromScopeInternal(event)) {
      if (event.key !== 'Escape') {
        return;
      }
      const rawTarget = isElementNode(event.target) ? event.target : null;
      if (isEditableElement(rawTarget)) {
        return;
      }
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
      const parent = this.hoveredElement?.parentElement ?? null;
      if (parent && !isScopeInternalElement(parent)) {
        this.setHoverElement(parent);
      }
      return;
    }

    if (event.key === 'ArrowDown') {
      event.preventDefault();
      event.stopPropagation();
      if (!this.hoveredElement) {
        return;
      }

      for (let i = 0; i < this.hoveredElement.children.length; i++) {
        const child = this.hoveredElement.children[i];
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
      if (this.hoveredElement && !isScopeInternalElement(this.hoveredElement)) {
        const chosen = this.hoveredElement;
        if (this.mode === 'multi') {
          this.callbacks.onMultiSelect?.(chosen);
          return;
        }
        this.stop();
        this.selectElement(chosen);
      }
    }
  };
}
