/** POST /api/handoffs/[token]/confirm —— 唯一成交入口，只接受网页来源。 */
import { handleConfirmHandoff } from '../../../../../server/rest/handoffs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(
  request: Request,
  context: { params: Promise<{ token: string }> },
): Promise<Response> {
  return handleConfirmHandoff(request, context);
}
