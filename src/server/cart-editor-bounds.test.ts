/**
 * 购物车改车上限（`cartEditorBounds`）的单测。
 *
 * 接缝与视图模型测试同一层：CartDto / ProductDto / AvailabilityItemDto fixture
 * → `Record<productId, maxQuantity>`。不需要数据库、DOM 或网络。
 *
 * 这里钉住的是从 `handoff.ts` 搬出来的逐条行为：无限库存、有限库存 + 本车
 * 预留、缺 availability 回退、商品已删除、上限不低于当前数量。
 */

import { describe, expect, it } from 'vitest';
import type { AvailabilityItemDto } from '../contracts/availability';
import type { CartDto } from '../contracts/cart';
import type { ProductDto } from '../contracts/product';
import type { QuoteDto } from '../contracts/quote';
import { cartEditorBounds, UNLIMITED_EDIT_MAX } from './cart-editor-bounds';

const QUOTE: QuoteDto = {
  id: 'qte_test',
  subtotal: 2_810,
  threshold_discount: 100,
  shipping: 0,
  agent_discount: 136,
  total: 2_574,
  as_of: '2026-11-27T04:11:00.000Z',
  expires_at: '2026-11-27T04:39:00.000Z',
};

function cartOf(
  items: CartDto['items'],
  reservations: CartDto['reservations'] = [],
): CartDto {
  return {
    id: 'cart_1',
    state: 'open',
    created_channel: 'web',
    created_at: '2026-11-27T03:00:00.000Z',
    updated_at: '2026-11-27T03:00:00.000Z',
    items,
    reservations,
    quote: QUOTE,
    handoff_url: 'https://shop.test/c/KR7mT2qA',
    as_of: '2026-11-27T04:11:00.000Z',
  };
}

function productOf(
  id: string,
  overrides: Partial<ProductDto> = {},
): ProductDto {
  return {
    id,
    name: '測試商品',
    brand: 'SHEPHERD',
    category: '測試',
    price: 1_280,
    stock: 10,
    description: '測試商品',
    image_url: null,
    specs: {},
    sale_starts_at: null,
    ...overrides,
  };
}

function availabilityOf(
  productId: string,
  overrides: Partial<AvailabilityItemDto> = {},
): AvailabilityItemDto {
  return {
    product_id: productId,
    name: '測試商品',
    price: 1_280,
    stock: 10,
    reserved: 0,
    available: 10,
    unlimited: false,
    reservable: true,
    sale_starts_at: null,
    ...overrides,
  };
}

describe('cartEditorBounds：每行可改到的数量上限', () => {
  it('无限库存给固定上限 10（与加购口径一致），不渲染 Infinity', () => {
    const bounds = cartEditorBounds({
      cart: cartOf([{ product_id: 'P003', unit_price: 690, quantity: 1 }]),
      products: [productOf('P003', { stock: -1 })],
      availability: [
        availabilityOf('P003', {
          price: 690,
          stock: -1,
          available: null,
          unlimited: true,
        }),
      ],
    });

    expect(bounds.P003).toBe(UNLIMITED_EDIT_MAX);
    expect(JSON.stringify(bounds)).not.toContain('Infinity');
  });

  it('缺 availability 时也认商品 DTO 的无限库存哨兵', () => {
    const bounds = cartEditorBounds({
      cart: cartOf([{ product_id: 'P003', unit_price: 690, quantity: 2 }]),
      products: [productOf('P003', { stock: -1 })],
      availability: [],
    });

    expect(bounds.P003).toBe(UNLIMITED_EDIT_MAX);
  });

  it('有限库存的上限 = available（已扣本车预留）+ 本车有效预留', () => {
    const bounds = cartEditorBounds({
      cart: cartOf(
        [{ product_id: 'P001', unit_price: 1_280, quantity: 1 }],
        [
          {
            product_id: 'P001',
            quantity: 1,
            expires_at: '2026-11-28T03:00:00.000Z',
            active: true,
          },
        ],
      ),
      products: [productOf('P001', { stock: 5 })],
      availability: [
        availabilityOf('P001', {
          stock: 5,
          reserved: 1,
          // availability 只算「别人现在能买到的」：5 − 本车 1 = 4。
          available: 4,
        }),
      ],
    });

    expect(bounds.P001).toBe(5);
  });

  it('非 active 的本车预留不计入上限', () => {
    const bounds = cartEditorBounds({
      cart: cartOf(
        [{ product_id: 'P001', unit_price: 1_280, quantity: 1 }],
        [
          {
            product_id: 'P001',
            quantity: 3,
            expires_at: '2026-11-26T03:00:00.000Z',
            active: false,
          },
        ],
      ),
      products: [productOf('P001', { stock: 5 })],
      availability: [availabilityOf('P001', { stock: 4, available: 4 })],
    });

    expect(bounds.P001).toBe(4);
  });

  it('缺 availability 时退回商品 DTO 的 stock，且不低于当前数量', () => {
    const bounds = cartEditorBounds({
      cart: cartOf([{ product_id: 'P001', unit_price: 1_280, quantity: 3 }]),
      products: [productOf('P001', { stock: 2 })],
      availability: [],
    });

    expect(bounds.P001).toBe(3);
  });

  it('可售量被本车吃满（available = 0）时上限就是当前数量', () => {
    const bounds = cartEditorBounds({
      cart: cartOf([{ product_id: 'P002', unit_price: 420, quantity: 3 }]),
      products: [productOf('P002', { stock: 3 })],
      availability: [
        availabilityOf('P002', { stock: 3, reserved: 3, available: 0 }),
      ],
    });

    expect(bounds.P002).toBe(3);
  });

  it('商品已删除只留当前数量（只保留移除动作）', () => {
    const bounds = cartEditorBounds({
      cart: cartOf([{ product_id: 'P404', unit_price: 100, quantity: 2 }]),
      products: [],
      availability: [],
    });

    expect(bounds.P404).toBe(2);
  });
});
