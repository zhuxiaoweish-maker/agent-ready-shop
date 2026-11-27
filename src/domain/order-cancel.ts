/**
 * 取消 Order（spec 0002「取消 Order」）：状态迁移 + 库存回池，单事务完成。
 *
 * 不变量（都由测试钉成外部可观察行为）：
 * - 窗口以 `orders.cancel_deadline` 为唯一依据，`now` 由调用方注入；超窗抛
 *   `OrderCancelWindowClosedError`（接口层映射 409 `CANCEL_WINDOW_CLOSED`）；
 * - 幂等：已是 `cancelled` 的订单直接返回同一张订单，不再回池、不报错——
 *   取消是绝对状态，不需要幂等键；
 * - 回池按 `order_items` 的 quantity 加回 `products.stock`；`stock = -1`
 *   （无限库存）不回池，没有可回的「池子」；
 * - `pricing` 五段、`order_items`、`cancel_deadline`、收件人都是成交时的
 *   不可变快照，取消只写 `orders.status` 一列；
 * - Cart 保持 `converted`（「一辆 Cart 只成交一次」优先于「取消后可以再买」）。
 *
 * 事务与其它写用例同构（`db.transaction`，本地 libSQL 为 BEGIN IMMEDIATE）：
 * 「判状态 + 回池 + 改状态」必须原子，否则会出现「取消了但库存没回来」。
 * 并发下第二个事务会读到 cancelled 并走幂等分支，因此库存只回一次。
 */

import { eq, inArray, sql } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import {
  carts,
  orderItems,
  orders,
  products,
  type Order,
  type OrderItem,
} from '../db/schema';
import {
  CartNotFoundError,
  CartNotConvertibleError,
  CartServiceError,
  CartValidationError,
  ProductNotFoundError,
} from './cart-service';
import { isWithinCancelWindow } from './cancellation';

/** 超过取消窗口：接口层映射 409 `CANCEL_WINDOW_CLOSED`。 */
export class OrderCancelWindowClosedError extends CartServiceError {
  readonly orderId: string;
  readonly cancelDeadline: Date;

  constructor(orderId: string, cancelDeadline: Date) {
    super(
      `订单 ${orderId} 已超过取消期限（${cancelDeadline.toISOString()}），不能再取消`,
    );
    this.orderId = orderId;
    this.cancelDeadline = cancelDeadline;
  }
}

export interface CancelOrderInput {
  /** 要取消的订单所属的 Cart（交接链接 token 先解析成它）。 */
  cartId: string;
  /** 取消请求时刻；必须显式传入，窗口边界才能被测试而不是靠等待。 */
  now: Date;
}

export interface CancelOrderResult {
  /** 状态已是 cancelled 的订单行（本次或更早的调用所改）。 */
  order: Order;
  /** 订单行快照；取消不改它们。 */
  items: OrderItem[];
  /** true = 本次调用真的把订单从 confirmed 改成 cancelled；false = 幂等命中。 */
  cancelled: boolean;
}

/** 只读查询的最小执行器接口：普通 db 与 transaction 都满足。 */
type SelectExecutor = Pick<Database, 'select'>;

function assertNow(now: Date): void {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new CartValidationError('now 必须是有效的 Date');
  }
}

async function readOrderItems(
  executor: SelectExecutor,
  orderId: string,
): Promise<OrderItem[]> {
  return executor
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(orderItems.productId);
}

/**
 * 取消一张已成交的 Order。
 *
 * @param input.cartId 订单所属的 Cart id（不是订单号：入口只有 handoff token）。
 * @param input.now    取消时刻；与 `orders.cancel_deadline` 比较，边界含端点。
 */
export async function cancelOrder(
  input: CancelOrderInput,
  db: Database = getDb(),
): Promise<CancelOrderResult> {
  assertNow(input.now);
  if (typeof input.cartId !== 'string' || input.cartId.trim() === '') {
    throw new CartValidationError('cartId 必须是非空字符串');
  }
  const cartId = input.cartId.trim();
  const now = input.now;

  return db.transaction(async (tx) => {
    const [cart] = await tx
      .select()
      .from(carts)
      .where(eq(carts.id, cartId))
      .limit(1);

    if (cart === undefined) throw new CartNotFoundError(cartId);

    // 只有成交过的车才有订单；open / void 都是「没有可取消的订单」。
    if (cart.state !== 'converted') {
      throw new CartNotConvertibleError(cart.id, cart.state);
    }

    const [order] = await tx
      .select()
      .from(orders)
      .where(eq(orders.cartId, cart.id))
      .limit(1);
    if (order === undefined) {
      // orders.cart_id UNIQUE 让这种状态在正常流程里不可能出现。
      throw new CartServiceError(
        `购物车 ${cart.id} 状态为 converted，但找不到对应订单（数据不一致）`,
      );
    }

    // 幂等：已取消直接返回同一张订单，不再回池、不报错。
    // 这一步在窗口判定之前：早已取消的订单重复点取消，不该得到 CANCEL_WINDOW_CLOSED。
    if (order.status === 'cancelled') {
      return {
        order,
        items: await readOrderItems(tx, order.id),
        cancelled: false,
      };
    }

    if (
      !isWithinCancelWindow(
        { status: order.status, cancelDeadlineMs: order.cancelDeadline.getTime() },
        now.getTime(),
      )
    ) {
      throw new OrderCancelWindowClosedError(order.id, order.cancelDeadline);
    }

    const items = await readOrderItems(tx, order.id);
    const productIds = [...new Set(items.map((item) => item.productId))];
    if (productIds.length > 0) {
      const productRows = await tx
        .select()
        .from(products)
        .where(inArray(products.id, productIds));
      const productsById = new Map(productRows.map((row) => [row.id, row]));

      // 按行项目数量回池；无限库存（stock = -1）跳过，保持哨兵语义。
      for (const item of items) {
        const product = productsById.get(item.productId);
        if (product === undefined) throw new ProductNotFoundError(item.productId);
        if (product.stock === -1) continue;
        await tx
          .update(products)
          .set({ stock: sql`${products.stock} + ${item.quantity}` })
          .where(eq(products.id, item.productId));
      }
    }

    await tx
      .update(orders)
      .set({ status: 'cancelled' })
      .where(eq(orders.id, order.id));

    // 返回改过之后的行：只换 status，其余字段仍是数据库里的快照。
    return {
      order: { ...order, status: 'cancelled' },
      items,
      cancelled: true,
    };
  });
}
