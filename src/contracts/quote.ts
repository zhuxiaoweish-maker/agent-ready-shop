/**
 * Quote 的对外契约（ADR 0003 / 0005）。
 *
 * 这里只做「序列化形状」的定义，**不重新计算任何金额**：所有数字都来自
 * `src/domain/pricing.ts` 的 `quote()`，本层只负责把 camelCase 映射成
 * 对外 snake_case，并补上快照 id。
 *
 * 符号约定与定价层一致，不要在这里翻转：
 * - `shipping` 负数记账：0 = 免运，-100 = 向顾客收取 NT$100。
 *   展示运费时取 `-shipping`。
 * - `threshold_discount`、`agent_discount` 是正数折扣额。
 * - 恒等式：`subtotal = threshold_discount + shipping + agent_discount + total`。
 *
 * 报价有效期 30 分钟（由 `quote()` 给出 `expires_at`）。确认成交时必须基于
 * 未过期的报价，否则返回 `QUOTE_EXPIRED`。
 */

import { z } from 'zod';

export const quoteSchema = z.object({
  /** 报价快照 id；`null` 表示这是一个即时计算、尚未落库的报价。 */
  id: z.string().nullable(),
  /** 折前商品金额。 */
  subtotal: z.number().int().nonnegative(),
  /** A 满千折百的折扣额（正数）。 */
  threshold_discount: z.number().int().nonnegative(),
  /** B 运费，负数记账：0 = 免运，-100 = 收取 NT$100。 */
  shipping: z.number().int().nonpositive(),
  /** C AI 渠道 95 折的折扣额（正数）。 */
  agent_discount: z.number().int().nonnegative(),
  /** 应付总额。 */
  total: z.number().int().nonnegative(),
  /** 报价时刻（ISO 8601，UTC）。 */
  as_of: z.iso.datetime(),
  /** 报价失效时刻（ISO 8601，UTC）。 */
  expires_at: z.iso.datetime(),
});

export type QuoteDto = z.infer<typeof quoteSchema>;
