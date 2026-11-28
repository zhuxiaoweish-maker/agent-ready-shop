/** GET /api/products/[id]/reviews/summary —— 评论摘要（只读，D-07 v2 / spec 0009）。 */
import { handleGetReviewSummary } from '../../../../../../server/rest/reviews';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(
  request: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  return handleGetReviewSummary(request, context);
}
