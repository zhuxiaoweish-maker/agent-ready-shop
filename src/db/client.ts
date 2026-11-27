/**
 * libSQL 客户端与迁移入口。
 *
 * 本地默认 `file:./data/dev.db`；设置 `DATABASE_URL`（`libsql://...` 或
 * `file:/绝对路径`）与 `TURSO_AUTH_TOKEN` 即可切远端，业务代码不需要改。
 *
 * 迁移方式：手写幂等 DDL，而不是 drizzle-kit 生成。
 * 理由：
 * - 本仓库的 write 作用域只允许 package.json 加依赖/脚本，不引入 drizzle-kit
 *   （以及它带来的生成/推送两套命令）能让「一条命令建库」保持零额外依赖；
 * - DDL 本身只有 8 张表且没有历史版本，幂等 CREATE IF NOT EXISTS 比
 *   journal + 迁移账本更简单，本地文件和 Turso 都能直接执行；
 * - schema 与 DDL 的一致性由测试兜底：测试用 `drizzle/0000_init.sql` 建库，
 *   再用 Drizzle schema 读写，漂移会直接失败。
 * 将来出现破坏性变更（改列、回填）时再引入编号迁移与 `__drizzle_migrations`。
 *
 * 并发：libSQL 的本地 SQLite 客户端在 `client.transaction()` 默认使用
 * `BEGIN IMMEDIATE`（@libsql/client 的 transaction mode 默认 "write"），
 * 因此 Drizzle 的 `db.transaction()` 会在事务开始时拿写锁。库存预留与成交
 * 都在这个写事务里读「可售量 → 写预留/扣库存」，两个连接不会同时读到同一份
 * 可售量并各自成功。远端 Turso 并不提供同样的文件锁语义，线上仍应以
 * 条件更新/唯一约束作为第二道保险（见 cart-service 的注释）。
 */

import { mkdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createClient, type Client } from '@libsql/client';
import { drizzle, type LibSQLDatabase } from 'drizzle-orm/libsql';
import * as schema from './schema';

export type Database = LibSQLDatabase<typeof schema>;

export const DEFAULT_DATABASE_URL = 'file:./data/dev.db';

/** 本地 SQLite 的 busy timeout：另一个连接持有写锁时最多等待 5 秒。 */
const DEFAULT_BUSY_TIMEOUT_MS = 5_000;

export interface DatabaseConfig {
  url: string;
  authToken?: string;
}

export interface CreateDatabaseOptions {
  /** 覆盖 DATABASE_URL，主要给测试用（临时文件库）。 */
  url?: string;
  authToken?: string;
  /** 本地 SQLite 的 busy timeout；远端会忽略。 */
  timeoutMs?: number;
}

export interface DatabaseHandle {
  client: Client;
  db: Database;
  url: string;
}

/** 从环境变量解析数据库地址；显式参数优先。 */
export function resolveDatabaseConfig(
  env: NodeJS.ProcessEnv = process.env,
): DatabaseConfig {
  const url = env.DATABASE_URL?.trim() || DEFAULT_DATABASE_URL;
  const authToken = env.TURSO_AUTH_TOKEN?.trim() || undefined;
  return authToken === undefined ? { url } : { url, authToken };
}

/**
 * 本地 file: URL 需要先建父目录，否则 libSQL 打开失败。
 * `file::memory:` 与 `?mode=memory` 不落盘，直接跳过。
 */
function ensureLocalDatabaseDirectory(url: string): void {
  if (!url.startsWith('file:')) return;
  if (url.startsWith('file::memory:') || url.includes('mode=memory')) return;

  let filePath = url.slice('file:'.length).split('?')[0] ?? '';
  if (filePath.startsWith('//')) filePath = filePath.slice(2);
  if (filePath === '') return;

  try {
    filePath = decodeURIComponent(filePath);
  } catch {
    // 非法百分号编码就按原样当路径处理，让 libSQL 报更具体的错。
  }

  mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
}

/**
 * 创建一个独立的 libSQL + Drizzle 句柄。
 * 测试用临时文件各建一个，避免共享单例；应用侧用 `getDatabase()`。
 */
export function createDatabase(options: CreateDatabaseOptions = {}): DatabaseHandle {
  const config = resolveDatabaseConfig();
  const url = options.url ?? config.url;
  const authToken = options.authToken ?? config.authToken;

  ensureLocalDatabaseDirectory(url);

  const client = createClient({
    url,
    ...(authToken === undefined ? {} : { authToken }),
    timeout: options.timeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS,
  });

  return {
    client,
    db: drizzle(client, { schema }),
    url,
  };
}

let defaultHandle: DatabaseHandle | undefined;

/** 进程级默认句柄（惰性创建，import 本模块不会碰数据库文件）。 */
export function getDatabase(): DatabaseHandle {
  defaultHandle ??= createDatabase();
  return defaultHandle;
}

/** 便捷入口：默认 Drizzle 实例。 */
export function getDb(): Database {
  return getDatabase().db;
}

/** 关闭默认句柄；测试/CLI 结束时调用，避免本地文件句柄泄漏。 */
export function closeDatabase(): void {
  defaultHandle?.client.close();
  defaultHandle = undefined;
}

/** 默认迁移文件路径（项目根目录下的 drizzle/0000_init.sql）。 */
export function defaultMigrationPath(): string {
  return path.resolve(process.cwd(), 'drizzle', '0000_init.sql');
}

export interface MigrateOptions {
  /** 覆盖迁移文件路径，测试或未来多文件迁移用。 */
  migrationPath?: string;
}

/**
 * 执行幂等建表脚本。
 *
 * 用 `executeMultiple` 交给 libSQL 一次执行整份 SQL，避免在应用层按 `;` 切分
 * （CHECK 约束、触发器等含分号的语句会被切坏）。脚本本身是幂等的，可重复调用。
 *
 * @throws 文件不存在或 SQL 执行失败时抛出原始错误，由 CLI 打印后非零退出。
 */
export async function migrate(
  client: Client = getDatabase().client,
  options: MigrateOptions = {},
): Promise<void> {
  const sqlText = await readFile(
    options.migrationPath ?? defaultMigrationPath(),
    'utf8',
  );
  await client.executeMultiple(sqlText);
}
