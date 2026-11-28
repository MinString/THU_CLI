# THU-CLI 使用手册

面向人类用户与 AI Agent 的完整参考。命令、参数以 `thu <命令> --help` 为准，本手册与之逐条核对过（2026-11-25）。

## 目录

- [快速开始](#快速开始)
- [输出格式与全局参数](#输出格式与全局参数)
- [会话与登录（auth）](#会话与登录auth)
- [网络学堂（learn）](#网络学堂learn)
- [教务（info）](#教务info)
- [校园生活（life）](#校园生活life)
- [校园网（net）](#校园网net)
- [校外访问（network_mode / webvpn）](#校外访问network_mode--webvpn)
- [一站式简报（brief）](#一站式简报brief)
- [本地配置（config）](#本地配置config)
- [缓存](#缓存)
- [MCP Server](#mcp-server)
- [环境变量与文件位置](#环境变量与文件位置)
- [常见问题](#常见问题)
- [上游接口参考](#上游接口参考逆向定案)
- [隐私与安全](#隐私与安全) · [退出码](#退出码)

## 快速开始

```bash
# 安装（仓库内）：npm ci，可选 npm run build（启动从 ~0.5s 降到 ~0.2s），然后把 bin/thu 链到 PATH
ln -sf "$(pwd)/bin/thu" ~/.local/bin/thu

thu auth login            # 第一次：选「学号密码」，按提示完成二次认证，并开启 Passkey
thu auth status           # learn / id 两层会话都应为 valid
thu brief                 # 今天的课、紧迫作业、未读公告、图书馆到期、校园网
thu auth login --passkey  # 以后会话过期，用 Passkey 一步登回
```

也可以在仓库内用 `npm run thu -- <命令>` 或 `./bin/thu <命令>`。

## 输出格式与全局参数

**终端里**输出人类可读文本；**非 TTY（管道 / Agent 调用）**自动输出单行 JSON 信封：

```jsonc
// 成功
{ "ok": true, "data": ..., "meta": { "command": "life.card.balance", "fetched_at": "...", "cached": false } }
// 失败（退出码见文末）
{ "ok": false, "error": { "code": "AUTH_REQUIRED", "message": "...", "retryable": false,
                          "action": "ASK_USER_LOGIN", "hint": "..." } }
```

`action` 是给 Agent 的恢复动作：`FIX_ARGS` / `ASK_USER_INPUT` / `ASK_USER_LOGIN` / `CHECK_NETWORK` /
`ASK_USER_CONFIRM` / `RETRY_LATER` / `REPORT_BUG`。`retryable` 只有 `RATE_LIMITED`、`UPSTREAM_TIMEOUT` 为 `true`。

全局参数写在子命令前后均可：

| 参数                | 说明                                                          |
| ------------------- | ------------------------------------------------------------- |
| `--json`            | 强制 JSON 输出（非 TTY 默认开启）                             |
| `--fields id,title` | 字段白名单（压缩 Agent 上下文）                               |
| `--limit <n>`       | 列表条数上限（子命令里需要「数量」的参数因此改叫 `--max` 等） |
| `--debug`           | stderr 输出调试日志（Cookie / token / 学号已脱敏）            |
| `--no-cache`        | 跳过本地短期缓存，强制请求上游                                |
| `-V, --version`     | 版本号                                                        |

## 会话与登录（auth）

### `thu auth login`

```bash
thu auth login                  # 交互选择：1 学号密码 / 2 实名扫码 / 3 Passkey（本机已开启才出现）
thu auth login --passkey        # 直接 Passkey 无密码登录（推荐）
thu auth login --qr             # 直接实名认证扫码（「国家网络身份认证」APP）
thu auth login -u <学号>         # 密码方式预填学号
thu auth login --finger-print <fp>   # 指定已受信任的设备指纹（避免重复二次认证）
thu auth login --cookie 'XSRF-TOKEN=...; JSESSIONID=...'  # 兜底：导入浏览器里 learn 的 Cookie
```

| 方式     | 说明                                                                                                              |
| -------- | ----------------------------------------------------------------------------------------------------------------- |
| 学号密码 | 新设备会触发二次认证（企业微信 / 短信 / TOTP），可选择信任本设备；登录后会询问是否开启 Passkey                    |
| 实名扫码 | 终端里显示二维码，**约 2 分半就失效**（服务端实测，不是 4 分钟），扫完在 APP 上确认；扫码后同样会询问开启 Passkey |
| Passkey  | 本机软件验证器（私钥加密存储），全程免密；需先用前两种方式登录一次并开启                                          |

- 失败会分层重试：密码错回到「输入账号密码」，验证码错回到「选择验证方式」（验证码阶段可输 `r` 重发、`b` 换方式），
  扫码 / Passkey 失败回到「选择登录方式」。显式 `--qr` / `--passkey` 失败不重试。
- 输入密码时回显 `*`。密码只在内存中使用，不落盘。
- 已登录时再选扫码也可以：会单独申请新的扫码页，不影响现有会话。
- **非 TTY 下拒绝执行**（exit 3）：登录必须由人在终端完成，Agent 不应自动登录。
- 会话寿命：统一身份认证（id）会话闲置**约 1 小时**左右就可能失效（实测 66 分钟和 2 小时都出现过），
  失效后需要会话的命令返回 exit 3，重新 `thu auth login --passkey` 即可。日常命令会把学校轮换的 Cookie 写回本地，
  连续使用时会话能保持更久。

### `thu auth status` / `refresh` / `logout`

```bash
thu auth status               # 联网探活 learn 与 id 两层会话
thu auth status --local-only  # 只看本地文件，不联网（两个字段都是 unchecked）
thu auth refresh              # 用信任设备通道静默续期教务漫游
thu auth logout               # 删除本地会话并清空缓存（Passkey 文件保留）
```

两层会话的取值都是 `valid` / `expired` / `unreachable`（网络问题，不是过期）/ `missing`：

- `learn`：网络学堂会话，`learn` 系列命令用
- `id`：统一身份认证会话，教务、校园卡、电费、图书馆都靠它免密漫游

两者寿命不同：网络学堂还能用时 `id` 可能已经过期。`authenticated` 只有两者都 `valid` 才为 `true`。

### `thu auth passkey status|delete`

```bash
thu auth passkey status       # 名称 / 签名计数 / 创建时间（学号脱敏）
thu auth passkey delete       # 只删本机文件；学校侧凭据需到统一身份认证页面解绑
```

Passkey 不需要「刷新」：重新登录不会重新注册，签名计数自动递增。想换新密钥：`delete` → 登录 → 重新开启。

## 网络学堂（learn）

| 命令                                                                         | 说明                                                                                                                 |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `learn courses [--semester <id>]`                                            | 课程列表（id / 名称 / 教师 / 时间地点）；`<id>` 可为 `2026-2027-1`、`current`（默认）、`all`（所有学期，新学期在前） |
| `learn hw [--unsubmitted] [--due-within N] [--course <id>] [--summary]`      | 作业列表；`--summary` 只输出分桶统计（未交 / 逾期 / 今天 / 3 天内 / 7 天内）                                         |
| `learn notices [--unread] [--since YYYY-MM-DD] [--course <id>]`              | 公告；正文自动 HTML→纯文本（保留图片链接）                                                                           |
| `learn files --course <id>`                                                  | 课件列表（一次请求拿全部分类）                                                                                       |
| `learn download <file-id> --out <dir> [--course <id>]`                       | 下载单个课件；自动补扩展名、校验字节数；带 `--course` 定位更快                                                       |
| `learn download-course --course <id> --out <dir> [--ext pptx,pdf] [--max N]` | 批量下载某课程文件                                                                                                   |
| `learn hw-download --course <id> --homework <id> --out <dir>`                | 下载某次作业的教师附件（题目文档）                                                                                   |
| `learn discussions [--course <id>]`                                          | 讨论区（按最后回复排序）                                                                                             |
| `learn questionnaires [--course <id>] [--unsubmitted]`                       | 问卷                                                                                                                 |

课程 id、作业 id、文件 id 都从上一级列表的 `id` 字段取。下载文件名来自上游标题，已防路径穿越。

## 教务（info）

| 命令                                                         | 说明                                                  |
| ------------------------------------------------------------ | ----------------------------------------------------- |
| `info semester`                                              | 当前学期 id、名称、起止日期                           |
| `info schedule [--date today\|tomorrow\|YYYY-MM-DD]`         | 课表；不带参数为整学期周模板，`--date` 展开到具体日期 |
| `info schedule --week <n>`                                   | 只看某教学周                                          |
| `info grades [--semester 2026-2027-1] [--summary]`           | 成绩单；`--summary` 只输出学分加权 GPA 统计           |
| `info classroom [--building 六教] [--week N]`                | 某楼一周占用网格：每间教室各天的空闲 / 有课节次       |
| `info classroom [--building 三教] --date today [--period 3]` | 当天各教室空闲节次；加 `--period` 只列该节空闲的教室  |

- `--building` 不传时取配置 `classroom_building`。`--week` 与 `--date` 二选一。
- 节次时间：1 08:00–09:35 · 2 09:50–12:15 · 3 13:30–15:05 · 4 15:20–16:55 · 5 17:05–18:40 · 6 19:20–21:45
- 教学周：学期起始日为周末时，第 1 周从下一个周一算起（2026-2027-1 学期第 1 周周一为 09-14）。

## 校园生活（life）

| 命令                                                                 | 说明                                                                            | 登录   |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------- | ------ |
| `life washer buildings`                                              | 楼栋列表（含 id）                                                               | 不需要 |
| `life washer status [--find 紫荆6 \| --building <id>] [--available]` | 洗衣机状态（空闲 / 运转 + 剩余分钟）；都不传时取配置 `washer_find`              | 不需要 |
| `life card balance`                                                  | 姓名 / 卡号 / 余额 / 状态 / 单笔与日限额 / 有效期                               | 需要   |
| `life card tx [--days 7]`                                            | 最近 N 天（1–365）流水，最新在前，自动翻页 + 汇总；条数用全局 `--limit`         | 需要   |
| `life elec balance`                                                  | 剩余电量（度）/ 楼栋 / 房间 / 更新时间；`low` 为低电量告警                      | 需要   |
| `life elec history [--max-pages 5]`                                  | 电费充值明细（时间 / 金额 / 同步状态 / 楼号）+ 合计，最多翻 1–20 页             | 需要   |
| `life library seats [--find 北馆] [--available]`                     | 各馆各楼层各区域剩余座位（实时）                                                | 需要   |
| `life library loans [--due-within N]`                                | 在借书籍：按应还日期排序，含 `days_left` / `overdue` / `renewable` / 最晚续借日 | 需要   |
| `life library loans --history`                                       | 借阅历史（已归还）                                                              | 需要   |
| `life library bookings`                                              | 我的座位预约记录（最新一页，约 20 条）                                          | 需要   |

- 电费的「更新时间」是学校电表数据的时间，可能好几天不变，不代表命令取的是旧缓存。
- 校园卡接口没有「待领补助」字段，电费页面没有金额 / 单价，所以这两项不提供。
- 续借、预约座位、充值等写操作没有实现。

## 校园网（net）

```bash
thu net status                      # 在线状态 / IP / 在线时长 / 流量（免登录）
thu net probe [--force]             # 能否直连校内服务（见下节）
thu net login --dry-run             # 只探测 IP、构造参数，不认证
thu net login --confirm [-u 账号]    # srun 认证上线，在 TTY 里输入校园网密码
thu net logout --confirm [-u 账号]   # 下线
```

- 写操作不带 `--confirm` 直接返回 exit 5，且**不发任何网络请求**。账号默认取配置 `net_username`。
- 校园网密码可能与统一身份认证密码不同；密码不保存。
- ⚠️ `net login` 的真实认证还没有在真机上验证过（参数构造已对照 GoAuthing 测试向量）。

## 校外访问（network_mode / webvpn）

```bash
thu net probe --force                   # 当前判断：在不在校内
thu config set network_mode webvpn      # 强制按校外处理
thu config unset network_mode           # 回到自动探测
```

| `network_mode` | 行为                                                                                                        |
| -------------- | ----------------------------------------------------------------------------------------------------------- |
| `auto`（默认） | 4 秒超时探测教务服务器；「在校内」缓存 5 分钟，「不在校内」缓存 30 秒。被 307 到 `oauth…/lb-auth/` 也算校外 |
| `campus`       | 认定在校内，不探测                                                                                          |
| `webvpn`       | 认定在校外                                                                                                  |

校外时各功能怎么走（2026-11-25 校外实测）：

| 功能                                     | 校外                                                         |
| ---------------------------------------- | ------------------------------------------------------------ |
| `info schedule` / `grades` / `classroom` | 自动走 WebVPN                                                |
| `life card` / `elec` / `library`         | 直连，和校内一样（校园卡接口偶发 `CORE70235`，报可重试错误） |
| `learn` 全部、`life washer`              | 直连                                                         |
| `net`                                    | 只在校园网内有意义                                           |

WebVPN 会话：

```bash
thu webvpn status          # 联网确认会话是否真的有效（不只看本地 Cookie）
thu webvpn login           # 信任设备时免密建立；否则输入密码
thu webvpn login --password    # 跳过免密尝试，直接用密码
thu webvpn url <url>       # 校内地址 ⇄ 反代地址（传反代地址则还原）
```

- 本机是信任设备时，WebVPN 会话失效会自动经 checkSingle 免密重建，Passkey / 扫码登录的用户也一样，一般不用手动 `webvpn login`。
- ⚠️ WebVPN 会话**绑定出口 IP**。出口 IP 在请求之间变化（多线路负载均衡、部分代理 / 云主机）时会被注销
  （`logoutByIpChange`），报 exit 4 并写明原因——换出口稳定的网络即可，重新登录没用。

网络层失败的归类：

| 情况                         | 错误码               | 退出码 |
| ---------------------------- | -------------------- | ------ |
| 连不上校内服务（多半在校外） | `NETWORK_OFF_CAMPUS` | 4      |
| 校内是通的，只是该服务连不上 | `UPSTREAM_TIMEOUT`   | 6      |

## 一站式简报（brief）

```bash
thu brief
```

一次调用并行收集：学期与教学周、今天的课、作业（未交 / 逾期 / 3 天内 + 紧急列表）、未读公告数、
图书馆在借与 7 天内到期 / 逾期的书、校园网状态。任何一块失败只记进 `errors`，不影响其它部分。Agent 首选。

## 本地配置（config）

文件 `~/.config/thu-cli/config.json`（0644，只存楼名、账号名这类偏好，不存任何密码）。旧版 `~/.local/state/thu-cli/` 下的配置会自动迁移。

```bash
thu config get [key]          # 不带 key 列出全部
thu config set <key> <value>
thu config unset <key>
```

| key                  | 作用                                                       |
| -------------------- | ---------------------------------------------------------- |
| `washer_find`        | `life washer status` 不带 `--find` / `--building` 时的楼名 |
| `classroom_building` | `info classroom` 不带 `--building` 时的楼名                |
| `net_username`       | `net login` / `logout` 默认账号                            |
| `elec_low_threshold` | 低电量告警阈值（度，默认 20）                              |
| `network_mode`       | `auto`（默认）/ `campus` / `webvpn`                        |

未知 key 或非法值返回 exit 2。

## 缓存

只读结果缓存在 `~/.local/state/thu-cli/cache/`（目录 0700、文件 0600，按账号隔离）：

| 数据                                             | 缓存时长 |
| ------------------------------------------------ | -------- |
| 课表、课程列表、学期                             | 12 小时  |
| 作业、公告、成绩、图书馆在借                     | 5 分钟   |
| 校园卡余额 / 流水、电费余额 / 明细、座位预约记录 | 1 分钟   |
| 洗衣机、空教室、座位余量、校园网                 | 不缓存   |

- 命中时 `meta.cached` 为 `true`（只反映最外层调用）。
- `--no-cache` 或 `THU_NO_CACHE=1` 跳过读取并用新结果覆盖；失败的请求不缓存。
- `thu auth logout` 与任何一种重新登录都会清空缓存。

## MCP Server

```bash
thu mcp serve                 # stdio 模式，21 个只读工具
```

| 分组  | 工具                                                                                                                                                                                              |
| ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 综合  | `thu_brief`、`thu_auth_status`、`thu_net_status`                                                                                                                                                  |
| learn | `thu_learn_courses`、`thu_learn_homework`、`thu_learn_notices`、`thu_learn_files`、`thu_learn_discussions`、`thu_learn_questionnaires`                                                            |
| info  | `thu_info_semester`、`thu_info_schedule`、`thu_info_grades`、`thu_info_classroom`                                                                                                                 |
| life  | `thu_life_card_balance`、`thu_life_card_tx`、`thu_life_elec_balance`、`thu_life_elec_history`、`thu_life_washer`、`thu_life_library_seats`、`thu_life_library_loans`、`thu_life_library_bookings` |

参数说明见 [AGENT.md](../AGENT.md)。登录、下载、写操作不通过 MCP 暴露；会话失效时工具返回 `AUTH_REQUIRED`，需人在终端登录。

打包：

```bash
./scripts/package.sh --mcp     # dist/thu-cli.mcp.json（路径是本机绝对路径）
./scripts/package.sh --skill   # dist/thu-cli-skill-<版本>.tar.gz（SKILL.md + MANUAL + AGENT.md）
./scripts/package.sh --bin     # 源码 + tsx 的可独立运行包
```

## 环境变量与文件位置

| 路径 / 变量                            | 说明                                                 |
| -------------------------------------- | ---------------------------------------------------- |
| `~/.local/state/thu-cli/sessions.json` | 会话（0600）；跟随 `XDG_STATE_HOME`                  |
| `~/.local/state/thu-cli/passkey.json`  | Passkey（0600，私钥加密）                            |
| `~/.local/state/thu-cli/cache/`        | 响应缓存与网络探测结果                               |
| `~/.config/thu-cli/config.json`        | 配置；跟随 `XDG_CONFIG_HOME`                         |
| `THU_NO_CACHE=1`                       | 等同 `--no-cache`                                    |
| `THU_NETWORK_MODE`                     | 配置里没设 `network_mode` 时的兜底值（主要给测试用） |
| `THU_CAMPUS_PROBE_URL`                 | 覆盖校内探测地址（测试用）                           |

## 常见问题

| 现象                                        | 原因与处理                                                                                       |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| 网络学堂能用，教务 / 校园卡 / 电费报 exit 3 | `id` 会话过期而 `learn` 还在。`thu auth status` 会显示 `id: expired`，`thu auth login --passkey` |
| 扫码时提示「二维码已失效」                  | 二维码约 2 分半失效，重新 `thu auth login --qr`，出码后尽快扫                                    |
| `thu auth login` 在脚本 / Agent 里报 exit 3 | 设计如此：登录只能在交互终端完成                                                                 |
| 报「本地会话文件格式不对」                  | `thu auth logout` 后重新登录（坏文件不会挡住登录本身）                                           |
| 校外报 `logoutByIpChange`                   | 出口 IP 在变，换一个出口稳定的网络                                                               |
| 明明在校内却被判为校外                      | `thu net probe --force` 重新探测；或 `thu config set network_mode campus`                        |
| 报 `UPSTREAM_CHANGED`（exit 7）             | 学校页面结构变了，附 `--debug` 输出报告                                                          |

---

# 上游接口参考（逆向定案）

> 2026-11-21 起陆续实测，WebVPN 部分 2026-11-25 校外复测。学校改版后以代码为准。

## 认证链

### 统一身份认证（id.tsinghua.edu.cn）

- 实名扫码：登录页隐藏域 `SMRZAppid`/`SMRZSeq` → `GET /api/identity/identityVerification_for_login` 取二维码 →
  2 秒轮询 `POST /api/identity/check`，成功时 `object` 是回调地址（可能是相对路径）；二维码约 2 分 45 秒失效。
  ⚠️ 带着有效 id 会话请求登录页只会返回 checkSingle 免密页（没有扫码参数），扫码要用不带 id cookie 的会话
- 登录表单 `POST /do/off/ui/auth/login/check`：`i_user` + `i_pass`（SM2 加密，`"04"` 前缀）+ `fingerPrint`
- **信任设备免密**：`POST /do/off/ui/auth/login/checkSingle`（`i_rememberme=on` + fingerPrint）
  - ⭐ 只在「OAuth 流程挂着」时签发 ticket；单独 POST 返回空
  - ticket 跳转域按目标不同：info → `j_spring_security_thauth_roaming_entry?ticket=…`；
    card → `/userindex?ticket=…`；home → `m.myhome…/weixin//?ticket=…`
- Passkey：`/api/webauthn/enrollment/options→verify`（attestation fmt=none, flags=0x45）+
  `/api/webauthn/login/options→verify`（assertion flags=0x05，计数器单调递增）
- id 会话 JSESSIONID 闲置约 1–2 小时失效（实测不稳定）；`TSINGHUAUSERID` cookie 只是学号，不是票据

### WebVPN（webvpn.tsinghua.edu.cn）

- OAuth 2.0：`/login` → `oauth.tsinghua.edu.cn/thu-oauth/auth?client_id=WEBVPN` → id 表单
  （信任设备时是 checkSingle，免密）→ `oauth…/callback?ticket=` → `/login?oauth_login=true&code=` → `wengine_vpn_ticket` 生效
- 会话绑定出口 IP：IP 一变就被 302 到 `/login?logoutByIpChange=true`
- 反代内换票（2026-11-25 校外实测）：免密建立的会话里 info 门户未登录，`onlineAppRedirect` 一律 403。
  改走网页漫游：反代内 `roamingToApp` 会跳到**真实** id（不走反代）→ 直连 POST checkSingle →
  ticket 经反代交给 info → info 漫游到反代内 zhjw `portal3rd.do`（`roamZhjwPortalViaWebVpn`）。
  这种会话下 `jxmh_out.do` JSON 返回空，课表改抓 `portal3rd.do?url=/portal3rd.do&m=bks_yjkbSearch`
- 反代 URL：`/{http|https}[-端口]/<hostKey><path>`
- hostKey = hex(IV) + hex(AES-128-CFB(域名))，key = IV = `wrdvpnisthebest!`（前缀即 `77726476706e69737468656265737421`），
  任意校内域名可现算（`webVpnHostKey` / `decodeWebVpnHostKey`）。thu-info-app HOST_MAP 里 card、zhjwxk 两项是错的
- 校外网关：zhjw / info / jxgl 直连会 307 到 `oauth.tsinghua.edu.cn/lb-auth/lbredirect`，再转进 WebVPN；
  card、m.myhome、seat.lib、discover.lib 校外可直连

### 校内系统漫游（roamWithCheckSingle 通用链）

1. 访问目标系统受保护页 → 落到 id checkSingle 表单
2. POST checkSingle（fingerPrint）→ ticket 跳转
3. follow ticket → 目标系统会话建立

各系统 CAS form hash：

- info 课表：yyfwid `287C0C6D90ABB364CD5FDF1495199962`（经 info roamingToApp）
- card：`eea30cbe…`，payload 必须带 `?/userindex`
- home（电费）：`0a993de7…`，落地 m.myhome.tsinghua.edu.cn

## 教务（zhjw.cic.tsinghua.edu.cn，GBK 编码）

| 接口                                                                     | 说明                                                                                                                                                         |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `portal3rd.do?m=bks_yjkbSearch`                                          | 课表页；数据在内联 JS `getElementById('a节_星期')` + strHTML1 四字段（教师/性质/周次/教室）+ span 课程名                                                     |
| `jxmh_out.do?m=bks_jxrl_all&p_start_date=&p_end_date=&jsoncallback=m`    | 课表 JSON（**网页会话报超时**，需 App 入口；页面 HTML 才稳）                                                                                                 |
| `cj.cjCjbAll.do?m=bks_cjdcx&cjdlx=zw&flag=di1`                           | 成绩单（表头定位列：课程名/学分/等级/绩点/学期）                                                                                                             |
| `pk.classroomctrl.do?m=qyClassroomState&classroom=<GBK%XX>&weeknumber=N` | 空教室：每行首格「房间 : 容量(人)」，后面 42 格按周一第1节…周日第6节排列；空闲格 `title="空闲"`，有课格 `class=onteaching` 且 title 写明节次（用来校验列序） |

## 校园卡（card.tsinghua.edu.cn）

- 登录后 `GET /login/getUserInfoFromToken` → `{resultData:{loginuser}}`（需 `X-Requested-With` 头）
- `POST /business/getCardUserinfo`、`/business/querySelfTradeList`：**JSON body**（form 报服务异常）
- 响应 `{data:"<AES-128-ECB 密文>"}`：密钥 = 响应前 16 字符，PKCS7；明文 JSON
- 字段：`baseAccount.balance`（分）、`cardInfos[0].cardno/maxconsamt(单笔)/maxconstolamt(日)`；
  流水 `rows[]`：`txamt/balance`（分）、`mername`、`txname`（含「充值/圈存」=入账）
- pageSize 上限 100；**pageNumber 从 0 起算**（传 1 拿到的是第二页），需要翻页并按 `id` 去重
- 起止日期按本地时区计算（用 UTC 的话北京凌晨会漏掉当天）

## 宿舍电费（m.myhome.tsinghua.edu.cn，GBK）

- 充值明细 `/weixin/ele/netweb_ele_pay_record.aspx`：Repeater 每行 `Repeater1_ctlNN_{lblDateTime,lblmoney,lbltongbu,lbllouhao}`；
  无记录时仍渲染一行全空模板；翻页走 AspNetPager 回发（`__EVENTTARGET=netweb_ele_pay_recordCtrl1$pager1`，`__EVENTARGUMENT=页码`）
- 余量页 `/weixin/weixin_student_electricity_search.aspx`：
  `…_lblele`=剩余度数、`_lbltime`、`_lbllouhao`、`_lblroom`

## 图书馆借阅（discover.lib.tsinghua.edu.cn，Primo 后端）

thu-info-app 没有这个功能，链路逆向自 discover 前端 JS：

1. `GET /samlsp/redirectLogin?service=<discover>/transition?targetUrl=…` → 自动提交 `SAMLRequest` 表单到 `idp.tsinghua.edu.cn`（Shibboleth）
2. idp 的「Loading Session Information」页：原样提交表单（`csrf_token`、`shib_idp_ls_*`、`_eventId_proceed`）
3. 落到 id 表单 → checkSingle 免密 → `idp /Authn/External/info?ticket=` → 自动提交 `SAMLResponse` 到 discover `/samlsp/saml/SSO`
4. 落到 `/transition?ticket=…` → `GET /tsinghuasearch/primo/samlTicket?ticket=` 返回用户信息，其中 **`jwt` 字段是用户级 JWT**
   （`POST /primo/jwt` 给的是访客 JWT，查借阅会报「读者ID无效」）
5. `POST /tsinghuasearch/primo/loans`，form `lang=zh_CN&offset=1&bulk=N&type=active|history`，
   头 `PrimoAuthorization: Bearer <jwt>`，**还要带第 3 步留下的 discover 会话 cookie**（只带 JWT 会报 `code:-1 未登录`）
6. 字段：`duedate`/`duehour`（YYYYMMDD / HHMM）、`loandate`、`returndate`（历史）、`renew`（Y/N）、`maxrenewdate`、`loanstatus`；
   翻页看 `loans.showmore[0] === "Y"`

## 图书馆座位（seat.lib.tsinghua.edu.cn）

- id 表单 hash `ef84f6d6…`，checkSingle 后跳 `http://seat.lib.tsinghua.edu.cn/?ticket=…`（注意是 http）
- `api.php/areas/1/tree/1` 馆列表 → `api.php/areas/<馆id>` 楼层 → `api.php/areas/<楼层id>/date/<YYYY-MM-DD>` 区域；
  剩余 = `TotalCount - UnavailableSpace`；信封 `{status:1, msg, data:{list}}`
- 预约记录要**用户态**：id 表单 `ef84f6d6…/0?/api/id_tsinghua_callback` → `/user/index/book`（HTML 表格，第一列复选框是注释掉的）

## 洗衣机（api.cleverschool.cn，免登录）

- `POST /washapi4/device/tower` body `{}` → 62 栋楼
- `POST /washapi4/device/status` body `{towerKey}` → 设备数组；
  状态串「状态:运转 剩余时间:27分钟 更新时间:2026-11-21 22:33:05」按空格分词解析
- 备用 provider：海尔 `yshz-user.haier-ioc.com`（nearPosition 定位）
- ~~washer.sdevs.top~~ 已下线

## 校园网状态（auth4.tsinghua.edu.cn，免登录）

- `GET /cgi-bin/rad_user_info?callback=x`：JSONP 或裸 JSON；离线返回 `not_online_error`

---

# 隐私与安全

- 会话文件 `~/.local/state/thu-cli/sessions.json`（0600）；Passkey 文件 0600 且私钥
  AES-256-GCM 加密，主密钥存系统 keyring（Linux secret-tool / macOS security），
  keyring 不可用时 scrypt 口令派生——**绝不回落明文**
- 日志对 Cookie/Authorization/token/学号自动脱敏（core logger）
- 测试数据一律使用假学号/假 IP；git 历史已用 git-filter-repo 清理过真实学号和 IP
- CLI 与 MCP 输出中的学号一律脱敏（`2026***39`）

# 退出码

| code | 含义                            |
| ---- | ------------------------------- |
| 0    | 成功                            |
| 1    | 内部错误 INTERNAL_ERROR         |
| 2    | INVALID_ARGS / CONFIG_MISSING   |
| 3    | AUTH_REQUIRED / AUTH_EXPIRED    |
| 4    | NETWORK_OFF_CAMPUS              |
| 5    | CONFIRMATION_REQUIRED           |
| 6    | RATE_LIMITED / UPSTREAM_TIMEOUT |
| 7    | UPSTREAM_CHANGED                |
