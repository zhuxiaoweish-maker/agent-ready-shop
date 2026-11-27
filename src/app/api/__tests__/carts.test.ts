/**
 * REST：建车 / 幂等 / 库存不足 / 读取 / 改车。
 *
 * 直接调用 route handler 背后的函数（与 `src/app/api` 下的 route.ts 是同一份
 * 实现），因此测的是真实的 HTTP 语义（状态码、请求头、JSON 结构），不需要
 * 启动 Next server。
 */

import { count, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { quote } from '../../../domain/pricing';
import {
  handleCreateCart,
  handleGetCart,
  handleUpdateCart,
} from '../../../server/rest/carts';
import {
  cartItems,
  carts,
  reservations,
} from '../../../db/schema';
import {
  createTestHarness,
  readJson,
  testRequest,
  type TestHarness,
} from '../../../server/testing';

const IDEMPOTENCY_HEADERS = { 'idempotency-key': 'test-key-1' };

let h: TestHarness;

beforeEach(async () => {
  h = await createTestHarness();
  await h.insertProduct({ id: 'P001', price: 500, stock: 5 });
  await h.insertProduct({ id: 'P002', price: 100, stock: 1 });
  await h.insertProduct({ id: 'P003', price: 300, stock: -1 });
});

afterEach(async () => {
  await h.close();
});

async function countOf(table: typeof carts | typeof cartItems | typeof reservations): Promise<number> {
  const [row] = await h.db.select({ value: count() }).from(table);
  return Number(row?.value ?? 0);
}

function createCart(
  items: unknown,
  headers: Record<string, string> = IDEMPOTENCY_HEADERS,
  bodyOverrides: Record<string, unknown> = {},
): Promise<Response> {
  return handleCreateCart(
    testRequest('/api/carts', {
      method: 'POST',
      headers,
      body: { items, ...bodyOverrides },
    }),
    h.deps,
  );
}

describe('POST /api/carts：建车 + 24h 硬预留', () => {
  it('建车成功：channel 固定 web、金额来自 quote()、有限库存产生预留', async () => {
    const response = await createCart([{ product_id: 'P001', quantity: 2 }]);
    expect(response.status).toBe(201);

    const cart = await readJson(response);
    expect(cart.id).toMatch(/^cart_/);
    expect(cart.state).toBe('open');
    expect(cart.created_channel).toBe('web');
    expect(cart.as_of).toBe(h.now().toISOString());
    expect(cart.items).toEqual([
      { product_id: 'P001', unit_price: 500, quantity: 2 },
    ]);

    const expected = quote({
      items: [{ productId: 'P001', unitPrice: 500, quantity: 2 }],
      channel: 'web',
      now: h.now(),
    });
    expect(cart.quote.total).toBe(expected.total);
    expect(cart.quote.subtotal).toBe(expected.subtotal);
    expect(cart.quote.shipping).toBe(expected.shipping);
    expect(cart.quote.id).toMatch(/^qte_/);
    expect(cart.quote.expires_at).toBe(expected.expiresAt);

    expect(cart.reservations).toHaveLength(1);
    expect(cart.reservations[0]).toMatchObject({
      product_id: 'P001',
      quantity: 2,
      active: true,
    });

    // handoff_url 指向永久链接，token 是 URL 的一部分。
    expect(cart.handoff_url).toMatch(/^https:\/\/shop\.test\/c\/[A-Za-z0-9_-]+$/);

    expect(await countOf(carts)).toBe(1);
    expect(await countOf(cartItems)).toBe(1);
    expect(await countOf(reservations)).toBe(1);
  });

  it('同一 Idempotency-Key 两次调用返回同一个 cart、只产生一份预留', async () => {
    const first = await readJson(
      await createCart([{ product_id: 'P001', quantity: 2 }]),
    );
    const second = await readJson(
      await createCart([{ product_id: 'P001', quantity: 2 }]),
    );

    expect(second.id).toBe(first.id);
    expect(second.handoff_url).toBe(first.handoff_url);
    expect(await countOf(carts)).toBe(1);
    expect(await countOf(reservations)).toBe(1);

    const rows = await h.db.select().from(reservations);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.quantity).toBe(2);
    // 幂等重放不改写原有预留的到期时刻。
    expect(rows[0]?.expiresAt.getTime()).toBe(
      new Date(first.reservations[0].expires_at as string).getTime(),
    );
  });

  it('同一把钥匙配不同内容 → IDEMPOTENCY_CONFLICT，不会建第二个车', async () => {
    await createCart([{ product_id: 'P001', quantity: 2 }]);
    const response = await createCart([{ product_id: 'P001', quantity: 3 }]);

    expect(response.status).toBe(409);
    const body = await readJson(response);
    expect(body.error.code).toBe('IDEMPOTENCY_CONFLICT');
    expect(await countOf(carts)).toBe(1);
  });

  it('缺少 Idempotency-Key → INVALID_INPUT，且不落库', async () => {
    const response = await createCart([{ product_id: 'P001', quantity: 1 }], {});
    expect(response.status).toBe(400);
    expect((await readJson(response)).error.code).toBe('INVALID_INPUT');
    expect(await countOf(carts)).toBe(0);
  });

  it('请求体自报 channel 被拒（strict schema），请求头声明渠道也不生效', async () => {
    const rejected = await createCart(
      [{ product_id: 'P001', quantity: 1 }],
      { ...IDEMPOTENCY_HEADERS, 'x-channel': 'agent' },
      { channel: 'agent' },
    );
    expect(rejected.status).toBe(400);
    expect((await readJson(rejected)).error.code).toBe('INVALID_INPUT');
    expect(await countOf(carts)).toBe(0);

    // 即使带 X-Channel: agent，服务端仍按 REST 入口判定为 web。
    const accepted = await readJson(
      await createCart(
        [{ product_id: 'P001', quantity: 1 }],
        { ...IDEMPOTENCY_HEADERS, 'x-channel': 'agent' },
      ),
    );
    expect(accepted.created_channel).toBe('web');
  });

  it('库存不足 → INSUFFICIENT_STOCK，整笔不落库', async () => {
    const response = await createCart([
      { product_id: 'P001', quantity: 1 }, // 够
      { product_id: 'P002', quantity: 2 }, // 只有 1 件
    ]);
    expect(response.status).toBe(409);

    const body = await readJson(response);
    expect(body).toMatchObject({
      error: { code: 'INSUFFICIENT_STOCK', message: expect.any(String) },
    });
    expect(Object.keys(body)).toEqual(['error']);

    expect(await countOf(carts)).toBe(0);
    expect(await countOf(cartItems)).toBe(0);
    expect(await countOf(reservations)).toBe(0);
  });

  it('无限库存商品可建车但不产生预留行', async () => {
    const cart = await readJson(
      await createCart([{ product_id: 'P003', quantity: 10 }]),
    );
    expect(cart.items[0]).toMatchObject({ product_id: 'P003', quantity: 10 });
    expect(cart.reservations).toHaveLength(0);
    expect(await countOf(reservations)).toBe(0);
  });
});

describe('GET /api/carts/[id]：重新报价', () => {
  it('返回同一份金额、新的 as_of 与报价快照', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 2 }]),
    );
    const response = await handleGetCart(
      testRequest(`/api/carts/${created.id}`),
      { params: Promise.resolve({ id: created.id }) },
      h.deps,
    );
    expect(response.status).toBe(200);

    const cart = await readJson(response);
    expect(cart.id).toBe(created.id);
    expect(cart.quote.total).toBe(created.quote.total);
    expect(cart.as_of).toBe(h.now().toISOString());
    expect(cart.items).toEqual(created.items);
  });

  it('不存在的车 → CART_NOT_FOUND', async () => {
    const response = await handleGetCart(
      testRequest('/api/carts/cart_missing'),
      { params: Promise.resolve({ id: 'cart_missing' }) },
      h.deps,
    );
    expect(response.status).toBe(404);
    expect((await readJson(response)).error.code).toBe('CART_NOT_FOUND');
  });
});

describe('PATCH /api/carts/[id]：改车同步调整预留', () => {
  it('增加数量 → 预留跟着增加，可售量减少', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );
    const response = await handleUpdateCart(
      testRequest(`/api/carts/${created.id}`, {
        method: 'PATCH',
        body: { items: [{ product_id: 'P001', quantity: 4 }] },
      }),
      { params: Promise.resolve({ id: created.id }) },
      h.deps,
    );
    expect(response.status).toBe(200);

    const cart = await readJson(response);
    expect(cart.items[0]).toMatchObject({ product_id: 'P001', quantity: 4 });
    expect(cart.quote.total).toBe(
      quote({
        items: [{ productId: 'P001', unitPrice: 500, quantity: 4 }],
        channel: 'web',
        now: h.now(),
      }).total,
    );
    // 4 × 500 = 2000，满千折百 → 1900；满 990 免运。
    expect(cart.quote.subtotal).toBe(2000);
    expect(cart.quote.total).toBe(1900);

    const [reservation] = await h.db
      .select()
      .from(reservations)
      .where(eq(reservations.cartId, created.id));
    expect(reservation?.quantity).toBe(4);
    // 改车不延长原预留的 24h。
    expect(reservation?.expiresAt.getTime()).toBe(
      new Date(created.reservations[0].expires_at).getTime(),
    );
  });

  it('移除商品 → 预留删除，库存回到可售', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 3 }]),
    );

    const response = await handleUpdateCart(
      testRequest(`/api/carts/${created.id}`, {
        method: 'PATCH',
        body: { items: [{ product_id: 'P003', quantity: 1 }] },
      }),
      { params: Promise.resolve({ id: created.id }) },
      h.deps,
    );
    expect(response.status).toBe(200);

    const cart = await readJson(response);
    expect(cart.items.map((item: { product_id: string }) => item.product_id)).toEqual([
      'P003',
    ]);
    expect(cart.reservations).toHaveLength(0);

    const rows = await h.db.select().from(reservations);
    expect(rows.filter((row) => row.cartId === created.id)).toHaveLength(0);
  });

  it('改到超库存 → INSUFFICIENT_STOCK，旧内容保持不变', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 2 }]),
    );

    const response = await handleUpdateCart(
      testRequest(`/api/carts/${created.id}`, {
        method: 'PATCH',
        body: { items: [{ product_id: 'P001', quantity: 99 }] },
      }),
      { params: Promise.resolve({ id: created.id }) },
      h.deps,
    );
    expect(response.status).toBe(409);
    expect((await readJson(response)).error.code).toBe('INSUFFICIENT_STOCK');

    const [item] = await h.db
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, created.id));
    expect(item?.quantity).toBe(2);
    const [reservation] = await h.db
      .select()
      .from(reservations)
      .where(eq(reservations.cartId, created.id));
    expect(reservation?.quantity).toBe(2);
  });

  it('空清单 = 清空车（可清空，但之后不能成交）', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );
    const response = await handleUpdateCart(
      testRequest(`/api/carts/${created.id}`, {
        method: 'PATCH',
        body: { items: [] },
      }),
      { params: Promise.resolve({ id: created.id }) },
      h.deps,
    );
    expect(response.status).toBe(200);

    const cart = await readJson(response);
    expect(cart.items).toEqual([]);
    expect(cart.quote.total).toBe(0);
    expect(await countOf(cartItems)).toBe(0);
    expect(await countOf(reservations)).toBe(0);
  });

  it('改一个不存在的商品 → PRODUCT_NOT_FOUND', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );
    const response = await handleUpdateCart(
      testRequest(`/api/carts/${created.id}`, {
        method: 'PATCH',
        body: { items: [{ product_id: 'P404', quantity: 1 }] },
      }),
      { params: Promise.resolve({ id: created.id }) },
      h.deps,
    );
    expect(response.status).toBe(404);
    expect((await readJson(response)).error.code).toBe('PRODUCT_NOT_FOUND');
  });
});
