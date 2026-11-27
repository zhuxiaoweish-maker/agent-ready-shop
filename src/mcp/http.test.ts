/**
 * `/api/mcp` 的入口约束：可选 Bearer 凭证 + 只接受 POST。
 *
 * 凭证只用于把「agent 入口」锁起来，**不参与渠道判定**：渠道永远是 agent。
 */

import { describe, expect, it } from 'vitest';
import { createTestHarness } from '../server/testing';
import { assertMcpCredential, handleMcpHttpRequest } from './http';

describe('MCP 入口', () => {
  it('未配置 MCP_API_KEY 时放行；配置后必须是正确的 Bearer', () => {
    const request = new Request('https://shop.test/api/mcp', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    });

    expect(() => assertMcpCredential(request, {})).not.toThrow();

    const env = { MCP_API_KEY: 'secret-key' };
    expect(() => assertMcpCredential(request, env)).toThrowError(/凭证无效/);

    const wrong = new Request('https://shop.test/api/mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer wrong' },
    });
    expect(() => assertMcpCredential(wrong, env)).toThrowError(/凭证无效/);

    const right = new Request('https://shop.test/api/mcp', {
      method: 'POST',
      headers: { authorization: 'Bearer secret-key' },
    });
    expect(() => assertMcpCredential(right, env)).not.toThrow();
  });

  it('非 POST 请求直接拒绝（无状态模式不使用 GET SSE）', async () => {
    const h = await createTestHarness();
    try {
      const response = await handleMcpHttpRequest(
        new Request('https://shop.test/api/mcp', { method: 'GET' }),
        h.deps,
      );
      expect(response.status).toBe(400);
      const body = (await response.json()) as { error: { code: string } };
      expect(body.error.code).toBe('INVALID_INPUT');
    } finally {
      await h.close();
    }
  });
});
