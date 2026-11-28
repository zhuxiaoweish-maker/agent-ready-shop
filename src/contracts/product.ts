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

/**
 * 商品搜索的分页常数：REST query 与 MCP args 共用，避免两边各写一组魔术数字。
 *
 * D-07 v2：默认 50、上限 200。默认值只在入口 schema 补，服务层的 `limit` 是必填，
 * 没有「不传 = 全量」的退路（旧调用方必须显式给上限）。
 */
export const DEFAULT_PRODUCT_LIMIT = 50;
export const MAX_PRODUCT_LIMIT = 200;

/**
 * 价格区间校验：两端都给时，下界不能大于上界。
 *
 * 单一判定收在这里：REST query schema 用它做 superRefine（400 INVALID_INPUT），
 * `searchProducts()` 服务层也再判一次。MCP 不在 args schema 里做这个校验——
 * SDK 会在 handler 之前执行完整 schema，schema 层的业务错误会变成协议层错误，
 * 与 REST 的 400 不一致；放服务层后 MCP 也回同一个 `{ error: INVALID_INPUT }`。
 */
export function priceRangeIssue(
  priceMin: number | undefined,
  priceMax: number | undefined,
): string | null {
  if (priceMin !== undefined && priceMax !== undefined && priceMin > priceMax) {
    return 'price_min 不能大于 price_max';
  }
  return null;
}

/**
 * 商品搜索的查询参数（REST query string 用，未知参数忽略）。
 *
 * 过滤条件之间是 AND；`category` 是精确匹配，不是模糊/前缀匹配。
 * `in_stock` 只接受字面量 `true` / `false`：刻意不用 `z.coerce.boolean()`，
 * 因为 `Boolean("false") === true` 会把 false 静默解成 true。
 */
export const searchProductsQuerySchema = z
  .object({
    /** 关键词；匹配 name / brand / category / description，大小写不敏感。 */
    q: z.string().trim().max(200).optional(),
    /** 分类精确匹配；未知分类回空结果，不是错误。 */
    category: z.string().trim().max(100).optional(),
    /** 价格下界（含），TWD 整数元。 */
    price_min: z.coerce.number().int().min(0).optional(),
    /** 价格上界（含），TWD 整数元。 */
    price_max: z.coerce.number().int().min(0).optional(),
    /** 有货 = stock <> 0（含 -1 无限库存哨兵）；无货 = stock = 0。不扣预留。 */
    in_stock: z
      .enum(['true', 'false'])
      .transform((value) => value === 'true')
      .optional(),
    /** 本页条数；默认 50、上限 200。 */
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(MAX_PRODUCT_LIMIT)
      .default(DEFAULT_PRODUCT_LIMIT),
    /** 上一页返回的 `next_cursor`；只对同一组查询条件有效。 */
    cursor: z.string().trim().max(300).optional(),
  })
  .superRefine((value, ctx) => {
    const issue = priceRangeIssue(value.price_min, value.price_max);
    if (issue !== null) {
      ctx.addIssue({ code: 'custom', message: issue, path: ['price_max'] });
    }
  });

export type SearchProductsQuery = z.infer<typeof searchProductsQuerySchema>;
