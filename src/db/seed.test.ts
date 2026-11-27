import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { count, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, migrate, type DatabaseHandle } from './client';
import { products, reviews } from './schema';
import { seedDatabase } from './seed';

interface SeedContext {
  dir: string;
  handle: DatabaseHandle;
}

let ctx: SeedContext;

beforeEach(async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'agent-ready-shop-seed-'));
  const handle = createDatabase({
    url: `file:${path.join(dir, 'seed.db')}`,
    timeoutMs: 5_000,
  });
  await migrate(handle.client);
  ctx = { dir, handle };
});

afterEach(async () => {
  ctx.handle.client.close();
  await rm(ctx.dir, { recursive: true, force: true });
});

async function countOf(table: typeof products | typeof reviews): Promise<number> {
  const [row] = await ctx.handle.db.select({ value: count() }).from(table);
  return Number(row?.value ?? 0);
}

describe('seedDatabase()：data/products.json', () => {
  it('灌入 31 件商品与 54 条评论，哨兵字段原样落库', async () => {
    const first = await seedDatabase(ctx.handle.db);

    expect(first.insertedProducts).toBe(31);
    expect(first.insertedReviews).toBe(54);
    expect(await countOf(products)).toBe(31);
    expect(await countOf(reviews)).toBe(54);

    const rows = await ctx.handle.db.select().from(products);
    const p008 = rows.find((row) => row.id === 'P008'); // stock = -1
    const p010 = rows.find((row) => row.id === 'P010'); // price = 0
    const p031 = rows.find((row) => row.id === 'P031'); // sale_starts_at + limit

    expect(p008?.stock).toBe(-1);
    expect(p010?.price).toBe(0);
    expect(p031?.saleStartsAt?.toISOString()).toBe('2026-11-11T12:00:00.000Z');
    expect(p031?.limitPerCustomer).toBe(1);
    expect(p031?.specsJson).toBeTypeOf('object');
  });

  it('重复执行不重复插入（幂等），也不会重置已有库存', async () => {
    await seedDatabase(ctx.handle.db);

    // 模拟成交扣过库存：再跑 seed 不应把它重置回 JSON 初始值。
    await ctx.handle.db
      .update(products)
      .set({ stock: 1 })
      .where(eq(products.id, 'P001'));

    const second = await seedDatabase(ctx.handle.db);

    expect(second.insertedProducts).toBe(0);
    expect(second.insertedReviews).toBe(0);
    expect(second.totalProducts).toBe(31);
    expect(second.totalReviews).toBe(54);

    const rows = await ctx.handle.db.select().from(products);
    expect(rows.find((row) => row.id === 'P001')?.stock).toBe(1);
  });
});
