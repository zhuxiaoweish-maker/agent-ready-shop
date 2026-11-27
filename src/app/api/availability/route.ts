/** POST /api/availability —— 批量查询可售量（返回 available + as_of）。 */
import { handleCheckAvailability } from '../../../server/rest/availability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleCheckAvailability(request);
}
