/**
 * 總件數口徑的單測（D-25 修訂）。
 *
 * 這一條規則是全站唯一口徑：頁頭角標、購物車頁／下單頁的「共 N 件」、
 * 加購事件 payload 都必須是 Σ quantity，而不是行數。
 */

import { describe, expect, it } from 'vitest';
import { totalCartUnits } from './cart-count';

describe('totalCartUnits()：總件數的唯一口徑', () => {
  it('空車 = 0 件', () => {
    expect(totalCartUnits([])).toBe(0);
  });

  it('Σ quantity，不是行數：同商品 3 件 + 另一商品 1 件 = 4 件', () => {
    expect(
      totalCartUnits([{ quantity: 3 }, { quantity: 1 }]),
    ).toBe(4);
  });

  it('單行多件：1 行 × 5 件 = 5 件', () => {
    expect(totalCartUnits([{ quantity: 5 }])).toBe(5);
  });
});
