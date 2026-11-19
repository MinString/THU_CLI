# 登录实践指引（给 MinString）

## 一分钟上手

```bash
cd ~/THU/THU_CLI
npm run dev auth login            # 交互式：输入学号 + 密码（输入不回显）
npm run dev auth status           # 查会话是否存活（会真实探活网络学堂）
ls -l ~/.local/state/thu-cli/sessions.json   # 应为 -rw------- (0600)
npm run dev auth logout           # 清除会话
```

## 已验证（无需你操心）

- 非 TTY 管道自动 JSON 信封；`auth login` 被 Agent 调用时 fail-fast 返回 exit 3
- 错误映射：密码错 → exit 2；要 2FA → exit 3 + 提示导入 fingerPrint；验证码 → exit 3 + 提示 `--cookie`
- 会话文件 0600 / 目录 0700，原子写入
- fingerPrint 持久化后走 checkSingle 信任设备通道（免密码续期）

## 如果遇到 2FA / 验证码

```bash
# 浏览器登录 id.tsinghua.edu.cn 后，F12 → Network → 任意请求的 Cookie 头，复制：
npm run dev auth login --cookie 'JSESSIONID=...; XSRF-TOKEN=...'
# 若登录请求体里有 fingerPrint 字段：
npm run dev auth login --finger-print '<那串值>'
```

## PR 流程待恢复

当前 token 无 PR 写权限（能推码不能开 PR）。给一个有 repo 权限的 token：
https://github.com/settings/tokens/new?scopes=repo
存到 `~/.config/thu-cli-dev/github.token`（0600）即可，之后所有改动走 PR。
