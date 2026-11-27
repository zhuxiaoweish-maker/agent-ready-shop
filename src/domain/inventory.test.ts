import { describe, expect, it } from 'vitest';
import {
  DEFAULT_RESERVATION_TTL_POLICY,
  RESERVATION_TTL_POLICIES,
  activeReservedQty,
  availableQty,
  isReservable,
  isReservationActive,
  reservationExpiry,
  type ReservationLike,
} from './inventory';

const NOW = new Date('2026-11-27T03:00:00.000Z');

function reservation(
  quantity: number,
  expiresInMs: number,
  consumedAt: Date | null = null,
): ReservationLike {
  return {
    quantity,
    expiresAt: new Date(NOW.getTime() + expiresInMs),
    consumedAt,
  };
}

describe('availableQty()：哨兵与预留扣减', () => {
  it('stock = -1（无限库存）永远返回 Infinity，即使有预留行', () => {
    const product = { stock: -1 };
    expect(availableQty(product, [], NOW)).toBe(Infinity);
    expect(availableQty(product, [reservation(99, 60 * 60 * 1_000)], NOW)).toBe(
      Infinity,
    );
  });

  it('有限库存 = max(0, stock - 未过期未消耗预留)', () => {
    const product = { stock: 5 };

    expect(availableQty(product, [], NOW)).toBe(5);
    expect(
      availableQty(
        product,
        [
          reservation(2, 60 * 60 * 1_000),
          reservation(1, 2 * 60 * 60 * 1_000),
          // 已过期：不计入。
          reservation(4, -1),
          // 已消耗：不计入。
          reservation(7, 60 * 60 * 1_000, NOW),
        ],
        NOW,
      ),
    ).toBe(2);
  });

  it('expiresAt === now 视为过期（边界不留缝）', () => {
    const atBoundary: ReservationLike = {
      quantity: 3,
      expiresAt: new Date(NOW.getTime()),
      consumedAt: null,
    };
    const oneMsLater: ReservationLike = {
      quantity: 3,
      expiresAt: new Date(NOW.getTime() + 1),
      consumedAt: null,
    };

    expect(isReservationActive(atBoundary, NOW)).toBe(false);
    expect(availableQty({ stock: 3 }, [atBoundary], NOW)).toBe(3);
    expect(availableQty({ stock: 3 }, [oneMsLater], NOW)).toBe(0);
  });

  it('预留超过库存时 clamp 到 0，不返回负数', () => {
    const product = { stock: 2 };
    expect(availableQty(product, [reservation(5, 60 * 60 * 1_000)], NOW)).toBe(0);
  });

  it('activeReservedQty 只累加仍占用的数量', () => {
    expect(
      activeReservedQty(
        [
          reservation(2, 60 * 60 * 1_000),
          reservation(100, -1),
          reservation(100, 60 * 60 * 1_000, NOW),
        ],
        NOW,
      ),
    ).toBe(2);
  });

  it('拒绝非法输入，避免 NaN/小数混进库存', () => {
    expect(() => availableQty({ stock: -2 }, [], NOW)).toThrow(RangeError);
    expect(() =>
      availableQty({ stock: 1 }, [reservation(0, 1_000)], NOW),
    ).toThrow(RangeError);
    expect(() => availableQty({ stock: 1 }, [], new Date('nope'))).toThrow(
      TypeError,
    );
  });
});

describe('isReservable()：上架/售罄/开卖闸门', () => {
  it('price === 0 的商品不可加购（即使还有 stock）', () => {
    expect(isReservable({ price: 0, stock: 40 }, NOW)).toBe(false);
  });

  it('stock === 0 的商品不可加购', () => {
    expect(isReservable({ price: 100, stock: 0 }, NOW)).toBe(false);
  });

  it('stock === -1 且 price > 0 的商品可加购', () => {
    expect(isReservable({ price: 100, stock: -1 }, NOW)).toBe(true);
  });

  it('sale_starts_at 之前不可加购，到达时刻之后可加购', () => {
    const saleStartsAt = new Date('2026-11-11T12:00:00.000Z');

    expect(
      isReservable(
        { price: 888, stock: 100, saleStartsAt },
        new Date('2026-11-11T11:59:59.999Z'),
      ),
    ).toBe(false);
    expect(
      isReservable(
        { price: 888, stock: 100, saleStartsAt },
        new Date('2026-11-11T12:00:00.000Z'),
      ),
    ).toBe(true);
  });
});

describe('reservationExpiry()：从策略推导，不在函数体硬编码 24h', () => {
  it('v1-24h 的失效时刻 = createdAt + 策略表里的 ttlMs', () => {
    const policy = RESERVATION_TTL_POLICIES[DEFAULT_RESERVATION_TTL_POLICY];
    const createdAt = new Date('2026-11-27T03:00:00.000Z');
    const expiry = reservationExpiry(createdAt, DEFAULT_RESERVATION_TTL_POLICY);

    expect(DEFAULT_RESERVATION_TTL_POLICY).toBe('v1-24h');
    expect(expiry.getTime() - createdAt.getTime()).toBe(policy.ttlMs);
    expect(expiry).toBeInstanceOf(Date);
  });

  it('未知策略直接报错，而不是悄悄退回某个默认值', () => {
    expect(() =>
      reservationExpiry(NOW, 'v2-30m' as unknown as keyof typeof RESERVATION_TTL_POLICIES),
    ).toThrow(RangeError);
  });

  it('非法 createdAt 报错', () => {
    expect(() =>
      reservationExpiry(new Date('nope'), DEFAULT_RESERVATION_TTL_POLICY),
    ).toThrow(TypeError);
  });
});
