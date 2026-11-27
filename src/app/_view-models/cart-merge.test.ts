/**
 * 「加购并入同一辆车」纯规则的单测（推翻 D-14 后的新口径）。
 *
 * 接缝与其它视图模型一致：普通 Vitest，不需要 DOM / 网络 / 数据库。
 * 金额不参与这个模块，因此没有金额锚点需要断言。
 */

import { describe, expect, it } from 'vitest';
import {
  CART_LINE_MAX_QUANTITY,
  mergeAddToCartItems,
  type CartMergeLine,
} from './cart-merge';

const EXISTING: CartMergeLine[] = [
  { product_id: 'P001', quantity: 2 },
  { product_id: 'P002', quantity: 1 },
];

describe('mergeAddToCartItems()：同车累加', () => {
  it('新商品追加到末尾，其它行原样保留、顺序不变', () => {
    const outcome = mergeAddToCartItems(EXISTING, 'P003', 3);

    expect(outcome.kind).toBe('merged');
    if (outcome.kind !== 'merged') return;
    expect(outcome.items).toEqual([
      { product_id: 'P001', quantity: 2 },
      { product_id: 'P002', quantity: 1 },
      { product_id: 'P003', quantity: 3 },
    ]);
    expect(outcome.addedQuantity).toBe(3);
    expect(outcome.totalQuantity).toBe(6);
    expect(outcome.capped).toBe(false);
  });

  it('已有商品累加数量，不新增第二行', () => {
    const outcome = mergeAddToCartItems(EXISTING, 'P001', 3);

    expect(outcome.kind).toBe('merged');
    if (outcome.kind !== 'merged') return;
    expect(outcome.items).toEqual([
      { product_id: 'P001', quantity: 5 },
      { product_id: 'P002', quantity: 1 },
    ]);
    expect(outcome.addedQuantity).toBe(3);
    expect(outcome.totalQuantity).toBe(6);
    expect(outcome.capped).toBe(false);
  });

  it('空车加购：清单只有这一行', () => {
    const outcome = mergeAddToCartItems([], 'P001', 2);

    expect(outcome.kind).toBe('merged');
    if (outcome.kind !== 'merged') return;
    expect(outcome.items).toEqual([{ product_id: 'P001', quantity: 2 }]);
    expect(outcome.totalQuantity).toBe(2);
  });

  it('超出单品上限时只加到上限，并标记 capped（不静默截断）', () => {
    const existing: CartMergeLine[] = [{ product_id: 'P001', quantity: 8 }];
    const outcome = mergeAddToCartItems(existing, 'P001', 5);

    expect(outcome.kind).toBe('merged');
    if (outcome.kind !== 'merged') return;
    expect(outcome.items).toEqual([
      { product_id: 'P001', quantity: CART_LINE_MAX_QUANTITY },
    ]);
    expect(outcome.addedQuantity).toBe(2);
    expect(outcome.capped).toBe(true);
  });

  it('已经在车里的数量达到上限：返回 limit_reached，不改清单', () => {
    const existing: CartMergeLine[] = [
      { product_id: 'P001', quantity: CART_LINE_MAX_QUANTITY },
      { product_id: 'P002', quantity: 1 },
    ];
    const outcome = mergeAddToCartItems(existing, 'P001', 1);

    expect(outcome).toEqual({
      kind: 'limit_reached',
      currentQuantity: CART_LINE_MAX_QUANTITY,
    });
  });

  it('上限是参数（详情页口径变化时不用改实现）', () => {
    const outcome = mergeAddToCartItems(
      [{ product_id: 'P001', quantity: 4 }],
      'P001',
      4,
      { maxPerProduct: 5 },
    );

    expect(outcome.kind).toBe('merged');
    if (outcome.kind !== 'merged') return;
    expect(outcome.items).toEqual([{ product_id: 'P001', quantity: 5 }]);
    expect(outcome.capped).toBe(true);
  });

  it('入参不合法时抛错，不产生一份残缺清单', () => {
    expect(() => mergeAddToCartItems([], '', 1)).toThrow(TypeError);
    expect(() => mergeAddToCartItems([], 'P001', 0)).toThrow(RangeError);
    expect(() => mergeAddToCartItems([], 'P001', 1.5)).toThrow(RangeError);
    expect(() =>
      mergeAddToCartItems([], 'P001', 1, { maxPerProduct: 0 }),
    ).toThrow(RangeError);
  });
});
