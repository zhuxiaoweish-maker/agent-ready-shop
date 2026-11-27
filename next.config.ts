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

  const projectSegments = projectRoot.split(path.sep).filter(Boolean);
  const modulesSegments = nodeModulesRealPath.split(path.sep).filter(Boolean);
  const commonSegments: string[] = [];
  for (let i = 0; i < Math.min(projectSegments.length, modulesSegments.length); i += 1) {
    if (projectSegments[i] !== modulesSegments[i]) break;
    commonSegments.push(projectSegments[i]);
  }
  return `${path.sep}${commonSegments.join(path.sep)}`;
}

const turbopackRoot = resolveTurbopackRoot();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  ...(turbopackRoot ? { turbopack: { root: turbopackRoot } } : {}),
};

export default nextConfig;
