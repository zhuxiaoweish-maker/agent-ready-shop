/**
 * 统一响应信封（D-07）。
 *
 * v1 商品与评论全量返回，但契约从第一天就按分页设计：
 *
 *   { items: [...], total: 31, next_cursor: null, as_of: "..." }
 *
 * v2 打开分页时只改「默认 limit」与 `next_cursor` 的取值，不破坏契约。
 *
 * `as_of` 是服务端生成这份快照的时刻（ISO 8601，UTC）。前端与 agent 都必须
 * 把它当作「这份数据的新鲜度」，而不是相信本地时钟。
 *
 * 金额字段一律是 TWD 整数元，且只能来自 `src/domain/pricing.ts` 的 `quote()`；
 * 信封本身不携带任何金额。
 */

import { z } from 'zod';

/** 本仓库对外时间格式的唯一约定：`Date#toISOString()`。 */
export const isoDateTimeSchema = z.iso.datetime();

export const envelopeMetaSchema = z.object({
  /** 过滤后的总条数（不是本页条数）。 */
  total: z.number().int().nonnegative(),
  /** 下一页游标；`null` = 没有下一页。v1 默认全量返回，因此通常是 null。 */
  next_cursor: z.string().nullable(),
  /** 快照时刻（ISO 8601，UTC）。 */
  as_of: isoDateTimeSchema,
});

/**
 * 任意列表响应的信封。
 *
 * 用法：`envelopeSchema(productSchema)`。
 */
export function envelopeSchema<Item extends z.ZodType>(item: Item) {
  return envelopeMetaSchema.extend({ items: z.array(item) });
}

export interface Envelope<T> {
  items: T[];
  total: number;
  next_cursor: string | null;
  as_of: string;
}

/** 构造信封；`asOf` 必须是已经取好的 ISO 字符串，避免读两次时钟。 */
export function makeEnvelope<T>(
  items: readonly T[],
  total: number,
  asOf: string,
  nextCursor: string | null = null,
): Envelope<T> {
  return { items: [...items], total, next_cursor: nextCursor, as_of: asOf };
}
