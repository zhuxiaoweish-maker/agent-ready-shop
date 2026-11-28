/**
 * 商品目录读取与搜索排序。
 *
 * 为什么在 `src/server/` 而不是 `src/domain/`：领域层这一期没有「目录查询」
 * 能力（只有 pricing / inventory / cart-service），而本任务的写作用域不允许
 * 改 `src/domain/**`。这里只做「按条件查出这一页商品」，不定义任何金额或
 * 库存规则；排序加权（D-06）是唯一的商业规则，按 deps.ranking 的配置开关实现。
 *
 * 排序规则（D-06 / ADR 0006）：
 *   score = recommendation_score × (开启了加权 && margin_rate >= 阈值 ? 倍率 : 1)
 *   同分用 product id 升序做 tiebreaker，保证跨页不重不漏、结果可复现。
 * v2 把这条规则下推成 SQL 的 ORDER BY，不再把整表读进 Node 排序。
 *
 * 接口零线索：分数、权重、毛利率都**不进入响应**，连字段名都不出现。
 */

import { and, asc, count, desc, eq, gte, inArray, lte, sql, type SQL } from 'drizzle-orm';
import type { Product as ProductRow, Review as ReviewRow } from '../db/schema';
import { products, reviews } from '../db/schema';
import type { Envelope } from '../contracts/envelope';
import { priceRangeIssue, type ProductDto } from '../contracts/product';
import type { ReviewDto, ReviewsResponse } from '../contracts/review';
import { ProductNotFoundError } from '../domain/cart-service';
import { ApiError } from './errors';
import type { ServerDeps } from './deps';

/** 商品行 → 对外 DTO。刻意丢掉 margin_rate 与 recommendation_score。 */
export function toProductDto(row: ProductDtoSource): ProductDto {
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

/** 评论行 → 对外 DTO（REST 评论列表与摘要共用同一份映射）。 */
export function toReviewDto(row: ReviewRow): ReviewDto {
  return {
    id: row.id,
    product_id: row.productId,
    user: row.user,
    rating: row.rating,
    content: row.content,
    created_at: row.createdAt.toISOString(),
  };
}

/**
 * 搜索结果只取这几列：`margin_rate` / `recommendation_score` 只出现在 SQL 的
 * WHERE / ORDER BY 里，不进入 SELECT 的对外栏位，也不进 Node 内存。
 */
const PRODUCT_LIST_COLUMNS = {
  id: products.id,
  name: products.name,
  brand: products.brand,
  category: products.category,
  price: products.price,
  stock: products.stock,
  description: products.description,
  imageUrl: products.imageUrl,
  specsJson: products.specsJson,
  saleStartsAt: products.saleStartsAt,
} as const;

/** toProductDto 需要的最小行形状（整行也兼容）。 */
export type ProductDtoSource = Pick<ProductRow, keyof typeof PRODUCT_LIST_COLUMNS>;

/**
 * 游标：base64url(JSON) 的不透明字符串，内容仍是 offset。
 *
 * v2 默认分页，最后一页 / 空页 / offset 超过 total 时 `next_cursor = null`。
 * 游标只对同一组查询条件有效（不含 q / category / 价格的哈希，文档里写明）；
 * 换条件时调用方必须从第一页重来。offset 分页在并发增删下可能重复或漏项，
 * 这是 D-07 已接受的取舍。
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
  category?: string | undefined;
  priceMin?: number | undefined;
  priceMax?: number | undefined;
  inStock?: boolean | undefined;
  /** 必填：服务层不兜底「undefined = 全量」，默认值只补在入口 schema。 */
  limit: number;
  cursor?: string | undefined;
}

/**
 * 搜索商品。
 *
 * D-07 v2 的性能修复：COUNT 与分页查询共用同一组 WHERE，ORDER BY / LIMIT /
 * OFFSET 全部在 SQL 完成；不再 `SELECT` 全表进 Node 再过滤、排序、切片。
 * `total` 是过滤后的总数，`next_cursor` 仍是 offset 的不透明编码。
 *
 * 审计保留（D-06）：只记 total / ranking version / boost 开关，不进响应。
 * `as_of` 一次请求只读一次时钟。
 */
export async function searchProducts(
  deps: ServerDeps,
  input: SearchProductsInput,
): Promise<Envelope<ProductDto>> {
  // 价格区间是业务错误（min > max），放在服务层才能让 REST 与 MCP 都是
  // INVALID_INPUT，而不是 MCP 在协议层先报错（见 contracts/product.ts）。
  const priceIssue = priceRangeIssue(input.priceMin, input.priceMax);
  if (priceIssue !== null) throw new ApiError('INVALID_INPUT', priceIssue);

  const now = deps.now();
  const offset = input.cursor === undefined ? 0 : decodeCursor(input.cursor);
  const needle = (input.q ?? '').trim().toLowerCase();
  const category = input.category?.trim();

  const conditions: SQL[] = [];
  if (needle !== '') {
    // 与旧 JS 行为一致：name / brand / category / description 拼成一段文本做
    // 大小写不敏感子串匹配。SQLite 的 lower() 只处理 ASCII 大小写，中文没有
    // 大小写；既有测试覆盖的品牌 / 名称案例以它为准。
    conditions.push(
      sql`instr(lower(${products.name} || char(10) || ${products.brand} || char(10) || ${products.category} || char(10) || ${products.description}), ${needle}) > 0`,
    );
  }
  if (category !== undefined && category !== '') {
    conditions.push(eq(products.category, category));
  }
  if (input.priceMin !== undefined) {
    conditions.push(gte(products.price, input.priceMin));
  }
  if (input.priceMax !== undefined) {
    conditions.push(lte(products.price, input.priceMax));
  }
  if (input.inStock !== undefined) {
    // 原始库存口径：-1 是无限库存哨兵，因此 stock <> 0 都算有货；
    // 不扣预留（要扣预留的可售量走 check_availability）。
    conditions.push(
      input.inStock ? sql`${products.stock} <> 0` : eq(products.stock, 0),
    );
  }
  const where = conditions.length === 0 ? undefined : and(...conditions);

  const [countRow] = await deps.db
    .select({ value: count() })
    .from(products)
    .where(where);
  const total = Number(countRow?.value ?? 0);

  // 排序仍是 D-06 的推荐序；倍率 / 阈值来自 deps.ranking，不硬编码。
  // 加权关闭时 CASE 恒为 1，等价于裸 recommendation_score。
  const boostFlag = deps.ranking.enabled ? 1 : 0;
  const score = sql`${products.recommendationScore} * CASE WHEN ${boostFlag} = 1 AND ${products.marginRate} >= ${deps.ranking.marginThreshold} THEN ${deps.ranking.multiplier} ELSE 1 END`;

  const rows = await deps.db
    .select(PRODUCT_LIST_COLUMNS)
    .from(products)
    .where(where)
    .orderBy(desc(score), asc(products.id))
    .limit(input.limit)
    .offset(offset);

  const nextOffset = offset + rows.length;
  const nextCursor = nextOffset < total ? encodeCursor(nextOffset) : null;
  const asOf = now.toISOString();

  deps.audit({
    type: 'search',
    query: needle === '' ? null : needle,
    total,
    ranking_version: deps.ranking.version,
    boost_enabled: deps.ranking.enabled,
    at: asOf,
  });

  return {
    items: rows.map(toProductDto),
    total,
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
  const items: ReviewDto[] = rows.map(toReviewDto).reverse();
  return {
    product_id: productId,
    items,
    total: items.length,
    next_cursor: null,
    as_of: deps.now().toISOString(),
  };
}
