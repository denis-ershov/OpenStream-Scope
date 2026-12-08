import { describe, expect, it } from 'vitest';
import {
  parseExtractionSchemaJson,
  serializeExtractionSchema,
  validateExtractionRule,
  validateExtractionSchema,
} from '../../src/shared/schema-validation';
import type { ExtractionRule, ExtractionSchema } from '../../src/shared/types';

function createValidRule(overrides: Partial<ExtractionRule> = {}): ExtractionRule {
  return {
    id: 'rule-1',
    name: 'Ссылки карточек',
    selector: 'a.card-link',
    selectorType: 'css',
    extractor: 'link',
    enabled: true,
    ...overrides,
  };
}

function createValidSchema(overrides: Partial<ExtractionSchema> = {}): ExtractionSchema {
  return {
    schemaVersion: 1,
    id: 'schema-1',
    name: 'Сбор ссылок каталога',
    domainPattern: 'example.com',
    rules: [createValidRule()],
    ...overrides,
  };
}

describe('validateExtractionRule', () => {
  it('принимает валидные правила для всех поддерживаемых экстракторов и типов селекторов', () => {
    const cases: ExtractionRule[] = [
      createValidRule({ selectorType: 'css', extractor: 'link' }),
      createValidRule({ id: 'r2', selectorType: 'xpath', extractor: 'image', selector: '//img[@src]' }),
      createValidRule({ id: 'r3', extractor: 'text', scopeSelector: 'main', excludeSelector: '.ad' }),
      createValidRule({ id: 'r4', extractor: 'attribute', attributeName: 'data-id' }),
      createValidRule({ id: 'r5', extractor: 'data-attribute' }),
      createValidRule({ id: 'r6', extractor: 'data-attribute', attributeName: 'price' }),
      createValidRule({ id: 'r7', extractor: 'html', enabled: false }),
    ];

    for (const rule of cases) {
      const result = validateExtractionRule(rule);
      expect(result.ok).toBe(true);
    }
  });

  it('отклоняет не-объекты, пустые обязательные поля и некорректные enum-значения', () => {
    expect(validateExtractionRule(null).ok).toBe(false);
    expect(validateExtractionRule([]).ok).toBe(false);

    const invalid = validateExtractionRule({
      id: '   ',
      name: '',
      selector: '  ',
      selectorType: 'regex',
      extractor: 'eval',
      enabled: 'true',
    });

    expect(invalid.ok).toBe(false);
    if (!invalid.ok) {
      expect(invalid.errors.length).toBeGreaterThanOrEqual(5);
      expect(invalid.errors.some((e) => /[а-яА-ЯёЁ]/.test(e))).toBe(true);
    }
  });

  it('требует attributeName при extractor === "attribute"', () => {
    const missingAttr = validateExtractionRule(
      createValidRule({ extractor: 'attribute', attributeName: undefined }),
    );
    expect(missingAttr.ok).toBe(false);

    const blankAttr = validateExtractionRule(
      createValidRule({ extractor: 'attribute', attributeName: '   ' }),
    );
    expect(blankAttr.ok).toBe(false);

    const validAttr = validateExtractionRule(
      createValidRule({ extractor: 'attribute', attributeName: 'aria-label' }),
    );
    expect(validAttr.ok).toBe(true);
  });

  it('отклоняет нестроковые опциональные селекторы и опасные ключи prototype pollution', () => {
    const badScope = validateExtractionRule({
      ...createValidRule(),
      scopeSelector: 42,
    });
    expect(badScope.ok).toBe(false);

    const protoKeyRule = JSON.parse(
      JSON.stringify(createValidRule()).replace('{', '{"__proto__": {"polluted": true},'),
    ) as unknown;
    const polluted = validateExtractionRule(protoKeyRule);
    expect(polluted.ok).toBe(false);
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined();
  });
});

describe('validateExtractionSchema', () => {
  it('принимает валидную схему версии 1', () => {
    const res = validateExtractionSchema(
      createValidSchema({
        urlPattern: 'https://example.com/catalog/*',
        createdAt: '2026-12-08T10:00:00.000Z',
        updatedAt: '2026-12-08T10:05:00.000Z',
      }),
    );

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.data.schemaVersion).toBe(1);
      expect(res.data.rules).toHaveLength(1);
    }
  });

  it('принимает схему версии 1 с пустым массивом правил', () => {
    const res = validateExtractionSchema(createValidSchema({ rules: [] }));
    expect(res.ok).toBe(true);
  });

  it('отклоняет неподдерживаемую версию и пустой селектор', () => {
    const res = validateExtractionSchema({
      schemaVersion: 99,
      id: '',
      name: '',
      rules: [
        {
          id: 'r1',
          name: 'Bad',
          selector: '  ',
          selectorType: 'css',
          extractor: 'link',
          enabled: true,
        },
      ],
    });

    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.some((e) => e.includes('schemaVersion'))).toBe(true);
      expect(res.errors.some((e) => e.includes('Правило #1'))).toBe(true);
    }
  });

  it('разрешает ровно 200 правил и отклоняет более 200 правил', () => {
    const rules200 = Array.from({ length: 200 }, (_, i) =>
      createValidRule({ id: `rule-${i + 1}`, name: `Rule ${i + 1}` }),
    );
    expect(validateExtractionSchema(createValidSchema({ rules: rules200 })).ok).toBe(true);

    const rules201 = [
      ...rules200,
      createValidRule({ id: 'rule-201', name: 'Rule 201' }),
    ];
    const overLimit = validateExtractionSchema(createValidSchema({ rules: rules201 }));
    expect(overLimit.ok).toBe(false);
    if (!overLimit.ok) {
      expect(overLimit.errors.some((e) => e.includes('200'))).toBe(true);
    }
  });

  it('защищает от prototype pollution (constructor, prototype, __proto__)', () => {
    const withConstructor = validateExtractionSchema({
      ...createValidSchema(),
      constructor: { prototype: { hacked: true } },
    });
    expect(withConstructor.ok).toBe(false);

    const withPrototype = validateExtractionSchema({
      ...createValidSchema(),
      prototype: { hacked: true },
    });
    expect(withPrototype.ok).toBe(false);

    const customProto = Object.create({ polluted: true }) as Record<string, unknown>;
    Object.assign(customProto, createValidSchema());
    expect(validateExtractionSchema(customProto).ok).toBe(false);
  });
});

describe('parseExtractionSchemaJson и serializeExtractionSchema', () => {
  it('корректно сериализует и парсит валидную JSON-схему (round-trip)', () => {
    const schema = createValidSchema();
    const json = serializeExtractionSchema(schema);
    const parsed = parseExtractionSchemaJson(json);

    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.data).toEqual(schema);
    }
  });

  it('отклоняет пустую строку и синтаксически некорректный JSON', () => {
    expect(parseExtractionSchemaJson('').ok).toBe(false);
    expect(parseExtractionSchemaJson('   ').ok).toBe(false);
    expect(parseExtractionSchemaJson('{broken json').ok).toBe(false);
  });

  it('отклоняет JSON размером более 1 МБ', () => {
    const hugeName = 'a'.repeat(1024 * 1024 + 100);
    const hugeJson = JSON.stringify({
      ...createValidSchema(),
      name: hugeName,
    });

    const res = parseExtractionSchemaJson(hugeJson);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.some((e) => e.includes('1 МБ') || e.includes('размер'))).toBe(true);
    }
  });

  it('отклоняет JSON с ключом __proto__ даже во вложенных объектах', () => {
    const raw = JSON.stringify(createValidSchema()).replace(
      '"rules":[',
      '"extra":{"__proto__":{"pwn":true}},"rules":[',
    );
    const res = parseExtractionSchemaJson(raw);
    expect(res.ok).toBe(false);
    expect(({} as Record<string, unknown>)['pwn']).toBeUndefined();
  });

  it('выбрасывает ошибку при попытке сериализовать невалидную схему', () => {
    expect(() =>
      serializeExtractionSchema({
        ...createValidSchema(),
        id: '',
      }),
    ).toThrow();
  });
});
