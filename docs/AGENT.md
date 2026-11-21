# AGENT.md — thu CLI 调用手册（供 AI Agent 阅读）

## 输出协议

- 非 TTY 管道调用时自动输出**紧凑 JSON 信封**：`{"ok":true,"data":...,"meta":{"command","fetched_at","cached"}}`
- 失败信封：`{"ok":false,"error":{"code","message","retryable","action","hint"}}`，**退出码即错误类别**。
- stdout 只有 JSON；进度/日志全部在 stderr。可安全 `thu ... | jq`。
- 列表命令支持 `--fields id,title`（字段白名单）与 `--limit N` 压缩上下文。

## 退出码 → Agent 动作

| Exit | 含义                 | Agent 应做                              |
| ---- | -------------------- | --------------------------------------- |
| 0    | 成功                 | 读 data                                 |
| 1    | 内部错误             | 上报 bug                                |
| 2    | 参数/配置错误        | 修正参数                                |
| 3    | 需要登录             | **停止重试**，提示人类 `thu auth login` |
| 4    | 不在校园网           | 提醒连校园网/WebVPN                     |
| 5    | 写操作缺 `--confirm` | 先看 `--dry-run`                        |
| 6    | 限流/超时            | 可退避重试                              |
| 7    | 上游改版/未接入      | 上报 bug（`hint` 里有替代方案）         |

## 命令速查

```bash
# 一次拿全（推荐 Agent 首选）
thu brief                       # 今日课程 + 作业紧迫度 + 未读公告 + 校园网

# 会话
thu auth status                 # 探活（别用 login，那是人类交互入口）
thu auth logout

# 网络学堂（真实可用）
thu learn courses
thu learn hw --unsubmitted --due-within 7
thu learn notices --unread --since 2026-11-01
thu learn hw --summary          # 作业汇总（逾期/今天/3天/7天分桶 + 平均分）
thu learn discussions           # 讨论区
thu learn questionnaires --unsubmitted
thu learn files --course 2026-2027-1152226207
thu learn download <file-id> --out ./docs

# 教务
thu info semester               # 当前/下一学期
thu info schedule               # 未接入（exit 7，hint 指向 learn courses）

# 校园网 / WebVPN
thu net status                  # 在线状态、IP、流量（无需登录）
thu webvpn status               # 是否持有 WebVPN 会话
thu webvpn url <校内URL>         # 转成反代地址
```

## MCP（推荐给 Agent）

```bash
thu mcp serve   # stdio MCP Server
```

工具：`thu_auth_status` / `thu_learn_courses` / `thu_learn_homework` / `thu_learn_notices`
/ `thu_learn_files` / `thu_info_semester` / `thu_net_status`
参数用 snake_case（`course_id` / `unsubmitted_only` / `due_within_days`）。

## 已知未接入（不要在 Agent 流程里依赖）

| 功能                        | 原因                                                                  |
| --------------------------- | --------------------------------------------------------------------- |
| `net login` / `net logout`  | srun challenge+密码哈希协议未实现                                     |

> 其余功能已接入（2026-11-21）：`info schedule/grades/classroom` 走 zhjw 漫游链
> （roamWithCheckSingle，免密约 2 小时，过期需重新 `thu auth login`）；
> `life card` 走校园卡独立 CAS（eea30cbe hash）；`life elec` 走家园漫游（m.myhome）；
> `life washer` 走捷利 api.cleverschool.cn（免登录）。
