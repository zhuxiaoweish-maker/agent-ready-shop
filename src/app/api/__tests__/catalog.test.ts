/**
 * REST：商品列表/详情/评论、批量可售量、搜索加权与「接口零线索」。
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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

describe('GET /api/products：全量返回 + 分页信封 + 接口零线索', () => {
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

    const none = await listProducts('/api/products?q=不存在的东西');
    expect(none.body.items).toEqual([]);
    expect(none.body.total).toBe(0);
  });

  it('limit + cursor 可翻页，跨页不重不漏（v2 打开分页不必改契约）', async () => {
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
