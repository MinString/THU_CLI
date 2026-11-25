#!/usr/bin/env bash
# THU-CLI 打包脚本
# 产物：
#   dist/thu-cli.mcp.json     — MCP 客户端配置片段
#   dist/thu-cli-skill/       — Agent Skill 目录（SKILL.md + 可执行入口）
#   dist/thu-cli-skill-<v>.tar.gz
#   dist/thu-cli-bin-<v>.tar.gz — 独立运行包
#
# 用法：./scripts/package.sh [--mcp|--skill|--bin|all]

set -euo pipefail
cd "$(dirname "$0")/.."

MODE="${1:-all}"
ROOT="$(pwd)"
OUT="dist"
BIN_OUT="/tmp/thu-cli-bin"
VERSION=$(node -p "require('./package.json').version")

mkdir -p "$OUT"

# 不需要构建：bin/thu 用 node_modules 里的 tsx 直接跑源码（tsup 单文件产物有动态 require 问题，跑不了）
echo "==> 版本: $VERSION"

gen_mcp() {
  cat > "$OUT/thu-cli.mcp.json" <<MCPJSON
{
  "mcpServers": {
    "thu": {
      "command": "$ROOT/bin/thu",
      "args": ["mcp", "serve"],
      "env": {}
    }
  }
}
MCPJSON
  echo "OK $OUT/thu-cli.mcp.json（合并进 MCP 客户端配置）"
}

gen_skill() {
  local SKILL_DIR="$OUT/thu-cli-skill"
  rm -rf "$SKILL_DIR"
  mkdir -p "$SKILL_DIR/scripts"
  cp docs/MANUAL.md "$SKILL_DIR/"
  cp AGENT.md "$SKILL_DIR/"

  cat > "$SKILL_DIR/SKILL.md" <<'SKILLEOF'
---
name: thu-cli
description: 清华校内信息一站式 CLI（课表/成绩/空教室/作业/公告/校园卡/电费/图书馆/洗衣机/校园网）。查询学生教务数据、校园卡余额流水、宿舍电费、图书馆借阅与座位、洗衣机状态时使用。
---

# THU-CLI Skill

Agent-First 的清华校园 CLI。所有命令非 TTY 下输出 JSON 信封 {ok, data, meta}。

## 前置

1. 确认登录：`thu auth status --json`。`learn` 管网络学堂，`id` 管教务/校园卡/电费/图书馆，两者都 `valid` 时 `authenticated` 为 true；
   `unreachable` 是网络问题，不要叫人重新登录。
   未登录时提醒用户在终端运行 `thu auth login --passkey`（需 TTY，Agent 不可代输）。
2. `id` 会话闲置约 1 小时就可能失效；命令报 AUTH_REQUIRED（exit 3）时停止重试，提醒用户重新登录。

## 常用查询（Agent 首选）

- 今日概况：`thu brief --json`（课程+作业紧迫度+公告+图书馆到期+校园网，一次拿全）
- 作业：`thu learn hw --unsubmitted --summary --json`
- 课表：`thu info schedule --json`
- 成绩/GPA：`thu info grades --summary --json`；明细 `thu info grades --json`
- 空教室：`thu info classroom --building 六教 --json`
- 校园卡：`thu life card balance --json` / `thu life card tx --days 7 --json`
- 电费：`thu life elec balance --json`
- 电费充值明细：`thu life elec history --json`
- 图书馆：`thu life library loans --due-within 7 --json` / `thu life library seats --find 北馆 --available --json`
- 洗衣机：`thu life washer status --find 紫荆6 --json`（免登录）

## 注意

- 错误信封的 error.action 字段给出下一步建议，可直接照做
- 除 `net login/logout`（必须带 `--confirm`，需人在终端输密码）外全部只读；挂失、充值、续借、预约座位都未提供
- 校外：课表/成绩/空教室自动走 WebVPN；报 exit 4 且提到「出口 IP 变化」是网络问题，不要叫人重新登录
- 完整接口参考见本目录 MANUAL.md
SKILLEOF

  cat > "$SKILL_DIR/scripts/thu" <<'WRAPEOF'
#!/usr/bin/env bash
if command -v thu >/dev/null 2>&1; then
  exec thu "$@"
fi
DIR="$(cd "$(dirname "$0")/../../.." && pwd)"
if [[ -x "$DIR/bin/thu" ]]; then
  exec "$DIR/bin/thu" "$@"
fi
echo "thu 未安装：请在 THU_CLI 仓库里 npm ci 后执行 ln -sf \"\$(pwd)/bin/thu\" ~/.local/bin/thu" >&2
exit 2
WRAPEOF
  chmod +x "$SKILL_DIR/scripts/thu"

  tar -czf "$OUT/thu-cli-skill-$VERSION.tar.gz" -C "$OUT" thu-cli-skill
  echo "OK $OUT/thu-cli-skill/ 与 $OUT/thu-cli-skill-$VERSION.tar.gz"
}

gen_bin() {
  local BIN_DIR="$BIN_OUT"
  rm -rf "$BIN_DIR"
  mkdir -p "$BIN_DIR"
  # tsup ESM 单文件有动态 require 兼容问题 → 用源码 + tsx 运行（npm run dev 同款）
  cp -r src "$BIN_DIR/src"
  cp -r node_modules "$BIN_DIR/node_modules"
  cp -r vendor "$BIN_DIR/vendor"
  cp package.json tsconfig.json "$BIN_DIR/"
  cp docs/MANUAL.md "$BIN_DIR/"
  cat > "$BIN_DIR/thu" <<'WRAPEOF'
#!/usr/bin/env bash
DIR="$(cd "$(dirname "$0")" && pwd)"
exec node "$DIR/node_modules/tsx/dist/cli.mjs" "$DIR/src/cli/index.ts" "$@"
WRAPEOF
  chmod +x "$BIN_DIR/thu"
  tar -czf "$OUT/thu-cli-bin-$VERSION.tar.gz" -C "$(dirname "$BIN_OUT")" "$(basename "$BIN_OUT")"
  rm -rf "$BIN_OUT"
  echo "OK $OUT/thu-cli-bin-$VERSION.tar.gz（解压后 ./thu 即可用）"
}

case "$MODE" in
  --mcp)   gen_mcp ;;
  --skill) gen_skill ;;
  --bin)   gen_bin ;;
  all)     gen_mcp; gen_skill; gen_bin ;;
  *) echo "用法: $0 [--mcp|--skill|--bin|all]"; exit 2 ;;
esac
