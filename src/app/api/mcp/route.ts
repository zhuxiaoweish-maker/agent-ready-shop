/**
 * /api/mcp —— 远程 MCP（Streamable HTTP，无状态）。
 *
 * 这是 agent 的唯一入口；REST 的公开端点是网页入口。渠道因此由入口判定：
 * 本路径下所有写操作都是 channel = agent，且没有参数可以覆盖它。
 */
import { handleMcpHttpRequest } from '../../../mcp/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export function POST(request: Request): Promise<Response> {
  return handleMcpHttpRequest(request);
}
