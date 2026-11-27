/**
 * `pnpm db:seed` 的入口：先保证表存在，再灌 data/products.json。
 * 幂等，可重复执行。
 */

import { getDatabase, migrate } from '../client';
import { seedDatabase } from '../seed';

async function main(): Promise<void> {
  const { client, db, url } = getDatabase();
  try {
    await migrate(client);
    const result = await seedDatabase(db);
    console.log(
      `[db:seed] 完成：${url}\n` +
        `  商品 +${result.insertedProducts}（共 ${result.totalProducts}）\n` +
        `  评论 +${result.insertedReviews}（共 ${result.totalReviews}）`,
    );
  } finally {
    client.close();
  }
}

main().catch((error: unknown) => {
  console.error('[db:seed] 失败：', error);
  process.exitCode = 1;
});
