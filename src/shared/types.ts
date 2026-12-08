/**
 * Режим работы боковой панели OpenStream Scope.
 */
export type ScopeMode = 'inspect' | 'discover' | 'rules';

/**
 * Поддерживаемый тип селектора для поиска элементов в DOM.
 */
export type SelectorType = 'css' | 'xpath';

/**
 * Тип экстрактора данных из найденных DOM-элементов.
 */
export type ExtractorType =
  | 'link'
  | 'image'
  | 'text'
  | 'attribute'
  | 'data-attribute'
  | 'html';

/**
 * Краткая сводка о DOM-элементе без ссылок на живые узлы страницы.
 */
export interface DomNodeSummary {
  /** Имя тега в нижнем регистре. */
  tag: string;
  /** Значение атрибута id или null, если отсутствует. */
  id: string | null;
  /** Список CSS-классов элемента. */
  classes: string[];
  /** Словарь HTML-атрибутов элемента. */
  attributes: Record<string, string>;
  /** Сокращённый фрагмент видимого текста внутри элемента. */
  textPreview: string;
  /** Количество прямых дочерних элементов. */
  childCount: number;
  /** Индекс среди соседних элементов с тем же тегом или -1. */
  pathIndex: number;
  /** Краткая человекочитаемая метка вида `a.card-link#hero`. */
  selectorHint: string;
}

/**
 * Узел снимка DOM-дерева для безопасной передачи между Content Script и Side Panel.
 */
export interface DomTreeNode {
  summary: DomNodeSummary;
  /** Индексы в `children` от корневого контейнера (`body` / `documentElement`) для адресации узла. */
  nodePath: number[];
  isSelected: boolean;
  children: DomTreeNode[];
}

/**
 * Кандидат CSS/XPath-селектора, сгенерированный движком анализа DOM.
 */
export interface SelectorCandidate {
  type: SelectorType;
  selector: string;
  strategy: 'unique' | 'relative' | 'general';
  matchCount: number;
  label: string;
}

/**
 * Правило локального извлечения данных со страницы.
 */
export interface ExtractionRule {
  id: string;
  name: string;
  selector: string;
  selectorType: SelectorType;
  extractor: ExtractorType;
  /** Имя целевого атрибута (обязательно для `attribute`, опционально для `data-attribute`). */
  attributeName?: string;
  /** Опциональный CSS-селектор контейнера, ограничивающий область поиска. */
  scopeSelector?: string;
  /** Опциональный CSS-селектор для исключения совпадений. */
  excludeSelector?: string;
  enabled: boolean;
}

/**
 * Версионированная схема извлечения, объединяющая набор правил для импорта/экспорта и запуска.
 */
export interface ExtractionSchema {
  schemaVersion: 1;
  id: string;
  name: string;
  domainPattern?: string;
  urlPattern?: string;
  createdAt?: string;
  updatedAt?: string;
  rules: ExtractionRule[];
}

/**
 * Единичный результат извлечения данных из DOM-элемента.
 */
export interface ExtractionResultItem {
  value: string | Record<string, string>;
  label?: string;
  tag: string;
  href?: string;
  src?: string;
  nodePath?: number[];
}

/**
 * Результат предпросмотра выполнения одного правила извлечения.
 */
export interface RulePreviewResult {
  ruleId: string;
  ok: boolean;
  error?: string;
  totalMatched: number;
  truncated: boolean;
  items: ExtractionResultItem[];
}

/**
 * Полный снимок инспектируемого элемента, его окружения и предложенных селекторов.
 */
export interface InspectPayload {
  summary: DomNodeSummary;
  ancestors: DomNodeSummary[];
  tree: DomTreeNode;
  nodePath: number[];
  cssSelectors: SelectorCandidate[];
  xpathSelectors: SelectorCandidate[];
}

/**
 * Результат автоматического обнаружения ссылок, изображений и текстов в выбранной области.
 */
export interface DiscoverPayload {
  links: ExtractionResultItem[];
  images: ExtractionResultItem[];
  texts: ExtractionResultItem[];
  totalLinks: number;
  totalImages: number;
  totalTexts: number;
}

/**
 * Краткое описание одного выбранного пользователем примера для поиска по паттерну.
 */
export interface PatternSampleSummary {
  nodePath: number[];
  summary: DomNodeSummary;
}

/**
 * Результат обобщения паттерна по нескольким выбранным элементам на странице.
 */
export interface PatternMatchPayload {
  sampleCount: number;
  samples: PatternSampleSummary[];
  cssSelector: string;
  xpathSelector: string;
  candidates: SelectorCandidate[];
  totalMatched: number;
  truncated: boolean;
  suggestedExtractor: ExtractorType;
  items: ExtractionResultItem[];
}

/**
 * Эфемерное состояние сессии вкладки, сохраняемое в `storage.session`.
 */
export interface TabSessionState {
  activeMode: ScopeMode;
  pickerActive: boolean;
  floatingPanelOpen: boolean;
  lastSelection?: InspectPayload;
  url?: string;
}

/**
 * Протокол типизированных сообщений между Side Panel, Background и Content Script.
 */
export type ScopeMessage =
  | { type: 'PING' }
  | { type: 'START_PICKER' }
  | { type: 'STOP_PICKER' }
  | { type: 'START_PATTERN_PICKER' }
  | { type: 'STOP_PATTERN_PICKER' }
  | { type: 'REMOVE_PATTERN_SAMPLE'; nodePath: number[] }
  | { type: 'CLEAR_PATTERN_SAMPLES' }
  | { type: 'APPLY_PATTERN_CANDIDATE'; selector: string }
  | { type: 'SELECT_BY_PATH'; nodePath: number[] }
  | { type: 'HOVER_BY_PATH'; nodePath: number[] | null }
  | {
      type: 'HIGHLIGHT_SELECTOR';
      selector: string;
      selectorType: SelectorType;
      scopeSelector?: string;
      excludeSelector?: string;
    }
  | { type: 'CLEAR_HIGHLIGHTS' }
  | { type: 'DISCOVER_IN_SELECTION'; nodePath?: number[] }
  | { type: 'RUN_RULE'; rule: ExtractionRule }
  | { type: 'RUN_SCHEMA'; schema: ExtractionSchema }
  | { type: 'TOGGLE_FLOATING_PANEL'; open?: boolean }
  | { type: 'ELEMENT_SELECTED'; payload: InspectPayload }
  | { type: 'PICKER_STATE_CHANGED'; active: boolean; mode?: 'single' | 'multi' }
  | { type: 'PATTERN_UPDATED'; payload: PatternMatchPayload | null }
  | { type: 'FLOATING_PANEL_STATE_CHANGED'; open: boolean }
  | { type: 'OPEN_SIDEPANEL' };

/**
 * Унифицированный формат ответа обработчиков сообщений расширения.
 */
export type ScopeResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; error: string; code?: string };
