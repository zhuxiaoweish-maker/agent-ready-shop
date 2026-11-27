/**
 * REST：交接链接预览、报价有效期、人在网页确认、幂等与「只接受网页调用」。
 *
 * 这些用例锁住 D-02 / ADR 0003 的核心承诺：
 * - 链接永久可达（token 不存在才 404）；
 * - 报价 30 分钟过期后确认 → QUOTE_EXPIRED，不产生订单；
 * - 重复确认返回同一张订单，库存不重复扣；
 * - confirm 必须带 recipient，且只接受网页来源。
 */

import { count, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { orders, products } from '../../../db/schema';
import { quote } from '../../../domain/pricing';
import {
  handleCreateCart,
} from '../../../server/rest/carts';
import {
  handleConfirmHandoff,
  handleGetHandoff,
  handleHandoffLanding,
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

let h: TestHarness;

beforeEach(async () => {
  h = await createTestHarness();
  await h.insertProduct({ id: 'P001', name: '耳機', price: 500, stock: 5 });
});

afterEach(async () => {
  await h.close();
});

async function createOpenCart(
  quantity = 2,
): Promise<{ id: string; token: string; quoteId: string }> {
  const response = await handleCreateCart(
    testRequest('/api/carts', {
      method: 'POST',
      headers: { 'idempotency-key': 'handoff-test' },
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

describe('GET /c/[token]：人类永久链接', () => {
  it('返回 JSON 说明而不是制造 404，并带 no-referrer / noindex 头', async () => {
    const created = await createOpenCart(1);
    const response = await handleHandoffLanding(
      testRequest(`/c/${created.token}`),
      { params: Promise.resolve({ token: created.token }) },
      h.deps,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    expect(response.headers.get('x-robots-tag')).toContain('noindex');

    const body = await readJson(response);
    expect(body.cart.id).toBe(created.id);
    expect(body.order).toBeNull();
    expect(body.confirm_endpoint).toBe(`/api/handoffs/${created.token}/confirm`);
    expect(body.note).toContain('JSON');
    expect(body.as_of).toBe(h.now().toISOString());
  });
});
