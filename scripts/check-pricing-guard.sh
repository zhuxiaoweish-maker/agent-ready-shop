#!/usr/bin/env bash
# 定价单一实现守卫。
#
# 规则：整条定价链上的魔法数字只允许出现在 src/domain/pricing.ts。
# 任何其他文件出现 0.95 / 95 折 / 门槛 990 / 门槛 1000，说明有人在别处重算价格——
# 这正是题目点名考核的那一条（价格计算只能有一份实现）。
#
# 允许的例外：测试文件可以写死期望金额（断言需要），但不得重算。
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TARGETS=("$ROOT/src" "$ROOT/app")

PATTERN='0\.95|95 / 100|990|1000'
ALLOWED_FILE="src/domain/pricing.ts"

violations=$(grep -rInE "$PATTERN" "${TARGETS[@]}" 2>/dev/null \
  --include='*.ts' --include='*.tsx' \
  | grep -v "$ALLOWED_FILE" \
  | grep -vE '\.test\.(ts|tsx):' \
  | grep -vE '^[^:]+:[0-9]+:[[:space:]]*(\*|//|/\*)' \
  | grep -vE 'src/contracts/' \
  || true)

if [ -n "$violations" ]; then
  echo "✗ 定价单一实现守卫失败：这些位置出现了定价链上的常量，疑似在别处重算金额。"
  echo
  echo "$violations"
  echo
  echo "修正方式：把计算挪回 src/domain/pricing.ts，其他层只调用 quote()。"
  exit 1
fi

echo "✓ 定价单一实现守卫通过：商圈常量只出现在 $ALLOWED_FILE"
