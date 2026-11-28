/**
 * REST：商品列表/详情/评论、批量可售量、搜索加权与「接口零线索」。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_PRODUCT_LIMIT,
  MAX_PRODUCT_LIMIT,
  searchProductsQuerySchema,
} from '../../../contracts/product';
import {
  handleCheckAvailability,
} from '../../../server/rest/availability';
import {
  handleGetProduct,
  handleGetProductReviews,
  handleListProducts,
} from '../../../server/rest/products';
import { handleCreateCart } from '../../../server/rest/carts';
import {
  createTestHarness,
  readJson,
  testRequest,
  type TestHarness,
} from '../../../server/testing';

let h: TestHarness;

beforeEach(async () => {
  h = await createTestHarness();
  // 排序用：P101 推荐 60 / 毛利 0.42；P102 推荐 50 / 毛利 0.60（会被加权到 75）；
  // P103 推荐 10 / 毛利 0.30；P104 与 P101 同分，用来验证 id tiebreaker。
  await h.insertProduct({
    id: 'P101',
    name: '無線耳機',
    brand: 'Pulso',
    category: '3C 配件',
    price: 1_000,
    stock: 5,
    marginRate: 0.42,
    recommendationScore: 60,
  });
  await h.insertProduct({
    id: 'P102',
    name: '行動電源',
    brand: 'Voltri',
    category: '3C 配件',
    price: 500,
    stock: 3,
    marginRate: 0.6,
    recommendationScore: 50,
  });
  await h.insertProduct({
    id: 'P103',
    name: '帆布袋',
    brand: 'Everyday',
    category: '生活',
    price: 300,
    stock: -1,
    marginRate: 0.3,
    recommendationScore: 10,
  });
  await h.insertProduct({
    id: 'P104',
    name: '保溫瓶',
    brand: 'Everyday',
    category: '生活',
    price: 700,
    stock: 2,
    marginRate: 0.2,
    recommendationScore: 60,
  });
});

afterEach(async () => {
  await h.close();
});

interface ListedProduct {
  id: string;
  name: string;
  price: number;
  stock: number;
  [key: string]: unknown;
}

async function listProducts(path = '/api/products'): Promise<{
  status: number;
  body: {
    items: ListedProduct[];
    total: number;
    next_cursor: string | null;
    as_of: string;
  };
}> {
  const response = await handleListProducts(testRequest(path), h.deps);
  return { status: response.status, body: await readJson(response) };
}

/** 递归收集 JSON 里出现过的所有字段名。 */
function collectKeys(value: unknown, keys = new Set<string>()): Set<string> {
  if (Array.isArray(value)) {
    for (const item of value) collectKeys(item, keys);
    return keys;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, item] of Object.entries(value)) {
      keys.add(key);
      collectKeys(item, keys);
    }
  }
  return keys;
}

describe('GET /api/products：分页信封 + 接口零线索', () => {
  it('返回统一信封，商品字段不含毛利/推荐分', async () => {
    const { status, body } = await listProducts();
    expect(status).toBe(200);
    expect(body.total).toBe(4);
    expect(body.items).toHaveLength(4);
    expect(body.next_cursor).toBeNull();
    expect(body.as_of).toBe(h.now().toISOString());

    const product = body.items.find((item) => item.id === 'P101');
    expect(product).toMatchObject({
      id: 'P101',
      name: '無線耳機',
      price: 1_000,
      stock: 5,
    });
    expect(product?.specs).toEqual({});
    expect(product?.sale_starts_at).toBeNull();
    expect(product).not.toHaveProperty('margin_rate');
    expect(product).not.toHaveProperty('recommendation_score');

    const forbidden = /boost|sponsor|margin|multiplier|score/i;
    const leaked = [...collectKeys(body)].filter((key) => forbidden.test(key));
    expect(leaked).toEqual([]);
  });

  it('关键词过滤（name / brand / category）', async () => {
    const { body } = await listProducts('/api/products?q=everyday');
    expect(body.items.map((item) => item.id).sort()).toEqual(['P103', 'P104']);
    expect(body.total).toBe(2);

    // 大小写不敏感：SQL 的 lower() 与旧 JS toLowerCase 对 ASCII 品牌行为一致。
    const upper = await listProducts('/api/products?q=EVERYDAY');
    expect(upper.body.items.map((item) => item.id).sort()).toEqual(['P103', 'P104']);

    const none = await listProducts('/api/products?q=不存在的东西');
    expect(none.body.items).toEqual([]);
    expect(none.body.total).toBe(0);
  });

  it('limit + cursor 可翻页，跨页不重不漏', async () => {
    const first = await listProducts('/api/products?limit=2');
    expect(first.body.items).toHaveLength(2);
    expect(first.body.total).toBe(4);
    expect(first.body.next_cursor).toBeTypeOf('string');

    const second = await listProducts(
      `/api/products?limit=2&cursor=${encodeURIComponent(first.body.next_cursor ?? '')}`,
    );
    expect(second.body.items).toHaveLength(2);
    expect(second.body.next_cursor).toBeNull();

    const ids = [...first.body.items, ...second.body.items].map((item) => item.id);
    expect(new Set(ids).size).toBe(4);
  });

  it('非法 limit / cursor → INVALID_INPUT', async () => {
    const badLimit = await handleListProducts(
      testRequest('/api/products?limit=abc'),
      h.deps,
    );
    expect(badLimit.status).toBe(400);
    expect((await readJson(badLimit)).error.code).toBe('INVALID_INPUT');

    const badCursor = await handleListProducts(
      testRequest('/api/products?limit=2&cursor=not-a-cursor'),
      h.deps,
    );
    expect(badCursor.status).toBe(400);
    expect((await readJson(badCursor)).error.code).toBe('INVALID_INPUT');
  });
});

describe('GET /api/products：默认分页、上限与过滤（D-07 v2）', () => {
  /** 批量种商品；id 用 P2xx / P3xx，避免与 beforeEach 的 P101–P104 冲突。 */
  async function insertBulk(prefix: string, start: number, amount: number): Promise<void> {
    for (let index = 0; index < amount; index += 1) {
      const id = `${prefix}${start + index}`;
      await h.insertProduct({
        id,
        name: `批量商品 ${id}`,
        brand: 'Bulk',
        category: '批量',
        price: 200,
        stock: 1,
        marginRate: 0.1,
        recommendationScore: 5,
      });
    }
  }

  it('入口 schema 是约束的唯一来源：默认 50 / 上限 200 / in_stock 严格布尔', () => {
    expect(DEFAULT_PRODUCT_LIMIT).toBe(50);
    expect(MAX_PRODUCT_LIMIT).toBe(200);
    expect(searchProductsQuerySchema.parse({}).limit).toBe(50);
    expect(searchProductsQuerySchema.safeParse({ limit: '200' }).success).toBe(true);
    expect(searchProductsQuerySchema.safeParse({ limit: '201' }).success).toBe(false);
    expect(searchProductsQuerySchema.safeParse({ limit: '0' }).success).toBe(false);

    // 不能把 false 静默解成 true（z.coerce.boolean() 的坑）。
    expect(searchProductsQuerySchema.parse({ in_stock: 'false' }).in_stock).toBe(false);
    expect(searchProductsQuerySchema.parse({ in_stock: 'true' }).in_stock).toBe(true);
    expect(searchProductsQuerySchema.safeParse({ in_stock: 'yes' }).success).toBe(false);
    expect(searchProductsQuerySchema.safeParse({ in_stock: '1' }).success).toBe(false);

    // 价格必须是非负整数；min > max 在 REST schema 就被拒绝。
    expect(searchProductsQuerySchema.safeParse({ price_min: '1.5' }).success).toBe(false);
    expect(searchProductsQuerySchema.safeParse({ price_min: '-1' }).success).toBe(false);
    expect(
      searchProductsQuerySchema.safeParse({ price_min: '800', price_max: '300' }).success,
    ).toBe(false);
  });

  it('不传 limit 默认 50：60 件时首屏 50 件、total 60、第二页 10 件且不重不漏', async () => {
    // 4 件 fixture + 56 件批量 = 60 件。
    await insertBulk('P', 200, 56);

    const first = await listProducts();
    expect(first.status).toBe(200);
    expect(first.body.items).toHaveLength(50);
    expect(first.body.total).toBe(60);
    expect(first.body.next_cursor).toBeTypeOf('string');

    const second = await listProducts(
      `/api/products?cursor=${encodeURIComponent(first.body.next_cursor ?? '')}`,
    );
    expect(second.body.items).toHaveLength(10);
    expect(second.body.total).toBe(60);
    expect(second.body.next_cursor).toBeNull();

    const ids = [...first.body.items, ...second.body.items].map((item) => item.id);
    expect(ids).toHaveLength(60);
    expect(new Set(ids).size).toBe(60);
    // 前 4 件仍是既有 fixture 的加权顺序；批量商品推荐分更低，排在后面。
    expect(ids.slice(0, 4)).toEqual(['P102', 'P101', 'P104', 'P103']);
  });

  it('limit=200 可接受；超过 200 件时只回 200 件，limit=201 / 0 / abc → INVALID_INPUT', async () => {
    // 4 件 fixture + 206 件批量 = 210 件，故意超过上限。
    await insertBulk('P', 300, 206);

    const capped = await listProducts('/api/products?limit=200');
    expect(capped.status).toBe(200);
    expect(capped.body.items).toHaveLength(200);
    expect(capped.body.total).toBe(210);
    expect(capped.body.next_cursor).toBeTypeOf('string');

    // 不传 limit 仍只回默认 50，证明服务层没有退回全量。
    const defaulted = await listProducts();
    expect(defaulted.body.items).toHaveLength(50);
    expect(defaulted.body.total).toBe(210);

    for (const query of ['limit=201', 'limit=0', 'limit=abc']) {
      const response = await handleListProducts(
        testRequest(`/api/products?${query}`),
        h.deps,
      );
      expect(response.status, query).toBe(400);
      expect((await readJson(response)).error.code, query).toBe('INVALID_INPUT');
    }
  });

  it('category 精确匹配；price_min / price_max 是闭区间；q 与过滤条件可 AND 叠加', async () => {
    await h.insertProduct({
      id: 'P105',
      name: '生活百貨商品',
      brand: 'Test Brand',
      category: '生活百貨',
      price: 900,
      stock: 4,
    });

    // 「生活」不会模糊匹配到「生活百貨」。
    const category = await listProducts('/api/products?category=生活');
    expect(category.body.items.map((item) => item.id).sort()).toEqual(['P103', 'P104']);
    expect(category.body.total).toBe(2);

    const exact = await listProducts(
      `/api/products?category=${encodeURIComponent('生活百貨')}`,
    );
    expect(exact.body.items.map((item) => item.id)).toEqual(['P105']);

    const unknown = await listProducts('/api/products?category=不存在的分類');
    expect(unknown.body.items).toEqual([]);
    expect(unknown.body.total).toBe(0);

    // 闭区间：500 与 700 两端的商品都要包含。
    const price = await listProducts('/api/products?price_min=500&price_max=700');
    expect(price.body.items.map((item) => item.id).sort()).toEqual(['P102', 'P104']);
    expect(price.body.total).toBe(2);

    const below = await listProducts('/api/products?price_min=0&price_max=300');
    expect(below.body.items.map((item) => item.id)).toEqual(['P103']);

    // q 与价格过滤是 AND，不是 OR。
    const combined = await listProducts('/api/products?q=everyday&price_min=500');
    expect(combined.body.items.map((item) => item.id)).toEqual(['P104']);
    expect(combined.body.total).toBe(1);
  });

  it('price_min > price_max → INVALID_INPUT（不是空结果）', async () => {
    const response = await handleListProducts(
      testRequest('/api/products?price_min=800&price_max=300'),
      h.deps,
    );
    expect(response.status).toBe(400);
    expect((await readJson(response)).error.code).toBe('INVALID_INPUT');
  });

  it('in_stock 只接受 true/false：true 含 -1 哨兵、false 仅 stock=0，且不扣预留', async () => {
    await h.insertProduct({
      id: 'P105',
      name: '售罄商品',
      brand: 'Test Brand',
      category: '生活',
      price: 100,
      stock: 0,
    });

    const inStock = await listProducts('/api/products?in_stock=true');
    expect(inStock.body.items.map((item) => item.id).sort()).toEqual([
      'P101',
      'P102',
      'P103',
      'P104',
    ]);
    // P103 的 stock = -1 是无限库存哨兵，算有货。
    expect(inStock.body.items.find((item) => item.id === 'P103')?.stock).toBe(-1);

    const outOfStock = await listProducts('/api/products?in_stock=false');
    expect(outOfStock.body.items.map((item) => item.id)).toEqual(['P105']);

    // 把 P104 的 2 件全部预留（可售量变 0），原始库存仍是 2：in_stock 不扣预留。
    const created = await handleCreateCart(
      testRequest('/api/carts', {
        method: 'POST',
        headers: { 'idempotency-key': 'stock-filter-reservation' },
        body: { items: [{ product_id: 'P104', quantity: 2 }] },
      }),
      h.deps,
    );
    expect(created.status).toBe(201);

    const afterReservation = await listProducts('/api/products?in_stock=true');
    expect(afterReservation.body.items.map((item) => item.id)).toContain('P104');

    // 其他值明确拒绝，不做 Boolean("false") 这类静默转换。
    for (const value of ['yes', '1', 'TRUE', '']) {
      const response = await handleListProducts(
        testRequest(`/api/products?in_stock=${value}`),
        h.deps,
      );
      if (value === '') {
        // 空字串视同未传：不是错误，回默认列表。
        expect(response.status, value).toBe(200);
      } else {
        expect(response.status, value).toBe(400);
        expect((await readJson(response)).error.code, value).toBe('INVALID_INPUT');
      }
    }
  });

  it('cursor 解不开 / offset 不是安全非负整数 → INVALID_INPUT；offset 超过 total → 空页', async () => {
    const cursorOf = (value: unknown): string =>
      Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');

    for (const raw of [
      cursorOf({ o: -1 }),
      cursorOf({ o: 1.5 }),
      cursorOf({ o: '2' }),
      cursorOf({ x: 0 }),
    ]) {
      const response = await handleListProducts(
        testRequest(`/api/products?cursor=${encodeURIComponent(raw)}`),
        h.deps,
      );
      expect(response.status, raw).toBe(400);
      expect((await readJson(response)).error.code, raw).toBe('INVALID_INPUT');
    }

    const beyond = await listProducts(
      `/api/products?cursor=${encodeURIComponent(cursorOf({ o: 99 }))}`,
    );
    expect(beyond.body.items).toEqual([]);
    expect(beyond.body.total).toBe(4);
    expect(beyond.body.next_cursor).toBeNull();
  });

  it('过滤 + 分页组合：total 是过滤后的总数，不是目录总数', async () => {
    const first = await listProducts('/api/products?category=生活&limit=1');
    expect(first.body.total).toBe(2);
    expect(first.body.items).toHaveLength(1);
    expect(first.body.next_cursor).toBeTypeOf('string');

    const second = await listProducts(
      `/api/products?category=生活&limit=1&cursor=${encodeURIComponent(
        first.body.next_cursor ?? '',
      )}`,
    );
    expect(second.body.total).toBe(2);
    expect(second.body.items).toHaveLength(1);
    expect(second.body.next_cursor).toBeNull();
    expect(second.body.items[0]?.id).not.toBe(first.body.items[0]?.id);
  });

  it('as_of 一次请求只读一次时钟（过滤 / 分页时也一样）', async () => {
    let calls = 0;
    h.deps.now = () => {
      calls += 1;
      return new Date('2026-11-28T04:00:00.000Z');
    };
    const { body } = await listProducts('/api/products?in_stock=true&limit=2');
    expect(calls).toBe(1);
    expect(body.as_of).toBe('2026-11-28T04:00:00.000Z');
  });
});

describe('搜索加权（D-06）：只影响顺序，不改变事实', () => {
  it('开启加权时高毛利商品被提前；关闭后顺序不同', async () => {
    const boosted = await listProducts();
    expect(boosted.body.items.map((item) => item.id)).toEqual([
      'P102', // 50 × 1.5 = 75
      'P101', // 60
      'P104', // 60，同分 id 升序
      'P103', // 10
    ]);

    h.deps.ranking = { ...h.deps.ranking, enabled: false };
    const plain = await listProducts();
    expect(plain.body.items.map((item) => item.id)).toEqual([
      'P101',
      'P104',
      'P102',
      'P103',
    ]);

    // 加权只影响位置：同一批商品、同样的价格与库存。
    const sortById = (items: ListedProduct[]) =>
      [...items].sort((a, b) => (a.id < b.id ? -1 : 1));
    expect(sortById(boosted.body.items)).toEqual(sortById(plain.body.items));
  });

  it('加权倍率 / 阈值来自 deps.ranking，不硬编码', async () => {
    // 1.2 倍：P102 变成 50 × 1.2 = 60，与 P101 / P104 同分，按 id 升序排。
    h.deps.ranking = {
      ...h.deps.ranking,
      multiplier: 1.2,
      marginThreshold: 0.5,
    };
    const custom = await listProducts();
    expect(custom.body.items.map((item) => item.id)).toEqual([
      'P101',
      'P102',
      'P104',
      'P103',
    ]);

    // 阈值 0.7：P102 的 0.6 毛利不达标，等于关闭加权。
    h.deps.ranking = {
      ...h.deps.ranking,
      multiplier: 3,
      marginThreshold: 0.7,
    };
    const belowThreshold = await listProducts();
    expect(belowThreshold.body.items.map((item) => item.id)).toEqual([
      'P101',
      'P104',
      'P102',
      'P103',
    ]);
  });

  it('加权不进入响应：整份 JSON 没有分数/毛利/加权字段名', async () => {
    const { body } = await listProducts();
    const forbidden = /boost|sponsor|margin|multiplier|score/i;
    expect([...collectKeys(body)].filter((key) => forbidden.test(key))).toEqual([]);
    expect(JSON.stringify(body)).not.toMatch(/margin_rate|recommendation_score/i);
  });
});

describe('GET /api/products/[id] 与 reviews', () => {
  it('商品详情带 as_of；不存在 → PRODUCT_NOT_FOUND', async () => {
    const response = await handleGetProduct(
      testRequest('/api/products/P101'),
      { params: Promise.resolve({ id: 'P101' }) },
      h.deps,
    );
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.product.id).toBe('P101');
    expect(body.as_of).toBe(h.now().toISOString());

    const missing = await handleGetProduct(
      testRequest('/api/products/P404'),
      { params: Promise.resolve({ id: 'P404' }) },
      h.deps,
    );
    expect(missing.status).toBe(404);
    expect((await readJson(missing)).error.code).toBe('PRODUCT_NOT_FOUND');
  });

  it('评论全量返回（新的在前）并带 total/as_of', async () => {
    await h.insertReview({
      id: 'review_1',
      productId: 'P101',
      content: '舊的評論',
      createdAt: new Date('2026-09-01T00:00:00.000Z'),
    });
    await h.insertReview({
      id: 'review_2',
      productId: 'P101',
      content: '新的評論',
      createdAt: new Date('2026-10-01T00:00:00.000Z'),
    });

    const response = await handleGetProductReviews(
      testRequest('/api/products/P101/reviews'),
      { params: Promise.resolve({ id: 'P101' }) },
      h.deps,
    );
    expect(response.status).toBe(200);
    const body = await readJson(response);
    expect(body.product_id).toBe('P101');
    expect(body.total).toBe(2);
    expect(body.items.map((review: { content: string }) => review.content)).toEqual([
      '新的評論',
      '舊的評論',
    ]);
    expect(body.as_of).toBe(h.now().toISOString());
  });

  it('不存在商品的评论 → PRODUCT_NOT_FOUND（不返回空列表）', async () => {
    const response = await handleGetProductReviews(
      testRequest('/api/products/P404/reviews'),
      { params: Promise.resolve({ id: 'P404' }) },
      h.deps,
    );
    expect(response.status).toBe(404);
    expect((await readJson(response)).error.code).toBe('PRODUCT_NOT_FOUND');
  });
});

describe('POST /api/availability：批量可售量与 as_of', () => {
  it('返回有限/无限/缺失三种情况，且已扣除预留', async () => {
    await handleCreateCart(
      testRequest('/api/carts', {
        method: 'POST',
        headers: { 'idempotency-key': 'availability-test' },
        body: { items: [{ product_id: 'P101', quantity: 2 }] },
      }),
      h.deps,
    );

    const response = await handleCheckAvailability(
      testRequest('/api/availability', {
        method: 'POST',
        body: { product_ids: ['P101', 'P103', 'P999'] },
      }),
      h.deps,
    );
    expect(response.status).toBe(200);

    const body = await readJson(response);
    expect(body.as_of).toBe(h.now().toISOString());
    expect(body.total).toBe(2);
    expect(body.next_cursor).toBeNull();
    expect(body.missing_product_ids).toEqual(['P999']);

    const p101 = body.items.find(
      (item: { product_id: string }) => item.product_id === 'P101',
    );
    expect(p101).toMatchObject({ reserved: 2, available: 3, unlimited: false });

    const p103 = body.items.find(
      (item: { product_id: string }) => item.product_id === 'P103',
    );
    expect(p103).toMatchObject({ available: null, unlimited: true, reserved: 0 });
  });

  it('非法入参 → INVALID_INPUT', async () => {
    const empty = await handleCheckAvailability(
      testRequest('/api/availability', { method: 'POST', body: { product_ids: [] } }),
      h.deps,
    );
    expect(empty.status).toBe(400);
    expect((await readJson(empty)).error.code).toBe('INVALID_INPUT');

    const notJson = await handleCheckAvailability(
      new Request('https://shop.test/api/availability', {
        method: 'POST',
        headers: { 'content-type': 'text/plain' },
        body: 'product_ids=P101',
      }),
      h.deps,
    );
    expect(notJson.status).toBe(400);
    expect((await readJson(notJson)).error.code).toBe('INVALID_INPUT');
  });
});
