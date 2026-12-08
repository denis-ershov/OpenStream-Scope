import type {
  ExtractionRule,
  ExtractionSchema,
  ExtractorType,
  SelectorType,
} from './types';

/**
 * Результат runtime-валидации схемы или правила извлечения.
 */
export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; errors: string[] };

const SUPPORTED_SCHEMA_VERSION = 1 as const;
const MAX_SCHEMA_JSON_BYTES = 1024 * 1024; // 1 МБ
const MAX_RULES_COUNT = 200;

const MAX_ID_LENGTH = 128;
const MAX_NAME_LENGTH = 200;
const MAX_SELECTOR_LENGTH = 4096;
const MAX_PATTERN_LENGTH = 512;
const MAX_TIMESTAMP_LENGTH = 64;
const MAX_ATTRIBUTE_NAME_LENGTH = 128;

const ALLOWED_SELECTOR_TYPES: ReadonlySet<SelectorType> = new Set(['css', 'xpath']);
const ALLOWED_EXTRACTOR_TYPES: ReadonlySet<ExtractorType> = new Set([
  'link',
  'image',
  'text',
  'attribute',
  'data-attribute',
  'html',
]);

const FORBIDDEN_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/**
 * Проверяет объект (и опционально вложенные структуры) на наличие опасных ключей
 * prototype pollution (`__proto__`, `constructor`, `prototype`).
 */
function findForbiddenKeys(
  value: unknown,
  path: string,
  errors: string[],
  recursive: boolean,
  visited = new Set<object>(),
): void {
  if (typeof value !== 'object' || value === null) {
    return;
  }
  if (visited.has(value)) {
    errors.push(`Обнаружена циклическая ссылка в "${path}".`);
    return;
  }
  visited.add(value);

  if (Array.isArray(value)) {
    if (recursive) {
      for (let i = 0; i < value.length; i++) {
        findForbiddenKeys(value[i], `${path}[${i}]`, errors, true, visited);
      }
    }
    return;
  }

  for (const key of Object.getOwnPropertyNames(value)) {
    if (FORBIDDEN_KEYS.has(key)) {
      errors.push(`Обнаружен запрещённый ключ "${key}" в "${path}".`);
    } else if (recursive) {
      const child = (value as Record<string, unknown>)[key];
      findForbiddenKeys(child, `${path}.${key}`, errors, true, visited);
    }
  }
}

function readRequiredString(
  obj: Record<string, unknown>,
  field: string,
  label: string,
  maxLength: number,
  errors: string[],
): string {
  const raw = obj[field];
  if (typeof raw !== 'string') {
    errors.push(`Поле "${label}" должно быть строкой.`);
    return '';
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    errors.push(`Поле "${label}" не должно быть пустым.`);
    return '';
  }
  if (trimmed.length > maxLength) {
    errors.push(`Поле "${label}" превышает допустимую длину (${maxLength} симв.).`);
    return '';
  }
  return trimmed;
}

function readOptionalString(
  obj: Record<string, unknown>,
  field: string,
  label: string,
  maxLength: number,
  errors: string[],
): string | undefined {
  const raw = obj[field];
  if (raw === undefined) {
    return undefined;
  }
  if (typeof raw !== 'string') {
    errors.push(`Поле "${label}" должно быть строкой.`);
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (trimmed.length > maxLength) {
    errors.push(`Поле "${label}" превышает допустимую длину (${maxLength} симв.).`);
    return undefined;
  }
  return trimmed;
}

/**
 * Проверяет и нормализует одно правило извлечения данных `ExtractionRule`.
 */
export function validateExtractionRule(input: unknown): ValidationResult<ExtractionRule> {
  if (!isPlainObject(input)) {
    return {
      ok: false,
      errors: ['Правило должно быть обычным объектом JSON без модифицированного прототипа.'],
    };
  }

  const errors: string[] = [];
  findForbiddenKeys(input, 'rule', errors, true);

  const id = readRequiredString(input, 'id', 'id', MAX_ID_LENGTH, errors);
  const name = readRequiredString(input, 'name', 'name', MAX_NAME_LENGTH, errors);
  const selector = readRequiredString(input, 'selector', 'selector', MAX_SELECTOR_LENGTH, errors);

  const rawSelectorType = input['selectorType'];
  if (
    typeof rawSelectorType !== 'string' ||
    !ALLOWED_SELECTOR_TYPES.has(rawSelectorType as SelectorType)
  ) {
    errors.push('Поле "selectorType" должно быть "css" или "xpath".');
  }

  const rawExtractor = input['extractor'];
  if (
    typeof rawExtractor !== 'string' ||
    !ALLOWED_EXTRACTOR_TYPES.has(rawExtractor as ExtractorType)
  ) {
    errors.push(
      'Поле "extractor" должно быть одним из: link, image, text, attribute, data-attribute, html.',
    );
  }

  const rawEnabled = input['enabled'];
  if (typeof rawEnabled !== 'boolean') {
    errors.push('Поле "enabled" должно иметь логическое значение (boolean).');
  }

  const attributeName = readOptionalString(
    input,
    'attributeName',
    'attributeName',
    MAX_ATTRIBUTE_NAME_LENGTH,
    errors,
  );
  if (rawExtractor === 'attribute' && !attributeName) {
    errors.push('Для экстрактора "attribute" обязательно непустое поле "attributeName".');
  }

  const scopeSelector = readOptionalString(
    input,
    'scopeSelector',
    'scopeSelector',
    MAX_SELECTOR_LENGTH,
    errors,
  );
  const excludeSelector = readOptionalString(
    input,
    'excludeSelector',
    'excludeSelector',
    MAX_SELECTOR_LENGTH,
    errors,
  );

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const sanitizedRule: ExtractionRule = {
    id,
    name,
    selector,
    selectorType: rawSelectorType as SelectorType,
    extractor: rawExtractor as ExtractorType,
    enabled: rawEnabled as boolean,
  };
  if (attributeName !== undefined) {
    sanitizedRule.attributeName = attributeName;
  }
  if (scopeSelector !== undefined) {
    sanitizedRule.scopeSelector = scopeSelector;
  }
  if (excludeSelector !== undefined) {
    sanitizedRule.excludeSelector = excludeSelector;
  }

  return { ok: true, data: sanitizedRule };
}

/**
 * Проверяет и нормализует схему извлечения `ExtractionSchema` (поддерживается `schemaVersion: 1`).
 */
export function validateExtractionSchema(input: unknown): ValidationResult<ExtractionSchema> {
  if (!isPlainObject(input)) {
    return {
      ok: false,
      errors: ['Схема должна быть обычным объектом JSON без модифицированного прототипа.'],
    };
  }

  const errors: string[] = [];
  findForbiddenKeys(input, 'schema', errors, true);

  if (input['schemaVersion'] !== SUPPORTED_SCHEMA_VERSION) {
    errors.push(
      `Неподдерживаемая версия схемы "schemaVersion": ожидается ${SUPPORTED_SCHEMA_VERSION}.`,
    );
  }

  const id = readRequiredString(input, 'id', 'id', MAX_ID_LENGTH, errors);
  const name = readRequiredString(input, 'name', 'name', MAX_NAME_LENGTH, errors);
  const domainPattern = readOptionalString(
    input,
    'domainPattern',
    'domainPattern',
    MAX_PATTERN_LENGTH,
    errors,
  );
  const urlPattern = readOptionalString(
    input,
    'urlPattern',
    'urlPattern',
    MAX_PATTERN_LENGTH,
    errors,
  );
  const createdAt = readOptionalString(
    input,
    'createdAt',
    'createdAt',
    MAX_TIMESTAMP_LENGTH,
    errors,
  );
  const updatedAt = readOptionalString(
    input,
    'updatedAt',
    'updatedAt',
    MAX_TIMESTAMP_LENGTH,
    errors,
  );

  const rawRules = input['rules'];
  const sanitizedRules: ExtractionRule[] = [];

  if (!Array.isArray(rawRules)) {
    errors.push('Поле "rules" должно быть массивом правил.');
  } else if (rawRules.length > MAX_RULES_COUNT) {
    errors.push(
      `Количество правил (${rawRules.length}) превышает допустимый лимит (${MAX_RULES_COUNT}).`,
    );
  } else {
    for (let i = 0; i < rawRules.length; i++) {
      const ruleResult = validateExtractionRule(rawRules[i]);
      if (!ruleResult.ok) {
        for (const err of ruleResult.errors) {
          errors.push(`Правило #${i + 1}: ${err}`);
        }
      } else {
        sanitizedRules.push(ruleResult.data);
      }
    }
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const sanitizedSchema: ExtractionSchema = {
    schemaVersion: SUPPORTED_SCHEMA_VERSION,
    id,
    name,
    rules: sanitizedRules,
  };
  if (domainPattern !== undefined) {
    sanitizedSchema.domainPattern = domainPattern;
  }
  if (urlPattern !== undefined) {
    sanitizedSchema.urlPattern = urlPattern;
  }
  if (createdAt !== undefined) {
    sanitizedSchema.createdAt = createdAt;
  }
  if (updatedAt !== undefined) {
    sanitizedSchema.updatedAt = updatedAt;
  }

  return { ok: true, data: sanitizedSchema };
}

/**
 * Безопасно парсит JSON-строку и валидирует её как `ExtractionSchema`.
 * Защищает от слишком больших файлов (> 1 МБ), синтаксических ошибок и prototype pollution.
 */
export function parseExtractionSchemaJson(rawJson: string): ValidationResult<ExtractionSchema> {
  if (typeof rawJson !== 'string' || rawJson.trim().length === 0) {
    return { ok: false, errors: ['Передан пустой JSON со схемой правил.'] };
  }

  const byteLength = new TextEncoder().encode(rawJson).byteLength;
  if (byteLength > MAX_SCHEMA_JSON_BYTES) {
    return {
      ok: false,
      errors: ['Размер JSON-схемы превышает допустимый лимит 1 МБ.'],
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'неизвестная ошибка разбора';
    return {
      ok: false,
      errors: [`Некорректный синтаксис JSON: ${detail}`],
    };
  }

  return validateExtractionSchema(parsed);
}

/**
 * Валидирует и сериализует схему извлечения в форматированный JSON.
 * Бросает ошибку, если схема не проходит валидацию.
 */
export function serializeExtractionSchema(schema: ExtractionSchema): string {
  const result = validateExtractionSchema(schema);
  if (!result.ok) {
    throw new Error(`Невозможно сериализовать невалидную схему: ${result.errors.join(' ')}`);
  }
  return JSON.stringify(result.data, null, 2);
}
