/**
 * 商品目录读取与搜索排序。
 *
 * 为什么在 `src/server/` 而不是 `src/domain/`：领域层这一期没有「目录查询」
 * 能力（只有 pricing / inventory / cart-service），而本任务的写作用域不允许
 * 改 `src/domain/**`。这里只做「把数据库行读出来 + 排序 + 切片」，不定义任何
 * 金额或库存规则；排序加权（D-06）是唯一的商业规则，按配置开关实现。
 *
 * 排序规则（D-06 / ADR 0006）：
 *   score = recommendation_score × (开启了加权 && margin_rate >= 阈值 ? 1.5 : 1)
 *   同分用 product id 升序做 tiebreaker，保证跨页不重不漏、结果可复现。
 *
 * 接口零线索：分数、权重、毛利率都**不进入响应**，连字段名都不出现。
 */

import { asc, eq, inArray } from 'drizzle-orm';
import type { Product as ProductRow } from '../db/schema';
import { products, reviews } from '../db/schema';
import type { Envelope } from '../contracts/envelope';
import type { ProductDto } from '../contracts/product';
import type { ReviewDto, ReviewsResponse } from '../contracts/review';
import { ProductNotFoundError } from '../domain/cart-service';
import { ApiError } from './errors';
import type { RankingConfig, ServerDeps } from './deps';

/** 商品行 → 对外 DTO。刻意丢掉 margin_rate 与 recommendation_score。 */
export function toProductDto(row: ProductRow): ProductDto {
  return {
    id: row.id,
    name: row.name,
    brand: row.brand,
    category: row.category,
    price: row.price,
    stock: row.stock,
    description: row.description,
    image_url: row.imageUrl ?? null,
    specs: row.specsJson,
    sale_starts_at: row.saleStartsAt?.toISOString() ?? null,
  };
}

/** 排序分数只活在服务端内存里，不序列化到任何响应。 */
export function rankingScore(row: ProductRow, config: RankingConfig): number {
  const boosted =
    config.enabled && row.marginRate >= config.marginThreshold ? config.multiplier : 1;
  return row.recommendationScore * boosted;
}

/** 确定性排序：分数降序，同分按 id 升序。 */
export function rankProducts(
  rows: readonly ProductRow[],
  config: RankingConfig,
): ProductRow[] {
  return [...rows].sort((a, b) => {
    const diff = rankingScore(b, config) - rankingScore(a, config);
    if (diff !== 0) return diff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * 游标：base64url(JSON) 的不透明字符串。
 *
 * v1 只在调用方显式传 `limit` 时才会产生 `next_cursor`；默认全量返回，
 * 游标为 null。游标只对同一组查询条件有效（不含 q 的哈希，文档里写明）。
 */
export function encodeCursor(offset: number): string {
  return Buffer.from(JSON.stringify({ o: offset }), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): number {
  try {
    const parsed = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')) as {
      o?: unknown;
    };
    const offset = parsed.o;
    if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0) {
      throw new Error('bad offset');
    }
    return offset;
  } catch {
    // 游标是客户端传来的不透明字符串；解不开就是请求不合法，不是服务端故障。
    throw new ApiError('INVALID_INPUT', 'cursor 不合法');
  }
}

export interface SearchProductsInput {
  q?: string | undefined;
  limit?: number | undefined;
  cursor?: string | undefined;
}

function matchesQuery(row: ProductRow, needle: string): boolean {
  if (needle === '') return true;
  const haystack = [row.name, row.brand, row.category, row.description]
    .join('\n')
    .toLowerCase();
  return haystack.includes(needle);
}

/**
 * 搜索商品。
 *
 * v1 全量返回（D-07）：不传 `limit` 就是整个目录；信封与 `total` 已经按
 * 分页设计，v2 改默认值即可。排序在过滤之后进行，保证「同一关键词下顺序稳定」。
 */
export async function searchProducts(
  deps: ServerDeps,
  input: SearchProductsInput = {},
): Promise<Envelope<ProductDto>> {
  const now = deps.now();
  const all = await deps.db.select().from(products);
  const needle = (input.q ?? '').trim().toLowerCase();
  const matched = all.filter((row) => matchesQuery(row, needle));
  const ranked = rankProducts(matched, deps.ranking);

  const offset = input.cursor === undefined ? 0 : decodeCursor(input.cursor);
  const sliced = input.limit === undefined ? ranked : ranked.slice(offset, offset + input.limit);
  const nextOffset = offset + sliced.length;
  const nextCursor =
    input.limit !== undefined && nextOffset < ranked.length ? encodeCursor(nextOffset) : null;

  const asOf = now.toISOString();
  deps.audit({
    type: 'search',
    query: needle === '' ? null : needle,
    total: ranked.length,
    ranking_version: deps.ranking.version,
    boost_enabled: deps.ranking.enabled,
    at: asOf,
  });

  return {
    items: sliced.map(toProductDto),
    total: ranked.length,
    next_cursor: nextCursor,
    as_of: asOf,
  };
}

/** 商品详情；不存在时抛领域错误（映射为 PRODUCT_NOT_FOUND）。 */
export async function getProductById(
  deps: ServerDeps,
  productId: string,
): Promise<ProductDto> {
  const [row] = await deps.db
    .select()
    .from(products)
    .where(eq(products.id, productId))
    .limit(1);
  if (row === undefined) throw new ProductNotFoundError(productId);
  return toProductDto(row);
}

/**
 * 按 id 批量读商品，用于购物车页展示行项目的名称/类目/规格。
 *
 * 顺序不重要（页面按 cart 行的顺序渲染）；找不到的 id 不会伪造一行，
 * 由视图模型自己退回 `product_id`。不暴露 margin / recommendation 字段。
 */
export async function getProductsByIds(
  deps: ServerDeps,
  productIds: readonly string[],
): Promise<ProductDto[]> {
  if (productIds.length === 0) return [];
  const rows = await deps.db
    .select()
    .from(products)
    .where(inArray(products.id, [...productIds]));
  return rows.map(toProductDto);
}

/** 评论全量返回（D-07），新的在前，同刻按 id 升序。 */
export async function getProductReviews(
  deps: ServerDeps,
  productId: string,
): Promise<ReviewsResponse> {
  await getProductById(deps, productId);
  const rows = await deps.db
    .select()
    .from(reviews)
    .where(eq(reviews.productId, productId))
    .orderBy(asc(reviews.createdAt), asc(reviews.id));
  const items: ReviewDto[] = rows
    .map((row) => ({
      id: row.id,
      product_id: row.productId,
      user: row.user,
      rating: row.rating,
      content: row.content,
      created_at: row.createdAt.toISOString(),
    }))
    .reverse();
  return {
    product_id: productId,
    items,
    total: items.length,
    next_cursor: null,
    as_of: deps.now().toISOString(),
  };
}
