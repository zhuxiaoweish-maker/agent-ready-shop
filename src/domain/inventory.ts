/**
 * 库存领域层：可售量的唯一实现（AGENTS.md 硬规则 2）。
 *
 * 数据哨兵（来自 data/products.json）：
 * - `stock === -1`：无限库存。永远可售，且**不产生预留行**——没有需要保护的
 *   有限数量，写入预留只会制造无意义的行。`availableQty` 返回 `Infinity`，
 *   调用方在 JSON 里要自行把它映射成「无限」表达（Infinity 不能 JSON 序列化）。
 * - `price === 0`：暂未开售，不可加购；即便 stock 还有货。
 * - `sale_starts_at`：开卖闸门；`now < saleStartsAt` 时不可加购（D-08）。
 * - `limit_per_customer`：v1 没有账号体系，无法认定「同一个人」，因此字段保留
 *   但不在本层强制执行（D-08 已说明这是刻意取舍）。
 *
 * 可售量定义：`max(0, stock - Σ(未过期且未消耗的预留))`。
 * 「未过期」是 `expiresAt > now`；`expiresAt === now` 视为已过期（边界不留缝）。
 */

/** 库存/价格判定只需要这几个字段，避免把整行 Product 绑进纯函数。 */
export interface StockProduct {
  stock: number;
  price: number;
  /** 可空：没有开卖闸门。 */
  saleStartsAt?: Date | null;
}

/** `reservations` 表里参与可售量计算的最小投影。 */
export interface ReservationLike {
  /** 正整数。 */
  quantity: number;
  /** 预留失效时刻。 */
  expiresAt: Date;
  /** 非空 = 已转实扣，不再计入可售量。 */
  consumedAt?: Date | null;
}

function assertDate(value: Date, label: string): void {
  if (!(value instanceof Date) || Number.isNaN(value.getTime())) {
    throw new TypeError(`${label} 必须是有效的 Date`);
  }
}

function assertQuantity(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new RangeError(`${label} 必须是正整数，收到 ${String(value)}`);
  }
}

function assertStock(value: number): void {
  if (!Number.isSafeInteger(value) || value < -1) {
    throw new RangeError(`stock 必须是 >= -1 的整数，收到 ${String(value)}`);
  }
}

/** 预留是否仍占用库存：未消耗且未到期。 */
export function isReservationActive(
  reservation: ReservationLike,
  now: Date,
): boolean {
  assertDate(now, 'now');
  assertQuantity(reservation.quantity, 'reservation.quantity');
  assertDate(reservation.expiresAt, 'reservation.expiresAt');
  if (reservation.consumedAt != null) return false;
  return reservation.expiresAt.getTime() > now.getTime();
}

/** Σ 当前仍占用的预留数量；不做 clamp，调用方自己决定怎么用。 */
export function activeReservedQty(
  reservations: readonly ReservationLike[],
  now: Date,
): number {
  let reserved = 0;
  for (const reservation of reservations) {
    if (!isReservationActive(reservation, now)) continue;
    reserved += reservation.quantity;
    if (!Number.isSafeInteger(reserved)) {
      throw new RangeError('activeReservedQty 超出安全整数范围');
    }
  }
  return reserved;
}

/**
 * 可售量。
 *
 * @param product 至少含 stock 的商品；`stock === -1` → `Infinity`。
 * @param nowReservations 该商品的预留（可以包含过期/已消耗的行，本函数会过滤）。
 * @param now 计算时刻。必须显式传入，保持纯函数、测试可复现。
 */
export function availableQty(
  product: Pick<StockProduct, 'stock'>,
  nowReservations: readonly ReservationLike[],
  now: Date,
): number {
  assertDate(now, 'now');
  assertStock(product.stock);

  if (product.stock === -1) return Infinity;

  const reserved = activeReservedQty(nowReservations, now);
  return Math.max(0, product.stock - reserved);
}

/**
 * 是否允许把该商品加入购物车（并因此创建预留）。
 *
 * 不可预留的情形：暂未开售（price === 0）、售罄（stock === 0）、
 * 尚未到开卖时刻。无限库存（stock === -1）在价格 > 0 时可预留。
 * 注意：本函数不判断 quantity 是否超过可售量；那需要当前预留，见 availableQty。
 */
export function isReservable(product: StockProduct, now: Date): boolean {
  assertDate(now, 'now');
  assertStock(product.stock);
  if (!Number.isSafeInteger(product.price) || product.price < 0) {
    throw new RangeError(`price 必须是 >= 0 的整数，收到 ${String(product.price)}`);
  }

  if (product.price === 0) return false;
  if (product.stock === 0) return false;

  if (product.saleStartsAt != null) {
    assertDate(product.saleStartsAt, 'product.saleStartsAt');
    if (now.getTime() < product.saleStartsAt.getTime()) return false;
  }

  return true;
}

/**
 * 预留 TTL 策略表。
 *
 * v1 只有 `v1-24h`；24 小时这个数字只存在于这里，函数体不做任何硬编码。
 * v2 改成「普通商品 30 分钟 / 限量商品 5–10 分钟」时，加策略并在建车用例
 * 里选择即可，预留行已经带 `ttl_policy`，不需要改表结构（ADR 0004）。
 */
export const RESERVATION_TTL_POLICIES = {
  'v1-24h': { ttlMs: 24 * 60 * 60 * 1_000 },
} as const satisfies Record<string, { readonly ttlMs: number }>;

export type ReservationTtlPolicy = keyof typeof RESERVATION_TTL_POLICIES;

export const DEFAULT_RESERVATION_TTL_POLICY: ReservationTtlPolicy = 'v1-24h';

/** 从策略表推导预留失效时刻；`createdAt + ttlMs`。 */
export function reservationExpiry(
  createdAt: Date,
  policy: ReservationTtlPolicy,
): Date {
  assertDate(createdAt, 'createdAt');
  const definition = RESERVATION_TTL_POLICIES[policy];
  if (definition === undefined) {
    throw new RangeError(`未知的预留策略：${String(policy)}`);
  }
  return new Date(createdAt.getTime() + definition.ttlMs);
}
