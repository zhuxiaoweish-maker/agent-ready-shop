/** GET /api/handoffs/[token] —— 交接链接预览（含新报价 / 已成交订单）。 */
import { handleGetHandoff } from '../../../../server/rest/handoffs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function GET(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  return handleGetHandoff(request, context);
}
