/**
 * `GET /api/products`、`GET /api/products/[id]`、`GET /api/products/[id]/reviews`
 *
 * 全部是公开只读端点，渠道固定 web（渠道不进商品读取，但入口在 REST 层）。
 */

import {
  productResponseSchema,
  productsResponseSchema,
  reviewsResponseSchema,
  searchProductsQuerySchema,
} from '../../contracts';
import { getProductById, getProductReviews, searchProducts } from '../catalog';
import { createServerDeps, type ServerDeps } from '../deps';
import { errorResponse, jsonResponse, parseWith } from '../errors';
import type { RouteContext } from './http';

function queryObject(url: URL): Record<string, string> {
  const result: Record<string, string> = {};
  for (const key of [
    'q',
    'category',
    'price_min',
    'price_max',
    'in_stock',
    'limit',
    'cursor',
  ] as const) {
    const value = url.searchParams.get(key);
    // 空字串视同未传；未知参数沿用现状忽略。
    if (value !== null && value !== '') result[key] = value;
  }
  return result;
}

/**
 * 搜索商品。D-07 v2：默认 `limit=50`、上限 200，支持 category / 价格 / 有货
 * 过滤与 offset 游标分页；排序是服务端的推荐排序，响应里不暴露分数与加权（D-06）。
 *
 * `in_stock` 由 query schema 明确只接受 "true" / "false"；其他值 → INVALID_INPUT。
 */
export async function handleListProducts(
  request: Request,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const query = parseWith(searchProductsQuerySchema, queryObject(new URL(request.url)));
    const result = await searchProducts(deps, {
      q: query.q,
      category: query.category,
      priceMin: query.price_min,
      priceMax: query.price_max,
      inStock: query.in_stock,
      limit: query.limit,
      cursor: query.cursor,
    });
    return jsonResponse(productsResponseSchema.parse(result));
  } catch (error) {
    return errorResponse(error);
  }
}

/** 单个商品；不存在 → PRODUCT_NOT_FOUND。 */
export async function handleGetProduct(
  request: Request,
  context: RouteContext<{ id: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const { id } = await context.params;
    const product = await getProductById(deps, id);
    return jsonResponse(
      productResponseSchema.parse({ product, as_of: deps.now().toISOString() }),
    );
  } catch (error) {
    return errorResponse(error);
  }
}

/** 某个商品的评论；v1 全量返回（D-07）。 */
export async function handleGetProductReviews(
  request: Request,
  context: RouteContext<{ id: string }>,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const { id } = await context.params;
    const result = await getProductReviews(deps, id);
    return jsonResponse(reviewsResponseSchema.parse(result));
  } catch (error) {
    return errorResponse(error);
  }
}
