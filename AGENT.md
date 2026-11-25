# AGENT.md — thu CLI 调用手册（给 AI Agent 读）

> 人类用户请看 [docs/MANUAL.md](docs/MANUAL.md)。本文只讲 Agent 需要的：协议、退出码、命令速查、边界。

## 1. 输出协议

- 非 TTY（管道 / 子进程）自动输出**紧凑 JSON 信封**，TTY 下是人类可读文本；`--json` 强制 JSON。
  - 成功：`{"ok":true,"data":…,"meta":{"command","fetched_at","cached"}}`
  - 失败：`{"ok":false,"error":{"code","message","retryable","action","hint"}}`
- **stdout 只有数据**，日志/进度全在 stderr（已脱敏）。可放心 `thu … | jq`。
- 列表类命令支持全局 `--fields a,b`（字段白名单）与 `--limit N`，用来压缩上下文。
- 学号在所有输出中脱敏为 `2026***39` 形式。
- 只读命令带本地短期缓存：课表/课程/学期 12 小时，作业/公告/成绩 5 分钟，校园卡/电费 1 分钟；
  洗衣机、空教室、校园网状态不缓存。命中时 `meta.cached` 为 `true`。要最新数据加全局 `--no-cache`。

## 2. 退出码 → 你该做什么

| Exit | error.code                          | 你该做什么                                                            |
| ---- | ----------------------------------- | --------------------------------------------------------------------- |
| 0    | —                                   | 读 `data`                                                             |
| 1    | `INTERNAL_ERROR`                    | 上报 bug，别重试                                                      |
| 2    | `INVALID_ARGS` / `CONFIG_MISSING`   | 修参数；`CONFIG_MISSING` 时问用户要值（hint 里有 `thu config set …`） |
| 3    | `AUTH_REQUIRED` / `AUTH_EXPIRED`    | **停止重试**，请人类在终端运行 `thu auth login --passkey`             |
| 4    | `NETWORK_OFF_CAMPUS`                | 提醒连校园网 / WebVPN                                                 |
| 5    | `CONFIRMATION_REQUIRED`             | 写操作：先 `--dry-run` 给人类看，人类同意后再加 `--confirm`           |
| 6    | `RATE_LIMITED` / `UPSTREAM_TIMEOUT` | 可退避重试（`retryable:true`）                                        |
| 7    | `UPSTREAM_CHANGED`                  | 学校页面改版，上报 bug                                                |

`error.action` 与上表一一对应，可直接按它分支。

## 3. 会话模型（重要）

- 登录需要人类在 TTY 里完成（密码/二次认证/扫码/Passkey），**Agent 不能代办**。
  非 TTY 调 `auth login` 会立刻返回 exit 3。
- 一次登录后约 **2 小时**内，教务 / 校园卡 / 电费都通过信任设备通道免密漫游；
  过期后相关命令返回 exit 3。
- 先用 `thu auth status` 探活，看两个字段（取值 `valid` / `expired` / `unreachable`）：
  - `learn`：网络学堂会话，`learn` 系列命令用
  - `id`：统一身份认证会话（约 2 小时），教务 / 校园卡 / 电费 / 图书馆都靠它。**`learn` 有效时 `id` 可能已经过期**
  - `unreachable` 是网络问题，**不是**过期，别叫人去重新登录；`authenticated` 只有两者都 `valid` 才为 `true`
- 不需要登录：`life washer`、`net status`、`net probe`。
- 到期提醒：`thu brief` 的 `library.urgent` 列出 7 天内到期或已逾期的书；单独查用 `life library loans --due-within N`。
- 网络环境：`network_mode`（`auto` 默认 / `campus` / `webvpn`）。`auto` 会用 2 秒超时探测能否直连校内服务
  （「能」缓存 5 分钟，「不能」缓存 30 秒）。网络层失败时：连不上校内 → exit 4；校内通但该服务挂了 → exit 6（可重试）。
  `thu net probe` 查看当前判断。

## 4. 命令速查

```bash
# 一次拿全（首选）
thu brief                                   # 今日课程 + 作业紧迫度 + 未读公告 + 校园网 + 教学周

# 会话
thu auth status                             # 探活
thu auth refresh                            # 静默续期教务漫游

# 网络学堂
thu learn courses [--semester all]          # 默认当前学期；all = 所有学期
thu learn hw --unsubmitted --due-within 7
thu learn hw --summary                      # 逾期/今天/3天/7天 分桶
thu learn notices --unread --since 2026-11-01
thu learn files --course <wlkcid>
thu learn download <file_id> --out <dir>
thu learn discussions
thu learn questionnaires --unsubmitted

# 教务
thu info semester
thu info schedule --date today              # 或 --week 10；不带参数 = 整学期周模板
thu info grades --summary                   # 学分加权 GPA；--semester 2026-夏 过滤
thu info classroom --building 三教 --date today --period 3   # 今天第 3 节空闲的教室

# 校园生活
thu life card balance
thu life card tx --days 7 --limit 20        # summary 基于全部流水，limit 只截 items
thu life elec balance                       # 含 low（低电量告警）
thu life elec history                       # 电费充值明细 + 合计
thu life library seats --find 北馆 --available   # 图书馆剩余座位（实时）
thu life library loans [--due-within 7]          # 在借书籍：days_left / overdue / renewable
thu life library loans --history                 # 借阅历史
thu life library bookings                        # 我的座位预约记录
thu life washer status --find 紫荆6 --available   # 免登录

# 校园网（写操作带护栏）
thu net status
thu net login --dry-run                     # 预览（探测 IP，不认证）
thu net login --confirm                     # 需人类在 TTY 输入校园网密码

# 偏好（让上面的 --find / --building / -u 可以省略）
thu config get
thu config set washer_find 紫荆6
```

节次时间（6 节制）：1 08:00 · 2 09:50 · 3 13:30 · 4 15:20 · 5 17:05 · 6 19:20。

## 5. MCP（推荐）

```bash
thu mcp serve     # stdio
```

21 个只读工具，与 CLI 共享同一套 adapter：

| 工具                                                                                           | 参数                                                  |
| ---------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| `thu_brief`                                                                                    | —                                                     |
| `thu_auth_status`                                                                              | —                                                     |
| `thu_learn_courses` / `_homework` / `_notices` / `_files` / `_discussions` / `_questionnaires` | `course_id`、`unsubmitted_only`、`due_within_days` 等 |
| `thu_info_semester`                                                                            | —                                                     |
| `thu_info_schedule`                                                                            | `date?`、`week?`                                      |
| `thu_info_grades`                                                                              | `semester?`、`summary?`                               |
| `thu_info_classroom`                                                                           | `building`、`date?`、`period?`                        |
| `thu_life_card_balance`                                                                        | —                                                     |
| `thu_life_card_tx`                                                                             | `days?`、`limit?`                                     |
| `thu_life_elec_balance`                                                                        | —                                                     |
| `thu_life_elec_history`                                                                        | —                                                     |
| `thu_life_library_seats`                                                                       | `find?`、`available?`                                 |
| `thu_life_library_loans`                                                                       | `history?`、`due_within?`                             |
| `thu_life_library_bookings`                                                                    | —                                                     |
| `thu_life_washer`                                                                              | `find?`、`available?`                                 |
| `thu_net_status`                                                                               | —                                                     |

写操作（`net login/logout`）**不**通过 MCP 暴露。

## 6. 尚未提供（不要依赖）

| 功能                  | 状态                                                                                                                                  |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| 图书馆续借 / 预约座位 | 写操作，未接入（只读：`library loans` 会标出 `renewable`）                                                                            |
| 校外访问生活类数据    | 校外时课表、成绩会自动走 WebVPN；校园卡/电费/图书馆/空教室只能在校园网内用，校外直接报 exit 4（`NETWORK_OFF_CAMPUS`，消息会点名功能） |
| 校园卡写操作          | 挂失 / 充值 / 改限额均不提供                                                                                                          |
