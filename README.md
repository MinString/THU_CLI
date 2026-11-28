# THU-CLI

清华一站式 **Agent-First** CLI（`thu`）。把高频校园服务封装成确定性、管道友好的命令行工具，人类和 AI Agent 共用同一套。

- 人类用户手册：[docs/MANUAL.md](docs/MANUAL.md)（全部命令 + 上游接口参考）
- Agent 速查：[AGENT.md](AGENT.md)（协议、退出码、MCP 工具）
- 设计规范：[docs/DESIGN.md](docs/DESIGN.md)
- 功能指导（原始需求文档）：根目录下的 [thu_cli.md](thu_cli.md)

## 功能一览

| 模块       | 命令                                                                                                               | 登录       |
| ---------- | ------------------------------------------------------------------------------------------------------------------ | ---------- |
| **auth**   | `login`（密码+2FA / 实名扫码 / Passkey）、`status`、`refresh`、`logout`、`passkey status/delete`                   | —          |
| **learn**  | `courses`、`hw`、`notices`、`files`、`download`、`download-course`、`hw-download`、`discussions`、`questionnaires` | 需要       |
| **info**   | `semester`、`schedule`、`grades`、`classroom`                                                                      | 需要       |
| **life**   | `card balance/tx`、`elec balance/history`、`library seats/loans/bookings`                                          | 需要       |
| **life**   | `washer buildings/status`                                                                                          | 不需要     |
| **net**    | `status`、`probe`                                                                                                  | 不需要     |
| **net**    | `login`、`logout`（写操作，需 `--confirm`）                                                                        | 校园网账号 |
| **brief**  | 今日简报（课程 + 作业紧迫度 + 公告 + 图书馆到期 + 校园网）                                                         | 需要       |
| **webvpn** | `status`、`login`、`url`                                                                                           | —          |
| **config** | `get`、`set`、`unset`                                                                                              | —          |
| **mcp**    | `serve`（21 个只读工具）                                                                                           | —          |

校外也能用：课表、成绩、空教室自动走 WebVPN（信任设备时免密建会话）；校园卡、电费、图书馆校外直连。

尚未提供的功能：所有写操作（续借、预约座位等）。

## 安装

```bash
git clone <repo> && cd THU_CLI
npm install
npm run build                               # 可选：预编译，每条命令启动快约 0.3 秒
ln -sf "$(pwd)/bin/thu" ~/.local/bin/thu   # 之后在任意目录直接 `thu …`
```

确认 `~/.local/bin` 在 `PATH` 里。`bin/thu` 优先跑 `dist/node` 里的编译产物；没 build、或改过 `src/` 还没重新 build 时，
自动回退到 tsx 直接跑源码，所以不会跑到旧代码（`THU_FROM_SOURCE=1` 可强制走源码）。不想装全局命令的话，在仓库里用 `./bin/thu …` 或 `npm run thu -- …` 也行。

## 快速开始

```bash
thu auth login --passkey     # 登录（首次用 `thu auth login`，登录后可开启 Passkey）
thu brief                    # 今天有什么
thu info schedule --date today
thu learn hw --unsubmitted --due-within 7
thu life card balance
thu life washer status --find 紫荆6 --available
```

登录后教务、校园卡、电费、图书馆都免密可用；统一身份认证会话闲置约 1 小时就可能失效（实测 1–2 小时不等），
过期后命令返回 exit 3，`thu auth login --passkey` 重新登录即可。

## 核心约定

1. **Agent-First**：非 TTY 默认输出紧凑 JSON 信封，TTY 下输出人类可读文本，`--json` 强制 JSON
2. **流分离**：数据只写 stdout，日志只写 stderr（自动脱敏，学号显示为 `2026***39`）
3. **Fail-Fast**：除 `auth login` 外不阻塞 stdin；出错立即返回结构化错误和语义化退出码（见 AGENT.md）
4. **写操作护栏**：写命令不带 `--confirm` 一律拒绝（exit 5），支持 `--dry-run`
5. **敏感数据**：会话 0600；Passkey 私钥用 AES-256-GCM 加密，主密钥存系统 keyring；密码绝不落盘

## 开发

```bash
npm run verify    # typecheck + eslint + prettier + vitest
./scripts/package.sh [--mcp|--skill|--bin]   # 打包 MCP 配置 / Agent Skill / 独立运行包
```

流程：feature 分支 → CI 全绿 → 合入 main。
