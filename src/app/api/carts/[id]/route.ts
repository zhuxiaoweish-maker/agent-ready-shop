/** GET /api/carts/[id] 取车（含重新报价）；PATCH /api/carts/[id] 改车。 */
import { handleGetCart, handleUpdateCart } from '../../../../server/rest/carts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return handleGetCart(request, context);
}

export function PATCH(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return handleUpdateCart(request, context);
}
