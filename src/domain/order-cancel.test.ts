/**
 * 取消 Order 的领域用例（spec 0002「取消 Order」）。
 *
 * 接缝：临时 libSQL + 显式注入的 `now`。只断言外部可观察行为——
 * 订单状态迁移、`products.stock` 的精确数量、五段金额/收件人/截止时刻等
 * 不可变快照、Cart 状态不回退、窗口边界与错误类型。
 * 不 mock 数据库、不用 sleep、不读系统时钟。
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  migrate,
  type Database,
  type DatabaseHandle,
} from '../db/client';
import {
  carts,
  orders,
  products,
  quotes,
  type NewProduct,
} from '../db/schema';
import {
  CartNotConvertibleError,
  CartNotFoundError,
  convertCartToOrder,
  createCartWithReservations,
} from './cart-service';
import { isWithinCancelWindow, cancelWindowRemainingMinutes } from './cancellation';
import { cancelOrder, OrderCancelWindowClosedError } from './order-cancel';

const NOW = new Date('2026-11-27T03:00:00.000Z');
const CANCEL_WINDOW_MS = 30 * 60 * 1_000;

const RECIPIENT = {
  name: '王小明',
  phone: '0912-345-678',
  address: '台北市某路 1 號',
  email: 'ming@example.com',
};

interface TestContext {
  dir: string;
  handle: DatabaseHandle;
  db: Database;
}

let ctx: TestContext;

beforeEach(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-ready-shop-cancel-'));
  const handle = createDatabase({
    url: `file:${path.join(dir, 'test.db')}`,
    timeoutMs: 5_000,
  });
  await migrate(handle.client);
  ctx = { dir, handle, db: handle.db };
});

afterEach(async () => {
  ctx.handle.client.close();
  await rm(ctx.dir, { recursive: true, force: true });
});

async function insertProduct(
  overrides: Partial<NewProduct> & { id: string },
): Promise<void> {
  const base: NewProduct = {
    id: overrides.id,
    name: '測試商品',
    brand: 'Test Brand',
    category: '測試分類',
    price: 100,
    stock: 5,
    marginRate: 0.4,
    recommendationScore: 50,
    description: '測試用',
    specsJson: {},
    saleStartsAt: null,
    limitPerCustomer: null,
  };
  await ctx.db.insert(products).values({ ...base, ...overrides });
}

/** 建车 + 成交，返回成交结果（订单与行项目快照）。 */
async function placeOrder(
  lines: readonly { productId: string; quantity: number }[],
  options: { now?: Date } = {},
) {
  const now = options.now ?? NOW;
  const created = await createCartWithReservations(
    { items: [...lines], channel: 'agent', now },
    ctx.db,
  );
  return convertCartToOrder(
    { cartId: created.cart.id, channelCheckout: 'web', recipient: RECIPIENT, now },
    ctx.db,
  );
}

async function readOrder(orderId: string) {
  const [row] = await ctx.db.select().from(orders).where(eq(orders.id, orderId));
  if (row === undefined) throw new Error(`订单不存在：${orderId}`);
  return row;
}

async function stockOf(productId: string): Promise<number | undefined> {
  const [row] = await ctx.db
    .select()
    .from(products)
    .where(eq(products.id, productId));
  return row?.stock;
}

async function cartStateOf(cartId: string): Promise<string | undefined> {
  const [row] = await ctx.db.select().from(carts).where(eq(carts.id, cartId));
  return row?.state;
}

describe('cancelOrder()：窗口内取消、回池与不可变快照', () => {
  it('状态迁移到 cancelled，并按 order_items 的数量精确回池（无限库存不回池）', async () => {
    await insertProduct({ id: 'P001', name: '有限庫存', price: 500, stock: 5 });
    await insertProduct({ id: 'P002', name: '無限庫存', price: 200, stock: -1 });

    const placed = await placeOrder([
      { productId: 'P001', quantity: 2 },
      { productId: 'P002', quantity: 3 },
    ]);
    expect(await stockOf('P001')).toBe(3); // 成交扣 2
    expect(await stockOf('P002')).toBe(-1); // 无限库存不扣

    const result = await cancelOrder(
      { cartId: placed.order.cartId, now: new Date(NOW.getTime() + 5 * 60 * 1_000) },
      ctx.db,
    );

    expect(result.cancelled).toBe(true);
    expect(result.order.id).toBe(placed.order.id);
    expect(result.order.orderNo).toBe(placed.order.orderNo);
    expect(result.order.status).toBe('cancelled');

    // 回池数量 = 成交数量；无限库存商品保持哨兵 -1。
    expect(await stockOf('P001')).toBe(5);
    expect(await stockOf('P002')).toBe(-1);

    // 行项目快照仍然是成交那一刻的事实。
    expect(result.items).toHaveLength(2);
    expect(
      result.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
        unitPriceSnapshot: item.unitPriceSnapshot,
        subtotal: item.subtotal,
      })),
    ).toEqual([
      { productId: 'P001', quantity: 2, unitPriceSnapshot: 500, subtotal: 1_000 },
      { productId: 'P002', quantity: 3, unitPriceSnapshot: 200, subtotal: 600 },
    ]);
  });

  it('不可变项一律不动：pricing 快照、收件人、cancel_deadline、created_at 只换 status', async () => {
    await insertProduct({ id: 'P001', price: 500, stock: 5 });
    const placed = await placeOrder([{ productId: 'P001', quantity: 2 }]);

    const before = await readOrder(placed.order.id);

    await cancelOrder(
      { cartId: placed.order.cartId, now: new Date(NOW.getTime() + 10 * 60 * 1_000) },
      ctx.db,
    );

    const after = await readOrder(placed.order.id);
    // 除 status 之外整行相等：金额、个资、截止时刻、quote_id 都是不可变快照。
    expect({ ...after, status: 'confirmed' }).toEqual(before);
    expect(after.status).toBe('cancelled');

    // Quote 快照同样不被取消改写。
    const [quoteRow] = await ctx.db
      .select()
      .from(quotes)
      .where(eq(quotes.id, after.quoteId));
    expect(quoteRow?.total).toBe(before.pricingTotal);
    expect(quoteRow?.subtotal).toBe(before.pricingSubtotal);
  });

  it('取消后 Cart 仍是 converted：一辆 Cart 只成交一次，不回退', async () => {
    await insertProduct({ id: 'P001', price: 500, stock: 5 });
    const placed = await placeOrder([{ productId: 'P001', quantity: 1 }]);

    await cancelOrder(
      { cartId: placed.order.cartId, now: new Date(NOW.getTime() + 60_000) },
      ctx.db,
    );

    expect(await cartStateOf(placed.order.cartId)).toBe('converted');
  });

  it('重复取消幂等：返回同一张订单、不报错、库存只回一次', async () => {
    await insertProduct({ id: 'P001', price: 500, stock: 5 });
    const placed = await placeOrder([{ productId: 'P001', quantity: 2 }]);

    const first = await cancelOrder(
      { cartId: placed.order.cartId, now: new Date(NOW.getTime() + 60_000) },
      ctx.db,
    );
    const second = await cancelOrder(
      { cartId: placed.order.cartId, now: new Date(NOW.getTime() + 120_000) },
      ctx.db,
    );

    expect(first.cancelled).toBe(true);
    expect(second.cancelled).toBe(false);
    expect(second.order.id).toBe(first.order.id);
    expect(second.order.status).toBe('cancelled');
    // 只回池一次：5 而不是 7。
    expect(await stockOf('P001')).toBe(5);
  });
});

describe('cancelOrder()：30 分钟窗口', () => {
  it('now === cancel_deadline 仍可取消（窗口含端点）', async () => {
    await insertProduct({ id: 'P001', price: 500, stock: 5 });
    const placed = await placeOrder([{ productId: 'P001', quantity: 1 }]);

    const result = await cancelOrder(
      { cartId: placed.order.cartId, now: new Date(NOW.getTime() + CANCEL_WINDOW_MS) },
      ctx.db,
    );

    expect(result.cancelled).toBe(true);
    expect(await stockOf('P001')).toBe(5);
  });

  it('窗口外（now > cancel_deadline）拒绝：订单仍 confirmed、库存不回池', async () => {
    await insertProduct({ id: 'P001', price: 500, stock: 5 });
    const placed = await placeOrder([{ productId: 'P001', quantity: 2 }]);

    await expect(
      cancelOrder(
        {
          cartId: placed.order.cartId,
          now: new Date(NOW.getTime() + CANCEL_WINDOW_MS + 1),
        },
        ctx.db,
      ),
    ).rejects.toBeInstanceOf(OrderCancelWindowClosedError);

    expect((await readOrder(placed.order.id)).status).toBe('confirmed');
    expect(await stockOf('P001')).toBe(3); // 仍是成交后的数量
  });
});

describe('cancelOrder()：不可取消的车', () => {
  it('未成交的车（open）不能取消：CartNotConvertibleError，且不落任何状态变更', async () => {
    await insertProduct({ id: 'P001', price: 500, stock: 5 });
    const created = await createCartWithReservations(
      { items: [{ productId: 'P001', quantity: 1 }], channel: 'agent', now: NOW },
      ctx.db,
    );

    await expect(
      cancelOrder({ cartId: created.cart.id, now: NOW }, ctx.db),
    ).rejects.toBeInstanceOf(CartNotConvertibleError);

    expect(await cartStateOf(created.cart.id)).toBe('open');
    expect(await stockOf('P001')).toBe(5);
  });

  it('已作废的车（void）不能取消：CartNotConvertibleError', async () => {
    await insertProduct({ id: 'P001', price: 500, stock: 5 });
    const created = await createCartWithReservations(
      { items: [{ productId: 'P001', quantity: 1 }], channel: 'agent', now: NOW },
      ctx.db,
    );
    await ctx.db
      .update(carts)
      .set({ state: 'void' })
      .where(eq(carts.id, created.cart.id));

    await expect(
      cancelOrder({ cartId: created.cart.id, now: NOW }, ctx.db),
    ).rejects.toBeInstanceOf(CartNotConvertibleError);
  });

  it('不存在的车：CartNotFoundError', async () => {
    await expect(
      cancelOrder({ cartId: 'cart_missing', now: NOW }, ctx.db),
    ).rejects.toBeInstanceOf(CartNotFoundError);
  });
});

describe('取消窗口的纯规则', () => {
  it('canCancel 条件：confirmed 且 now <= cancel_deadline', () => {
    const deadlineMs = NOW.getTime() + CANCEL_WINDOW_MS;

    expect(
      isWithinCancelWindow(
        { status: 'confirmed', cancelDeadlineMs: deadlineMs },
        NOW.getTime(),
      ),
    ).toBe(true);
    expect(
      isWithinCancelWindow(
        { status: 'confirmed', cancelDeadlineMs: deadlineMs },
        deadlineMs,
      ),
    ).toBe(true);
    expect(
      isWithinCancelWindow(
        { status: 'confirmed', cancelDeadlineMs: deadlineMs },
        deadlineMs + 1,
      ),
    ).toBe(false);
    // 已取消是绝对状态：窗口内也不再可取消。
    expect(
      isWithinCancelWindow(
        { status: 'cancelled', cancelDeadlineMs: deadlineMs },
        NOW.getTime(),
      ),
    ).toBe(false);
  });

  it('剩余分钟向下取整且不为负；已过窗口返回 0', () => {
    const deadlineMs = NOW.getTime() + CANCEL_WINDOW_MS;

    expect(cancelWindowRemainingMinutes(deadlineMs, NOW.getTime())).toBe(30);
    expect(
      cancelWindowRemainingMinutes(deadlineMs, NOW.getTime() + 2 * 60_000),
    ).toBe(28);
    expect(
      cancelWindowRemainingMinutes(deadlineMs, NOW.getTime() + 30 * 60_000),
    ).toBe(0);
    expect(
      cancelWindowRemainingMinutes(deadlineMs, NOW.getTime() + 31 * 60_000),
    ).toBe(0);
  });
});
