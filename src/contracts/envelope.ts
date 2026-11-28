/**
 * 统一响应信封（D-07）。
 *
 * 契约从第一天就按分页设计：
 *
 *   { items: [...], total: 31, next_cursor: null, as_of: "..." }
 *
 * v2 商品搜索已打开分页（默认 limit 50、上限 200）：`total` 是过滤后总数，
 * `next_cursor` 在还有下一页时非 null。评论列表仍是全量返回（D-07 v2 不改
 * 评论分页），因此评论信封的 `next_cursor` 恒为 null。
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
  /** 下一页游标；`null` = 没有下一页。商品搜索按 limit 分页，评论列表仍是全量。 */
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
