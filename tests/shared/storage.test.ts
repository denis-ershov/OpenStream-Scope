import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearTabSessionState,
  deleteSchema,
  getTabSessionState,
  listSchemas,
  listSchemasForUrl,
  matchesDomainPattern,
  saveSchema,
  SCHEMAS_STORAGE_KEY,
  SESSION_STATE_PREFIX,
  setTabSessionState,
} from '../../src/shared/storage';
import type { ExtractionSchema, InspectPayload } from '../../src/shared/types';

function createStorageMock(initial: Record<string, unknown> = {}) {
  const store = new Map<string, unknown>(Object.entries(initial));

  const get = vi.fn(async (keys?: string | string[] | Record<string, unknown> | null) => {
    if (keys === undefined || keys === null) {
      return Object.fromEntries(store.entries());
    }
    if (typeof keys === 'string') {
      return store.has(keys) ? { [keys]: store.get(keys) } : {};
    }
    if (Array.isArray(keys)) {
      const result: Record<string, unknown> = {};
      for (const k of keys) {
        if (store.has(k)) {
          result[k] = store.get(k);
        }
      }
      return result;
    }
    const result: Record<string, unknown> = {};
    for (const [k, def] of Object.entries(keys)) {
      result[k] = store.has(k) ? store.get(k) : def;
    }
    return result;
  });

  const set = vi.fn(async (items: Record<string, unknown>) => {
    for (const [k, v] of Object.entries(items)) {
      store.set(k, v);
    }
  });

  const remove = vi.fn(async (keys: string | string[]) => {
    const list = Array.isArray(keys) ? keys : [keys];
    for (const k of list) {
      store.delete(k);
    }
  });

  return { store, get, set, remove };
}

function makeValidSchema(overrides: Partial<ExtractionSchema> = {}): ExtractionSchema {
  return {
    schemaVersion: 1,
    id: 'schema-1',
    name: 'Каталог товаров',
    domainPattern: 'example.com',
    rules: [
      {
        id: 'rule-1',
        name: 'Ссылки на товары',
        selector: 'a.product-link',
        selectorType: 'css',
        extractor: 'link',
        enabled: true,
      },
    ],
    ...overrides,
  };
}

describe('matchesDomainPattern', () => {
  it('сопоставляет точное совпадение хоста без учёта регистра', () => {
    expect(matchesDomainPattern('https://example.com/catalog', 'example.com')).toBe(true);
    expect(matchesDomainPattern('https://EXAMPLE.COM/item/1', 'example.com')).toBe(true);
    expect(matchesDomainPattern('https://sub.example.com/catalog', 'example.com')).toBe(false);
    expect(matchesDomainPattern('https://notexample.com/', 'example.com')).toBe(false);
  });

  it('поддерживает паттерн поддоменов *.example.com', () => {
    expect(matchesDomainPattern('https://shop.example.com/list', '*.example.com')).toBe(true);
    expect(matchesDomainPattern('https://a.b.example.com/list', '*.example.com')).toBe(true);
    expect(matchesDomainPattern('https://example.com/list', '*.example.com')).toBe(true);
    expect(matchesDomainPattern('https://badexample.com/list', '*.example.com')).toBe(false);
  });

  it('считает пустой паттерн подходящим для любого валидного URL', () => {
    expect(matchesDomainPattern('https://any-site.org/page', undefined)).toBe(true);
    expect(matchesDomainPattern('https://any-site.org/page', '')).toBe(true);
    expect(matchesDomainPattern('https://any-site.org/page', '   ')).toBe(true);
  });

  it('возвращает false для некорректного URL при заданном паттерне', () => {
    expect(matchesDomainPattern('not-a-valid-url', 'example.com')).toBe(false);
  });
});

describe('Хранилище схем правил (storage.local)', () => {
  let localMock: ReturnType<typeof createStorageMock>;
  let sessionMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    localMock = createStorageMock();
    sessionMock = createStorageMock();
    (globalThis as Record<string, unknown>)['chrome'] = {
      storage: {
        local: localMock,
        session: sessionMock,
      },
    };
    delete (globalThis as Record<string, unknown>)['browser'];
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['chrome'];
    delete (globalThis as Record<string, unknown>)['browser'];
  });

  it('возвращает пустой список схем, если хранилище пусто', async () => {
    const schemas = await listSchemas();
    expect(schemas).toEqual([]);
  });

  it('сохраняет новую схему, проставляет createdAt и updatedAt и читает её обратно', async () => {
    const saved = await saveSchema(makeValidSchema());
    expect(saved.id).toBe('schema-1');
    expect(saved.createdAt).toBeTruthy();
    expect(saved.updatedAt).toBeTruthy();

    const stored = localMock.store.get(SCHEMAS_STORAGE_KEY) as ExtractionSchema[];
    expect(stored).toHaveLength(1);
    expect(stored[0]?.id).toBe('schema-1');

    const listed = await listSchemas();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.name).toBe('Каталог товаров');
  });

  it('обновляет существующую схему по id и сохраняет исходный createdAt', async () => {
    const first = await saveSchema(
      makeValidSchema({
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      }),
    );

    const updated = await saveSchema(
      makeValidSchema({
        name: 'Обновлённый каталог',
        createdAt: undefined,
      }),
    );

    expect(updated.name).toBe('Обновлённый каталог');
    expect(updated.createdAt).toBe(first.createdAt);
    expect(updated.updatedAt).not.toBe('2026-01-01T00:00:00.000Z');

    const listed = await listSchemas();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.name).toBe('Обновлённый каталог');
  });

  it('отклоняет невалидную схему через validateExtractionSchema', async () => {
    const invalid = {
      schemaVersion: 99,
      id: '',
      name: 'Плохая схема',
      rules: [],
    } as unknown as ExtractionSchema;

    await expect(saveSchema(invalid)).rejects.toThrow(/схем/i);
    expect(localMock.set).not.toHaveBeenCalled();
  });

  it('удаляет схему по id и возвращает false для несуществующего id', async () => {
    await saveSchema(makeValidSchema({ id: 'schema-a' }));
    await saveSchema(makeValidSchema({ id: 'schema-b', name: 'Вторая схема' }));

    expect(await deleteSchema('schema-a')).toBe(true);
    expect(await deleteSchema('non-existent')).toBe(false);

    const listed = await listSchemas();
    expect(listed.map((s) => s.id)).toEqual(['schema-b']);
  });

  it('фильтрует схемы по URL с учётом domainPattern', async () => {
    await saveSchema(makeValidSchema({ id: 's-exact', domainPattern: 'example.com' }));
    await saveSchema(makeValidSchema({ id: 's-sub', domainPattern: '*.shop.org' }));
    await saveSchema(makeValidSchema({ id: 's-any', domainPattern: undefined }));

    const forExample = await listSchemasForUrl('https://example.com/products');
    expect(forExample.map((s) => s.id)).toEqual(['s-exact', 's-any']);

    const forShop = await listSchemasForUrl('https://eu.shop.org/catalog');
    expect(forShop.map((s) => s.id)).toEqual(['s-sub', 's-any']);
  });
});

describe('Состояние сессии вкладки (storage.session с фоллбэком на storage.local)', () => {
  let localMock: ReturnType<typeof createStorageMock>;
  let sessionMock: ReturnType<typeof createStorageMock>;

  beforeEach(() => {
    localMock = createStorageMock();
    sessionMock = createStorageMock();
    (globalThis as Record<string, unknown>)['chrome'] = {
      storage: {
        local: localMock,
        session: sessionMock,
      },
    };
    delete (globalThis as Record<string, unknown>)['browser'];
  });

  afterEach(() => {
    delete (globalThis as Record<string, unknown>)['chrome'];
    delete (globalThis as Record<string, unknown>)['browser'];
  });

  it('возвращает дефолтное состояние вкладки, если записи нет', async () => {
    const state = await getTabSessionState(42);
    expect(state).toEqual({
      activeMode: 'inspect',
      pickerActive: false,
      floatingPanelOpen: false,
    });
  });

  it('сохраняет и обновляет состояние вкладки в storage.session и очищает его', async () => {
    const fakeSelection = {
      summary: {
        tag: 'a',
        id: 'hero',
        classes: ['cta'],
        attributes: { href: '/go' },
        textPreview: 'Перейти',
        childCount: 0,
        pathIndex: 0,
        selectorHint: 'a#hero.cta',
      },
      ancestors: [],
      tree: {
        summary: {
          tag: 'a',
          id: 'hero',
          classes: ['cta'],
          attributes: { href: '/go' },
          textPreview: 'Перейти',
          childCount: 0,
          pathIndex: 0,
          selectorHint: 'a#hero.cta',
        },
        nodePath: [0],
        isSelected: true,
        children: [],
      },
      nodePath: [0],
      cssSelectors: [],
      xpathSelectors: [],
    } satisfies InspectPayload;

    const updated = await setTabSessionState(7, {
      activeMode: 'discover',
      pickerActive: true,
      lastSelection: fakeSelection,
    });

    expect(updated).toEqual({
      activeMode: 'discover',
      pickerActive: true,
      floatingPanelOpen: false,
      lastSelection: fakeSelection,
    });
    expect(sessionMock.store.has(`${SESSION_STATE_PREFIX}7`)).toBe(true);
    expect(localMock.store.has(`${SESSION_STATE_PREFIX}7`)).toBe(false);

    const readBack = await getTabSessionState(7);
    expect(readBack.activeMode).toBe('discover');
    expect(readBack.pickerActive).toBe(true);
    expect(readBack.lastSelection?.summary.id).toBe('hero');

    await clearTabSessionState(7);
    expect(sessionMock.store.has(`${SESSION_STATE_PREFIX}7`)).toBe(false);
  });

  it('использует storage.local как фоллбэк, если storage.session недоступен', async () => {
    (globalThis as Record<string, unknown>)['chrome'] = {
      storage: {
        local: localMock,
      },
    };

    const updated = await setTabSessionState(99, { floatingPanelOpen: true });
    expect(updated.floatingPanelOpen).toBe(true);
    expect(localMock.store.has(`${SESSION_STATE_PREFIX}99`)).toBe(true);

    const loaded = await getTabSessionState(99);
    expect(loaded.floatingPanelOpen).toBe(true);

    await clearTabSessionState(99);
    expect(localMock.store.has(`${SESSION_STATE_PREFIX}99`)).toBe(false);
  });

  it('сериализует конкурентные вызовы setTabSessionState для одной вкладки без потери полей', async () => {
    // Искусственно добавляем асинхронную задержку в get/set для воспроизведения гонки read-modify-write
    const delayedStore = new Map<string, unknown>();
    const delayedSessionMock = {
      get: vi.fn(async (key: string) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        return delayedStore.has(key) ? { [key]: delayedStore.get(key) } : {};
      }),
      set: vi.fn(async (items: Record<string, unknown>) => {
        await new Promise((resolve) => setTimeout(resolve, 10));
        for (const [k, v] of Object.entries(items)) {
          delayedStore.set(k, v);
        }
      }),
      remove: vi.fn(async (key: string) => {
        delayedStore.delete(key);
      }),
    };

    (globalThis as Record<string, unknown>)['chrome'] = {
      storage: {
        local: localMock,
        session: delayedSessionMock,
      },
    };

    const fakeSelection: InspectPayload = {
      summary: {
        tag: 'button',
        id: 'buy',
        classes: ['primary'],
        attributes: {},
        textPreview: 'Купить',
        childCount: 0,
        pathIndex: 0,
        selectorHint: 'button#buy.primary',
      },
      ancestors: [],
      tree: {
        summary: {
          tag: 'button',
          id: 'buy',
          classes: ['primary'],
          attributes: {},
          textPreview: 'Купить',
          childCount: 0,
          pathIndex: 0,
          selectorHint: 'button#buy.primary',
        },
        nodePath: [0],
        isSelected: true,
        children: [],
      },
      nodePath: [0],
      cssSelectors: [],
      xpathSelectors: [],
    };

    await setTabSessionState(1, { pickerActive: true, floatingPanelOpen: true });

    await Promise.all([
      setTabSessionState(1, { pickerActive: false }),
      setTabSessionState(1, { lastSelection: fakeSelection, url: 'https://example.com/item' }),
    ]);

    const finalState = await getTabSessionState(1);
    expect(finalState.pickerActive).toBe(false);
    expect(finalState.floatingPanelOpen).toBe(true);
    expect(finalState.lastSelection?.summary.id).toBe('buy');
    expect(finalState.url).toBe('https://example.com/item');
  });
});
