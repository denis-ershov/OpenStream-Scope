import type { ExtractionResultItem } from '../../shared/types';
import {
  attributeExtractorPlugin,
  dataAttributeExtractorPlugin,
  htmlExtractorPlugin,
  imageExtractorPlugin,
  textExtractorPlugin,
} from './basic-extractors';
import { linkExtractorPlugin } from './link-extractor';

/**
 * Контекст выполнения экстрактора для конкретного DOM-элемента.
 */
export interface ExtractorContext {
  baseUrl: string;
  attributeName?: string;
}

/**
 * Контракт подключаемого плагина извлечения данных из DOM-элемента.
 */
export interface ExtractorPlugin {
  readonly type: string;
  extract(el: Element, ctx: ExtractorContext): ExtractionResultItem | null;
}

/**
 * Модульный реестр экстракторов, поддерживающий встроенные и пользовательские плагины.
 */
export class ExtractorRegistry {
  private readonly plugins = new Map<string, ExtractorPlugin>();

  /**
   * Регистрирует плагин экстрактора по его строковому идентификатору `type`.
   */
  register(plugin: ExtractorPlugin): void {
    if (!plugin || typeof plugin.type !== 'string' || plugin.type.trim().length === 0) {
      throw new Error('Тип экстрактора должен быть непустой строкой');
    }
    if (typeof plugin.extract !== 'function') {
      throw new Error(`Экстрактор "${plugin.type}" должен содержать функцию extract`);
    }

    this.plugins.set(plugin.type.trim(), plugin);
  }

  /**
   * Возвращает зарегистрированный плагин по типу или `undefined`.
   */
  get(type: string): ExtractorPlugin | undefined {
    return this.plugins.get(type);
  }

  /**
   * Проверяет наличие плагина в реестре.
   */
  has(type: string): boolean {
    return this.plugins.has(type);
  }

  /**
   * Возвращает список всех зарегистрированных типов экстракторов.
   */
  listTypes(): string[] {
    return Array.from(this.plugins.keys());
  }
}

/**
 * Создаёт реестр со всеми 6 встроенными экстракторами MVP.
 */
export function createDefaultExtractorRegistry(): ExtractorRegistry {
  const registry = new ExtractorRegistry();
  registry.register(linkExtractorPlugin);
  registry.register(imageExtractorPlugin);
  registry.register(textExtractorPlugin);
  registry.register(attributeExtractorPlugin);
  registry.register(dataAttributeExtractorPlugin);
  registry.register(htmlExtractorPlugin);
  return registry;
}
