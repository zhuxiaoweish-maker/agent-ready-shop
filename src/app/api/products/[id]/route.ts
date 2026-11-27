/** GET /api/products/[id] —— 商品详情。 */
import { handleGetProduct } from '../../../../server/rest/products';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return handleGetProduct(request, context);
}
