/**
 * 远程 MCP 服务（Streamable HTTP，无状态）。
 *
 * 每次 HTTP 请求构造一个 `McpServer` + transport：不保存会话，因此可以跑在
 * serverless / 多实例上。工具本身是无状态的薄封装，状态都在数据库里。
 *
 * 渠道：这个模块只服务 MCP 入口，所有写操作固定 `channel = 'agent'`。
 * REST 入口在 `src/server/rest/`，固定 `'web'`。渠道不来自请求参数。
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { createServerDeps, type ServerDeps } from '../server/deps';
import { normalizeError } from '../server/errors';
import { makeApiErrorBody } from '../contracts/errors';
import { AGENT_TOOLS } from './tools';

export const MCP_SERVER_INFO = {
  name: 'agent-ready-shop',
  version: '0.1.0',
} as const;

/**
 * 服务级说明：告诉任何连上来的 agent 三件事——渠道是 agent、不能付款、
 * 写工具要带幂等键。工具描述里还会逐条重复这些边界。
 */
const MCP_INSTRUCTIONS = [
  'Agent-Ready Shop 的远程 MCP。你以 AI 助理身份为顾客备货，渠道固定为 agent。',
  '你没有成交能力：不能替顾客下单或付款。建车后把 handoff_url 交给顾客，由顾客在网页点一次确认。',
  '写工具（create_cart / update_cart）必须带 idempotencyKey；重试时复用同一个值。',
  '价格与库存都是服务端实时计算的快照，响应里的 as_of 表示快照时刻。',
].join('\n');

/** 构造 MCP server；工具只在这里注册一次，测试也会连它来断言工具清单。 */
export function createAgentMcpServer(deps: ServerDeps = createServerDeps()): McpServer {
  const server = new McpServer(MCP_SERVER_INFO, { instructions: MCP_INSTRUCTIONS });

  for (const tool of AGENT_TOOLS) {
    server.registerTool(
      tool.name,
      {
        title: tool.title,
        description: tool.description,
        inputSchema: tool.inputSchema,
        annotations: tool.annotations,
      },
      async (args) => {
        try {
          const result = await tool.run(deps, args);
          return {
            content: [{ type: 'text' as const, text: JSON.stringify(result) }],
          };
        } catch (error) {
          // 工具错误也是数据：统一成与 REST 相同的 { error: { code, message } }，
          // agent 可以据此决定「改用别的参数」还是「告诉顾客」。
          const apiError = normalizeError(error);
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: JSON.stringify(makeApiErrorBody(apiError.code, apiError.message)),
              },
            ],
          };
        }
      },
    );
  }

  return server;
}
