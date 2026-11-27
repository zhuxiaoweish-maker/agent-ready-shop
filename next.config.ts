import { realpathSync } from 'node:fs';
import path from 'node:path';

import type { NextConfig } from 'next';

/**
 * Turbopack 的 workspace root 默认取最近的 lockfile 所在目录。
 *
 * 并行 agent 的 git worktree 里，node_modules 往往是指向主仓库的软链；此时
 * `next` 包落在 workspace root 之外，Turbopack 会拒绝解析它：
 *   "Could not find the Next.js package (next/package.json)"
 * 检测到 node_modules 被软链到项目目录之外时，把 root 放宽到「项目目录与真实
 * node_modules 的共同祖先」，让依赖可被解析。CI 与普通 checkout 里
 * node_modules 就在项目内，这个函数返回 undefined，行为保持默认。
 *
 * 这是为「多 worktree 并行 + 共享 node_modules」这一本地工作流服务的配置，
 * 不影响生产构建产物；如果以后 worktree 各自安装依赖，这段会自然失效。
 */
function resolveTurbopackRoot(): string | undefined {
  const projectRoot = process.cwd();
  let nodeModulesRealPath: string;
  try {
    nodeModulesRealPath = realpathSync(path.join(projectRoot, 'node_modules'));
  } catch {
    return undefined;
  }
  if (nodeModulesRealPath.startsWith(`${projectRoot}${path.sep}`)) {
    return undefined;
  }

  const projectSegments = projectRoot.split(path.sep);
  const modulesSegments = nodeModulesRealPath.split(path.sep);
  const commonSegments: string[] = [];
  const length = Math.min(projectSegments.length, modulesSegments.length);
  for (let index = 0; index < length; index += 1) {
    const projectSegment = projectSegments[index];
    const modulesSegment = modulesSegments[index];
    if (projectSegment === undefined || modulesSegment === undefined) break;
    if (projectSegment !== modulesSegment) break;
    commonSegments.push(projectSegment);
  }
  return commonSegments.length > 0 ? commonSegments.join(path.sep) : undefined;
}

const turbopackRoot = resolveTurbopackRoot();

/**
 * 交接链接的安全响应头（spec 0001「安全与响应头」）。
 *
 * `/c/<token>` 与 `/c/<token>/checkout` 共用这条规则：token 就是凭证，
 * 不能被搜索引擎收录，也不能通过 Referer 外流给第三方；页面每次都是实时
 * 快照（价格/库存/报价有效期），不允许任何中间层缓存。
 *
 * 放在 `next.config.ts` 而不是页面里，是因为 `headers()` 覆盖整个子树；
 * 购物车页与下单页共享同一套头，以后新增的子路由也自动受保护。
 */
const HANDOFF_SECURITY_HEADERS = [
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Cache-Control', value: 'no-store' },
];

/**
 * 本地开发允许的额外 origin。
 *
 * Next 16 的 dev server 默认只信任 `localhost`；用 `http://127.0.0.1:3000`
 * 打开时，`/_next/*` 的 dev 资源会被当作 cross-origin 请求挡掉（日志里是
 * `Blocked cross-origin request to Next.js dev resource ... from "127.0.0.1"`），
 * 客户端不再 hydrate，页面能看但点按钮没反应。这里显式放行 127.0.0.1，
 * 让两个本地写法行为一致。只影响 `next dev`，不影响生产构建。
 */
const DEV_ALLOWED_ORIGINS = ['127.0.0.1'];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  allowedDevOrigins: DEV_ALLOWED_ORIGINS,
  ...(turbopackRoot ? { turbopack: { root: turbopackRoot } } : {}),
  async headers() {
    return [
      {
        source: '/c/:path*',
        headers: HANDOFF_SECURITY_HEADERS,
      },
    ];
  },
};

export default nextConfig;
