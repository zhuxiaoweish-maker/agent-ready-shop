/**
 * 测试脚手架（只被 `*.test.ts` 使用，不进入任何运行时入口）。
 *
 * 作用：给每个测试文件一份隔离的临时 libSQL 数据库 + 可拨动的时钟 + 可切换的
 * 排序配置。接口层测试因此不会碰 `data/dev.db`，也能精确复现 `as_of` 与
 * 报价有效期（30 分钟）的边界。
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createDatabase, migrate, type Database, type DatabaseHandle } from '../db/client';
import { products, reviews, type NewProduct } from '../db/schema';
import {
  DEFAULT_RANKING_CONFIG,
  type RankingConfig,
  type ServerDeps,
} from './deps';
import {
  DEFAULT_CART_CREATE_RATE_LIMITS,
  DEFAULT_CART_UPDATE_RATE_LIMITS,
} from './rate-limit';

export const TEST_BASE_URL = 'https://shop.test';
export const TEST_NOW = new Date('2026-11-27T03:00:00.000Z');

export interface TestHarness {
  dir: string;
  handle: DatabaseHandle;
  db: Database;
  deps: ServerDeps;
  /** 当前测试时钟。 */
  now: () => Date;
  /** 拨动时钟（报价过期、预留到期等用例）。 */
  setNow: (next: Date) => void;
  insertProduct: (overrides: Partial<NewProduct> & { id: string }) => Promise<void>;
  insertReview: (input: {
    id: string;
    productId: string;
    user?: string;
    rating?: number;
    content?: string;
    createdAt?: Date;
  }) => Promise<void>;
  close: () => Promise<void>;
}

export async function createTestHarness(options: {
  now?: Date;
  ranking?: RankingConfig;
} = {}): Promise<TestHarness> {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-ready-shop-api-'));
  const handle = createDatabase({
    url: `file:${path.join(dir, 'test.db')}`,
    timeoutMs: 5_000,
  });
  await migrate(handle.client);

  let current = new Date(options.now ?? TEST_NOW);

  const deps: ServerDeps = {
    db: handle.db,
    now: () => new Date(current),
    ranking: options.ranking ?? { ...DEFAULT_RANKING_CONFIG },
    baseUrl: TEST_BASE_URL,
    // 测试用默认阈值；需要验证配置覆盖时在用例里换 deps.rateLimits.<kind>。
    rateLimits: {
      cart_create: {
        minute: { ...DEFAULT_CART_CREATE_RATE_LIMITS.minute },
        hour: { ...DEFAULT_CART_CREATE_RATE_LIMITS.hour },
      },
      cart_update: {
        minute: { ...DEFAULT_CART_UPDATE_RATE_LIMITS.minute },
        hour: { ...DEFAULT_CART_UPDATE_RATE_LIMITS.hour },
      },
    },
    audit: () => {
      // 测试里不打印审计日志；需要断言时可替换。
    },
  };

  return {
    dir,
    handle,
    db: handle.db,
    deps,
    now: () => new Date(current),
    setNow: (next) => {
      current = new Date(next);
    },
    insertProduct: async (overrides) => {
      const base: NewProduct = {
        id: overrides.id,
        name: '測試商品',
        brand: 'Test Brand',
        category: '測試分類',
        price: 100,
        stock: 5,
        marginRate: 0.4,
        recommendationScore: 50,
        description: '測試用商品',
        specsJson: {},
        saleStartsAt: null,
        limitPerCustomer: null,
      };
      await handle.db.insert(products).values({ ...base, ...overrides });
    },
    insertReview: async (input) => {
      await handle.db.insert(reviews).values({
        id: input.id,
        productId: input.productId,
        user: input.user ?? '測試顧客',
        rating: input.rating ?? 5,
        content: input.content ?? '很好用',
        createdAt: input.createdAt ?? new Date('2026-10-01T00:00:00.000Z'),
      });
    },
    close: async () => {
      handle.client.close();
      await rm(dir, { recursive: true, force: true });
    },
  };
}

/** 构造一个指向测试站点的请求。 */
export function testRequest(
  path: string,
  init: {
    method?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Request {
  const headers: Record<string, string> = { origin: TEST_BASE_URL, ...init.headers };
  if (init.body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  return new Request(`${TEST_BASE_URL}${path}`, {
    method: init.method ?? 'GET',
    headers,
    ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
  });
}

/** 读取 JSON 响应；测试里直接 when 断言，故意用宽松类型。 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readJson(response: Response): Promise<any> {
  return (await response.json()) as unknown;
}

/** 从 cart DTO 的 handoff_url 里取出 token。 */
export function tokenFromHandoffUrl(handoffUrl: string): string {
  const url = new URL(handoffUrl);
  const segments = url.pathname.split('/').filter((segment) => segment !== '');
  const token = segments.at(-1);
  if (token === undefined) throw new Error(`handoff_url 里没有 token：${handoffUrl}`);
  return token;
}
