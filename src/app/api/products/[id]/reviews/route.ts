/** GET /api/products/[id]/reviews —— 评论全量返回（D-07）。 */
import { handleGetProductReviews } from '../../../../../server/rest/products';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return handleGetProductReviews(request, context);
}
