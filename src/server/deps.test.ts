import { describe, expect, it } from 'vitest';
import { DEFAULT_BASE_URL, baseUrlFromEnv } from './deps';

/** 测试用 env：补齐 Next 类型里必需的 NODE_ENV，其余按需覆盖。 */
function envOf(values: Partial<NodeJS.ProcessEnv>): NodeJS.ProcessEnv {
  return { NODE_ENV: 'test', ...values };
}

describe('baseUrlFromEnv()：站点根地址的解析顺序', () => {
  it('显式 PUBLIC_BASE_URL 优先，并去掉尾斜杠', () => {
    expect(baseUrlFromEnv(envOf({ PUBLIC_BASE_URL: 'https://shop.example.com/' }))).toBe(
      'https://shop.example.com',
    );
  });

  it('没有显式配置时，用 Vercel 注入的生产域名兜底', () => {
    expect(
      baseUrlFromEnv(
        envOf({ VERCEL_PROJECT_PRODUCTION_URL: 'agent-ready-shop.vercel.app' }),
      ),
    ).toBe('https://agent-ready-shop.vercel.app');
  });

  it('预览/匿名部署用 VERCEL_URL 兜底（生产域名不存在时）', () => {
    expect(baseUrlFromEnv(envOf({ VERCEL_URL: 'flying-dune-7jqdbdg.tmp.now' }))).toBe(
      'https://flying-dune-7jqdbdg.tmp.now',
    );
  });

  it('生产域名的优先级高于本次部署 URL', () => {
    expect(
      baseUrlFromEnv(
        envOf({
          VERCEL_PROJECT_PRODUCTION_URL: 'shop.example.com',
          VERCEL_URL: 'preview-abc.vercel.app',
        }),
      ),
    ).toBe('https://shop.example.com');
  });

  it('显式配置为空串时继续往下兜底，最终落到本地默认值', () => {
    expect(baseUrlFromEnv(envOf({ PUBLIC_BASE_URL: '   ' }))).toBe(DEFAULT_BASE_URL);
  });

  it('不修改 process.env 之外的东西，也不对显式值补 https（显式值原样使用）', () => {
    expect(baseUrlFromEnv(envOf({ PUBLIC_BASE_URL: 'http://localhost:4000' }))).toBe(
      'http://localhost:4000',
    );
  });
});
