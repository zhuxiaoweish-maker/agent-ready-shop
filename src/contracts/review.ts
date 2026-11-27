/**
 * Review 的对外契约。v1 全量返回（D-07），仍然放在统一信封里。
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
