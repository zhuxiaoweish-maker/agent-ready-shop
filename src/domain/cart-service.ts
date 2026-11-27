/**
 * 交易用例层：建车（含硬预留）与成交（扣库存 / 转实扣 / 建订单）。
 *
 * 所有写操作都在 Drizzle 的 `db.transaction()` 里。本地 libSQL 的
 * `client.transaction()` 默认 `BEGIN IMMEDIATE`（write lock），因此下面这些
 * 「先读可售量、再写预留/扣库存」的用例在 SQLite 文件上天然串行；第二个
 * 事务会等第一个提交后再读，看到的是最新可售量。远端 Turso 的并发语义
 * 不同，所以：
 * - `orders.cart_id` UNIQUE 与 `carts.idempotency_key` UNIQUE 是最后一道保险；
 * - 成交时还会再校验一次可售量与预留状态，绝不只信建车时的快照。
 *
 * 幂等：
 * - createCartWithReservations：同一 idempotencyKey 返回同一个 Cart，不重复预留。
 * - convertCartToOrder：同一个 Cart 重复调用返回同一个 Order，不重复扣库存。
 *   Cart 状态是 converted 时直接读已有订单，这也是 `orders.cart_id` UNIQUE 的用途。
 */

import { randomBytes, randomUUID } from 'node:crypto';
import { LibsqlError } from '@libsql/client';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import { getDb, type Database } from '../db/client';
import {
  cartItems,
  carts,
  orderItems,
  orders,
  products,
  quotes,
  reservations,
  type Cart,
  type CartItem,
  type Order,
  type OrderItem,
  type QuoteRow,
  type Reservation,
} from '../db/schema';
import {
  DEFAULT_RESERVATION_TTL_POLICY,
  availableQty,
  activeReservedQty,
  isReservable,
  isReservationActive,
  reservationExpiry,
} from './inventory';
import { quote, type Channel, type QuoteItem } from './pricing';

/** D-09：成交后 30 分钟内可无损取消；本层只写截止时刻，取消用例在 `order-cancel.ts`。 */
const ORDER_CANCEL_WINDOW_MS = 30 * 60 * 1_000;

const MAX_NAME_LENGTH = 100;
const MAX_PHONE_LENGTH = 40;
const MAX_ADDRESS_LENGTH = 300;
const MAX_EMAIL_LENGTH = 254;
const MAX_IDEMPOTENCY_KEY_LENGTH = 200;

/** 领域层错误基类，方便调用方区分「业务拒绝」与数据库/程序错误。 */
export class CartServiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

export class CartValidationError extends CartServiceError {}

export class ProductNotFoundError extends CartServiceError {
  readonly productId: string;

  constructor(productId: string) {
    super(`商品不存在：${productId}`);
    this.productId = productId;
  }
}

export class ProductNotReservableError extends CartServiceError {
  readonly productId: string;

  constructor(productId: string) {
    super(`商品当前不可加购（未开售、售罄或未到开卖时刻）：${productId}`);
    this.productId = productId;
  }
}

export class InsufficientStockError extends CartServiceError {
  readonly productId: string;
  readonly requested: number;
  readonly available: number;

  constructor(productId: string, requested: number, available: number) {
    super(
      `商品 ${productId} 可售量不足：需要 ${requested}，当前可售 ${available}`,
    );
    this.productId = productId;
    this.requested = requested;
    this.available = available;
  }
}

export class CartNotFoundError extends CartServiceError {
  readonly cartId: string;

  constructor(cartId: string) {
    super(`购物车不存在：${cartId}`);
    this.cartId = cartId;
  }
}

export class CartNotConvertibleError extends CartServiceError {
  readonly cartId: string;
  readonly state: string;

  constructor(cartId: string, state: string) {
    super(`购物车状态为 ${state}，不能成交：${cartId}`);
    this.cartId = cartId;
    this.state = state;
  }
}

export class ReservationExpiredError extends CartServiceError {
  readonly cartId: string;
  readonly productId: string;

  constructor(cartId: string, productId: string) {
    super(`购物车 ${cartId} 的商品 ${productId} 预留已过期或不存在，需要重新建车/报价`);
    this.cartId = cartId;
    this.productId = productId;
  }
}

export interface CartLineInput {
  productId: string;
  /** 正整数。 */
  quantity: number;
}

export interface CreateCartInput {
  items: readonly CartLineInput[];
  /** 建车渠道；由服务端凭证判定，不接受请求体自报。 */
  channel: Channel;
  now: Date;
  /** 可选幂等键；相同键重复调用返回同一个 Cart。 */
  idempotencyKey?: string | null;
}

export interface CreateCartResult {
  cart: Cart;
  items: CartItem[];
  reservations: Reservation[];
  /** true = 命中幂等键，返回的是已存在的车。 */
  reused: boolean;
}

export interface AvailabilityItem {
  productId: string;
  name: string;
  price: number;
  stock: number;
  /** 当前未过期、未消耗的预留总和；无限库存固定为 0。 */
  reserved: number;
  /** 可售量；`stock === -1` 时是 Infinity（调用方负责转成 JSON 可表达的形式）。 */
  available: number;
  reservable: boolean;
  saleStartsAt: Date | null;
}

export interface AvailabilityResult {
  /** D-03：agent 查询库存必须带 as_of。 */
  asOf: string;
  items: AvailabilityItem[];
  missingProductIds: string[];
}

export interface Recipient {
  name: string;
  phone: string;
  address: string;
  email?: string | null;
}

export interface ConvertCartInput {
  cartId: string;
  /** 顾客实际点确认的入口渠道（web / agent）。 */
  channelCheckout: Channel;
  recipient: Recipient;
  now: Date;
}

export interface ConvertCartResult {
  order: Order;
  items: OrderItem[];
  /** true = 这个车已经成交过，返回的是已有订单。 */
  reused: boolean;
}

/** 只读查询的最小执行器接口：普通 db 与 transaction 都满足。 */
type SelectExecutor = Pick<Database, 'select'>;

function assertNow(now: Date): void {
  if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
    throw new CartValidationError('now 必须是有效的 Date');
  }
}

function assertChannel(channel: Channel): void {
  if (channel !== 'web' && channel !== 'agent') {
    throw new CartValidationError(`channel 必须是 'web' 或 'agent'，收到 ${String(channel)}`);
  }
}

function normalizeItems(items: readonly CartLineInput[]): CartLineInput[] {
  if (!Array.isArray(items) || items.length === 0) {
    throw new CartValidationError('items 必须是非空数组');
  }

  const seen = new Set<string>();
  return items.map((item, index) => {
    if (item === null || typeof item !== 'object') {
      throw new CartValidationError(`items[${index}] 必须是对象`);
    }
    const productId = typeof item.productId === 'string' ? item.productId.trim() : '';
    if (productId === '') {
      throw new CartValidationError(`items[${index}].productId 必须是非空字符串`);
    }
    if (!Number.isSafeInteger(item.quantity) || item.quantity <= 0) {
      throw new CartValidationError(`items[${index}].quantity 必须是正整数`);
    }
    if (seen.has(productId)) {
      throw new CartValidationError(`items 中商品重复：${productId}`);
    }
    seen.add(productId);
    return { productId, quantity: item.quantity };
  });
}

function normalizeIdempotencyKey(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') {
    throw new CartValidationError('idempotencyKey 必须是字符串');
  }
  const trimmed = value.trim();
  if (trimmed === '') return null;
  if (trimmed.length > MAX_IDEMPOTENCY_KEY_LENGTH) {
    throw new CartValidationError(
      `idempotencyKey 长度不能超过 ${MAX_IDEMPOTENCY_KEY_LENGTH}`,
    );
  }
  return trimmed;
}

function requireText(
  value: unknown,
  label: string,
  maxLength: number,
  required: true,
): string;
function requireText(
  value: unknown,
  label: string,
  maxLength: number,
  required: false,
): string | null;
function requireText(
  value: unknown,
  label: string,
  maxLength: number,
  required: boolean,
): string | null {
  if (value === undefined || value === null) {
    if (required) throw new CartValidationError(`${label} 必填`);
    return null;
  }
  if (typeof value !== 'string') {
    throw new CartValidationError(`${label} 必须是字符串`);
  }
  const trimmed = value.trim();
  if (trimmed === '') {
    if (required) throw new CartValidationError(`${label} 必填`);
    return null;
  }
  if (trimmed.length > maxLength) {
    throw new CartValidationError(`${label} 长度不能超过 ${maxLength}`);
  }
  return trimmed;
}

function normalizeRecipient(recipient: Recipient): {
  name: string;
  phone: string;
  address: string;
  email: string | null;
} {
  if (recipient === null || typeof recipient !== 'object') {
    throw new CartValidationError('recipient 必须是对象');
  }
  return {
    name: requireText(recipient.name, 'recipient.name', MAX_NAME_LENGTH, true),
    phone: requireText(recipient.phone, 'recipient.phone', MAX_PHONE_LENGTH, true),
    address: requireText(
      recipient.address,
      'recipient.address',
      MAX_ADDRESS_LENGTH,
      true,
    ),
    // D-10：Email 选填，仅用于找回/收据副本；不做格式校验。
    email: requireText(recipient.email, 'recipient.email', MAX_EMAIL_LENGTH, false),
  };
}

function makeHandoffToken(): string {
  // 高熵、URL-safe；ADR 0003 要求 URL 即凭证时不可猜。
  return randomBytes(24).toString('base64url');
}

function makeOrderNo(now: Date): string {
  const datePart = now.toISOString().slice(0, 10).replaceAll('-', '');
  const randomPart = randomBytes(4).toString('hex').toUpperCase();
  return `ORD-${datePart}-${randomPart}`;
}

function isUniqueConstraintError(error: unknown): boolean {
  if (error instanceof LibsqlError) {
    return error.code.includes('CONSTRAINT') && error.code.includes('UNIQUE');
  }
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === 'string' && code.includes('SQLITE_CONSTRAINT_UNIQUE');
}

async function readCartResult(
  executor: SelectExecutor,
  cart: Cart,
  reused: boolean,
): Promise<CreateCartResult> {
  const items = await executor
    .select()
    .from(cartItems)
    .where(eq(cartItems.cartId, cart.id))
    .orderBy(cartItems.productId);
  const reservationRows = await executor
    .select()
    .from(reservations)
    .where(eq(reservations.cartId, cart.id))
    .orderBy(reservations.productId);
  return { cart, items, reservations: reservationRows, reused };
}

/**
 * 建车 + 立即创建预留。
 *
 * 整笔事务语义：任何一个商品可售量不足，整个车都不落库（不会部分成功）。
 * 无限库存商品不创建预留行。created 与 expiresAt 来自 `reservationExpiry()`
 * 的策略表，函数体没有 24h 常量。
 */
export async function createCartWithReservations(
  input: CreateCartInput,
  db: Database = getDb(),
): Promise<CreateCartResult> {
  assertNow(input.now);
  assertChannel(input.channel);
  const items = normalizeItems(input.items);
  const idempotencyKey = normalizeIdempotencyKey(input.idempotencyKey);
  const now = input.now;

  const run = async (): Promise<CreateCartResult> =>
    db.transaction(async (tx) => {
      if (idempotencyKey !== null) {
        const [existing] = await tx
          .select()
          .from(carts)
          .where(eq(carts.idempotencyKey, idempotencyKey))
          .limit(1);
        if (existing !== undefined) {
          return readCartResult(tx, existing, true);
        }
      }

      const productIds = items.map((item) => item.productId);
      const productRows = await tx
        .select()
        .from(products)
        .where(inArray(products.id, productIds));
      const productsById = new Map(productRows.map((row) => [row.id, row]));

      for (const item of items) {
        const product = productsById.get(item.productId);
        if (product === undefined) throw new ProductNotFoundError(item.productId);
        if (!isReservable(product, now)) {
          throw new ProductNotReservableError(item.productId);
        }
      }

      // 先按商品分组所有预留，再交给纯函数判断「未过期且未消耗」。
      // 过期过滤只有 inventory.ts 一份实现，SQL 不重复一份可能漂移的规则。
      const reservationRows = await tx
        .select({
          productId: reservations.productId,
          quantity: reservations.quantity,
          expiresAt: reservations.expiresAt,
          consumedAt: reservations.consumedAt,
        })
        .from(reservations)
        .where(inArray(reservations.productId, productIds));

      for (const item of items) {
        const product = productsById.get(item.productId);
        if (product === undefined) throw new ProductNotFoundError(item.productId);
        const productReservations = reservationRows.filter(
          (row) => row.productId === item.productId,
        );
        const availability = availableQty(product, productReservations, now);
        if (item.quantity > availability) {
          throw new InsufficientStockError(
            item.productId,
            item.quantity,
            availability,
          );
        }
      }

      const cart: Cart = {
        id: `cart_${randomUUID()}`,
        channelCreated: input.channel,
        state: 'open',
        handoffToken: makeHandoffToken(),
        idempotencyKey,
        createdAt: now,
        updatedAt: now,
      };
      await tx.insert(carts).values(cart);

      const itemRows: CartItem[] = items.map((item) => {
        const product = productsById.get(item.productId);
        if (product === undefined) throw new ProductNotFoundError(item.productId);
        return {
          cartId: cart.id,
          productId: item.productId,
          unitPrice: product.price,
          quantity: item.quantity,
        };
      });
      await tx.insert(cartItems).values(itemRows);

      // 无限库存不产生预留；有限库存才需要 expires_at + ttl_policy。
      const expiresAt = reservationExpiry(now, DEFAULT_RESERVATION_TTL_POLICY);
      const reservationInserts: Reservation[] = [];
      for (const item of itemRows) {
        const product = productsById.get(item.productId);
        if (product === undefined) throw new ProductNotFoundError(item.productId);
        if (product.stock === -1) continue;
        reservationInserts.push({
          id: `res_${randomUUID()}`,
          cartId: cart.id,
          productId: item.productId,
          quantity: item.quantity,
          expiresAt,
          ttlPolicy: DEFAULT_RESERVATION_TTL_POLICY,
          consumedAt: null,
          createdAt: now,
        });
      }
      if (reservationInserts.length > 0) {
        await tx.insert(reservations).values(reservationInserts);
      }

      return {
        cart,
        items: itemRows,
        reservations: reservationInserts,
        reused: false,
      };
    });

  try {
    return await run();
  } catch (error) {
    // 远端/理论上可能绕过 BEGIN IMMEDIATE 的并发：唯一键冲突时把已存在的车查出来。
    // 本地 SQLite 正常情况下走不到这里，因为第二个事务会先等写锁。
    if (idempotencyKey !== null && isUniqueConstraintError(error)) {
      const [existing] = await db
        .select()
        .from(carts)
        .where(eq(carts.idempotencyKey, idempotencyKey))
        .limit(1);
      if (existing !== undefined) return readCartResult(db, existing, true);
    }
    throw error;
  }
}

/**
 * 批量查询可售量，供 `check_availability` 工具使用。
 * 缺失的商品放在 `missingProductIds`，不伪造一行 0 库存。
 */
export async function getAvailableQtyFor(
  productIds: readonly string[],
  now: Date,
  db: Database = getDb(),
): Promise<AvailabilityResult> {
  assertNow(now);
  if (!Array.isArray(productIds)) {
    throw new CartValidationError('productIds 必须是数组');
  }

  const ids: string[] = [];
  for (const [index, value] of productIds.entries()) {
    if (typeof value !== 'string' || value.trim() === '') {
      throw new CartValidationError(`productIds[${index}] 必须是非空字符串`);
    }
    const id = value.trim();
    if (!ids.includes(id)) ids.push(id);
  }

  if (ids.length === 0) {
    return { asOf: now.toISOString(), items: [], missingProductIds: [] };
  }

  const productRows = await db
    .select()
    .from(products)
    .where(inArray(products.id, ids));
  const productsById = new Map(productRows.map((row) => [row.id, row]));

  const reservationRows = await db
    .select({
      productId: reservations.productId,
      quantity: reservations.quantity,
      expiresAt: reservations.expiresAt,
      consumedAt: reservations.consumedAt,
    })
    .from(reservations)
    .where(
      and(
        inArray(reservations.productId, ids),
        isNull(reservations.consumedAt),
      ),
    );

  const items: AvailabilityItem[] = [];
  const missingProductIds: string[] = [];

  for (const id of ids) {
    const product = productsById.get(id);
    if (product === undefined) {
      missingProductIds.push(id);
      continue;
    }

    const productReservations = reservationRows.filter(
      (row) => row.productId === id,
    );
    const reserved =
      product.stock === -1 ? 0 : activeReservedQty(productReservations, now);
    const available = availableQty(product, productReservations, now);

    items.push({
      productId: product.id,
      name: product.name,
      price: product.price,
      stock: product.stock,
      reserved,
      available,
      reservable: isReservable(product, now),
      saleStartsAt: product.saleStartsAt ?? null,
    });
  }

  return { asOf: now.toISOString(), items, missingProductIds };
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
 * 成交：原子地扣库存、把预留标为已消耗、建 Quote/Order/OrderItem、把车置为
 * converted。金额只来自 `quote()`，订单行存的是本次成交的快照。
 *
 * 重复调用：cart 已是 converted 时直接返回已有订单（同一 order_no、同一 id），
 * 不再次扣库存。不同 recipient 的重复调用也不会改写原订单。
 */
export async function convertCartToOrder(
  input: ConvertCartInput,
  db: Database = getDb(),
): Promise<ConvertCartResult> {
  assertNow(input.now);
  assertChannel(input.channelCheckout);
  if (typeof input.cartId !== 'string' || input.cartId.trim() === '') {
    throw new CartValidationError('cartId 必须是非空字符串');
  }
  const cartId = input.cartId.trim();
  const recipient = normalizeRecipient(input.recipient);
  const now = input.now;

  const run = async (): Promise<ConvertCartResult> =>
    db.transaction(async (tx) => {
      const [cart] = await tx
        .select()
        .from(carts)
        .where(eq(carts.id, cartId))
        .limit(1);

      if (cart === undefined) throw new CartNotFoundError(cartId);

      if (cart.state === 'converted') {
        const [existingOrder] = await tx
          .select()
          .from(orders)
          .where(eq(orders.cartId, cart.id))
          .limit(1);
        if (existingOrder === undefined) {
          throw new CartServiceError(
            `购物车 ${cart.id} 状态为 converted，但找不到对应订单（数据不一致）`,
          );
        }
        return {
          order: existingOrder,
          items: await readOrderItems(tx, existingOrder.id),
          reused: true,
        };
      }

      if (cart.state !== 'open') {
        throw new CartNotConvertibleError(cart.id, cart.state);
      }

      const itemRows = await tx
        .select()
        .from(cartItems)
        .where(eq(cartItems.cartId, cart.id))
        .orderBy(cartItems.productId);
      if (itemRows.length === 0) {
        throw new CartNotConvertibleError(cart.id, 'empty');
      }

      const productIds = itemRows.map((item) => item.productId);
      const productRows = await tx
        .select()
        .from(products)
        .where(inArray(products.id, productIds));
      const productsById = new Map(productRows.map((row) => [row.id, row]));

      // 含本车与其它车；未消耗的全部取出，再由纯函数按 now 过滤过期。
      const allReservations = await tx
        .select({
          cartId: reservations.cartId,
          productId: reservations.productId,
          quantity: reservations.quantity,
          expiresAt: reservations.expiresAt,
          consumedAt: reservations.consumedAt,
        })
        .from(reservations)
        .where(
          and(
            inArray(reservations.productId, productIds),
            isNull(reservations.consumedAt),
          ),
        );

      for (const item of itemRows) {
        const product = productsById.get(item.productId);
        if (product === undefined) throw new ProductNotFoundError(item.productId);
        if (product.stock === -1) continue;

        const ownActive = allReservations.filter(
          (row) =>
            row.cartId === cart.id &&
            row.productId === item.productId &&
            isReservationActive(row, now),
        );
        const ownReserved = ownActive.reduce((sum, row) => sum + row.quantity, 0);
        if (ownReserved < item.quantity) {
          throw new ReservationExpiredError(cart.id, item.productId);
        }

        // 成交前再算一次：本车预留之外还剩多少可售；不足就整笔失败。
        const otherActive = allReservations.filter(
          (row) =>
            row.cartId !== cart.id &&
            row.productId === item.productId &&
            isReservationActive(row, now),
        );
        const availableForCart = availableQty(product, otherActive, now);
        if (availableForCart < item.quantity) {
          throw new InsufficientStockError(
            item.productId,
            item.quantity,
            availableForCart,
          );
        }
      }

      // 金额唯一来源：pricing.quote()。单价用 cart_items 的快照，
      // 这样建车后商品改价不会悄悄改写顾客已看到的金额。
      const quoteItems: QuoteItem[] = itemRows.map((item) => ({
        productId: item.productId,
        unitPrice: item.unitPrice,
        quantity: item.quantity,
      }));
      const priced = quote({
        items: quoteItems,
        channel: cart.channelCreated,
        now,
      });

      const quoteRow: QuoteRow = {
        id: `qte_${randomUUID()}`,
        cartId: cart.id,
        channel: cart.channelCreated,
        subtotal: priced.subtotal,
        thresholdDiscount: priced.thresholdDiscount,
        shipping: priced.shipping,
        agentDiscount: priced.agentDiscount,
        total: priced.total,
        asOf: new Date(priced.asOf),
        expiresAt: new Date(priced.expiresAt),
      };
      await tx.insert(quotes).values(quoteRow);

      // 扣实库存；无限库存保持 -1，不参与扣减。
      for (const item of itemRows) {
        const product = productsById.get(item.productId);
        if (product === undefined) throw new ProductNotFoundError(item.productId);
        if (product.stock === -1) continue;
        await tx
          .update(products)
          .set({ stock: sql`${products.stock} - ${item.quantity}` })
          .where(eq(products.id, item.productId));
      }

      // 预留从「占用」转为「已消耗」。历史行保留，便于审计。
      await tx
        .update(reservations)
        .set({ consumedAt: now })
        .where(
          and(eq(reservations.cartId, cart.id), isNull(reservations.consumedAt)),
        );

      const order: Order = {
        id: `ord_${randomUUID()}`,
        cartId: cart.id,
        orderNo: makeOrderNo(now),
        createdChannel: cart.channelCreated,
        checkoutChannel: input.channelCheckout,
        status: 'confirmed',
        recipientName: recipient.name,
        recipientPhone: recipient.phone,
        recipientAddress: recipient.address,
        recipientEmail: recipient.email,
        // 模拟付款：需求里没有真实支付，页面必须明示不会扣款/出货（D-10）。
        paymentMethod: 'simulated',
        paymentStatus: 'paid',
        paidAt: now,
        cancelDeadline: new Date(now.getTime() + ORDER_CANCEL_WINDOW_MS),
        quoteId: quoteRow.id,
        pricingSubtotal: priced.subtotal,
        pricingThresholdDiscount: priced.thresholdDiscount,
        pricingShipping: priced.shipping,
        pricingAgentDiscount: priced.agentDiscount,
        pricingTotal: priced.total,
        createdAt: now,
      };
      await tx.insert(orders).values(order);

      const orderItemRows: OrderItem[] = itemRows.map((item) => {
        const product = productsById.get(item.productId);
        if (product === undefined) throw new ProductNotFoundError(item.productId);
        return {
          id: `oi_${randomUUID()}`,
          orderId: order.id,
          productId: item.productId,
          nameSnapshot: product.name,
          // D-21：收据上的图是成交那一刻的快照，之后目录改图不影响订单。
          imageSnapshot: product.imageUrl ?? null,
          unitPriceSnapshot: item.unitPrice,
          quantity: item.quantity,
          subtotal: item.unitPrice * item.quantity,
        };
      });
      await tx.insert(orderItems).values(orderItemRows);

      await tx
        .update(carts)
        .set({ state: 'converted', updatedAt: now })
        .where(eq(carts.id, cart.id));

      return { order, items: orderItemRows, reused: false };
    });

  try {
    return await run();
  } catch (error) {
    // 与建车同理：远端并发下两个成交请求可能同时看到 open，输的一方撞上
    // orders.cart_id UNIQUE。把已成交的订单读出来返回，仍是幂等语义。
    if (isUniqueConstraintError(error)) {
      const [existingCart] = await db
        .select()
        .from(carts)
        .where(eq(carts.id, cartId))
        .limit(1);
      if (existingCart?.state === 'converted') {
        const [existingOrder] = await db
          .select()
          .from(orders)
          .where(eq(orders.cartId, cartId))
          .limit(1);
        if (existingOrder !== undefined) {
          return {
            order: existingOrder,
            items: await readOrderItems(db, existingOrder.id),
            reused: true,
          };
        }
      }
    }
    throw error;
  }
}
