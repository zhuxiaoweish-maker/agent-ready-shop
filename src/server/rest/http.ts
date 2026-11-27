/**
 * REST handler 的公共部分：路由参数类型与「只接受网页调用」的判定。
 *
 * 这里刻意不引入任何框架 middleware：handler 是普通 async 函数，测试可以
 * 直接构造 `Request` 调用它们，不需要启动 Next server。
 */

import { ApiError } from '../errors';

/** Next.js App Router 的动态段参数（Next 15+ 是 Promise）。 */
export interface RouteContext<Params extends Record<string, string>> {
  params: Promise<Params>;
}

/**
 * 判断请求是否来自网页写入口（成交确认、取消、改车）。
 *
 * 这是 CSRF 方向的最小护栏，不是身份认证（交接链接本身就是凭证，ADR 0003）：
 * - `Sec-Fetch-Site: cross-site` / `none` 直接拒绝；
 * - 浏览器一定会带的 `Origin`（或退一步的 `Referer`）必须与本服务同 host；
 * - 只带 `Sec-Fetch-Site: same-origin` 的浏览器请求也放行（该头由浏览器写入，
 *   页面脚本无法伪造）。
 *
 * 判定覆盖到「写入口」这一层而不是某条路径：确认、取消、改车共用这一个函数，
 * 以后再有网页写端点也直接套它，不要复制第二份来源判定。
 *
 * 注意：非浏览器客户端也能伪造这些头。所以这个检查的目标是「网页之外的
 * 页面无法替顾客点确认、取消或改车」，而不是防住一个能直接访问服务端的攻击者
 * （后者的前提已经是拿到了高熵 token；改车则只需要 cart id）。
 */
export function assertWebEntry(
  request: Request,
  message = '该端点只接受来自网页确认页的调用',
): void {
  const headers = request.headers;
  const site = headers.get('sec-fetch-site');
  if (site === 'cross-site' || site === 'none') {
    throw new ApiError('WEB_ONLY', message);
  }

  const origin = headers.get('origin');
  if (origin !== null && isSameHost(request, origin)) return;

  const referer = headers.get('referer');
  if (referer !== null && isSameHost(request, referer)) return;

  if (site === 'same-origin') return;

  throw new ApiError('WEB_ONLY', message);
}

/** 候选 host：请求 URL 自身 + 反向代理常见的 X-Forwarded-Host / Host。 */
function isSameHost(request: Request, value: string): boolean {
  let target: URL;
  try {
    target = new URL(value, request.url);
  } catch {
    return false;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return false;

  const requestUrl = new URL(request.url);
  const allowedHosts = new Set<string>([requestUrl.host]);
  const forwardedHost = request.headers.get('x-forwarded-host');
  if (forwardedHost !== null) {
    const first = forwardedHost.split(',')[0]?.trim();
    if (first !== undefined && first !== '') allowedHosts.add(first);
  }
  const host = request.headers.get('host');
  if (host !== null && host.trim() !== '') allowedHosts.add(host.trim());

  return allowedHosts.has(target.host);
}
