/**
 * 改车用例：把 Cart 的行项目替换成给定的「绝对清单」，并同步调整预留。
 *
 * 为什么在 `src/server/` 而不是 `src/domain/`：领域层这一期只提供了
 * 「建车 + 预留」与「成交」两个用例，没有改车用例；本任务的写作用域不允许
 * 修改 `src/domain/**`。这里的实现**复用领域层的纯函数与规则**：
 * `availableQty`（可售量唯一实现）、`isReservable`（可加购判定）、
 * `reservationExpiry` + `RESERVATION_TTL_POLICIES`（24h 不硬编码）、
 * 以及领域层错误类型；金额仍然只来自 `pricing.quote()`。
 *
 * 预留同步策略：
 * - 减少数量 → 预留数量跟着减；
 * - 移除商品 → 预留行删除（库存立刻回到可售）；
 * - 增加数量 / 新增商品 → 先按「实库存 − 他人未过期预留」校验，再写预留；
 * - 保留的商品沿用原来的到期时刻，**不因为改车把 24h 重新续上**（否则可以
 *   无限期占库存）；只有新增的商品才以 now + TTL 计算到期。
 *
 * 整段在一个写事务里完成：本地 libSQL 的 `BEGIN IMMEDIATE` 让「读可售量 →
 * 写预留」串行，不会两个请求同时看到同一份可售量。
 */

import { randomUUID } from 'node:crypto';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { Database } from '../db/client';
import {
  cartItems,
  carts,
  products,
  reservations,
  type CartItem,
  type Reservation,
} from '../db/schema';
import type { CartDto } from '../contracts/cart';
import {
  CartNotConvertibleError,
  CartNotFoundError,
  CartValidationError,
  InsufficientStockError,
  ProductNotFoundError,
  ProductNotReservableError,
} from '../domain/cart-service';
import {
  DEFAULT_RESERVATION_TTL_POLICY,
  RESERVATION_TTL_POLICIES,
  availableQty,
  isReservable,
  isReservationActive,
  reservationExpiry,
  type ReservationTtlPolicy,
} from '../domain/inventory';
import { buildCartDto, findCartById, type CartLine } from './carts';
import type { ServerDeps } from './deps';

function normalizeDesired(items: readonly CartLine[]): Map<string, number> {
  if (!Array.isArray(items)) {
    throw new CartValidationError('items 必须是数组');
  }
  const desired = new Map<string, number>();
  for (const [index, item] of items.entries()) {
    const productId = typeof item.productId === 'string' ? item.productId.trim() : '';
    if (productId === '') {
      throw new CartValidationError(`items[${index}].productId 必须是非空字符串`);
    }
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new CartValidationError(`items[${index}].quantity 必须是正整数`);
    }
    if (desired.has(productId)) {
      throw new CartValidationError(`items 中商品重复：${productId}`);
    }
    desired.set(productId, item.quantity);
  }
  return desired;
}

/** 沿用原预留的 TTL 策略；未知策略回落到默认（v1 只有一种）。 */
function policyOf(row: Reservation): ReservationTtlPolicy {
  return row.ttlPolicy in RESERVATION_TTL_POLICIES
    ? (row.ttlPolicy as ReservationTtlPolicy)
    : DEFAULT_RESERVATION_TTL_POLICY;
}

/**
 * 用绝对清单替换车内容。
 *
 * @throws CART_NOT_FOUND / CART_NOT_CONVERTIBLE / PRODUCT_NOT_FOUND /
 *         PRODUCT_NOT_RESERVABLE / INSUFFICIENT_STOCK（由上层映射成错误码）
 */
export async function replaceCartItems(
  deps: ServerDeps,
  cartId: string,
  items: readonly CartLine[],
): Promise<CartDto> {
  const now = deps.now();
  const desired = normalizeDesired(items);

  await deps.db.transaction(async (tx) => {
    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.id, cartId))
      .limit(1);
    if (cart === undefined) throw new CartNotFoundError(cartId);
    if (cart.state !== 'open') {
      throw new CartNotConvertibleError(cart.id, cart.state);
    }

    const currentItems = await tx
      .select()
      .from(cartItems)
      .where(eq(cartItems.cartId, cart.id));
    const currentReservations = await tx
      .select()
      .from(reservations)
      .where(eq(reservations.cartId, cart.id));

    const productIds = [
      ...new Set([...currentItems.map((item) => item.productId), ...desired.keys()]),
    ];
    const productRows =
      productIds.length === 0
        ? []
        : await tx.select().from(products).where(inArray(products.id, productIds));
    const productsById = new Map(productRows.map((row) => [row.id, row]));

    // 1) 目标商品必须存在且当前可加购（未开售 / 售罄 / 未到开卖时刻）。
    for (const productId of desired.keys()) {
      const product = productsById.get(productId);
      if (product === undefined) throw new ProductNotFoundError(productId);
      if (!isReservable(product, now)) throw new ProductNotReservableError(productId);
    }

    // 2) 可售量校验：本车自己的预留不算「别人占用」，因此从可售量里排除。
    const allReservations =
      productIds.length === 0
        ? []
        : await tx
            .select({
              cartId: reservations.cartId,
              productId: reservations.productId,
              quantity: reservations.quantity,
              expiresAt: reservations.expiresAt,
              consumedAt: reservations.consumedAt,
            })
            .from(reservations)
            .where(inArray(reservations.productId, productIds));

    for (const [productId, quantity] of desired) {
      const product = productsById.get(productId);
      if (product === undefined) throw new ProductNotFoundError(productId);
      if (product.stock === -1) continue;

      const otherActive = allReservations.filter(
        (row) =>
          row.cartId !== cart.id &&
          row.productId === productId &&
          isReservationActive(row, now),
      );
      const availableForCart = availableQty(product, otherActive, now);
      if (quantity > availableForCart) {
        throw new InsufficientStockError(productId, quantity, availableForCart);
      }
    }

    // 3) 保留商品的到期时刻：沿用原预留，不因改车而续期。
    const keepExpiry = new Map<string, Date>();
    const keepPolicy = new Map<string, ReservationTtlPolicy>();
    for (const row of currentReservations) {
      if (!isReservationActive(row, now)) continue;
      const previous = keepExpiry.get(row.productId);
      if (previous === undefined || row.expiresAt.getTime() > previous.getTime()) {
        keepExpiry.set(row.productId, row.expiresAt);
        keepPolicy.set(row.productId, policyOf(row));
      }
    }

    // 4) 行项目：删除被移除的商品，更新数量，插入新商品（单价取当前售价）。
    const currentByProduct = new Map(currentItems.map((item) => [item.productId, item]));
    for (const item of currentItems) {
      if (desired.has(item.productId)) continue;
      await tx
        .delete(cartItems)
        .where(
          and(
            eq(cartItems.cartId, cart.id),
            eq(cartItems.productId, item.productId),
          ),
        );
    }
    for (const [productId, quantity] of desired) {
      const existing: CartItem | undefined = currentByProduct.get(productId);
      if (existing !== undefined) {
        if (existing.quantity !== quantity) {
          await tx
            .update(cartItems)
            .set({ quantity })
            .where(
              and(
                eq(cartItems.cartId, cart.id),
                eq(cartItems.productId, productId),
              ),
            );
        }
        continue;
      }
      const product = productsById.get(productId);
      if (product === undefined) throw new ProductNotFoundError(productId);
      await tx.insert(cartItems).values({
        cartId: cart.id,
        productId,
        unitPrice: product.price,
        quantity,
      });
    }

    // 5) 预留：先清掉本车所有未消耗的预留，再按目标状态重建一行/商品。
    await tx
      .delete(reservations)
      .where(
        and(eq(reservations.cartId, cart.id), isNull(reservations.consumedAt)),
      );

    const nextReservations: Reservation[] = [];
    for (const [productId, quantity] of desired) {
      const product = productsById.get(productId);
      if (product === undefined) throw new ProductNotFoundError(productId);
      // 无限库存不产生预留行（与建车用例一致）。
      if (product.stock === -1) continue;

      const ttlPolicy = keepPolicy.get(productId) ?? DEFAULT_RESERVATION_TTL_POLICY;
      const expiresAt =
        keepExpiry.get(productId) ?? reservationExpiry(now, ttlPolicy);
      nextReservations.push({
        id: `res_${randomUUID()}`,
        cartId: cart.id,
        productId,
        quantity,
        expiresAt,
        ttlPolicy,
        consumedAt: null,
        createdAt: now,
      });
    }
    if (nextReservations.length > 0) {
      await tx.insert(reservations).values(nextReservations);
    }

    await tx.update(carts).set({ updatedAt: now }).where(eq(carts.id, cart.id));
  });

  const updated = await findCartById(deps.db, cartId);
  if (updated === undefined) throw new CartNotFoundError(cartId);
  return buildCartDto(deps, updated, { persistQuote: true });
}
