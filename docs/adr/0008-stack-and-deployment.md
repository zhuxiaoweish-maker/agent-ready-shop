# 技术栈与部署：单 Next.js 工程 + Drizzle + libSQL + Vercel

一个 Next.js（App Router）工程同时承载网页、REST 与 MCP 端点。三处入口调用同一批 TypeScript 模块，于是「价格与库存只有一份实现」不是纪律，而是引用关系：定价是 `import` 出来的，不存在第二份可以漂移的代码。数据层用 Drizzle + libSQL（本地文件、线上 Turso），事务覆盖「确认时扣减预留」与「成交」的原子性。前端用 Tailwind + shadcn/ui（按需引入，底层 Radix 只作为行为层顺带出现）+ Server Actions + zod，不引入客户端数据层。部署 Vercel，同时保留「一条指令本机启动」作为兜底。

## Considered Options

- 前后端分离（Hono + React SPA）：多一层共享包的维护成本，而单工程已经免费获得类型共享。
- Remix + Prisma + Postgres：能力更强，但「一条指令本机启动」会变成「先起数据库」。
- Cloudflare Workers / Fly.io：长连接更稳、冷启动更快，但要为此改适配层，超出本项目需要。

## Consequences

- Vercel 函数无状态，预留、幂等键、限流必须落库，不能放内存。这本来也是设计前提。
- MCP 路由必须固定 Node runtime，不能用 Edge；流式连接在 serverless 上会被函数时长上限约束，这是全项目最脆弱的一环，README 里要写清本地兜底路径。
- `*.vercel.app` 在中国大陆访问可能不稳定，面试前需要用真实网络实测一次；面试方在台湾不受影响。
- E2E（Playwright）本次不做，CI 只有 typecheck、Vitest、build。若日后补，优先覆盖「建车 → 交接页确认 → 收据」这一条链路。
