/** POST /api/handoffs/[token]/cancel —— 取消成交（30 分钟窗口），只接受网页来源。 */
import { handleCancelHandoff } from '../../../../../server/rest/handoffs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  return handleCancelHandoff(request, context);
}
