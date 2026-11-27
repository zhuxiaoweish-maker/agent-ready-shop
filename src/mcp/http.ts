/**
 * `/api/mcp` 的 HTTP 适配：把 Web Standard `Request` 交给官方 SDK 的
 * Streamable HTTP transport（无状态 + JSON 响应）。
 *
 * 为什么选 Streamable HTTP（ADR 0001）：面试方贴一个 URL 就能连上，
 * 不需要装 Node、改本地配置；REST 仍是事实来源，MCP 只是薄封装。
 *
 * 可选凭证：设置 `MCP_API_KEY` 后，请求必须带 `Authorization: Bearer <key>`。
 * 这只是把「渠道 = agent」的入口用凭证锁起来的占位实现；未设置时开放，
 * 便于本地演示与面试实测。渠道本身永远不由请求参数决定。
 */

import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { createServerDeps, type ServerDeps } from '../server/deps';
import { ApiError, errorResponse } from '../server/errors';
import { createAgentMcpServer } from './server';

/** 当 `MCP_API_KEY` 已配置时校验 Bearer 凭证；未配置则不拦截。 */
export function assertMcpCredential(
  request: Request,
  env: Readonly<Record<string, string | undefined>> = process.env,
): void {
  const expected = env.MCP_API_KEY?.trim();
  if (expected === undefined || expected === '') return;

  const authorization = request.headers.get('authorization') ?? '';
  if (authorization !== `Bearer ${expected}`) {
    throw new ApiError('UNAUTHORIZED', 'MCP 凭证无效');
  }
}

function withNoStore(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('cache-control', 'no-store');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/**
 * 处理一次 MCP HTTP 请求。
 *
 * `POST` 是完整的 JSON-RPC 往返（initialize / tools/list / tools/call）；
 * 无状态模式不需要 GET 的 SSE 流，GET/DELETE 交给框架返回 405。
 */
export async function handleMcpHttpRequest(
  request: Request,
  deps: ServerDeps = createServerDeps(),
): Promise<Response> {
  try {
    assertMcpCredential(request);
    if (request.method !== 'POST') {
      throw new ApiError('INVALID_INPUT', 'MCP 端点只接受 POST（Streamable HTTP）');
    }

    const server = createAgentMcpServer(deps);
    const transport = new WebStandardStreamableHTTPServerTransport({
      // 不生成 session id = 无状态；每次请求自包含。
      sessionIdGenerator: undefined,
      // 不用 SSE：工具都是请求/响应型，JSON 响应更省事也更好调试。
      enableJsonResponse: true,
    });

    await server.connect(transport);
    const response = await transport.handleRequest(request);
    return withNoStore(response);
  } catch (error) {
    return errorResponse(error);
  }
}
