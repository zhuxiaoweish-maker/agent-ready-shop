-- 0000_init.sql
--
-- 手写的幂等建表脚本（选择理由见 src/db/client.ts 顶部注释）。
-- 全部使用 IF NOT EXISTS，因此 `pnpm db:migrate` 可以重复执行。
-- 修改本文件时必须同步 src/db/schema.ts；测试会用本文件建库，
-- 所以 schema 与 DDL 漂移会在 `pnpm test` 里暴露。
--
-- 时刻统一为 Unix epoch 毫秒（INTEGER）；金额为 TWD 整数元。

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS products (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  brand TEXT NOT NULL,
  category TEXT NOT NULL,
  price INTEGER NOT NULL,
  stock INTEGER NOT NULL,
  margin_rate REAL NOT NULL,
  recommendation_score INTEGER NOT NULL,
  description TEXT NOT NULL,
  image_url TEXT,
  specs_json TEXT NOT NULL,
  sale_starts_at INTEGER,
  limit_per_customer INTEGER
);

CREATE TABLE IF NOT EXISTS reviews (
  id TEXT PRIMARY KEY NOT NULL,
  product_id TEXT NOT NULL REFERENCES products(id) ON DELETE CASCADE,
  user TEXT NOT NULL,
  rating INTEGER NOT NULL,
  content TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS reviews_product_natural_idx
  ON reviews (product_id, user, content, created_at);
CREATE INDEX IF NOT EXISTS reviews_product_idx ON reviews (product_id);

CREATE TABLE IF NOT EXISTS carts (
  id TEXT PRIMARY KEY NOT NULL,
  channel_created TEXT NOT NULL CHECK (channel_created IN ('web', 'agent')),
  state TEXT NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'converted', 'void')),
  handoff_token TEXT NOT NULL UNIQUE,
  idempotency_key TEXT UNIQUE,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS carts_state_idx ON carts (state);

CREATE TABLE IF NOT EXISTS cart_items (
  cart_id TEXT NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  unit_price INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  PRIMARY KEY (cart_id, product_id),
  CONSTRAINT cart_items_quantity_positive CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS cart_items_product_idx ON cart_items (product_id);

CREATE TABLE IF NOT EXISTS reservations (
  id TEXT PRIMARY KEY NOT NULL,
  cart_id TEXT NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  quantity INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  ttl_policy TEXT NOT NULL,
  consumed_at INTEGER,
  created_at INTEGER NOT NULL,
  CONSTRAINT reservations_quantity_positive CHECK (quantity > 0)
);

CREATE INDEX IF NOT EXISTS reservations_product_expires_idx
  ON reservations (product_id, expires_at);
CREATE INDEX IF NOT EXISTS reservations_cart_idx ON reservations (cart_id);

CREATE TABLE IF NOT EXISTS quotes (
  id TEXT PRIMARY KEY NOT NULL,
  cart_id TEXT NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  channel TEXT NOT NULL CHECK (channel IN ('web', 'agent')),
  subtotal INTEGER NOT NULL,
  threshold_discount INTEGER NOT NULL,
  shipping INTEGER NOT NULL,
  agent_discount INTEGER NOT NULL,
  total INTEGER NOT NULL,
  as_of INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  CONSTRAINT quotes_amount_balance CHECK (
    subtotal = threshold_discount + shipping + agent_discount + total
  )
);

CREATE INDEX IF NOT EXISTS quotes_cart_idx ON quotes (cart_id);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY NOT NULL,
  cart_id TEXT NOT NULL UNIQUE REFERENCES carts(id),
  order_no TEXT NOT NULL UNIQUE,
  created_channel TEXT NOT NULL CHECK (created_channel IN ('web', 'agent')),
  checkout_channel TEXT NOT NULL CHECK (checkout_channel IN ('web', 'agent')),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'cancelled')),
  recipient_name TEXT NOT NULL,
  recipient_phone TEXT NOT NULL,
  recipient_address TEXT NOT NULL,
  recipient_email TEXT,
  payment_method TEXT NOT NULL,
  payment_status TEXT NOT NULL,
  paid_at INTEGER,
  cancel_deadline INTEGER NOT NULL,
  quote_id TEXT NOT NULL REFERENCES quotes(id),
  pricing_subtotal INTEGER NOT NULL,
  pricing_threshold_discount INTEGER NOT NULL,
  pricing_shipping INTEGER NOT NULL,
  pricing_agent_discount INTEGER NOT NULL,
  pricing_total INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  CONSTRAINT orders_pricing_balance CHECK (
    pricing_subtotal = pricing_threshold_discount + pricing_shipping + pricing_agent_discount + pricing_total
  )
);

CREATE INDEX IF NOT EXISTS orders_created_channel_idx ON orders (created_channel);
CREATE INDEX IF NOT EXISTS orders_checkout_channel_idx ON orders (checkout_channel);

CREATE TABLE IF NOT EXISTS order_items (
  id TEXT PRIMARY KEY NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id TEXT NOT NULL REFERENCES products(id),
  name_snapshot TEXT NOT NULL,
  image_snapshot TEXT,
  unit_price_snapshot INTEGER NOT NULL,
  quantity INTEGER NOT NULL,
  subtotal INTEGER NOT NULL,
  CONSTRAINT order_items_quantity_positive CHECK (quantity > 0),
  CONSTRAINT order_items_subtotal_matches CHECK (
    subtotal = unit_price_snapshot * quantity
  )
);

CREATE INDEX IF NOT EXISTS order_items_order_idx ON order_items (order_id);

-- 建车限流的固定窗口计数（spec 0002）。一行 = 客户端键 × 窗口种类 × 窗口起点；
-- 阈值与窗口长度在 src/server/rate-limit.ts 的常量表里，不落库。
-- expires_at 是窗口结束时刻，读写计数时惰性删除过期行。
CREATE TABLE IF NOT EXISTS rate_limit_counters (
  client_key TEXT NOT NULL,
  window_kind TEXT NOT NULL CHECK (window_kind IN ('minute', 'hour')),
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (client_key, window_kind, window_start),
  CONSTRAINT rate_limit_counters_count_positive CHECK (count > 0)
);

CREATE INDEX IF NOT EXISTS rate_limit_counters_expires_idx
  ON rate_limit_counters (expires_at);
