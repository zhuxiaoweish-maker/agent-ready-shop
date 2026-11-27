/**
 * Cart 的 REST 端点：
 *   POST  /api/carts          建车 + 立即 24h 硬预留（必须带 Idempotency-Key）
 *   GET   /api/carts/[id]     取车（含重新报价）
 *   PATCH /api/carts/[id]     改车（绝对清单，预留同步调整；web-only）
 *
 * 渠道：这三个端点都在公开 REST 入口下，因此一律 `channel = 'web'`。
 * 请求体里出现 `channel` / `created_channel` 之类字段会被 strict schema 拒绝
 * （INVALID_INPUT），请求头里的任何渠道声明也不读取。
 *
 * 改车是网页写入口：与成交端点共用 `assertWebEntry`，跨站 / 缺浏览器来源头
 * 一律 403 WEB_ONLY。Agent 的改车走 MCP 的 `update_cart` 工具（进程内调用
 * `replaceCartItems`），不经过这个端点——收紧 REST 不会误伤 Agent。
 *
 * 限流（spec 0002）：建车与改车各自一个桶（`cart_create` / `cart_update`），
 * 计数落在 `rate_limit_counters`；改车的检查在**写库之前**，超限返回
 * 429 RATE_LIMITED + Retry-After，车内容与 Reservation 都不变。
 */

import {
  cartSchema,
  createCartRequestSchema,
  updateCartRequestSchema,
} from '../../contracts';
import { createCart, getCart } from '../carts';
import { replaceCartItems } from '../cart-update';
import { createServerDeps, type ServerDeps } from '../deps';
import {
  ApiError,
  errorResponse,
  idempotencyKeyFromRequest,
  jsonResponse,
  parseWith,
  readJsonBody,
} from '../errors';
import {
  clientKeyFromRequest,
  consumeRateLimit,
  type RateLimitDecision,
  type RateLimitKind,
} from '../rate-limit';
import { assertWebEntry, type RouteContext } from './http';

/** REST 公开入口的渠道，写死在 handler 里，不接受任何外部输入。 */
const REST_CHANNEL = 'web' as const;

/**
 * 限流拒绝时的服务端记录：一行 JSON（桶、计数、可重试秒数），不进响应体。
 * 响应只带 `Retry-After`，不带剩余额度细节。
 */
function logRateLimited(
  kind: RateLimitKind,
  clientKey: string,
  decision: RateLimitDecision,
  now: Date,
): void {
  console.warn(
    JSON.stringify({
      type: 'rate_limit',
      scope: kind,
      client_key: clientKey,
      counts: decision.counts,
      retry_after_seconds: decision.retryAfterSeconds,
      at: now.toISOString(),
    }),
  );
}

/**
 * 建车。同一 `Idempotency-Key` 重复调用返回同一个车，且只产生一份预留；
 * 同一把钥匙配不同内容（或不同渠道）会得到 IDEMPOTENCY_CONFLICT。
 *
 * 频率限制（spec 0002）：
 * - 位置在**调用建车服务之前**，所以被限流的请求不会产生 Cart、不会产生
 *   Reservation，也不会锁住库存；这是本端点最关键的顺序。
 * - 计数键是客户端 IP（`X-Forwarded-For` 首段 → `X-Real-IP` → 共享桶），
 *   两个窗口（分钟突发 / 小时总量）在同一个写事务里计数。
 * - 幂等重放同样消耗一次额度：限流先于幂等查找，正常双击（阈值 5 次/分钟）
 *   完全无感；不为了放行重放而先查一次幂等账本。
 * - 请求体/幂等键校验失败（400）不计数，因为请求没有走到建车路径。
 */
export async function handleCreateCart(
  request: Request,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const idempotencyKey = idempotencyKeyFromRequest(request, { required: true });
    const body = parseWith(createCartRequestSchema, await readJsonBody(request));

    const now = deps.now();
    const clientKey = clientKeyFromRequest(request);
    const rateLimit = await consumeRateLimit({
      db: deps.db,
      kind: 'cart_create',
      now,
      clientKey,
      limits: deps.rateLimits.cart_create,
    });
    if (!rateLimit.allowed) {
      // 服务端留下计数与阈值判定（故事 21）；响应体仍走统一错误信封。
      logRateLimited('cart_create', clientKey, rateLimit, now);
      throw new ApiError('RATE_LIMITED', '建立购物车太频繁，请稍后再试', 429, {
        'retry-after': String(rateLimit.retryAfterSeconds),
      });
    }

    const cart = await createCart(
      deps,
      {
        items: body.items.map((item) => ({
          productId: item.product_id,
          quantity: item.quantity,
        })),
        idempotencyKey,
      },
      REST_CHANNEL,
    );
    return jsonResponse(cartSchema.parse(cart), 201);
  } catch (error) {
    return errorResponse(error);
  }
}

/** 取车：每次读取都会重新报价并落一份 Quote 快照。 */
export async function handleGetCart(
  request: Request,
  context: RouteContext<{ id: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const { id } = await context.params;
    const cart = await getCart(deps, id);
    return jsonResponse(cartSchema.parse(cart));
  } catch (error) {
    return errorResponse(error);
  }
}

/**
 * 改车：请求体是目标状态的绝对清单，省略商品即移除。
 *
 * 只接受网页来源（spec 0002）：与成交端点共用 `assertWebEntry`，判定在读取
 * 请求体与写库之前；跨站或缺失浏览器来源头返回 403 WEB_ONLY，车不变。
 *
 * 限流（spec 0002）：在 `assertWebEntry` 与请求校验之后、写库之前检查，
 * 与建车分桶（`cart_update`，默认 30 次/分钟、300 次/小时）。超限返回
 * 429 RATE_LIMITED + Retry-After，**车内容与 Reservation 都不变**。
 * 请求校验失败（400/403）不计数，与建车的「没走到写路径就不计数」一致。
 *
 * `Idempotency-Key` 可选：PATCH 采用绝对清单语义，重复提交同一份内容的结果
 * 一致，不依赖服务端额外的幂等账本。若带了该头，只做格式校验。
 */
export async function handleUpdateCart(
  request: Request,
  context: RouteContext<{ id: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    assertWebEntry(request, '该端点只接受来自网页购物车页的调用');
    idempotencyKeyFromRequest(request, { required: false });
    const { id } = await context.params;
    const body = parseWith(updateCartRequestSchema, await readJsonBody(request));

    // 限流先于写库：超限时既不读车也不改预留（与建车同一条顺序原则）。
    const now = deps.now();
    const clientKey = clientKeyFromRequest(request);
    const rateLimit = await consumeRateLimit({
      db: deps.db,
      kind: 'cart_update',
      now,
      clientKey,
      limits: deps.rateLimits.cart_update,
    });
    if (!rateLimit.allowed) {
      logRateLimited('cart_update', clientKey, rateLimit, now);
      throw new ApiError('RATE_LIMITED', '更新购物车太频繁，请稍后再试', 429, {
        'retry-after': String(rateLimit.retryAfterSeconds),
      });
    }

    const cart = await replaceCartItems(
      deps,
      id,
      body.items.map((item) => ({
        productId: item.product_id,
        quantity: item.quantity,
      })),
    );
    return jsonResponse(cartSchema.parse(cart));
  } catch (error) {
    return errorResponse(error);
  }
}
