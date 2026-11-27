/**
 * REST：建车 / 幂等 / 库存不足 / 读取 / 改车。
 *
 * 直接调用 route handler 背后的函数（与 `src/app/api` 下的 route.ts 是同一份
 * 实现），因此测的是真实的 HTTP 语义（状态码、请求头、JSON 结构），不需要
 * 启动 Next server。
 */

import { count, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { apiErrorSchema } from '../../../contracts';
import type { CartDto } from '../../../contracts/cart';
import { quote } from '../../../domain/pricing';
import { AGENT_TOOLS } from '../../../mcp/tools';
import { getAvailability } from '../../../server/availability';
import {
  handleCreateCart,
  handleGetCart,
  handleUpdateCart,
} from '../../../server/rest/carts';
import {
  cartItems,
  carts,
  rateLimitCounters,
  reservations,
} from '../../../db/schema';
import {
  DEFAULT_CART_CREATE_RATE_LIMITS,
  DEFAULT_CART_UPDATE_RATE_LIMITS,
  cartCreateRateLimitsFromEnv,
  cartUpdateRateLimitsFromEnv,
} from '../../../server/rate-limit';
import {
  TEST_BASE_URL,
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

/**
 * 合法改车：显式带同源 `Origin`，不依赖 `testRequest` 的默认头。
 *
 * PATCH 与成交端点共用 `assertWebEntry`，所以浏览器来源头是改车的必要输入。
 */
function patchCart(
  cartId: string,
  items: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return handleUpdateCart(
    testRequest(`/api/carts/${cartId}`, {
      method: 'PATCH',
      headers: { origin: TEST_BASE_URL, ...headers },
      body: { items },
    }),
    { params: Promise.resolve({ id: cartId }) },
    h.deps,
  );
}

/** 不带任何默认来源头的直接请求，用来模拟 curl / 跨站以外的非浏览器调用。 */
function rawPatch(
  cartId: string,
  items: unknown,
  headers: Record<string, string>,
): Promise<Response> {
  return handleUpdateCart(
    new Request(`${TEST_BASE_URL}/api/carts/${cartId}`, {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ items }),
    }),
    { params: Promise.resolve({ id: cartId }) },
    h.deps,
  );
}

async function cartItemQuantities(cartId: string): Promise<number[]> {
  const rows = await h.db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cartId));
  return rows.map((row) => row.quantity).sort((a, b) => a - b);
}

async function reservationQuantities(cartId: string): Promise<number[]> {
  const rows = await h.db
    .select()
    .from(reservations)
    .where(eq(reservations.cartId, cartId));
  return rows.map((row) => row.quantity).sort((a, b) => a - b);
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
        headers: { origin: TEST_BASE_URL },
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
        headers: { origin: TEST_BASE_URL },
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
        headers: { origin: TEST_BASE_URL },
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
        headers: { origin: TEST_BASE_URL },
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
        headers: { origin: TEST_BASE_URL },
        body: { items: [{ product_id: 'P404', quantity: 1 }] },
      }),
      { params: Promise.resolve({ id: created.id }) },
      h.deps,
    );
    expect(response.status).toBe(404);
    expect((await readJson(response)).error.code).toBe('PRODUCT_NOT_FOUND');
  });
});

/**
 * 改车端点的来源护栏（spec 0002「改车：只接受网页来源」）。
 *
 * 与成交端点共用 `assertWebEntry`：跨站 / 缺失浏览器来源头一律 403 WEB_ONLY；
 * 判定发生在读取请求体与写库之前，所以被拒绝时车内容与 Reservation 都不动。
 * Agent 的改车不走这个端点，它由 MCP 的 `update_cart` 在进程内调用同一用例。
 */
describe('PATCH /api/carts/[id]：web-only 来源护栏', () => {
  it('跨站 Origin → 403 WEB_ONLY，且车内容与预留均未变化', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 2 }]),
    );

    const response = await patchCart(
      created.id,
      [{ product_id: 'P001', quantity: 5 }],
      { origin: 'https://evil.example' },
    );

    expect(response.status).toBe(403);
    const body = await readJson(response);
    expect(body.error).toMatchObject({ code: 'WEB_ONLY', message: expect.any(String) });
    expect(apiErrorSchema.safeParse(body).success).toBe(true);

    // 被拒绝的写请求没有改动任何东西：数量、预留、报价都还是建车时的状态。
    expect(await cartItemQuantities(created.id)).toEqual([2]);
    expect(await reservationQuantities(created.id)).toEqual([2]);
    expect(await countOf(cartItems)).toBe(1);
    expect(await countOf(reservations)).toBe(1);
  });

  it('没有 Origin / Referer / Sec-Fetch-Site（类似 curl）→ 403，且不落库', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );

    const response = await rawPatch(created.id, [{ product_id: 'P001', quantity: 4 }], {});
    expect(response.status).toBe(403);
    expect((await readJson(response)).error.code).toBe('WEB_ONLY');

    expect(await cartItemQuantities(created.id)).toEqual([1]);
    expect(await reservationQuantities(created.id)).toEqual([1]);
  });

  it('Sec-Fetch-Site: cross-site 明确拒绝，即使 Origin 同源', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );

    const response = await patchCart(
      created.id,
      [{ product_id: 'P001', quantity: 2 }],
      { 'sec-fetch-site': 'cross-site' },
    );
    expect(response.status).toBe(403);
    expect((await readJson(response)).error.code).toBe('WEB_ONLY');
    expect(await cartItemQuantities(created.id)).toEqual([1]);
  });

  it('只有浏览器写入的 Sec-Fetch-Site: same-origin 也放行（与成交端点同一规则）', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );

    const response = await rawPatch(
      created.id,
      [{ product_id: 'P001', quantity: 2 }],
      { 'sec-fetch-site': 'same-origin' },
    );
    expect(response.status).toBe(200);
    expect(await cartItemQuantities(created.id)).toEqual([2]);
  });

  it('同源 PATCH 正常：返回重新报价后的 Cart（新报价快照，金额仍只来自 quote()）', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );

    h.setNow(new Date(h.now().getTime() + 60_000));
    const response = await patchCart(created.id, [
      { product_id: 'P001', quantity: 2 },
    ]);
    expect(response.status).toBe(200);

    const cart = await readJson(response);
    expect(cart.items).toEqual([
      { product_id: 'P001', unit_price: 500, quantity: 2 },
    ]);
    expect(cart.as_of).toBe(h.now().toISOString());
    expect(cart.quote.id).not.toBe(created.quote.id);

    const expected = quote({
      items: [{ productId: 'P001', unitPrice: 500, quantity: 2 }],
      channel: 'web',
      now: h.now(),
    });
    expect(cart.quote.total).toBe(expected.total);
    expect(cart.quote.subtotal).toBe(expected.subtotal);
  });

  it('移除最后一件（数量归零语义）→ 预留释放，可售量回到建车前', async () => {
    const before = await getAvailability(h.deps, ['P001']);
    expect(before.items[0]?.available).toBe(5);

    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 2 }]),
    );
    const during = await getAvailability(h.deps, ['P001']);
    expect(during.items[0]?.available).toBe(3);

    // 数量下限是 1；减到 0 在 UI 上等于「从绝对清单里移除这一行」。
    const response = await patchCart(created.id, []);
    expect(response.status).toBe(200);

    const cart = await readJson(response);
    expect(cart.items).toEqual([]);
    expect(await reservationQuantities(created.id)).toEqual([]);

    const after = await getAvailability(h.deps, ['P001']);
    expect(after.items[0]?.available).toBe(5);
  });

  it('同一辆车：跨站 REST 改车被拒后，MCP update_cart 仍然成功（两条入口边界不同）', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );

    const blocked = await patchCart(
      created.id,
      [{ product_id: 'P001', quantity: 3 }],
      { origin: 'https://evil.example' },
    );
    expect(blocked.status).toBe(403);
    expect(await cartItemQuantities(created.id)).toEqual([1]);

    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'update_cart');
    if (tool === undefined) throw new Error('update_cart 工具不存在');

    // MCP 工具在进程内直接调用应用服务，不经过 REST handler，因此没有来源头。
    const updated = (await tool.run(h.deps, {
      cartId: created.id,
      items: [{ productId: 'P001', quantity: 3 }],
      idempotencyKey: 'mcp-update-cart-1',
    })) as CartDto;

    expect(updated.items).toEqual([
      { product_id: 'P001', unit_price: 500, quantity: 3 },
    ]);
    expect(await cartItemQuantities(created.id)).toEqual([3]);
    expect(await reservationQuantities(created.id)).toEqual([3]);
  });
});

/**
 * 建车限流（spec 0002）：计数落库、两个固定窗口、超限 429 且不落 Cart / 预留。
 *
 * 时钟来自测试夹具（不 sleep）；客户端 IP 由请求头构造。
 */
describe('POST /api/carts：建车限流（两个固定窗口）', () => {
  const INFINITE_ITEMS = [{ product_id: 'P003', quantity: 1 }];
  const LIMITED_ITEMS = [{ product_id: 'P001', quantity: 1 }];
  let keySeq = 0;

  function nextKey(): string {
    keySeq += 1;
    return `rate-limit-key-${keySeq}`;
  }

  /**
   * 用给定 IP 头建车；`ip = null` 表示不带任何 IP 头（落入共享桶）。
   * 默认用无限库存商品，让 30 次的窗口测试不受真实库存限制。
   */
  function createCartAs(
    ip: string | null,
    options: {
      items?: unknown;
      deps?: typeof h.deps;
      headers?: Record<string, string>;
    } = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      'idempotency-key': nextKey(),
      ...options.headers,
    };
    if (ip !== null) headers['x-forwarded-for'] = ip;
    return handleCreateCart(
      testRequest('/api/carts', {
        method: 'POST',
        headers,
        body: { items: options.items ?? INFINITE_ITEMS },
      }),
      options.deps ?? h.deps,
    );
  }

  async function countRateLimitRows(): Promise<number> {
    const [row] = await h.db.select({ value: count() }).from(rateLimitCounters);
    return Number(row?.value ?? 0);
  }

  it('阈值内成功；每分钟第 6 次 → 429 RATE_LIMITED + Retry-After，且不产生 Cart / 预留', async () => {
    const ip = '203.0.113.10';
    for (let i = 0; i < 5; i += 1) {
      const response = await createCartAs(ip, { items: LIMITED_ITEMS });
      expect(response.status).toBe(201);
    }
    expect(await countOf(carts)).toBe(5);
    expect(await countOf(reservations)).toBe(5);

    const blocked = await createCartAs(ip, { items: LIMITED_ITEMS });
    expect(blocked.status).toBe(429);
    // 测试时钟固定 03:00:00.000，分钟窗口 60 秒后结束。
    expect(blocked.headers.get('retry-after')).toBe('60');

    const body = await readJson(blocked);
    // 统一错误信封：只有 error，error 只有 code / message。
    expect(Object.keys(body)).toEqual(['error']);
    expect(Object.keys(body.error)).toEqual(['code', 'message']);
    expect(body.error).toMatchObject({
      code: 'RATE_LIMITED',
      message: expect.any(String),
    });
    expect(apiErrorSchema.safeParse(body).success).toBe(true);

    // 本 ticket 最关键的断言：被限流时没有落 Cart、没有占库存。
    expect(await countOf(carts)).toBe(5);
    expect(await countOf(cartItems)).toBe(5);
    expect(await countOf(reservations)).toBe(5);
  });

  it('分钟窗口滑过后恢复：下一分钟的第一请求成功', async () => {
    const ip = '203.0.113.11';
    for (let i = 0; i < 5; i += 1) {
      expect((await createCartAs(ip)).status).toBe(201);
    }
    expect((await createCartAs(ip)).status).toBe(429);

    h.setNow(new Date(h.now().getTime() + 60_000));
    expect((await createCartAs(ip)).status).toBe(201);
  });

  it('两个窗口各自独立：分钟窗口恢复，但小时窗口仍拦（第 31 次 429）', async () => {
    const ip = '203.0.113.12';
    const startMs = h.now().getTime();

    // 6 个分钟窗口 × 5 次：每个分钟窗口都放行，但用满了小时额度（30 次）。
    for (let minute = 0; minute < 6; minute += 1) {
      h.setNow(new Date(startMs + minute * 60_000));
      for (let i = 0; i < 5; i += 1) {
        expect((await createCartAs(ip)).status).toBe(201);
      }
    }

    // 新的分钟窗口只计第 1 次（没超分钟阈值），但小时窗口第 31 次 → 429。
    h.setNow(new Date(startMs + 6 * 60_000));
    const blocked = await createCartAs(ip);
    expect(blocked.status).toBe(429);
    // 距小时窗口结束还有 54 分钟：Retry-After 指向真正能放行的那个窗口。
    expect(blocked.headers.get('retry-after')).toBe(String(54 * 60));

    // 再滑一个分钟窗口仍被小时窗口拦住：证明两个窗口独立判定。
    h.setNow(new Date(startMs + 7 * 60_000));
    expect((await createCartAs(ip)).status).toBe(429);

    // 小时窗口也滑过后恢复。
    h.setNow(new Date(startMs + 60 * 60_000));
    expect((await createCartAs(ip)).status).toBe(201);
  });

  it('过期计数行在读写时被惰性清理，表不随窗口无限增长', async () => {
    const staleStart = new Date(h.now().getTime() - 2 * 60 * 60_000);
    await h.db.insert(rateLimitCounters).values([
      {
        clientKey: '203.0.113.99',
        windowKind: 'minute',
        windowStart: staleStart,
        count: 5,
        expiresAt: new Date(staleStart.getTime() + 60_000),
      },
      {
        clientKey: '203.0.113.99',
        windowKind: 'hour',
        windowStart: staleStart,
        count: 30,
        expiresAt: new Date(staleStart.getTime() + 60 * 60_000),
      },
    ]);
    expect(await countRateLimitRows()).toBe(2);

    expect((await createCartAs('203.0.113.13')).status).toBe(201);

    const rows = await h.db.select().from(rateLimitCounters);
    // 旧行（expires_at <= now）被删掉，只剩本次请求写入的两行。
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.expiresAt.getTime() > h.now().getTime())).toBe(true);
    // 桶键带 kind 前缀：建车与改车同一 IP 也各算各的。
    expect(rows.map((row) => row.clientKey)).toEqual([
      'cart_create:203.0.113.13',
      'cart_create:203.0.113.13',
    ]);
    expect(rows.map((row) => row.windowKind).sort()).toEqual(['hour', 'minute']);
  });

  it('没有 IP 头时退化为共享桶；不同 IP 之间互不拖累', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await createCartAs(null)).status).toBe(201);
    }
    // 第 6 个同样没有 IP 的请求（哪怕换了其它请求头）共用同一份额度。
    expect((await createCartAs(null)).status).toBe(429);

    // 另一位带 IP 的顾客不受共享桶影响。
    expect((await createCartAs('198.51.100.20')).status).toBe(201);
  });

  it('键的取法：X-Forwarded-For 首段优先，其次 X-Real-IP', async () => {
    // 同一个 XFF 首段、不同的代理链后半段，命中同一个桶。
    for (let i = 0; i < 5; i += 1) {
      expect((await createCartAs('198.51.100.30, 10.0.0.1')).status).toBe(201);
    }
    const replay = await createCartAs('198.51.100.30, 10.0.0.2', {
      headers: { 'x-real-ip': '192.0.2.99' },
    });
    expect(replay.status).toBe(429);

    // 只带 X-Real-IP 的请求走另一条键路径，是另一个桶。
    const viaRealIp = await createCartAs(null, {
      headers: { 'x-real-ip': '192.0.2.99' },
    });
    expect(viaRealIp.status).toBe(201);
  });

  it('阈值可配置：环境变量覆盖默认值，配错时回落而不是关掉限流', async () => {
    const limits = cartCreateRateLimitsFromEnv({
      CART_RATE_LIMIT_PER_MINUTE: '2',
      CART_RATE_LIMIT_PER_HOUR: '10',
    });
    expect(limits.minute.max).toBe(2);
    expect(limits.hour.max).toBe(10);

    const fallback = cartCreateRateLimitsFromEnv({
      CART_RATE_LIMIT_PER_MINUTE: '0',
      CART_RATE_LIMIT_PER_HOUR: 'abc',
    });
    expect(fallback.minute.max).toBe(DEFAULT_CART_CREATE_RATE_LIMITS.minute.max);
    expect(fallback.hour.max).toBe(DEFAULT_CART_CREATE_RATE_LIMITS.hour.max);

    // 注入覆盖后的 deps，仅 2 次放行。
    const deps = {
      ...h.deps,
      rateLimits: { ...h.deps.rateLimits, cart_create: limits },
    };
    const ip = '203.0.113.40';
    expect((await createCartAs(ip, { deps })).status).toBe(201);
    expect((await createCartAs(ip, { deps })).status).toBe(201);
    expect((await createCartAs(ip, { deps })).status).toBe(429);
  });

  it('幂等重放也消耗配额：同一把钥匙第 6 次 429，但始终只有一辆车', async () => {
    const ip = '203.0.113.50';
    const headers = { 'idempotency-key': 'replayed-key' };
    for (let i = 0; i < 5; i += 1) {
      expect((await createCartAs(ip, { headers })).status).toBe(201);
    }
    // 前 5 次都是同一辆车的幂等重放，不会产生 5 辆车。
    expect(await countOf(carts)).toBe(1);

    const blocked = await createCartAs(ip, { headers });
    expect(blocked.status).toBe(429);
    expect((await readJson(blocked)).error.code).toBe('RATE_LIMITED');
    expect(await countOf(carts)).toBe(1);
  });
});

/**
 * 改车限流（spec 0002：只作用于网页写入口——建 Cart 与改车）。
 *
 * 与建车分桶：同一 IP 的改车额度用满时，建车仍然放行；超限的 PATCH 在写库
 * 之前被拦下，车内容与 Reservation 都不变。
 */
describe('PATCH /api/carts/[id]：改车限流（与建车分桶）', () => {
  const ONE_LINE = [{ product_id: 'P001', quantity: 1 }];

  /**
   * 用固定 IP 发一次改车；`ip` 走 `X-Forwarded-For`，让用例彼此不共享桶。
   * 默认沿用测试夹具的阈值；验证配置覆盖时从第三个参数注入 deps。
   */
  function patchCartAs(
    ip: string,
    cartId: string,
    items: unknown,
    deps: typeof h.deps = h.deps,
  ): Promise<Response> {
    return handleUpdateCart(
      testRequest(`/api/carts/${cartId}`, {
        method: 'PATCH',
        headers: { origin: TEST_BASE_URL, 'x-forwarded-for': ip },
        body: { items },
      }),
      { params: Promise.resolve({ id: cartId }) },
      deps,
    );
  }

  it('每分钟第 31 次 → 429 RATE_LIMITED + Retry-After，车内容与预留不变；下一分钟恢复', async () => {
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );
    const ip = '203.0.113.60';

    // 默认改车额度：30 次/分钟。
    for (let i = 0; i < 30; i += 1) {
      expect((await patchCartAs(ip, created.id, ONE_LINE)).status).toBe(200);
    }

    const blocked = await patchCartAs(ip, created.id, [
      { product_id: 'P001', quantity: 2 },
    ]);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('60');

    const body = await readJson(blocked);
    expect(body.error).toMatchObject({
      code: 'RATE_LIMITED',
      message: expect.any(String),
    });
    expect(apiErrorSchema.safeParse(body).success).toBe(true);

    // 超限发生在写库之前：数量与预留都还是上一次成功的 1。
    expect(await cartItemQuantities(created.id)).toEqual([1]);
    expect(await reservationQuantities(created.id)).toEqual([1]);

    h.setNow(new Date(h.now().getTime() + 60_000));
    expect(
      (await patchCartAs(ip, created.id, [{ product_id: 'P001', quantity: 2 }]))
        .status,
    ).toBe(200);
    expect(await cartItemQuantities(created.id)).toEqual([2]);
    expect(await reservationQuantities(created.id)).toEqual([2]);
  });

  it('阈值可配置：CART_UPDATE_RATE_LIMIT_* 覆盖默认值，且不占用建车桶', async () => {
    const limits = cartUpdateRateLimitsFromEnv({
      CART_UPDATE_RATE_LIMIT_PER_MINUTE: '2',
      CART_UPDATE_RATE_LIMIT_PER_HOUR: '10',
    });
    expect(limits.minute.max).toBe(2);
    expect(limits.hour.max).toBe(10);

    const fallback = cartUpdateRateLimitsFromEnv({
      CART_UPDATE_RATE_LIMIT_PER_MINUTE: '0',
      CART_UPDATE_RATE_LIMIT_PER_HOUR: 'abc',
    });
    expect(fallback.minute.max).toBe(DEFAULT_CART_UPDATE_RATE_LIMITS.minute.max);
    expect(fallback.hour.max).toBe(DEFAULT_CART_UPDATE_RATE_LIMITS.hour.max);

    const deps = {
      ...h.deps,
      rateLimits: { ...h.deps.rateLimits, cart_update: limits },
    };
    const ip = '203.0.113.61';
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );

    expect((await patchCartAs(ip, created.id, ONE_LINE, deps)).status).toBe(200);
    expect((await patchCartAs(ip, created.id, ONE_LINE, deps)).status).toBe(200);
    expect((await patchCartAs(ip, created.id, ONE_LINE, deps)).status).toBe(429);

    // 同一 IP 的建车额度是另一个桶：仍然放行。
    const createResponse = await handleCreateCart(
      testRequest('/api/carts', {
        method: 'POST',
        headers: {
          origin: TEST_BASE_URL,
          'x-forwarded-for': ip,
          'idempotency-key': 'update-limit-create-separate-bucket',
        },
        body: { items: [{ product_id: 'P001', quantity: 1 }] },
      }),
      deps,
    );
    expect(createResponse.status).toBe(201);
  });

  it('MCP update_cart 不受 REST 改车限流影响（两条入口边界不同）', async () => {
    const deps = {
      ...h.deps,
      rateLimits: {
        ...h.deps.rateLimits,
        cart_update: {
          minute: { windowMs: 60_000, max: 1 },
          hour: { windowMs: 60 * 60_000, max: 10 },
        },
      },
    };
    const ip = '203.0.113.62';
    const created = await readJson(
      await createCart([{ product_id: 'P001', quantity: 1 }]),
    );

    expect((await patchCartAs(ip, created.id, ONE_LINE, deps)).status).toBe(200);
    expect((await patchCartAs(ip, created.id, ONE_LINE, deps)).status).toBe(429);

    const tool = AGENT_TOOLS.find((candidate) => candidate.name === 'update_cart');
    if (tool === undefined) throw new Error('update_cart 工具不存在');

    // MCP 在进程内直接调应用服务，不经过 REST handler，因此不消耗这个桶。
    const updated = (await tool.run(deps, {
      cartId: created.id,
      items: [{ productId: 'P001', quantity: 2 }],
      idempotencyKey: 'mcp-update-cart-after-rest-limit',
    })) as CartDto;

    expect(updated.items).toEqual([
      { product_id: 'P001', unit_price: 500, quantity: 2 },
    ]);
    expect(await cartItemQuantities(created.id)).toEqual([2]);
  });
});
