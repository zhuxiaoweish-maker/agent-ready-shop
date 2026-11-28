/**
 * 评论摘要用例（D-07 v2 / spec 0009）。
 *
 * 只读：先确认商品存在（不存在 → PRODUCT_NOT_FOUND，沿用既有领域错误与
 * REST / MCP 的错误映射），再读该商品的评论、套 domain 的纯函数。
 *
 * `as_of` 只读一次时钟；摘要的排序与标签抽取都不含随机、不含 LLM，
 * 同一份输入与同一时刻得到同一份摘要。
 *
 * 这里**不**做统计聚合的 SQL 下推：本轮的摘要是每次请求现算，单商品评论量
 * 很小；若未来单商品评论上万，再考虑物化 / 缓存（spec 0009 Out of Scope）。
 */

import { eq } from 'drizzle-orm';
import type { ReviewSummary } from '../contracts/review';
import { reviews } from '../db/schema';
import { summarizeReviews } from '../domain/review-summary';
import { getProductById, toReviewDto } from './catalog';
import type { ServerDeps } from './deps';

/**
 * 取某个商品的评论摘要。
 *
 * 商品存在但没有评论不是错误：返回 200 + 空摘要（positive_rate null、
 * 分布全 0、所有文字字段空数组）。完整评论列表仍由 `getProductReviews()` 提供。
 */
export async function getReviewSummary(
  deps: ServerDeps,
  productId: string,
): Promise<ReviewSummary> {
  // 不存在时抛 ProductNotFoundError → PRODUCT_NOT_FOUND（404）。
  await getProductById(deps, productId);

  // 只读这一个商品，走 reviews_product_idx，不扫全表。
  const rows = await deps.db
    .select()
    .from(reviews)
    .where(eq(reviews.productId, productId));

  // 一次请求只读一次时钟；摘要的 as_of 与统计来自同一份快照。
  const asOf = deps.now().toISOString();

  return summarizeReviews(rows.map(toReviewDto), asOf, productId);
}
