/**
 * 网页写入口限流（spec 0002「建 Cart 限流」与改车限流）。
 *
 * 只被 REST 的 `POST /api/carts`（建车）与 `PATCH /api/carts/[id]`（改车）
 * 调用。MCP 的 `create_cart` / `update_cart` 直接调应用服务，不经过这里——
 * 本期刻意不限 MCP，边界写在 `docs/api.md` 的「已知边界」。
 *
 * 设计（与 spec 一致）：
 * - **计数落库**，不落进程内存：部署目标是 serverless，多实例之间内存桶不共享。
 * - **两个固定窗口**：分钟级突发 + 小时级总量。窗口按窗口长度对齐（UTC 分钟/
 *   小时起点），不是滚动窗口；阈值集中在常量表，环境变量可覆盖。
 * - **按 kind 分桶**：`cart_create` 与 `cart_update` 各有独立额度，互不占用。
 *   计数行的 `client_key` 存 `${kind}:${clientKey}`，因此不需要改表结构就能
 *   区分入口；同一 IP 在建车与改车两个桶里各算各的。
 * - **键 = 客户端 IP**：`X-Forwarded-For` 首段 → `X-Real-IP` → 固定共享桶。
 *   取不到就共享一个桶（宁可比真实顾客更严，也不放过）。
 * - **计数与判定在同一个写事务里**（libSQL 本地默认 `BEGIN IMMEDIATE`，与
 *   建车/成交同一并发风格），因此「读到旧计数再加一」的竞态不会发生。
 * - **惰性清理**：每次读写顺手删掉 `expires_at <= now` 的行，不做后台作业，
 *   与 Reservation 的「过期靠读时判定」同一风格。
 *
 * 语义取舍（有意为之）：
 * - 被拒绝的请求也计数。故事 21 要求限流触发时留下计数；固定窗口不会因为
 *   多计数而被拖长，所以没有副作用。
 * - 幂等重放（同一个 `Idempotency-Key` 返回已有车）同样消耗额度：限流发生在
 *   调用建车服务之前，不为了放行重放而先查幂等账本（那会多一次读，且把
 *   「先限流还是先幂等」的顺序变复杂）。阈值 5 次/分钟对正常双击完全无感。
 */

import { and, eq, lte } from 'drizzle-orm';
import type { Database } from '../db/client';
import { rateLimitCounters } from '../db/schema';

/** 一种窗口：长度 + 窗口内允许的最大次数（含）。 */
export interface RateLimitWindow {
  windowMs: number;
  max: number;
}

export type RateLimitWindowKind = 'minute' | 'hour';

/** 遍历窗口的顺序；与 `RateLimitLimits` 的字段一一对应。 */
export const RATE_LIMIT_WINDOW_KINDS: readonly RateLimitWindowKind[] = [
  'minute',
  'hour',
];

/** 一个入口的两档阈值（分钟突发 + 小时总量）。 */
export interface RateLimitLimits {
  minute: RateLimitWindow;
  hour: RateLimitWindow;
}

/**
 * 限流桶：建车与改车各自独立计数。
 *
 * 新增写入口时只加一个 kind 与一张默认阈值表，判定逻辑不需要复制。
 */
export type RateLimitKind = 'cart_create' | 'cart_update';

/**
 * 默认阈值：正常顾客不可能一分钟建超过 5 辆、一小时超过 30 辆；改车是高频
 * 操作（数量 −/+ 每次都发 PATCH），因此额度放宽到 30 次/分钟、300 次/小时。
 * 这些数字只在常量表里出现，判断逻辑不写死；`docs/api.md` §4 列了对应环境变量。
 */
export const DEFAULT_CART_CREATE_RATE_LIMITS: RateLimitLimits = {
  minute: { windowMs: 60_000, max: 5 },
  hour: { windowMs: 60 * 60_000, max: 30 },
};

export const DEFAULT_CART_UPDATE_RATE_LIMITS: RateLimitLimits = {
  minute: { windowMs: 60_000, max: 30 },
  hour: { windowMs: 60 * 60_000, max: 300 },
};

/** 按 kind 索引的默认阈值，供 `ServerDeps` 与测试一次性取全。 */
export const DEFAULT_RATE_LIMITS: Readonly<Record<RateLimitKind, RateLimitLimits>> = {
  cart_create: DEFAULT_CART_CREATE_RATE_LIMITS,
  cart_update: DEFAULT_CART_UPDATE_RATE_LIMITS,
};

/** 从环境变量读阈值；只接受正整数，配错了回落到默认值而不是关掉限流。 */
function rateLimitsFromEnvWith(
  env: Record<string, string | undefined>,
  defaults: RateLimitLimits,
  minuteVariable: string,
  hourVariable: string,
): RateLimitLimits {
  return {
    minute: {
      ...defaults.minute,
      max: positiveIntFromEnv(env[minuteVariable], defaults.minute.max),
    },
    hour: {
      ...defaults.hour,
      max: positiveIntFromEnv(env[hourVariable], defaults.hour.max),
    },
  };
}

function positiveIntFromEnv(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback;
  const value = Number(raw.trim());
  return Number.isSafeInteger(value) && value > 0 ? value : fallback;
}

/** 建车额度：`CART_RATE_LIMIT_PER_MINUTE` / `CART_RATE_LIMIT_PER_HOUR`。 */
export function cartCreateRateLimitsFromEnv(
  env: Record<string, string | undefined> = process.env,
): RateLimitLimits {
  return rateLimitsFromEnvWith(
    env,
    DEFAULT_CART_CREATE_RATE_LIMITS,
    'CART_RATE_LIMIT_PER_MINUTE',
    'CART_RATE_LIMIT_PER_HOUR',
  );
}

/** 改车额度：`CART_UPDATE_RATE_LIMIT_PER_MINUTE` / `CART_UPDATE_RATE_LIMIT_PER_HOUR`。 */
export function cartUpdateRateLimitsFromEnv(
  env: Record<string, string | undefined> = process.env,
): RateLimitLimits {
  return rateLimitsFromEnvWith(
    env,
    DEFAULT_CART_UPDATE_RATE_LIMITS,
    'CART_UPDATE_RATE_LIMIT_PER_MINUTE',
    'CART_UPDATE_RATE_LIMIT_PER_HOUR',
  );
}

/** 全部入口的额度；`createServerDeps()` 用它构造默认依赖。 */
export function rateLimitsFromEnv(
  env: Record<string, string | undefined> = process.env,
): Record<RateLimitKind, RateLimitLimits> {
  return {
    cart_create: cartCreateRateLimitsFromEnv(env),
    cart_update: cartUpdateRateLimitsFromEnv(env),
  };
}

/** 取不到 IP 时的固定共享桶；所有没有 IP 头的请求共用这一份额度。 */
export const SHARED_CLIENT_KEY = 'shared';

/** 客户端键长度上限；IP 实际远短于此，截断只防止伪造超长头撑大表。 */
const MAX_CLIENT_KEY_LENGTH = 128;

function normalizeClientKey(raw: string | null | undefined): string | undefined {
  const value = raw?.trim();
  if (value === undefined || value === '') return undefined;
  return value.slice(0, MAX_CLIENT_KEY_LENGTH);
}

/**
 * 从请求里取客户端标识。
 *
 * 顺序固定：`X-Forwarded-For` 首段（多级代理时最左是客户端）→ `X-Real-IP`
 * → 固定共享桶。**不校验头真伪**：只有在可信反向代理注入这两个头时，
 * 这个键才有意义（见 docs/api.md 已知边界）。
 */
export function clientKeyFromRequest(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-for');
  if (forwarded !== null) {
    const first = normalizeClientKey(forwarded.split(',')[0]);
    if (first !== undefined) return first;
  }

  const realIp = normalizeClientKey(request.headers.get('x-real-ip'));
  if (realIp !== undefined) return realIp;

  return SHARED_CLIENT_KEY;
}

/**
 * 落库的桶键：`kind` 前缀把两个写入口的计数隔开。
 *
 * 表结构（client_key + window_kind + window_start 主键）不变，因为限流表
 * 只需要「同一桶、同一窗口」的计数，不需要把 kind 单独查询。
 */
export function rateLimitBucketKey(kind: RateLimitKind, clientKey: string): string {
  return `${kind}:${clientKey}`;
}

export interface ConsumeRateLimitInput {
  db: Database;
  /** 哪个写入口的额度：`cart_create` / `cart_update`。 */
  kind: RateLimitKind;
  /** 显式时钟；测试注入固定时刻来验证窗口边界。 */
  now: Date;
  /** `clientKeyFromRequest()` 的结果。 */
  clientKey: string;
  /** 覆盖阈值（测试/配置）；缺省用该 kind 的默认常量表。 */
  limits?: RateLimitLimits;
}

export interface RateLimitDecision {
  allowed: boolean;
  /** 被拒时：距离最近一个能放行的窗口还有多少秒（>= 1）；放行时为 0。 */
  retryAfterSeconds: number;
  /** 本次请求后各窗口的计数；只用于服务端日志与测试，不进响应。 */
  counts: Record<RateLimitWindowKind, number>;
}

/** 对齐到窗口起点的时刻。 */
function windowStartMs(nowMs: number, windowMs: number): number {
  return Math.floor(nowMs / windowMs) * windowMs;
}

/**
 * 计一次额度并判定是否放行。
 *
 * 两个窗口都在同一个写事务里 UPSERT；先计数再判定，因此阈值 5 表示「前 5 次
 * 放行、第 6 次拒绝」。事务返回决策而不是抛错，保证被拒绝的请求也把计数提交
 * 下来（服务端日志能看到攻击/误配置的规模）。
 */
export async function consumeRateLimit(
  input: ConsumeRateLimitInput,
): Promise<RateLimitDecision> {
  const limits = input.limits ?? DEFAULT_RATE_LIMITS[input.kind];
  const nowMs = input.now.getTime();
  const bucketKey = rateLimitBucketKey(input.kind, input.clientKey);

  return input.db.transaction(async (tx) => {
    // 惰性清理：所有键的过期行都在这个写事务里顺手删掉。
    await tx
      .delete(rateLimitCounters)
      .where(lte(rateLimitCounters.expiresAt, input.now));

    const counts: Record<RateLimitWindowKind, number> = { minute: 0, hour: 0 };
    let retryAfterMs = 0;

    for (const windowKind of RATE_LIMIT_WINDOW_KINDS) {
      const config = limits[windowKind];
      const startMs = windowStartMs(nowMs, config.windowMs);
      const start = new Date(startMs);
      const expiresAt = new Date(startMs + config.windowMs);
      const where = and(
        eq(rateLimitCounters.clientKey, bucketKey),
        eq(rateLimitCounters.windowKind, windowKind),
        eq(rateLimitCounters.windowStart, start),
      );

      // BEGIN IMMEDIATE 已经持有写锁，先读再写不会与另一个请求交错。
      const [existing] = await tx
        .select({ count: rateLimitCounters.count })
        .from(rateLimitCounters)
        .where(where)
        .limit(1);
      const count = (existing?.count ?? 0) + 1;

      if (existing === undefined) {
        await tx.insert(rateLimitCounters).values({
          clientKey: bucketKey,
          windowKind,
          windowStart: start,
          count,
          expiresAt,
        });
      } else {
        await tx
          .update(rateLimitCounters)
          .set({ count })
          .where(where);
      }

      counts[windowKind] = count;
      if (count > config.max) {
        retryAfterMs = Math.max(retryAfterMs, expiresAt.getTime() - nowMs);
      }
    }

    if (retryAfterMs === 0) {
      return { allowed: true, retryAfterSeconds: 0, counts };
    }
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1_000)),
      counts,
    };
  });
}
