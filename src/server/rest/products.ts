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
  for (const key of ['q', 'limit', 'cursor'] as const) {
    const value = url.searchParams.get(key);
    if (value !== null && value !== '') result[key] = value;
  }
  return result;
}

/**
 * 搜索商品。v1 默认全量返回，但响应结构已经按分页信封设计（D-07）。
 * 排序是服务端的推荐排序，响应里不暴露分数与加权（D-06）。
 */
export async function handleListProducts(
  request: Request,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const query = parseWith(searchProductsQuerySchema, queryObject(new URL(request.url)));
    const result = await searchProducts(deps, query);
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
