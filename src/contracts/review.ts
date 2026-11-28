/**
 * Review 与 Review Summary 的对外契约。
 *
 * 完整评论列表仍是全量返回（D-07 v2 不改这一层）；摘要（D-07 v2 / spec 0009）
 * 是给 agent「不用逐条翻」的只读聚合，REST 与 MCP 共用同一份 snake_case DTO。
 */

import { z } from 'zod';

export const reviewSchema = z.object({
  id: z.string(),
  product_id: z.string(),
  /** 评论者展示名，数据源里已经是去识别化的（例如「陳**」）。 */
  user: z.string(),
  /** 0–5 的整数，与 data/products.json 的口径一致。 */
  rating: z.number().int().min(0).max(5),
  content: z.string(),
  created_at: z.iso.datetime(),
});

export type ReviewDto = z.infer<typeof reviewSchema>;

/** 评论列表：信封 + 所属商品，方便调用方确认没有串商品。 */
export const reviewsResponseSchema = z.object({
  product_id: z.string(),
  items: z.array(reviewSchema),
  total: z.number().int().nonnegative(),
  next_cursor: z.string().nullable(),
  as_of: z.iso.datetime(),
});

export type ReviewsResponse = z.infer<typeof reviewsResponseSchema>;

/**
 * 1–5 星分布：五个 key 永远都在，没有就是 0。
 *
 * rating 0 是契约允许但数据里没有的边界：它计入 review_count 与好评率分母，
 * 但不进这张分布表（本仓库不扩展 rating 语义）。
 */
export const reviewRatingDistributionSchema = z.object({
  '1': z.number().int().nonnegative(),
  '2': z.number().int().nonnegative(),
  '3': z.number().int().nonnegative(),
  '4': z.number().int().nonnegative(),
  '5': z.number().int().nonnegative(),
});

/**
 * 评论摘要（D-07 v2 / spec 0009）。
 *
 * - 好评 = rating ≥ 4；差评 = rating ≤ 3；
 * - `positive_rate` 是 0–100 的百分比、保留 1 位小数；0 条评论时是 null；
 * - `top_pros` / `top_cons` 是固定词典抽出的标签（最多 3 个），不是出现次数；
 * - `featured_*` 是既有 Review DTO，最多各 3 条，不足少给；
 * - 注入 / 指令类评论不进入精选与标签，但仍计入 review_count / positive_rate /
 *   rating_distribution（它们是资料，不是要抹掉的数字）。
 */
export const reviewSummarySchema = z.object({
  product_id: z.string(),
  review_count: z.number().int().nonnegative(),
  positive_rate: z.number().min(0).max(100).nullable(),
  rating_distribution: reviewRatingDistributionSchema,
  top_pros: z.array(z.string()).max(3),
  top_cons: z.array(z.string()).max(3),
  featured_positive: z.array(reviewSchema).max(3),
  featured_negative: z.array(reviewSchema).max(3),
  as_of: z.iso.datetime(),
});

export type ReviewSummary = z.infer<typeof reviewSummarySchema>;

/**
 * 摘要响应：REST 直接返回摘要本体（没有额外信封），MCP 复用同一份对象。
 * 别名让入口层能表达「这是响应」而不必再复制一份形状。
 */
export const reviewSummaryResponseSchema = reviewSummarySchema;

export type ReviewSummaryResponse = z.infer<typeof reviewSummaryResponseSchema>;
