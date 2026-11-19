# AGENT.md — thu CLI 快速调用手册（供 AI Agent 阅读）

## 输出协议

- 非 TTY 管道调用时自动输出**紧凑 JSON 信封**：`{"ok":true,"data":...,"meta":{"command","fetched_at","cached"}}`
- 失败信封：`{"ok":false,"error":{"code","message","retryable","action","hint"}}`，**退出码即错误类别**（见下表）。
- stdout 只有 JSON；人读的进度/日志全部在 stderr。可安全地 `thu ... | jq`。

## 退出码 → Agent 动作

| Exit | 含义                 | Agent 应做                                  |
| ---- | -------------------- | ------------------------------------------- |
| 0    | 成功                 | 读取 data                                   |
| 1    | 内部错误             | 上报 bug                                    |
| 2    | 参数/配置错误        | 修正参数或补配置                            |
| 3    | 需要登录             | **停止重试**，提示人类运行 `thu auth login` |
| 4    | 不在校园网           | 提醒用户连接校园网/WebVPN                   |
| 5    | 写操作缺 `--confirm` | 先给用户看 `--dry-run` 结果再确认           |
| 6    | 限流/超时            | 可退避重试                                  |
| 7    | 上游改版             | 上报 bug                                    |

## 常用命令

```bash
thu auth status          # 会话是否存活
thu auth login           # 仅限人类 TTY 交互；Agent 调用会得到 exit 3
thu learn courses --json
thu learn hw --unsubmitted --due-within 7d
thu life elec balance
```

## Token 压缩

所有列表命令支持 `--fields id,title,deadline` 与 `--limit N`。
