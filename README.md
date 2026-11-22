# THU-CLI

清华一站式 **Agent-First** CLI（`thu`）。把高频校园服务封装为确定性、低延迟、管道友好的命令行工具，
供人类与 AI Agent 共用。设计规范见 [docs/DESIGN.md](docs/DESIGN.md)，Agent 速查见 [docs/AGENT.md](docs/AGENT.md)。

根目录下`thu_cli.md`可以作为功能指导。

## 状态一览

| 模块      | 命令                                                         | 状态                               |
| --------- | ------------------------------------------------------------ | ---------------------------------- |
| **auth**  | `login`（密码+2FA / 实名扫码 / Passkey）、`status`、`logout` | ✅ 全部真实可用                    |
| **learn** | `courses`、`hw`、`notices`、`files`、`download`              | ✅ 真实可用                        |
| **info**  | `semester`                                                   | ✅ 真实可用                        |
| **info**  | `schedule`、`grades`                                         | ⏳ 需 CAS 换票 / WebVPN（Phase 3） |
| **net**   | `status`                                                     | ✅ 真实可用                        |
| **net**   | `login`、`logout`                                            | ⏳ srun 写协议未实现               |
| **life**  | `card`、`elec`、`washer`                                     | ⏳ 独立 CAS / 上游已下线           |
| **mcp**   | `serve`（7 个只读工具）                                      | ✅ 真实可用                        |

## 三种登录方式

```bash
thu auth login              # 交互选择
thu auth login --qr         # 实名认证扫码（国家网络身份认证 APP）
thu auth login --passkey    # Passkey 无密码（WebAuthn，软件验证器）
```

二次认证全程终端完成（企业微信 / 短信 / TOTP），可信任设备免后续验证。

## 快速开始

```bash
npm install
npm run verify    # typecheck + eslint + prettier + 92 tests
npm run dev -- auth status
npm run dev -- learn hw --unsubmitted
npm run dev -- net status
npm run dev -- mcp serve        # stdio MCP Server
```

## 核心铁律

1. **Agent-First**：非 TTY 默认紧凑 JSON，TTY 下人类可读，`--json` 强制
2. **严格流分离**：数据只写 stdout，日志只写 stderr（自动脱敏）
3. **Fail-Fast**：除 `auth login` 外不阻塞 stdin，错误即返回结构化信封 + 非零退出码
4. **内核外壳解耦**：`core/adapters` 无 CLI 依赖，CLI 与 MCP 共享同一套行为

## 开发约定

功能走 feature 分支 → PR → CI 全绿（typecheck/lint/format/test）→ squash merge。
