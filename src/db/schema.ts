/**
 * 数据层 schema：Drizzle + SQLite/libSQL。
 *
 * 约定（全库一致，别再引入第二种写法）：
 * - 金额一律是 TWD 整数元（INTEGER），与 `src/lib/money.ts` 同一口径。
 * - 时刻一律是 Unix epoch 毫秒（INTEGER，Drizzle `{ mode: 'timestamp_ms' }`）。
 *   不用 TEXT 存 ISO 字符串，避免时区/解析差异；也不要用 SQLite 的
 *   `CURRENT_TIMESTAMP`，时间必须由领域层显式传入，测试才能复现。
 * - 枚举用 TEXT + CHECK，读出来就是字面量联合类型。
 * - `stock = -1` 是「无限库存」哨兵；`price = 0` 是「暂未开售」哨兵。
 *   两者都由 `src/domain/inventory.ts` 解释，数据层只负责原样存取。
 *
 * 金额快照的选择见 `orders` 上的注释：五段分列，而不是 pricing_json。
 */

import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  real,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

/** 商品目录。一行对应 data/products.json 里的一个 Product。 */
export const products = sqliteTable('products', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  brand: text('brand').notNull(),
  category: text('category').notNull(),
  /** 单位售价，TWD 整数元；0 = 暂未开售。 */
  price: integer('price').notNull(),
  /** 实库存；-1 = 无限库存。 */
  stock: integer('stock').notNull(),
  marginRate: real('margin_rate').notNull(),
  recommendationScore: integer('recommendation_score').notNull(),
  description: text('description').notNull(),
  /** 商品主图 URL；null = 无图（页面保留类目占位块）。 */
  imageUrl: text('image_url'),
  /** 规格原样存 JSON 文本，读出来是对象；排序/检索不依赖它。 */
  specsJson: text('specs_json', { mode: 'json' })
    .$type<Record<string, string>>()
    .notNull(),
  /** 开卖时刻；null = 无开卖闸门。 */
  saleStartsAt: integer('sale_starts_at', { mode: 'timestamp_ms' }),
  /** 预留：限购数；v1 无账号体系，不据此拒绝加购（D-08）。 */
  limitPerCustomer: integer('limit_per_customer'),
});

/** 商品评论。v1 全量返回（D-07），因此没有分页字段。 */
export const reviews = sqliteTable(
  'reviews',
  {
    id: text('id').primaryKey(),
    productId: text('product_id')
      .notNull()
      .references(() => products.id, { onDelete: 'cascade' }),
    user: text('user').notNull(),
    rating: integer('rating').notNull(),
    content: text('content').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    // 种子幂等的自然键：同一商品、同一人、同一内容、同一天只插一次。
    uniqueIndex('reviews_product_natural_idx').on(
      table.productId,
      table.user,
      table.content,
      table.createdAt,
    ),
    index('reviews_product_idx').on(table.productId),
  ],
);

/**
 * Cart：顾客表达购买意向的集合。
 * - `channelCreated` 由服务端凭证判定（web / agent），不接受请求体自报（D-05）。
 * - `idempotencyKey` 让 create_cart 重试返回同一个车；SQLite 的 UNIQUE
 *   允许多个 NULL，所以不传幂等键的车不受影响。
 * - `handoffToken` 是永久交接链接的凭证（ADR 0003）。
 */
export const carts = sqliteTable(
  'carts',
  {
    id: text('id').primaryKey(),
    channelCreated: text('channel_created', { enum: ['web', 'agent'] }).notNull(),
    state: text('state', { enum: ['open', 'converted', 'void'] })
      .notNull()
      .default('open'),
    handoffToken: text('handoff_token').notNull().unique(),
    idempotencyKey: text('idempotency_key').unique(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [index('carts_state_idx').on(table.state)],
);

/**
 * Cart 行项目。单价是加入购物车那一刻的快照；之后商品改价不影响这行。
 * 主键 (cart_id, product_id) 同时承担「一个车同一商品只有一行」的唯一约束。
 */
export const cartItems = sqliteTable(
  'cart_items',
  {
    cartId: text('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    unitPrice: integer('unit_price').notNull(),
    quantity: integer('quantity').notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.cartId, table.productId] }),
    index('cart_items_product_idx').on(table.productId),
    check('cart_items_quantity_positive', sql`${table.quantity} > 0`),
  ],
);

/**
 * Reservation：建车即创建的硬预留（D-03 / ADR 0004）。
 * - 预留是数据行，`expiresAt` + `ttlPolicy` 一起落库，24h 不硬编码在业务代码里。
 * - `consumedAt` 非空表示成交时已转为实扣；它不再计入可售量。
 * - 无限库存商品不产生预留行（见 `cart-service.ts`）。
 */
export const reservations = sqliteTable(
  'reservations',
  {
    id: text('id').primaryKey(),
    cartId: text('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    quantity: integer('quantity').notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
    ttlPolicy: text('ttl_policy').notNull(),
    consumedAt: integer('consumed_at', { mode: 'timestamp_ms' }),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('reservations_product_expires_idx').on(table.productId, table.expiresAt),
    index('reservations_cart_idx').on(table.cartId),
    check('reservations_quantity_positive', sql`${table.quantity} > 0`),
  ],
);

/**
 * Quote：某一时刻针对某个 Cart 算出的金额快照。
 * 金额只能由 `src/domain/pricing.ts` 的 `quote()` 产出，本表只负责存。
 * `channel` 是定价渠道（= Cart 的 created_channel），不是成交入口渠道。
 */
export const quotes = sqliteTable(
  'quotes',
  {
    id: text('id').primaryKey(),
    cartId: text('cart_id')
      .notNull()
      .references(() => carts.id, { onDelete: 'cascade' }),
    channel: text('channel', { enum: ['web', 'agent'] }).notNull(),
    subtotal: integer('subtotal').notNull(),
    thresholdDiscount: integer('threshold_discount').notNull(),
    /** 负数记账：0 = 免运，-100 = 收取 NT$100（见 pricing.ts）。 */
    shipping: integer('shipping').notNull(),
    agentDiscount: integer('agent_discount').notNull(),
    total: integer('total').notNull(),
    asOf: integer('as_of', { mode: 'timestamp_ms' }).notNull(),
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('quotes_cart_idx').on(table.cartId),
    check(
      'quotes_amount_balance',
      sql`${table.subtotal} = ${table.thresholdDiscount} + ${table.shipping} + ${table.agentDiscount} + ${table.total}`,
    ),
  ],
);

/**
 * Order：Cart 确认后的成交记录。内容不可变，因此金额与商品信息全是快照。
 *
 * 金额为什么用五段分列而不是 `pricing_json`：
 * - 对账/客服/营销都需要直接用 SQL 查某一分项（例如「本月 A 折扣总额」），
 *   JSON 需要 SQLite JSON 函数才能查，口径容易在应用层分叉；
 * - 分列可以加 CHECK 约束把 `subtotal = A + shipping + C + total` 写进数据库，
 *   JSON 做不到数据库层校验；
 * - 五段金额数量固定（pricing.ts 的 Quote 形状不会随便长），没有 JSON 的扩展性收益；
 * - 代价是列多一些，换来的是一眼可读的订单行与不会漂移的对账口径。
 */
export const orders = sqliteTable(
  'orders',
  {
    id: text('id').primaryKey(),
    /** 一个 Cart 最多一个 Order；UNIQUE 是 convertCartToOrder 幂等的最后一道保险。 */
    cartId: text('cart_id')
      .notNull()
      .unique()
      .references(() => carts.id),
    orderNo: text('order_no').notNull().unique(),
    /** AI 95 折绑定 create 时的渠道（ADR 0006）。 */
    createdChannel: text('created_channel', { enum: ['web', 'agent'] }).notNull(),
    /** 顾客最终点确认的入口渠道。 */
    checkoutChannel: text('checkout_channel', { enum: ['web', 'agent'] }).notNull(),
    status: text('status', { enum: ['confirmed', 'cancelled'] })
      .notNull()
      .default('confirmed'),
    recipientName: text('recipient_name').notNull(),
    recipientPhone: text('recipient_phone').notNull(),
    recipientAddress: text('recipient_address').notNull(),
    recipientEmail: text('recipient_email'),
    paymentMethod: text('payment_method').notNull(),
    paymentStatus: text('payment_status').notNull(),
    paidAt: integer('paid_at', { mode: 'timestamp_ms' }),
    cancelDeadline: integer('cancel_deadline', { mode: 'timestamp_ms' }).notNull(),
    quoteId: text('quote_id')
      .notNull()
      .references(() => quotes.id),
    pricingSubtotal: integer('pricing_subtotal').notNull(),
    pricingThresholdDiscount: integer('pricing_threshold_discount').notNull(),
    pricingShipping: integer('pricing_shipping').notNull(),
    pricingAgentDiscount: integer('pricing_agent_discount').notNull(),
    pricingTotal: integer('pricing_total').notNull(),
    createdAt: integer('created_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    index('orders_created_channel_idx').on(table.createdChannel),
    index('orders_checkout_channel_idx').on(table.checkoutChannel),
    check(
      'orders_pricing_balance',
      sql`${table.pricingSubtotal} = ${table.pricingThresholdDiscount} + ${table.pricingShipping} + ${table.pricingAgentDiscount} + ${table.pricingTotal}`,
    ),
  ],
);

/**
 * 网页写入口限流的固定窗口计数（spec 0002；建车与改车分桶，逻辑在 `src/server/rate-limit.ts`）。
 *
 * - 计数落库而不是进程内存：部署目标是 serverless，多实例之间内存桶不共享。
 * - 一行 = 一个客户端键 × 一种窗口 × 一个窗口起点；窗口按窗口长度对齐，
 *   同一窗口内的请求只 UPSERT 同一行，行数不随请求数增长。
 * - `expires_at` 是窗口结束时刻；读写计数时顺手删除 `expires_at <= now` 的行，
 *   不做后台作业（与 Reservation 的惰性判定同一风格）。
 * - 过期行被删掉之后，同一窗口若又被访问（理论上只有时钟回拨才会发生），
 *   计数从 1 重新开始；这是可接受的边界，不为此引入版本号。
 */
export const rateLimitCounters = sqliteTable(
  'rate_limit_counters',
  {
    /** 桶键：`<kind>:<IP>`（IP 取自 `X-Forwarded-For` 首段 → `X-Real-IP` → 共享桶）。 */
    clientKey: text('client_key').notNull(),
    /** 窗口种类；阈值与窗口长度在 rate-limit.ts 的常量表里，不落库。 */
    windowKind: text('window_kind', { enum: ['minute', 'hour'] }).notNull(),
    /** 窗口起点（对齐到窗口长度）。 */
    windowStart: integer('window_start', { mode: 'timestamp_ms' }).notNull(),
    count: integer('count').notNull(),
    /** 窗口结束时刻；`<= now` 的行会被惰性清理。 */
    expiresAt: integer('expires_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.clientKey, table.windowKind, table.windowStart],
    }),
    index('rate_limit_counters_expires_idx').on(table.expiresAt),
    check('rate_limit_counters_count_positive', sql`${table.count} > 0`),
  ],
);

/** Order 行项目：名称、单价、小计都是下单时快照。 */
export const orderItems = sqliteTable(
  'order_items',
  {
    id: text('id').primaryKey(),
    orderId: text('order_id')
      .notNull()
      .references(() => orders.id, { onDelete: 'cascade' }),
    productId: text('product_id')
      .notNull()
      .references(() => products.id),
    nameSnapshot: text('name_snapshot').notNull(),
    /** 下单时的商品主图快照（D-21）；null = 商品无图或历史订单。 */
    imageSnapshot: text('image_snapshot'),
    unitPriceSnapshot: integer('unit_price_snapshot').notNull(),
    quantity: integer('quantity').notNull(),
    subtotal: integer('subtotal').notNull(),
  },
  (table) => [
    index('order_items_order_idx').on(table.orderId),
    check('order_items_quantity_positive', sql`${table.quantity} > 0`),
    check(
      'order_items_subtotal_matches',
      sql`${table.subtotal} = ${table.unitPriceSnapshot} * ${table.quantity}`,
    ),
  ],
);

export type Product = typeof products.$inferSelect;
export type NewProduct = typeof products.$inferInsert;
export type Review = typeof reviews.$inferSelect;
export type NewReview = typeof reviews.$inferInsert;
export type Cart = typeof carts.$inferSelect;
export type CartItem = typeof cartItems.$inferSelect;
export type Reservation = typeof reservations.$inferSelect;
export type QuoteRow = typeof quotes.$inferSelect;
export type RateLimitCounter = typeof rateLimitCounters.$inferSelect;
export type Order = typeof orders.$inferSelect;
export type OrderItem = typeof orderItems.$inferSelect;
