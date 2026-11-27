#!/usr/bin/env bash
# 一条指令本地启动：依赖检查 → 建表 + 种子（幂等）→ Next dev。
#
# 用法：
#   pnpm start:local            # 默认 http://localhost:3000
#   PORT=3100 pnpm start:local  # 换端口
#
# `predev` 也会在 `pnpm dev` 前跑一次 `db:setup`，所以直接 `pnpm dev` 同样可用；
# 这个脚本额外负责「node_modules 缺失时先装依赖」，让面试官可以只记一条命令。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if ! command -v pnpm >/dev/null 2>&1; then
  echo "[start:local] 需要 pnpm 10（Node.js 20.9+）。"
  echo "  安装：npm install -g pnpm@10   或   corepack enable"
  exit 1
fi

if [ ! -d node_modules ]; then
  echo "[start:local] 未检测到 node_modules，先安装依赖（pnpm install --frozen-lockfile）..."
  pnpm install --frozen-lockfile
fi

# 迁移幂等；种子脚本自身也是幂等的，重复启动不会重复灌数据。
echo "[start:local] 准备本地数据库（迁移 + 种子，幂等）..."
pnpm db:setup

PORT="${PORT:-3000}"
echo "[start:local] 启动 http://localhost:${PORT}"
exec pnpm dev --port "$PORT"
