# THU-CLI 使用手册

面向人类用户与 AI Agent 的完整参考。所有命令遵循 Agent-First 规范：
非 TTY 输出 JSON 信封 `{ok, data, meta}` / `{ok:false, error:{code,message,action,hint}}`。

## 全局参数

| 参数                | 说明                              |
| ------------------- | --------------------------------- |
| `--json`            | 强制 JSON 输出（非 TTY 默认开启） |
| `--fields id,title` | 字段白名单（压缩 Agent 上下文）   |
| `--limit 20`        | 列表条数上限                      |
| `--debug`           | stderr 输出调试日志（已脱敏）     |
| `--no-cache`        | 跳过本地短期缓存，强制请求上游    |

## 缓存

只读结果缓存在 `~/.local/state/thu-cli/cache/`（目录 0700、文件 0600，按账号隔离）：

| 数据                   | 缓存时长 |
| ---------------------- | -------- |
| 课表、课程列表、学期   | 12 小时  |
| 作业、公告、成绩       | 5 分钟   |
| 校园卡余额/流水、电费  | 1 分钟   |
| 洗衣机、空教室、校园网 | 不缓存   |

命中时信封里 `meta.cached` 为 `true`。`--no-cache`（或环境变量 `THU_NO_CACHE=1`）跳过读取并用新结果覆盖；
失败的请求不会被缓存；`thu auth logout` 和重新登录都会清空缓存。

## 会话与登录

### `thu auth login`

三种方式，交互选择或直接指定：

```bash
thu auth login                # 交互：密码(可能2FA) / 实名扫码 / Passkey
thu auth login --passkey      # Passkey 无密码（推荐，已注册时）
thu auth login --qr           # 国家网络身份认证 APP 扫码
thu auth login -u <学号>       # 指定用户名（密码方式）
```

- 登录后本机会话约 **2 小时**有效；过期后所有需要会话的命令返回 `AUTH_REQUIRED`
  并提示重新登录。
- 登录顺带建立 WebVPN OAuth 会话与教务漫游凭据。
- 已有 Passkey 时不会重复提示注册（密钥长期有效，签名计数自动递增）。

### `thu auth passkey status|delete`

```bash
thu auth passkey status       # 存在时显示 name/计数/创建时间（用户号脱敏）
thu auth passkey delete       # 删除本机文件（学校侧凭据需到 id 页面解绑）
```

> 「刷新」语义：Passkey 不需要刷新——重新登录**不需要**重新注册。
> 换新密钥 = `delete` → 登录 → 重新开启。

### `thu auth status` / `refresh` / `logout`

```bash
thu auth status               # learn / id 两层会话：valid | expired | unreachable(网络问题) | missing
thu auth status --local-only  # 只看本地文件，不联网
thu auth refresh              # 用信任设备通道静默续期教务漫游
thu auth logout               # 清除本地会话
```

`learn` 是网络学堂会话；`id` 是统一身份认证会话（约 2 小时），教务、校园卡、电费、图书馆都靠它免密漫游。
两者寿命不同：网络学堂还能用时，`id` 可能已经过期，这时那几类命令会返回 exit 3，需要重新登录。

## 网络学堂（learn）

| 命令                                                               | 说明                                                                               |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `learn courses [--semester <id>                                    | current                                                                            | all]` | 课程列表（id/名称/教师/时间地点）；`all` 逐个学期拉取，新学期在前 |
| `learn hw`                                                         | 作业列表；`--unsubmitted` `--due-within 7` `--course <id>` `--summary`（分桶统计） |
| `learn notices --unread`                                           | 公告（`--since` 日期过滤）；正文自动 HTML→纯文本                                   |
| `learn files --course <id>`                                        | 课件列表（一次请求全部）                                                           |
| `learn download <file_id> --out DIR`                               | 下载单个课件（自动补扩展名，校验字节数）                                           |
| `learn download-course --course <id> --out DIR --ext pptx --max 5` | 批量下载                                                                           |
| `learn hw-download <hw_id> --out DIR`                              | 下载作业附件                                                                       |
| `learn discussions` / `learn questionnaires --unsubmitted`         | 讨论 / 问卷                                                                        |

## 教务（info，需会话）

| 命令                                                             | 说明                                                  |
| ---------------------------------------------------------------- | ----------------------------------------------------- |
| `info semester`                                                  | 当前学期 id 与起止                                    |
| `info schedule [--date today\|tomorrow\|YYYY-MM-DD \| --week N]` | 课表；不带参数为整学期周模板，`--date` 展开到具体日期 |
| `info grades [--semester 2026-夏] [--summary]`                   | 成绩单 + 学分加权 GPA                                 |
| `info classroom --building 六教 [--week N]`                      | 一周内每间教室的空闲/有课节数                         |
| `info classroom --building 三教 --date today [--period 3]`       | 当天各教室空闲节次；加 `--period` 只列该节空闲的      |

节次时间（6 节制）：1 08:00 · 2 09:50 · 3 13:30 · 4 15:20 · 5 17:05 · 6 19:20。
教学周：学期起始日为周末时，第 1 周从下一个周一算起（2026-2027-1 学期第 1 周周一为 09-14）。

## 校园生活（life）

| 命令                                              | 说明                                                                       | 登录                     |
| ------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------ |
| `life washer buildings`                           | 62 栋楼列表（捷利接口）                                                    | 不需要                   |
| `life washer status --find 紫荆6 --available`     | 设备状态（空闲/工作中+剩余分钟）                                           | 不需要                   |
| `life elec balance`                               | 剩余电量/楼栋/房间/更新时间，`low` 为低电量告警                            | 需要（家园链）           |
| `life elec history [--max-pages 5]`               | 电费充值明细（时间/金额/同步状态/楼号）+ 合计                              | 需要（家园链）           |
| `life library seats [--find 北馆] [--available]`  | 各馆各楼层各区域剩余座位（实时，不缓存）                                   | 需要（座位系统漫游）     |
| `life library loans [--due-within N] [--history]` | 在借书籍（按应还日期排序，含剩余天数/逾期/可否续借）；`--history` 借阅历史 | 需要（discover SAML 链） |
| `life library bookings`                           | 我的座位预约记录（最新 20 条）                                             | 需要（座位系统用户态）   |
| `life card balance`                               | 余额/卡号/限额/有效期                                                      | 需要（独立 CAS）         |
| `life card tx --days 7 --limit 20`                | 流水（最新在前，自动翻页拉全量）+ 汇总；summary 基于全部流水               | 需要                     |

## 校园网（net）

```bash
thu net status                # 在线状态/IP/流量（免登录）
thu net login --dry-run       # 只探测 IP，不认证
thu net login --confirm [-u 账号]    # srun 认证上线，在 TTY 里输入校园网密码
thu net logout --confirm [-u 账号]   # 下线
```

不带 `--confirm` 时直接返回 exit 5，且不会发出任何网络请求。密码不保存。

## 本地配置（config）

文件 `~/.config/thu-cli/config.json`，不存任何密码（旧版本放在 `~/.local/state/thu-cli/` 的配置会自动迁移过来）。

```bash
thu config get [key]
thu config set <key> <value>
thu config unset <key>
```

| key                  | 作用                                            |
| -------------------- | ----------------------------------------------- |
| `washer_find`        | `life washer status` 不带 `--find` 时使用的楼名 |
| `classroom_building` | `info classroom` 不带 `--building` 时使用的楼名 |
| `net_username`       | `net login/logout` 默认使用的账号               |
| `elec_low_threshold` | 低电量告警阈值（度，默认 20）                   |

## 网络环境（network_mode）

```bash
thu net probe [--force]                 # 当前能否直连校内服务
thu config set network_mode webvpn      # 在校外时
```

- `auto`（默认）：2 秒超时探测教务服务器，「能连上」缓存 5 分钟、「连不上」缓存 30 秒。
  校外访问教务会被 307 到 `oauth.tsinghua.edu.cn/lb-auth/…`（再转进 WebVPN），这种情况算「不在校内」
- `campus`：认定在校内，不探测
- `webvpn`：认定在校外

在校外（`webvpn`，或 `auto` 判断连不上）时（2026-11-25 校外实测）：

| 功能                                                  | 校外怎么走                                                   |
| ----------------------------------------------------- | ------------------------------------------------------------ |
| `info schedule` / `grades` / `classroom`              | 自动走 WebVPN（教务、info 校外只能经 WebVPN）                |
| `life elec`、`life library`（座位 / 借阅 / 预约记录） | 直连即可，和校内一样                                         |
| `life card`                                           | 直连（实测余额能查；接口偶发拒绝 `CORE70235`，报可重试错误） |

WebVPN 会话**不再需要单独输密码**：本机是信任设备（`thu auth login` 时选过「信任此设备」）时，
会话失效会自动经 checkSingle 免密重建，Passkey / 扫码登录的用户也一样。只有设备未被信任时，
`thu webvpn login` 才会要求输入密码（`--password` 可直接走密码）。`thu webvpn status` 会联网确认会话是否真的有效。

⚠️ WebVPN 会话**绑定出口 IP**：出口 IP 在请求之间变化（多线路负载均衡、某些代理 / 云主机）时会被
注销（`logoutByIpChange`），这时报 `NETWORK_OFF_CAMPUS`（exit 4）并写明原因——换个出口稳定的网络即可，重新登录没用。

其它网络失败按下表报错：

| 情况                         | 错误码               | 退出码 |
| ---------------------------- | -------------------- | ------ |
| 连不上校内服务（多半在校外） | `NETWORK_OFF_CAMPUS` | 4      |
| 校内是通的，只是该服务连不上 | `UPSTREAM_TIMEOUT`   | 6      |

## 一站式

```bash
thu brief                     # 今日课程 + 作业紧迫度 + 公告 + 校园网（Agent 首选）
thu webvpn status|login|url   # WebVPN 会话管理；url 可双向转换（传反代地址则还原）
```

## MCP Server

```bash
thu mcp serve                 # stdio 模式，21 个只读工具
```

工具清单：`thu_brief`、`thu_auth_status`、`thu_learn_courses/homework/notices/files/discussions/questionnaires`、
`thu_info_semester/schedule/grades/classroom`、`thu_life_card_balance/card_tx/elec_balance/elec_history/library_seats/library_loans/library_bookings/washer`、`thu_net_status`。
参数说明见 [AGENT.md](../AGENT.md)。写操作不通过 MCP 暴露。

打包成 MCP 配置片段：`./scripts/package.sh --mcp`（生成 `dist/thu-cli.mcp.json`，里面的路径是本机绝对路径）。

---

# 上游接口参考（逆向定案，2026-11-21 实测）

## 认证链

### 统一身份认证（id.tsinghua.edu.cn）

- 登录表单 `POST /do/off/ui/auth/login/check`：`i_user` + `i_pass`（SM2 加密，`"04"` 前缀）+ `fingerPrint`
- **信任设备免密**：`POST /do/off/ui/auth/login/checkSingle`（`i_rememberme=on` + fingerPrint）
  - ⭐ 只在「OAuth 流程挂着」时签发 ticket；单独 POST 返回空
  - ticket 跳转域按目标不同：info → `j_spring_security_thauth_roaming_entry?ticket=…`；
    card → `/userindex?ticket=…`；home → `m.myhome…/weixin//?ticket=…`
- Passkey：`/api/webauthn/enrollment/options→verify`（attestation fmt=none, flags=0x45）+
  `/api/webauthn/login/options→verify`（assertion flags=0x05，计数器单调递增）
- id 会话 JSESSIONID ≈ 2 小时；`TSINGHUAUSERID` cookie 只是学号，不是票据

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
