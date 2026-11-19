# THU-CLI

清华一站式 Agent-First CLI（暂称 `thu`）。将高频校园服务（网络学堂、教务、校园生活）封装为
确定性、低延迟、管道友好的命令行工具，供人类与 AI Agent 共用。

完整设计规范见 [docs/DESIGN.md](docs/DESIGN.md)，Agent 调用速查见 [docs/AGENT.md](docs/AGENT.md)。

## 核心铁律

1. **Agent-First**：非 TTY 管道默认输出紧凑 JSON；TTY 下渲染人类可读文本；`--json` 显式强制。
2. **严格流分离**：业务数据只写 stdout；日志/告警只写 stderr（自动脱敏）。
3. **Fail-Fast 无交互**：除 `thu auth login` 外任何命令不阻塞等 stdin。
4. **内核外壳解耦**：core 层零 CLI 依赖，CLI 与 MCP Server 共享同一套行为。

## 开发

```bash
npm install
npm run verify        # typecheck + eslint + prettier + vitest 一键验证
npm run dev auth status
```

## 提交约定

功能一律走 feature 分支 + PR（squash merge），CI（typecheck/lint/format/test）全绿才可合并。
