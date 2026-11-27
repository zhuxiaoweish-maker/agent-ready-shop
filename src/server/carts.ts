/**
 * Cart 应用服务：建车、读取（含重新报价）、交接链接预览。
 *
 * 渠道由入口决定，本文件要求调用方显式传入 `channel`：
 * - REST 公开端点传 `'web'`；
 * - MCP 工具传 `'agent'`。
 *
 * 金额一律走 `quotes.ts`（→ `pricing.quote()`），本文件不做任何金额运算。
 */

import { eq } from 'drizzle-orm';
import type { Database } from '../db/client';
import {
  cartItems,
  carts,
  orderItems,
  orders,
  reservations,
  type Cart,
  type CartItem,
  type Order,
  type OrderItem,
  type Reservation,
} from '../db/schema';
import type { CartDto } from '../contracts/cart';
import type { QuoteDto } from '../contracts/quote';
import type { HandoffPreview } from '../contracts/handoff';
import type { Channel } from '../domain/pricing';
import {
  CartNotFoundError,
  createCartWithReservations,
} from '../domain/cart-service';
import { ApiError } from './errors';
import type { ServerDeps } from './deps';
import { toCartDto, toOrderDto } from './dto';
import {
  findQuoteById,
  persistQuoteSnapshot,
  priceCartItems,
  quoteRowToDto,
  toQuoteDto,
} from './quotes';

export interface CreateCartServiceInput {
  items: readonly { productId: string; quantity: number }[];
  /** 幂等键；REST 从 `Idempotency-Key` 头取，MCP 从工具参数取。 */
  idempotencyKey: string;
}

export interface CartLine {
  productId: string;
  quantity: number;
}

async function readCartItems(db: Database, cartId: string): Promise<CartItem[]> {
  return db
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cartId))
    .orderBy(cartItems.productId);
}

async function readCartReservations(
  db: Database,
  cartId: string,
): Promise<Reservation[]> {
  return db
    .select()
    .from(reservations)
    .where(eq(reservations.cartId, cartId))
    .orderBy(reservations.productId);
}

export async function findCartById(
  db: Database,
  cartId: string,
): Promise<Cart | undefined> {
  const [row] = await db.select().from(carts).where(eq(carts.id, cartId)).limit(1);
  return row;
}

export async function findCartByToken(
  db: Database,
  token: string,
): Promise<Cart | undefined> {
  const [row] = await db
    .select()
    .from(carts)
    .where(eq(carts.handoffToken, token))
    .limit(1);
  return row;
}

export async function findOrderByCartId(
  db: Database,
  cartId: string,
): Promise<Order | undefined> {
  const [row] = await db
    .select()
    .from(orders)
    .where(eq(orders.cartId, cartId))
    .limit(1);
  return row;
}

export async function readOrderItems(
  db: Database,
  orderId: string,
): Promise<OrderItem[]> {
  return db
    .select()
    .from(orderItems)
    .where(eq(orderItems.orderId, orderId))
    .orderBy(orderItems.productId);
}

/**
 * 构造 Cart DTO：读取行项目与预留，重新报价。
 *
 * `persistQuote` 决定是否把这份报价落库：
 * - 读取类端点（GET cart / handoff）与写端点都落库，得到 `quote.id`，
 *   确认时用它判断有效期；
 * - 已成交的车不再产生新报价，直接复用订单所依据的那份快照。
 */
export async function buildCartDto(
  deps: ServerDeps,
  cart: Cart,
  options: { persistQuote: boolean },
): Promise<CartDto> {
  const now = deps.now();
  const items = await readCartItems(deps.db, cart.id);
  const reservationRows = await readCartReservations(deps.db, cart.id);

  let quote: QuoteDto;
  if (cart.state === 'converted') {
    const order = await findOrderByCartId(deps.db, cart.id);
    const quoteRow =
      order === undefined ? undefined : await findQuoteById(deps.db, order.quoteId);
    quote =
      quoteRow === undefined
        ? toQuoteDto(priceCartItems(items, cart.channelCreated, now), null)
        : quoteRowToDto(quoteRow);
  } else {
    const priced = priceCartItems(items, cart.channelCreated, now);
    quote = options.persistQuote
      ? await persistQuoteSnapshot(deps.db, cart, priced)
      : toQuoteDto(priced, null);
  }

  return toCartDto({
    cart,
    items,
    reservations: reservationRows,
    quote,
    now,
    baseUrl: deps.baseUrl,
    asOf: now.toISOString(),
  });
}

/** 幂等重放时校验「同一把钥匙」是不是同一份请求。 */
function assertSameRequest(
  existingItems: readonly CartItem[],
  requestedItems: readonly CartLine[],
  existingChannel: Channel,
  requestedChannel: Channel,
): void {
  if (existingChannel !== requestedChannel) {
    throw new ApiError(
      'IDEMPOTENCY_CONFLICT',
      '该 Idempotency-Key 已用于另一个渠道建立的购物车，请换一个键',
    );
  }
  const existing = new Map(existingItems.map((item) => [item.productId, item.quantity]));
  const requested = new Map(requestedItems.map((item) => [item.productId, item.quantity]));
  const sameSize = existing.size === requested.size;
  const sameContent =
    sameSize &&
    [...requested].every(([productId, quantity]) => existing.get(productId) === quantity);
  if (!sameContent) {
    throw new ApiError(
      'IDEMPOTENCY_CONFLICT',
      '该 Idempotency-Key 已用于另一份购物车内容，请换一个键或复用原来的内容',
    );
  }
}

/**
 * 建车 + 立即硬预留（D-03）。整笔事务由领域层保证：任一行库存不足则整体失败，
 * 不会留下部分行项目/预留。
 */
export async function createCart(
  deps: ServerDeps,
  input: CreateCartServiceInput,
  channel: Channel,
): Promise<CartDto> {
  const now = deps.now();
  const result = await createCartWithReservations(
    {
      items: input.items.map((item) => ({
        productId: item.productId,
        quantity: item.quantity,
      })),
      channel,
      now,
      idempotencyKey: input.idempotencyKey,
    },
    deps.db,
  );

  if (result.reused) {
    assertSameRequest(result.items, input.items, result.cart.channelCreated, channel);
  }

  return buildCartDto(deps, result.cart, { persistQuote: true });
}

/**
 * 按 cart id 读取；不存在 → CART_NOT_FOUND。
 *
 * `persistQuote`：REST 端点为 true（确认时要能追到顾客看到的那份报价）；
 * MCP 的 get_cart 传 false，保持纯读，不在 agent 会话里制造写副作用。
 */
export async function getCart(
  deps: ServerDeps,
  cartId: string,
  options: { persistQuote?: boolean } = {},
): Promise<CartDto> {
  const cart = await findCartById(deps.db, cartId);
  if (cart === undefined) throw new CartNotFoundError(cartId);
  return buildCartDto(deps, cart, { persistQuote: options.persistQuote ?? true });
}

/**
 * 交接链接预览：按 token 找车，返回当前报价；已成交时附带订单收据。
 *
 * 链接永久可达（ADR 0003）：token 不存在才 404；车已作废/已成交都不隐藏。
 * 报价过期不是错误——页面拿到的是新报价，顾客需要再确认一次。
 */
export async function getHandoffPreview(
  deps: ServerDeps,
  token: string,
): Promise<HandoffPreview> {
  const cart = await findCartByToken(deps.db, token);
  if (cart === undefined) {
    // 错误信息里不回显 token：URL 即凭证，不写进日志与响应。
    throw new ApiError('CART_NOT_FOUND', '交接链接不存在或已作废');
  }

  const cartDto = await buildCartDto(deps, cart, { persistQuote: true });
  const order = await findOrderByCartId(deps.db, cart.id);
  const orderDto =
    order === undefined
      ? null
      : toOrderDto(order, await readOrderItems(deps.db, order.id));

  return {
    cart: cartDto,
    order: orderDto,
    as_of: deps.now().toISOString(),
  };
}
