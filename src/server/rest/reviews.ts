/**
 * `GET /api/products/[id]/reviews/summary` —— 评论摘要（D-07 v2 / spec 0009）。
 *
 * 只读端点：与 MCP 的 `get_review_summary` 共用 `getReviewSummary()` 与同一份
 * snake_case DTO；商品不存在 → 404 PRODUCT_NOT_FOUND，错误映射沿用 `errorResponse`。
 */

import { reviewSummaryResponseSchema } from '../../contracts';
import { createServerDeps, type ServerDeps } from '../deps';
import { errorResponse, jsonResponse } from '../errors';
import { getReviewSummary } from '../reviews';
import type { RouteContext } from './http';

export async function handleGetReviewSummary(
  request: Request,
  context: RouteContext<{ id: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const { id } = await context.params;
    const summary = await getReviewSummary(deps, id);
    return jsonResponse(reviewSummaryResponseSchema.parse(summary));
  } catch (error) {
    return errorResponse(error);
  }
}
