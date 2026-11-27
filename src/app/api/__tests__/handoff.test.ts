/**
 * REST：交接链接预览、报价有效期、人在网页确认、取消窗口、幂等与「只接受网页调用」。
 *
 * 这些用例锁住 D-02 / ADR 0003 的核心承诺：
 * - 链接永久可达（token 不存在才 404）；
 * - 报价 30 分钟过期后确认 → QUOTE_EXPIRED，不产生订单；
 * - 重复确认返回同一张订单，库存不重复扣；
 * - 确认与取消都只接受网页来源；
 * - 取消有 30 分钟窗口（`cancel_deadline` 唯一依据）、库存按数量回池、
 *   重复取消只回一次、窗口外 409 CANCEL_WINDOW_CLOSED，取消后收据仍可打开。
 */

import { count, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orders, products } from '../../../db/schema';
import { quote } from '../../../domain/pricing';
import { handleCreateCart } from '../../../server/rest/carts';
import {
  handleCancelHandoff,
  handleConfirmHandoff,
  handleGetHandoff,
} from '../../../server/rest/handoffs';
import {
  createTestHarness,
  readJson,
  testRequest,
  tokenFromHandoffUrl,
  type TestHarness,
} from '../../../server/testing';

const RECIPIENT = {
  name: '王小明',
  phone: '0912-345-678',
  address: '台北市某路 1 號',
  email: 'ming@example.com',
};

const PRODUCT_IMAGE_URL = 'https://cdn-v2.dogcatstar.com/prod/demo-510x510.jpg';
const PRODUCT_IMAGE_URL_AFTER = 'https://cdn-v2.dogcatstar.com/prod/demo-alt-510x510.jpg';

let h: TestHarness;

beforeEach(async () => {
  h = await createTestHarness();
  await h.insertProduct({
    id: 'P001',
    name: '耳機',
    price: 500,
    stock: 5,
    imageUrl: PRODUCT_IMAGE_URL,
  });
});

afterEach(async () => {
  await h.close();
});

async function createOpenCart(
  quantity = 2,
  idempotencyKey = 'handoff-test',
): Promise<{ id: string; token: string; quoteId: string }> {
  const response = await handleCreateCart(
    testRequest('/api/carts', {
      method: 'POST',
      headers: { 'idempotency-key': idempotencyKey },
      body: { items: [{ product_id: 'P001', quantity }] },
    }),
    h.deps,
  );
  expect(response.status).toBe(201);
  const cart = await readJson(response);
  return {
    id: cart.id,
    token: tokenFromHandoffUrl(cart.handoff_url),
    quoteId: cart.quote.id,
  };
}

function confirm(
  token: string,
  body: unknown,
  headers: Record<string, string> = {},
): Promise<Response> {
  return handleConfirmHandoff(testRequest(`/api/handoffs/${token}/confirm`, {
    method: 'POST',
    body,
    headers,
  }), { params: Promise.resolve({ token }) }, h.deps);
}

function cancel(
  token: string,
  headers: Record<string, string> = {},
): Promise<Response> {
  return handleCancelHandoff(
    testRequest(`/api/handoffs/${token}/cancel`, { method: 'POST', headers }),
    { params: Promise.resolve({ token }) },
    h.deps,
  );
}

/** 建车 + 网页确认，返回成交后的订单 DTO（后续取消用例的起点）。 */
async function placeOrder(quantity = 2) {
  const created = await createOpenCart(quantity);
  const response = await confirm(created.token, { recipient: RECIPIENT });
  expect(response.status).toBe(201);
  const body = await readJson(response);
  return { ...created, order: body.order };
}

async function readPreview(token: string) {
  return readJson(
    await handleGetHandoff(
      testRequest(`/api/handoffs/${token}`),
      { params: Promise.resolve({ token }) },
      h.deps,
    ),
  );
}

async function countOrders(): Promise<number> {
  const [row] = await h.db.select({ value: count() }).from(orders);
  return Number(row?.value ?? 0);
}

async function stockOf(productId: string): Promise<number | undefined> {
  const [row] = await h.db
    .select()
    .from(products)
    .where(eq(products.id, productId));
  return row?.stock;
}

describe('GET /api/handoffs/[token]：永久可达的预览', () => {
  it('返回车与最新报价（带 quote.id 与 as_of），不存在的 token 才 404', async () => {
    const created = await createOpenCart(2);
    const response = await handleGetHandoff(
      testRequest(`/api/handoffs/${created.token}`),
      { params: Promise.resolve({ token: created.token }) },
      h.deps,
    );
    expect(response.status).toBe(200);

    const preview = await readJson(response);
    expect(preview.cart.id).toBe(created.id);
    expect(preview.order).toBeNull();
    expect(preview.cart.quote.id).toMatch(/^qte_/);
    expect(preview.cart.quote.total).toBe(
      quote({
        items: [{ productId: 'P001', unitPrice: 500, quantity: 2 }],
        channel: 'web',
        now: h.now(),
      }).total,
    );
    expect(preview.as_of).toBe(h.now().toISOString());

    const missing = await handleGetHandoff(
      testRequest('/api/handoffs/not-a-token'),
      { params: Promise.resolve({ token: 'not-a-token' }) },
      h.deps,
    );
    expect(missing.status).toBe(404);
    expect((await readJson(missing)).error.code).toBe('CART_NOT_FOUND');
  });
});

describe('POST /api/handoffs/[token]/confirm：成交与幂等', () => {
  it('报价有效时成交：checkout_channel = web，金额与 quote 一致，库存扣一次', async () => {
    const created = await createOpenCart(2);
    const preview = await readJson(
      await handleGetHandoff(
        testRequest(`/api/handoffs/${created.token}`),
        { params: Promise.resolve({ token: created.token }) },
        h.deps,
      ),
    );

    const response = await confirm(created.token, {
      recipient: RECIPIENT,
      quote_id: preview.cart.quote.id,
    });
    expect(response.status).toBe(201);

    const body = await readJson(response);
    expect(body.created).toBe(true);
    expect(body.as_of).toBe(h.now().toISOString());
    expect(body.order.created_channel).toBe('web');
    expect(body.order.checkout_channel).toBe('web');
    expect(body.order.status).toBe('confirmed');
    expect(body.order.payment).toMatchObject({ method: 'simulated', status: 'paid' });
    // 收据只给掩码后的个资。
    expect(body.order.recipient.name).toBe('王**');
    expect(body.order.recipient.phone).not.toBe(RECIPIENT.phone);
    expect(body.order.recipient.address).not.toBe(RECIPIENT.address);

    const expected = quote({
      items: [{ productId: 'P001', unitPrice: 500, quantity: 2 }],
      channel: 'web',
      now: h.now(),
    });
    expect(body.order.pricing.total).toBe(expected.total);
    expect(body.order.pricing.subtotal).toBe(expected.subtotal);
    expect(body.order.pricing.shipping).toBe(expected.shipping);

    // D-21：收据行带下单时的商品图快照（只增不改）。
    expect(body.order.items[0].image_url).toBe(PRODUCT_IMAGE_URL);

    expect(await countOrders()).toBe(1);
    expect(await stockOf('P001')).toBe(3);

    // 同一条链接现在退化为收据。
    const receipt = await readJson(
      await handleGetHandoff(
        testRequest(`/api/handoffs/${created.token}`),
        { params: Promise.resolve({ token: created.token }) },
        h.deps,
      ),
    );
    expect(receipt.cart.state).toBe('converted');
    expect(receipt.order.order_no).toBe(body.order.order_no);
    expect(receipt.order.items[0].image_url).toBe(PRODUCT_IMAGE_URL);

    // 成交后目录换图：收据仍渲染快照，历史订单不会被目录回写。
    await h.db
      .update(products)
      .set({ imageUrl: PRODUCT_IMAGE_URL_AFTER })
      .where(eq(products.id, 'P001'));

    // 重复 confirm：返回同一张订单，库存不重复扣，报价过期也不影响幂等。
    h.setNow(new Date(h.now().getTime() + 31 * 60 * 1000));
    const again = await confirm(created.token, {
      recipient: { ...RECIPIENT, name: '另一個人' },
      quote_id: preview.cart.quote.id,
    });
    expect(again.status).toBe(200);
    const againBody = await readJson(again);
    expect(againBody.created).toBe(false);
    expect(againBody.order.id).toBe(body.order.id);
    expect(againBody.order.order_no).toBe(body.order.order_no);
    expect(againBody.order.recipient.name).toBe('王**');
    expect(againBody.order.items[0].image_url).toBe(PRODUCT_IMAGE_URL);
    expect(await countOrders()).toBe(1);
    expect(await stockOf('P001')).toBe(3);
  });

  it('报价过期 → QUOTE_EXPIRED，且不产生订单、不扣库存', async () => {
    const created = await createOpenCart(1);
    const preview = await readJson(
      await handleGetHandoff(
        testRequest(`/api/handoffs/${created.token}`),
        { params: Promise.resolve({ token: created.token }) },
        h.deps,
      ),
    );
    const expiredQuoteId = preview.cart.quote.id;

    // 30 分钟有效期刚到即视为过期；此时 24h 预留仍然有效。
    h.setNow(new Date(h.now().getTime() + 30 * 60 * 1000));

    const response = await confirm(created.token, {
      recipient: RECIPIENT,
      quote_id: expiredQuoteId,
    });
    expect(response.status).toBe(409);
    const body = await readJson(response);
    expect(body.error.code).toBe('QUOTE_EXPIRED');
    expect(await countOrders()).toBe(0);
    expect(await stockOf('P001')).toBe(5);

    // 不传 quote_id 时按最新报价判断，仍然是过期的那份。
    const withoutQuoteId = await confirm(created.token, { recipient: RECIPIENT });
    expect(withoutQuoteId.status).toBe(409);
    expect((await readJson(withoutQuoteId)).error.code).toBe('QUOTE_EXPIRED');
    expect(await countOrders()).toBe(0);

    // D-02：重新打开链接拿到新报价，再确认即可成交。
    const refreshed = await readJson(
      await handleGetHandoff(
        testRequest(`/api/handoffs/${created.token}`),
        { params: Promise.resolve({ token: created.token }) },
        h.deps,
      ),
    );
    expect(refreshed.cart.quote.id).not.toBe(expiredQuoteId);
    const retry = await confirm(created.token, {
      recipient: RECIPIENT,
      quote_id: refreshed.cart.quote.id,
    });
    expect(retry.status).toBe(201);
    expect((await readJson(retry)).order.checkout_channel).toBe('web');
    expect(await stockOf('P001')).toBe(4);
  });

  it('必须带 recipient：缺失时 INVALID_INPUT，不产生订单', async () => {
    const created = await createOpenCart(1);
    const response = await confirm(created.token, {});
    expect(response.status).toBe(400);
    expect((await readJson(response)).error.code).toBe('INVALID_INPUT');
    expect(await countOrders()).toBe(0);
  });

  it('只接受网页来源：没有 Origin / Referer / Sec-Fetch-Site → WEB_ONLY', async () => {
    const created = await createOpenCart(1);
    const request = new Request(
      `https://shop.test/api/handoffs/${created.token}/confirm`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ recipient: RECIPIENT }),
      },
    );
    const response = await handleConfirmHandoff(
      request,
      { params: Promise.resolve({ token: created.token }) },
      h.deps,
    );
    expect(response.status).toBe(403);
    expect((await readJson(response)).error.code).toBe('WEB_ONLY');
    expect(await countOrders()).toBe(0);
  });

  it('跨站来源（Origin 不匹配）→ WEB_ONLY；same-origin Sec-Fetch-Site 放行', async () => {
    const created = await createOpenCart(1);
    const crossSite = await confirm(
      created.token,
      { recipient: RECIPIENT },
      { origin: 'https://evil.example' },
    );
    expect(crossSite.status).toBe(403);
    expect((await readJson(crossSite)).error.code).toBe('WEB_ONLY');
    expect(await countOrders()).toBe(0);

    const request = new Request(
      `https://shop.test/api/handoffs/${created.token}/confirm`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'sec-fetch-site': 'same-origin',
        },
        body: JSON.stringify({ recipient: RECIPIENT }),
      },
    );
    const sameOrigin = await handleConfirmHandoff(
      request,
      { params: Promise.resolve({ token: created.token }) },
      h.deps,
    );
    expect(sameOrigin.status).toBe(201);
    expect(await countOrders()).toBe(1);
  });
});

describe('POST /api/handoffs/[token]/cancel：30 分钟窗口与库存回池', () => {
  it('窗口内取消：订单变 cancelled、金额与收件人快照不变、库存按数量回池、Cart 仍 converted', async () => {
    const placed = await placeOrder(2); // 库存 5 → 成交扣 2 → 3
    expect(await stockOf('P001')).toBe(3);

    const response = await cancel(placed.token);
    expect(response.status).toBe(200);

    const body = await readJson(response);
    expect(body.as_of).toBe(h.now().toISOString());
    expect(body.order.id).toBe(placed.order.id);
    expect(body.order.order_no).toBe(placed.order.order_no);
    expect(body.order.status).toBe('cancelled');
    // 取消不改快照：金额五段、截止时刻、掩码个资与成交时逐项一致。
    expect(body.order.pricing).toEqual(placed.order.pricing);
    expect(body.order.cancel_deadline).toBe(placed.order.cancel_deadline);
    expect(body.order.recipient).toEqual(placed.order.recipient);

    expect(await stockOf('P001')).toBe(5);

    // 同一条链接仍可打开：Cart 仍是 converted、订单是已取消的收据。
    const preview = await readPreview(placed.token);
    expect(preview.cart.state).toBe('converted');
    expect(preview.order.id).toBe(placed.order.id);
    expect(preview.order.status).toBe('cancelled');
    expect(preview.order.pricing).toEqual(placed.order.pricing);
  });

  it('重复取消幂等：返回同一张订单，库存只回一次', async () => {
    const placed = await placeOrder(2);

    const first = await cancel(placed.token);
    expect(first.status).toBe(200);
    const firstBody = await readJson(first);

    // 超过窗口后再点一次：仍然幂等成功，而不是 CANCEL_WINDOW_CLOSED。
    h.setNow(new Date(h.now().getTime() + 31 * 60 * 1000));
    const second = await cancel(placed.token);
    expect(second.status).toBe(200);
    const secondBody = await readJson(second);

    expect(secondBody.order.id).toBe(firstBody.order.id);
    expect(secondBody.order.status).toBe('cancelled');
    expect(await stockOf('P001')).toBe(5); // 不是 7
    expect(await countOrders()).toBe(1);
  });

  it('窗口外 → 409 CANCEL_WINDOW_CLOSED，订单仍 confirmed、库存不回池', async () => {
    const placed = await placeOrder(2);

    h.setNow(new Date(h.now().getTime() + 30 * 60 * 1000 + 1));
    const response = await cancel(placed.token);

    expect(response.status).toBe(409);
    expect((await readJson(response)).error.code).toBe('CANCEL_WINDOW_CLOSED');
    expect(await stockOf('P001')).toBe(3);

    const preview = await readPreview(placed.token);
    expect(preview.order.status).toBe('confirmed');
  });

  it('窗口边界：now === cancel_deadline 仍可取消', async () => {
    const placed = await placeOrder(1);

    h.setNow(new Date(h.now().getTime() + 30 * 60 * 1000));
    const response = await cancel(placed.token);

    expect(response.status).toBe(200);
    expect((await readJson(response)).order.status).toBe('cancelled');
    expect(await stockOf('P001')).toBe(5);
  });

  it('token 不存在 → 404 CART_NOT_FOUND', async () => {
    const response = await cancel('not-a-token');
    expect(response.status).toBe(404);
    expect((await readJson(response)).error.code).toBe('CART_NOT_FOUND');
  });

  it('车未成交 → 409 CART_NOT_CONVERTIBLE，不产生订单、库存不动', async () => {
    const created = await createOpenCart(2);

    const response = await cancel(created.token);
    expect(response.status).toBe(409);
    expect((await readJson(response)).error.code).toBe('CART_NOT_CONVERTIBLE');
    expect(await countOrders()).toBe(0);
    expect(await stockOf('P001')).toBe(5);
  });

  it('跨站来源或没有浏览器来源头 → 403 WEB_ONLY，订单与库存都不变', async () => {
    const placed = await placeOrder(2);

    const crossSite = await cancel(placed.token, { origin: 'https://evil.example' });
    expect(crossSite.status).toBe(403);
    expect((await readJson(crossSite)).error.code).toBe('WEB_ONLY');

    // curl 不带任何来源头同样被拒绝（与 confirm 共用 assertWebEntry）。
    const bare = await handleCancelHandoff(
      new Request(`https://shop.test/api/handoffs/${placed.token}/cancel`, {
        method: 'POST',
      }),
      { params: Promise.resolve({ token: placed.token }) },
      h.deps,
    );
    expect(bare.status).toBe(403);
    expect((await readJson(bare)).error.code).toBe('WEB_ONLY');

    expect((await readPreview(placed.token)).order.status).toBe('confirmed');
    expect(await stockOf('P001')).toBe(3);
  });

  it('无限库存商品取消后仍是 -1（不回池），有限库存商品照常回池', async () => {
    await h.insertProduct({ id: 'P002', name: '無限庫存', price: 200, stock: -1 });
    const created = await handleCreateCart(
      testRequest('/api/carts', {
        method: 'POST',
        headers: { 'idempotency-key': 'cancel-unlimited' },
        body: {
          items: [
            { product_id: 'P001', quantity: 2 },
            { product_id: 'P002', quantity: 3 },
          ],
        },
      }),
      h.deps,
    );
    expect(created.status).toBe(201);
    const cart = await readJson(created);
    const token = tokenFromHandoffUrl(cart.handoff_url);
    const confirmed = await confirm(token, { recipient: RECIPIENT });
    expect(confirmed.status).toBe(201);
    expect(await stockOf('P001')).toBe(3);

    const response = await cancel(token);
    expect(response.status).toBe(200);
    expect((await readJson(response)).order.status).toBe('cancelled');
    expect(await stockOf('P001')).toBe(5);
    expect(await stockOf('P002')).toBe(-1);
  });
});
