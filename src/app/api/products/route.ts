/**
 * GET /api/products —— 商品搜索（v1 默认全量返回，但响应是分页信封）。
 * 只用 Node runtime：数据库客户端是 libSQL（node 原生）。
 */
import { handleListProducts } from '../../../server/rest/products';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(request: Request): Promise<Response> {
  return handleListProducts(request);
}
