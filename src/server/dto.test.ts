/**
 * Order 契约与 DTO 映射：商品图快照只增不改（D-21）。
 *
 * 锁住两件事：
 * - `orderItemSchema` 的 `image_url` 接受字符串与 null（必填，缺字段不通过）；
 * - `toOrderDto` 把 `order_items.image_snapshot` 映射成 `image_url`，
 *   历史订单 / 无图商品统一输出 null，由页面决定占位块。
 */

import { describe, expect, it } from 'vitest';
import type { Order, OrderItem } from '../db/schema';
import { orderItemSchema, orderSchema } from '../contracts/order';
import { toOrderDto } from './dto';

const NOW = new Date('2026-11-27T03:00:00.000Z');
const IMAGE_URL = 'https://cdn-v2.dogcatstar.com/prod/demo-510x510.jpg';
const IMAGE_URL_AFTER = 'https://cdn-v2.dogcatstar.com/prod/demo-alt-510x510.jpg';

function orderFixture(overrides: Partial<Order> = {}): Order {
  return {
    id: 'ord_1',
    cartId: 'cart_1',
    orderNo: 'ORD-20261127-1A2B3C4D',
    createdChannel: 'agent',
    checkoutChannel: 'web',
    status: 'confirmed',
    recipientName: '王小明',
    recipientPhone: '0912-345-678',
    recipientAddress: '台北市某路 1 號',
    recipientEmail: null,
    paymentMethod: 'simulated',
    paymentStatus: 'paid',
    paidAt: NOW,
    cancelDeadline: new Date(NOW.getTime() + 30 * 60 * 1_000),
    quoteId: 'qte_1',
    // 既有金额锚点：2,810 / −100 / 0 / −136 / 2,574（D-16）。
    pricingSubtotal: 2_810,
    pricingThresholdDiscount: 100,
    pricingShipping: 0,
    pricingAgentDiscount: 136,
    pricingTotal: 2_574,
    createdAt: NOW,
    ...overrides,
  };
}

function itemFixture(overrides: Partial<OrderItem> = {}): OrderItem {
  return {
    id: 'oi_1',
    orderId: 'ord_1',
    productId: 'P001',
    nameSnapshot: '亞麻襯衫',
    imageSnapshot: null,
    unitPriceSnapshot: 1_280,
    quantity: 1,
    subtotal: 1_280,
    ...overrides,
  };
}

describe('orderItemSchema：image_url 只增不改', () => {
  const base = {
    product_id: 'P001',
    name: '亞麻襯衫',
    unit_price: 1_280,
    quantity: 1,
  };

  it('接受快照字符串与 null', () => {
    expect(orderItemSchema.parse({ ...base, image_url: IMAGE_URL }).image_url).toBe(
      IMAGE_URL,
    );
    expect(orderItemSchema.parse({ ...base, image_url: null }).image_url).toBeNull();
  });

  it('缺 image_url 不通过：老 consumer 必须补 null，而不是让字段消失', () => {
    expect(orderItemSchema.safeParse(base).success).toBe(false);
  });
});

describe('toOrderDto：order_items.image_snapshot → image_url', () => {
  it('逐行透传快照；无图/历史订单输出 null，金额快照不变', () => {
    const items: OrderItem[] = [
      itemFixture({ id: 'oi_1', productId: 'P001', imageSnapshot: IMAGE_URL }),
      itemFixture({
        id: 'oi_2',
        productId: 'P002',
        nameSnapshot: '陶瓷馬克杯',
        imageSnapshot: null,
        unitPriceSnapshot: 420,
        quantity: 2,
        subtotal: 840,
      }),
      itemFixture({
        id: 'oi_3',
        productId: 'P003',
        nameSnapshot: '帆布托特包',
        imageSnapshot: IMAGE_URL_AFTER,
        unitPriceSnapshot: 690,
        quantity: 1,
        subtotal: 690,
      }),
    ];

    const dto = toOrderDto(orderFixture(), items);

    expect(dto.items.map((item) => item.image_url)).toEqual([
      IMAGE_URL,
      null,
      IMAGE_URL_AFTER,
    ]);
    // 只增字段：名称、单价、数量与五段金额映射保持原样。
    expect(dto.items.map((item) => item.name)).toEqual([
      '亞麻襯衫',
      '陶瓷馬克杯',
      '帆布托特包',
    ]);
    expect(dto.items.map((item) => item.unit_price)).toEqual([1_280, 420, 690]);
    expect(dto.pricing).toMatchObject({
      subtotal: 2_810,
      threshold_discount: 100,
      shipping: 0,
      agent_discount: 136,
      total: 2_574,
    });
    // DTO 必须能通过自己的对外契约。
    expect(orderSchema.safeParse(dto).success).toBe(true);
  });
});
