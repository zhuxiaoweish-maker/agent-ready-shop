import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { count, eq } from 'drizzle-orm';
import type { SQLiteTable } from 'drizzle-orm/sqlite-core';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  migrate,
  type Database,
  type DatabaseHandle,
} from '../db/client';
import {
  cartItems,
  carts,
  orderItems,
  orders,
  products,
  quotes,
  reservations,
  type NewProduct,
} from '../db/schema';
import {
  CartNotConvertibleError,
  ProductNotReservableError,
  InsufficientStockError,
  ReservationExpiredError,
  convertCartToOrder,
  createCartWithReservations,
  getAvailableQtyFor,
  type ConvertCartInput,
  type CreateCartInput,
} from './cart-service';
import {
  DEFAULT_RESERVATION_TTL_POLICY,
  RESERVATION_TTL_POLICIES,
} from './inventory';
import { quote } from './pricing';

const NOW = new Date('2026-11-27T03:00:00.000Z');
const TTL_MS = RESERVATION_TTL_POLICIES[DEFAULT_RESERVATION_TTL_POLICY].ttlMs;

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
  dbPath: string;
}

let ctx: TestContext;

beforeEach(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-ready-shop-test-'));
  const dbPath = path.join(dir, 'test.db');
  const handle = createDatabase({ url: `file:${dbPath}`, timeoutMs: 5_000 });
  await migrate(handle.client);
  ctx = { dir, handle, db: handle.db, dbPath };
});

afterEach(async () => {
  ctx.handle.client.close();
  await rm(ctx.dir, { recursive: true, force: true });
});

async function insertProduct(overrides: Partial<NewProduct> & { id: string }): Promise<void> {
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

async function countOf(table: SQLiteTable): Promise<number> {
  const [row] = await ctx.db.select({ value: count() }).from(table);
  return Number(row?.value ?? 0);
}

/** 测试默认显式传临时库，绝不碰 ./data/dev.db。 */
function createCart(input: CreateCartInput, db: Database = ctx.db) {
  return createCartWithReservations(input, db);
}

function convertCart(input: ConvertCartInput, db: Database = ctx.db) {
  return convertCartToOrder(input, db);
}

describe('createCartWithReservations()：建车即硬预留', () => {
  it('有限库存立刻产生预留；无限库存可售但不产生预留行', async () => {
    await insertProduct({ id: 'P001', price: 100, stock: 5 });
    await insertProduct({ id: 'P002', price: 200, stock: -1 });

    const result = await createCart({
      items: [
        { productId: 'P001', quantity: 2 },
        { productId: 'P002', quantity: 10 },
      ],
      channel: 'agent',
      now: NOW,
      idempotencyKey: 'idem-1',
    });

    expect(result.reused).toBe(false);
    expect(result.cart.state).toBe('open');
    expect(result.cart.channelCreated).toBe('agent');
    expect(result.items).toHaveLength(2);

    expect(result.reservations).toHaveLength(1);
    const reservation = result.reservations[0]!;
    expect(reservation.productId).toBe('P001');
    expect(reservation.quantity).toBe(2);
    expect(reservation.ttlPolicy).toBe(DEFAULT_RESERVATION_TTL_POLICY);
    // 24h 不写死在测试里，和业务代码一样从策略表推导。
    expect(reservation.expiresAt.getTime() - NOW.getTime()).toBe(TTL_MS);

    const availability = await getAvailableQtyFor(['P001', 'P002'], NOW, ctx.db);
    expect(availability.asOf).toBe(NOW.toISOString());
    const p001 = availability.items.find((item) => item.productId === 'P001');
    const p002 = availability.items.find((item) => item.productId === 'P002');
    expect(p001?.available).toBe(3);
    expect(p001?.reserved).toBe(2);
    expect(p002?.available).toBe(Infinity);
    expect(p002?.reserved).toBe(0);
  });

  it('同一 idempotencyKey 重复调用返回同一个车，不重复预留', async () => {
    await insertProduct({ id: 'P001', price: 100, stock: 5 });

    const first = await createCart({
      items: [{ productId: 'P001', quantity: 2 }],
      channel: 'agent',
      now: NOW,
      idempotencyKey: 'same-key',
    });
    const second = await createCart({
      items: [{ productId: 'P001', quantity: 2 }],
      channel: 'agent',
      now: new Date(NOW.getTime() + 1_000),
      idempotencyKey: 'same-key',
    });

    expect(second.reused).toBe(true);
    expect(second.cart.id).toBe(first.cart.id);
    expect(second.cart.handoffToken).toBe(first.cart.handoffToken);
    expect(second.reservations).toHaveLength(1);
    expect(await countOf(carts)).toBe(1);
    expect(await countOf(reservations)).toBe(1);
  });

  it('price === 0 的商品不可加购，且不落库任何车/预留', async () => {
    await insertProduct({ id: 'P010', price: 0, stock: 40 });

    await expect(
      createCart({
        items: [{ productId: 'P010', quantity: 1 }],
        channel: 'web',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(ProductNotReservableError);

    expect(await countOf(carts)).toBe(0);
    expect(await countOf(cartItems)).toBe(0);
    expect(await countOf(reservations)).toBe(0);
  });

  it('任一行可售量不足时整笔失败：不留下部分行项目/预留', async () => {
    await insertProduct({ id: 'P001', price: 100, stock: 3 });
    await insertProduct({ id: 'P002', price: 100, stock: 1 });

    await expect(
      createCart({
        items: [
          { productId: 'P001', quantity: 2 }, // 这行本来够
          { productId: 'P002', quantity: 2 }, // 这行不够 → 整笔回滚
        ],
        channel: 'web',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(InsufficientStockError);

    expect(await countOf(carts)).toBe(0);
    expect(await countOf(cartItems)).toBe(0);
    expect(await countOf(reservations)).toBe(0);
  });

  it('可售 1 件时，第二个车（顺序调用）不能再预留 1 件', async () => {
    await insertProduct({ id: 'P001', price: 100, stock: 1 });

    const first = await createCart({
      items: [{ productId: 'P001', quantity: 1 }],
      channel: 'agent',
      now: NOW,
    });
    expect(first.reservations).toHaveLength(1);

    await expect(
      createCart({
        items: [{ productId: 'P001', quantity: 1 }],
        channel: 'web',
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(InsufficientStockError);

    expect(await countOf(carts)).toBe(1);
    expect(await countOf(reservations)).toBe(1);
    const availability = await getAvailableQtyFor(['P001'], NOW, ctx.db);
    expect(availability.items[0]?.available).toBe(0);
  });

  it('两个连接同时抢最后 1 件：只有一个事务成功', async () => {
    await insertProduct({ id: 'P001', price: 100, stock: 1 });

    const secondHandle = createDatabase({
      url: `file:${ctx.dbPath}`,
      // 故意把等待压短：这条用例关心的是「不会两个都成功」，
      // 不关心落败方等多久。SQLite 的写锁会直接拒绝第二个 BEGIN IMMEDIATE。
      timeoutMs: 250,
    });
    try {
      const results = await Promise.allSettled([
        createCart(
          {
            items: [{ productId: 'P001', quantity: 1 }],
            channel: 'agent',
            now: NOW,
          },
          ctx.db,
        ),
        createCart(
          {
            items: [{ productId: 'P001', quantity: 1 }],
            channel: 'web',
            now: NOW,
          },
          secondHandle.db,
        ),
      ]);

      const fulfilled = results.filter((result) => result.status === 'fulfilled');
      expect(fulfilled).toHaveLength(1);

      // 事务层保证的是「最多一个成功」，不是「失败方一定是业务错误」：
      // 第二个事务可能被 SQLite 的写锁以 SQLITE_BUSY 拒绝，也可能等到锁后
      // 读到可售量 0 再抛 InsufficientStockError。两条路径都不允许超卖。
      expect(await countOf(carts)).toBe(1);
      expect(await countOf(reservations)).toBe(1);
      const availability = await getAvailableQtyFor(['P001'], NOW, ctx.db);
      expect(availability.items[0]?.available).toBe(0);
    } finally {
      secondHandle.client.close();
    }
  }, 15_000);
});

describe('getAvailableQtyFor()：批量可售量与 as_of', () => {
  it('一次返回多个商品、无限库存与缺失 id，不伪造缺失商品', async () => {
    await insertProduct({ id: 'P001', price: 100, stock: 5 });
    await insertProduct({ id: 'P002', price: 200, stock: -1 });
    await insertProduct({ id: 'P010', price: 0, stock: 40 });

    await createCart({
      items: [{ productId: 'P001', quantity: 2 }],
      channel: 'agent',
      now: NOW,
    });

    const result = await getAvailableQtyFor(
      ['P001', 'P002', 'P010', 'P999'],
      NOW,
      ctx.db,
    );

    expect(result.asOf).toBe(NOW.toISOString());
    expect(result.missingProductIds).toEqual(['P999']);
    expect(result.items).toHaveLength(3);

    const p001 = result.items.find((item) => item.productId === 'P001');
    const p002 = result.items.find((item) => item.productId === 'P002');
    const p010 = result.items.find((item) => item.productId === 'P010');

    expect(p001?.available).toBe(3);
    expect(p001?.reserved).toBe(2);
    expect(p001?.reservable).toBe(true);

    expect(p002?.available).toBe(Infinity);
    expect(p002?.reserved).toBe(0);
    expect(p002?.reservable).toBe(true);

    expect(p010?.available).toBe(40);
    expect(p010?.reservable).toBe(false);
  });

  it('24h 过期后 availableQty 恢复；expiresAt <= now 的预留不计入', async () => {
    await insertProduct({ id: 'P001', price: 100, stock: 1 });

    await createCart({
      items: [{ productId: 'P001', quantity: 1 }],
      channel: 'agent',
      now: NOW,
    });

    const justBefore = await getAvailableQtyFor(
      ['P001'],
      new Date(NOW.getTime() + TTL_MS - 1),
      ctx.db,
    );
    expect(justBefore.items[0]?.available).toBe(0);

    // expiresAt === now 已算过期。
    const atExpiry = await getAvailableQtyFor(
      ['P001'],
      new Date(NOW.getTime() + TTL_MS),
      ctx.db,
    );
    expect(atExpiry.items[0]?.available).toBe(1);
    expect(atExpiry.items[0]?.reserved).toBe(0);

    const afterExpiry = await getAvailableQtyFor(
      ['P001'],
      new Date(NOW.getTime() + TTL_MS + 1),
      ctx.db,
    );
    expect(afterExpiry.items[0]?.available).toBe(1);
  });
});

describe('convertCartToOrder()：原子成交、快照与幂等', () => {
  it('金额来自 pricing.quote()，扣库存/消耗预留/建订单/改车状态一次完成', async () => {
    await insertProduct({
      id: 'P001',
      name: '快照商品',
      price: 500,
      stock: 5,
    });

    const created = await createCart({
      items: [{ productId: 'P001', quantity: 2 }],
      channel: 'agent',
      now: NOW,
    });

    // 建车后改价：Cart 行的 unit_price 是加入时的快照，成交仍按 500。
    await ctx.db
      .update(products)
      .set({ price: 700 })
      .where(eq(products.id, 'P001'));

    const converted = await convertCart({
      cartId: created.cart.id,
      channelCheckout: 'web',
      recipient: RECIPIENT,
      now: NOW,
    });

    const expected = quote({
      items: [{ productId: 'P001', unitPrice: 500, quantity: 2 }],
      channel: 'agent',
      now: NOW,
    });

    expect(converted.reused).toBe(false);
    expect(converted.order.cartId).toBe(created.cart.id);
    expect(converted.order.orderNo).toMatch(/^ORD-\d{8}-[0-9A-F]{8}$/);
    expect(converted.order.createdChannel).toBe('agent');
    expect(converted.order.checkoutChannel).toBe('web');
    expect(converted.order.status).toBe('confirmed');
    expect(converted.order.paymentMethod).toBe('simulated');
    expect(converted.order.paymentStatus).toBe('paid');
    expect(converted.order.paidAt?.getTime()).toBe(NOW.getTime());

    expect(converted.order.pricingSubtotal).toBe(expected.subtotal);
    expect(converted.order.pricingThresholdDiscount).toBe(expected.thresholdDiscount);
    expect(converted.order.pricingShipping).toBe(expected.shipping);
    expect(converted.order.pricingAgentDiscount).toBe(expected.agentDiscount);
    expect(converted.order.pricingTotal).toBe(expected.total);
    expect(expected.total).toBe(855); // floor(900 × 0.95)，锁住定价管线

    expect(converted.items).toHaveLength(1);
    const line = converted.items[0]!;
    expect(line.nameSnapshot).toBe('快照商品'); // 改名前
    expect(line.unitPriceSnapshot).toBe(500); // 改价前
    expect(line.imageSnapshot).toBeNull(); // 商品无图 → 快照为 NULL
    expect(line.quantity).toBe(2);
    expect(line.subtotal).toBe(1_000);

    const [productAfter] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, 'P001'));
    expect(productAfter?.stock).toBe(3);

    const [reservationAfter] = await ctx.db
      .select()
      .from(reservations)
      .where(eq(reservations.cartId, created.cart.id));
    expect(reservationAfter?.consumedAt?.getTime()).toBe(NOW.getTime());

    const [cartAfter] = await ctx.db
      .select()
      .from(carts)
      .where(eq(carts.id, created.cart.id));
    expect(cartAfter?.state).toBe('converted');

    const [quoteRow] = await ctx.db
      .select()
      .from(quotes)
      .where(eq(quotes.id, converted.order.quoteId));
    expect(quoteRow?.subtotal).toBe(expected.subtotal);
    expect(quoteRow?.thresholdDiscount).toBe(expected.thresholdDiscount);
    expect(quoteRow?.shipping).toBe(expected.shipping);
    expect(quoteRow?.agentDiscount).toBe(expected.agentDiscount);
    expect(quoteRow?.total).toBe(expected.total);
    expect(quoteRow?.channel).toBe('agent');
  });

  it('成交写入商品图快照：取成交时的 products.image_url，之后目录改图不改写订单', async () => {
    const imageAtConfirm = 'https://cdn-v2.dogcatstar.com/prod/demo-510x510.jpg';
    const imageAfterConfirm = 'https://cdn-v2.dogcatstar.com/prod/demo-alt-510x510.jpg';
    // 建车时是旧图，成交前换成新图：快照必须取成交那一刻的图（D-21）。
    await insertProduct({
      id: 'P001',
      price: 500,
      stock: 5,
      imageUrl: 'https://cdn-v2.dogcatstar.com/prod/demo-old-510x510.jpg',
    });

    const created = await createCart({
      items: [{ productId: 'P001', quantity: 1 }],
      channel: 'web',
      now: NOW,
    });

    await ctx.db
      .update(products)
      .set({ imageUrl: imageAtConfirm })
      .where(eq(products.id, 'P001'));

    const converted = await convertCart({
      cartId: created.cart.id,
      channelCheckout: 'web',
      recipient: RECIPIENT,
      now: NOW,
    });
    expect(converted.items[0]?.imageSnapshot).toBe(imageAtConfirm);

    // 成交后再换图：订单行读的仍是快照，不会被目录回写。
    await ctx.db
      .update(products)
      .set({ imageUrl: imageAfterConfirm })
      .where(eq(products.id, 'P001'));

    const again = await convertCart({
      cartId: created.cart.id,
      channelCheckout: 'web',
      recipient: RECIPIENT,
      now: new Date(NOW.getTime() + 60_000),
    });
    expect(again.reused).toBe(true);
    expect(again.items[0]?.imageSnapshot).toBe(imageAtConfirm);

    const [row] = await ctx.db
      .select()
      .from(orderItems)
      .where(eq(orderItems.orderId, converted.order.id));
    expect(row?.imageSnapshot).toBe(imageAtConfirm);
  });

  it('重复调用返回同一订单，库存不会被扣两次，改商品价格也不影响已建订单', async () => {
    await insertProduct({ id: 'P001', price: 500, stock: 5 });

    const created = await createCart({
      items: [{ productId: 'P001', quantity: 2 }],
      channel: 'agent',
      now: NOW,
    });

    const first = await convertCart({
      cartId: created.cart.id,
      channelCheckout: 'web',
      recipient: RECIPIENT,
      now: NOW,
    });
    const orderTotal = first.order.pricingTotal;
    const orderNo = first.order.orderNo;

    // 订单之后改商品价格/名称，订单内容必须是快照。
    await ctx.db
      .update(products)
      .set({ price: 9_999, name: '完全不一樣的商品' })
      .where(eq(products.id, 'P001'));

    const second = await convertCart({
      cartId: created.cart.id,
      channelCheckout: 'agent',
      recipient: { ...RECIPIENT, name: '另一個人' },
      now: new Date(NOW.getTime() + 60_000),
    });

    expect(second.reused).toBe(true);
    expect(second.order.id).toBe(first.order.id);
    expect(second.order.orderNo).toBe(orderNo);
    expect(second.order.pricingTotal).toBe(orderTotal);
    // 重复成交不覆盖原收件人与成交渠道。
    expect(second.order.recipientName).toBe(RECIPIENT.name);
    expect(second.order.checkoutChannel).toBe('web');

    expect(second.items).toHaveLength(1);
    expect(second.items[0]?.unitPriceSnapshot).toBe(500);
    expect(second.items[0]?.nameSnapshot).toBe('測試商品');
    expect(second.items[0]?.subtotal).toBe(1_000);

    const [productAfter] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, 'P001'));
    expect(productAfter?.stock).toBe(3); // 只扣一次
    expect(await countOf(orders)).toBe(1);
    expect(await countOf(orderItems)).toBe(1);
  });

  it('无限库存商品成交：不扣 stock、不产生预留，但订单照常建立', async () => {
    await insertProduct({ id: 'P002', price: 290, stock: -1 });

    const created = await createCart({
      items: [{ productId: 'P002', quantity: 7 }],
      channel: 'web',
      now: NOW,
    });
    expect(created.reservations).toHaveLength(0);

    const converted = await convertCart({
      cartId: created.cart.id,
      channelCheckout: 'web',
      recipient: RECIPIENT,
      now: NOW,
    });

    expect(converted.order.pricingSubtotal).toBe(2_030);
    expect(converted.order.pricingTotal).toBe(1_930); // 2030 - 100
    const [productAfter] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, 'P002'));
    expect(productAfter?.stock).toBe(-1);
  });

  it('预留已过期时拒绝成交，不会绕过预留去扣库存', async () => {
    await insertProduct({ id: 'P001', price: 100, stock: 5 });
    const created = await createCart({
      items: [{ productId: 'P001', quantity: 1 }],
      channel: 'agent',
      now: NOW,
    });

    await expect(
      convertCart({
        cartId: created.cart.id,
        channelCheckout: 'web',
        recipient: RECIPIENT,
        now: new Date(NOW.getTime() + TTL_MS + 1),
      }),
    ).rejects.toBeInstanceOf(ReservationExpiredError);

    const [productAfter] = await ctx.db
      .select()
      .from(products)
      .where(eq(products.id, 'P001'));
    expect(productAfter?.stock).toBe(5);
    expect(await countOf(orders)).toBe(0);
  });

  it('已作废的车不能成交', async () => {
    await insertProduct({ id: 'P001', price: 100, stock: 5 });
    const created = await createCart({
      items: [{ productId: 'P001', quantity: 1 }],
      channel: 'web',
      now: NOW,
    });

    await ctx.db
      .update(carts)
      .set({ state: 'void' })
      .where(eq(carts.id, created.cart.id));

    await expect(
      convertCart({
        cartId: created.cart.id,
        channelCheckout: 'web',
        recipient: RECIPIENT,
        now: NOW,
      }),
    ).rejects.toBeInstanceOf(CartNotConvertibleError);
  });
});
