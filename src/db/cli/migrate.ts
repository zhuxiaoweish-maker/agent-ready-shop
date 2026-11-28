/**
 * `pnpm db:migrate` 的入口。
 * 用 jiti 直接执行 TypeScript（已声明为显式 devDependency，pnpm 保证 .bin/jiti 可用），
 * 不额外引入 tsx/ts-node。
 */

import { getDatabase, migrate } from '../client';

async function main(): Promise<void> {
  const { client, url } = getDatabase();
  try {
    await migrate(client);
    console.log(`[db:migrate] 完成：${url}`);
  } finally {
    client.close();
  }
}

main().catch((error: unknown) => {
  console.error('[db:migrate] 失败：', error);
  process.exitCode = 1;
});
