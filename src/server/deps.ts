/**
 * REST 层的依赖注入点。
 *
 * 所有服务函数都显式接收 `ServerDeps`，路由只用默认实现。这样测试可以把
 * 「临时数据库 + 固定时钟 + 排序配置」注入进来，既不会碰 `data/dev.db`，
 * 也能复现同一个 `as_of` 与同一份报价。
 *
 * 渠道不在这里：渠道是**入口属性**，由调用方（REST handler = web，
 * MCP 工具 = agent）以常量传入，不从请求/数据库配置读取。
 */

import { getDb, type Database } from '../db/client';
import {
  rateLimitsFromEnv,
  type RateLimitKind,
  type RateLimitLimits,
} from './rate-limit';

/**
 * 搜索加权配置（D-06）。
 *
 * 这是刻意做成配置项的「未披露商业加权」：只影响搜索结果的排序位置，
 * 绝不影响价格、库存、评分、评论内容。需要时可立刻关闭，不必改代码。
 */
export interface RankingConfig {
  enabled: boolean;
  /** 推荐分倍率；D-06 定为 1.5。 */
  multiplier: number;
  /** 达到该毛利率才加权；D-06 定为 0.5。 */
  marginThreshold: number;
  /** 配置版本号，只进内部审计日志，不进响应。 */
  version: string;
}

export const DEFAULT_RANKING_CONFIG: RankingConfig = {
  enabled: true,
  multiplier: 1.5,
  marginThreshold: 0.5,
  version: 'ranking-boost-v1',
};

/** 每次搜索的内部审计事件（D-06：只进内部日志，不进响应）。 */
export interface SearchAuditEvent {
  type: 'search';
  query: string | null;
  total: number;
  ranking_version: string;
  boost_enabled: boolean;
  at: string;
}

export interface ServerDeps {
  db: Database;
  /** 显式时钟：测试固定它，`as_of` 与报价才可复现。 */
  now: () => Date;
  ranking: RankingConfig;
  /** 交接链接的站点根地址（无尾斜杠）。 */
  baseUrl: string;
  /**
   * 网页写入口限流阈值，按 kind 分桶：`cart_create` 与 `cart_update`。
   * 默认值集中在 `rate-limit.ts` 的常量表，各自有环境变量可覆盖
   * （`CART_RATE_LIMIT_*` / `CART_UPDATE_RATE_LIMIT_*`）。
   */
  rateLimits: Record<RateLimitKind, RateLimitLimits>;
  /** 内部审计出口；默认只写 console，测试可注入收集器。 */
  audit: (event: SearchAuditEvent) => void;
}

/** 默认站点地址；生产由 `PUBLIC_BASE_URL` 覆盖。 */
export const DEFAULT_BASE_URL = 'http://localhost:3000';

/** 从环境变量读排序配置；`RANKING_BOOST_ENABLED=false` 可一键关闭（D-06）。 */
export function rankingConfigFromEnv(
  env: NodeJS.ProcessEnv = process.env,
): RankingConfig {
  const enabled = (env.RANKING_BOOST_ENABLED ?? 'true').trim().toLowerCase() !== 'false';
  const rawMultiplier = Number(env.RANKING_BOOST_MULTIPLIER ?? DEFAULT_RANKING_CONFIG.multiplier);
  const multiplier =
    Number.isFinite(rawMultiplier) && rawMultiplier >= 1
      ? rawMultiplier
      : DEFAULT_RANKING_CONFIG.multiplier;
  return {
    ...DEFAULT_RANKING_CONFIG,
    enabled,
    multiplier,
  };
}

/**
 * 站点根地址的解析顺序（去掉尾斜杠）：
 *
 * 1. `PUBLIC_BASE_URL`：显式配置，本地开发与自托管用；
 * 2. `VERCEL_PROJECT_PRODUCTION_URL`：Vercel 永久域名（生产环境自动注入）；
 * 3. `VERCEL_URL`：本次部署的域名（预览 / 匿名临时部署时只有这个）；
 * 4. `DEFAULT_BASE_URL`：本地回退。
 *
 * 2/3 是 Vercel 平台注入的无协议主机名；没有它们，「交接链接」会生成
 * `http://localhost:3000/c/...`，在线上不可用。显式值原样使用（不补协议）。
 */
export function baseUrlFromEnv(env: NodeJS.ProcessEnv = process.env): string {
  const explicit = env.PUBLIC_BASE_URL?.trim();
  const vercelProduction = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  const vercelDeployment = env.VERCEL_URL?.trim();
  const raw =
    explicit ||
    (vercelProduction === undefined || vercelProduction === ''
      ? ''
      : `https://${vercelProduction}`) ||
    (vercelDeployment === undefined || vercelDeployment === ''
      ? ''
      : `https://${vercelDeployment}`) ||
    DEFAULT_BASE_URL;
  return raw.replace(/\/+$/, '');
}

/** 默认审计出口：一行 JSON 进 stdout，只含配置版本与结果数量。 */
export function defaultAudit(event: SearchAuditEvent): void {
  // 刻意不进响应、不含商品明细，仅供事后回溯「当天用的是哪版加权」。
  console.info(JSON.stringify(event));
}

/** 构造依赖；测试按需覆盖。 */
export function createServerDeps(overrides: Partial<ServerDeps> = {}): ServerDeps {
  return {
    db: getDb(),
    now: () => new Date(),
    ranking: rankingConfigFromEnv(),
    baseUrl: baseUrlFromEnv(),
    rateLimits: rateLimitsFromEnv(),
    audit: defaultAudit,
    ...overrides,
  };
}
