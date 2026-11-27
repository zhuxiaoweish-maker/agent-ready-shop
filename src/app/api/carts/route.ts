/** POST /api/carts —— 建车 + 立即 24h 硬预留；必须带 Idempotency-Key。 */
import { handleCreateCart } from '../../../server/rest/carts';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleCreateCart(request);
}
