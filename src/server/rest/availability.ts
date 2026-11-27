/**
 * `POST /api/availability`：批量查询可售量。
 *
 * 与 MCP 的 `check_availability` 共用 `src/server/availability.ts`，
 * 底层是领域层唯一的 `getAvailableQtyFor()`。`as_of` 与 `available` 都来自那里。
 */

import {
  availabilityResponseSchema,
  checkAvailabilityRequestSchema,
} from '../../contracts';
import { getAvailability } from '../availability';
import { createServerDeps, type ServerDeps } from '../deps';
import { errorResponse, jsonResponse, parseWith, readJsonBody } from '../errors';

export async function handleCheckAvailability(
  request: Request,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    const body = parseWith(
      checkAvailabilityRequestSchema,
      await readJsonBody(request),
    );
    const result = await getAvailability(deps, body.product_ids);
    return jsonResponse(availabilityResponseSchema.parse(result));
  } catch (error) {
    return errorResponse(error);
  }
}
