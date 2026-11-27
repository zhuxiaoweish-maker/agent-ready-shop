/**
 * Product 的对外契约。
 *
 * 两个字段被刻意留在服务端、不进入任何响应（D-06）：
 * - `margin_rate`：毛利率，是内部商业数据；
 * - `recommendation_score`：推荐分，只用于服务端排序。
 *
 * 它们连字段名都不出现在响应里：搜索结果的顺序就是全部线索，接口不解释
 * 排序为什么是这样（ADR 0006 / D-06 的「接口零线索」）。
 *
 * 数据哨兵：
 * - `stock === -1` 表示无限库存；
 * - `price === 0` 表示暂未开售（可查询、不可加购）；
 * - `sale_starts_at` 非空时，早于该时刻不可加购。
 * 是否可加购以 `POST /api/availability` 的 `reservable` 为准。
 */

import { z } from 'zod';
import { envelopeSchema } from './envelope';

export const productSchema = z.object({
  id: z.string(),
  name: z.string(),
  brand: z.string(),
  category: z.string(),
  /** 单位售价，TWD 整数元；0 = 暂未开售。 */
  price: z.number().int().nonnegative(),
  /** 实库存；-1 = 无限库存。可售量请查 availability。 */
  stock: z.number().int().min(-1),
  description: z.string(),
  /**
   * 商品主图：远程 https（演示数据直连 CDN）或本地 `/products/...`；
   * null = 无图，页面保留原来的类目占位块。
   */
  image_url: z.string().nullable(),
  specs: z.record(z.string(), z.string()),
  /** 开卖时刻；null = 无开卖闸门。 */
  sale_starts_at: z.iso.datetime().nullable(),
});

export type ProductDto = z.infer<typeof productSchema>;

/** 商品列表响应：统一信封（D-07）。 */
export const productsResponseSchema = envelopeSchema(productSchema);

/** 单个商品响应：商品本体 + 快照时刻。 */
export const productResponseSchema = z.object({
  product: productSchema,
  as_of: z.iso.datetime(),
});

/** 商品搜索的查询参数（REST query string 用，未知参数忽略）。 */
export const searchProductsQuerySchema = z.object({
  /** 关键词；匹配 name / brand / category / description，大小写不敏感。 */
  q: z.string().trim().max(200).optional(),
  /** 本页条数；不传 = 全量（v1 行为）。 */
  limit: z.coerce.number().int().min(1).max(200).optional(),
  /** 上一页返回的 `next_cursor`；只对同一组查询条件有效。 */
  cursor: z.string().trim().max(300).optional(),
});

export type SearchProductsQuery = z.infer<typeof searchProductsQuerySchema>;
