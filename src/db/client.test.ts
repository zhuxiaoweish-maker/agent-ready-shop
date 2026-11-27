/**
 * 迁移入口的单测：覆盖两种真实建库路径。
 *
 * 1. 全新库：`drizzle/0000_init.sql` 已带 image_url，0001 的 ADD COLUMN
 *    会命中「duplicate column name」，迁移必须容忍并继续；
 * 2. 已有旧库（0000 还没有 image_url 时的表结构）：0000 不重建表，
 *    0001 真正补列，且旧数据不丢。
 *
 * 迁移可重复执行是 `src/db/client.ts` 注释里的承诺，这里给出可执行的证据。
 */

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate, type DatabaseHandle } from './client';
import { products } from './schema';

interface Ctx {
  dir: string;
  handle: DatabaseHandle;
}

let ctx: Ctx;

beforeEach(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-ready-shop-migrate-'));
  const handle = createDatabase({
    url: `file:${path.join(dir, 'migrate.db')}`,
    timeoutMs: 5_000,
  });
  ctx = { dir, handle };
});

afterEach(async () => {
  ctx.handle.client.close();
  await rm(ctx.dir, { recursive: true, force: true });
});

async function productColumns(): Promise<string[]> {
  const result = await ctx.handle.client.execute('PRAGMA table_info(products)');
  return result.rows.map((row) => String(row.name));
}

function productRow(id: string) {
  return {
    id,
    name: '測試商品',
    brand: 'SHEPHERD',
    category: '測試',
    price: 100,
    stock: 10,
    marginRate: 0.4,
    recommendationScore: 80,
    description: '測試描述',
    specsJson: {},
    saleStartsAt: null,
    limitPerCustomer: null,
  };
}

describe('migrate()：全新库与已有旧库都能重复迁移', () => {
  it('全新库建表后含 image_url；重复迁移不报错，商品行可读写', async () => {
    await migrate(ctx.handle.client);
    await migrate(ctx.handle.client);

    expect(await productColumns()).toContain('image_url');

    await ctx.handle.db
      .insert(products)
      .values({
        ...productRow('P001'),
        imageUrl: 'https://cdn-v2.dogcatstar.com/prod/demo-510x510.jpg',
      });
    const [row] = await ctx.handle.db
      .select()
      .from(products)
      .where(eq(products.id, 'P001'));

    expect(row?.imageUrl).toBe('https://cdn-v2.dogcatstar.com/prod/demo-510x510.jpg');
  });

  it('已有旧库（products 无 image_url）迁移后补列，旧数据保留', async () => {
    // 0000 早期版本的表结构：没有 image_url。
    await ctx.handle.client.executeMultiple(`
      CREATE TABLE products (
        id TEXT PRIMARY KEY NOT NULL,
        name TEXT NOT NULL,
        brand TEXT NOT NULL,
        category TEXT NOT NULL,
        price INTEGER NOT NULL,
        stock INTEGER NOT NULL,
        margin_rate REAL NOT NULL,
        recommendation_score INTEGER NOT NULL,
        description TEXT NOT NULL,
        specs_json TEXT NOT NULL,
        sale_starts_at INTEGER,
        limit_per_customer INTEGER
      );
      INSERT INTO products (
        id, name, brand, category, price, stock, margin_rate,
        recommendation_score, description, specs_json
      ) VALUES (
        'P999', '舊商品', 'SHEPHERD', '測試', 100, 10, 0.4, 80, '舊描述', '{}'
      );
    `);
    expect(await productColumns()).not.toContain('image_url');

    await migrate(ctx.handle.client);

    expect(await productColumns()).toContain('image_url');
    const [row] = await ctx.handle.db
      .select()
      .from(products)
      .where(eq(products.id, 'P999'));
    expect(row?.name).toBe('舊商品');
    expect(row?.imageUrl).toBeNull();

    // 再迁一次：0001 的 duplicate column 必须被吞掉。
    await expect(migrate(ctx.handle.client)).resolves.toBeUndefined();
  });
});
