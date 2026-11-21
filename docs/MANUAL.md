# THU-CLI 使用手册

面向人类用户与 AI Agent 的完整参考。所有命令遵循 Agent-First 规范：
非 TTY 输出 JSON 信封 `{ok, data, meta}` / `{ok:false, error:{code,message,action,hint}}`。

## 全局参数

| 参数                | 说明                              |
| ------------------- | --------------------------------- |
| `--json`            | 强制 JSON 输出（非 TTY 默认开启） |
| `--fields id,title` | 字段白名单（压缩 Agent 上下文）   |
| `--limit 20`        | 列表条数上限                      |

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

### `thu auth status` / `thu auth logout`

```bash
thu auth status               # {authenticated, learn: valid|expired|missing}
thu auth logout               # 清除本地会话
```

## 网络学堂（learn）

| 命令                                                               | 说明                                                                               |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `learn courses`                                                    | 课程列表（id/名称/教师/时间地点）                                                  |
| `learn hw`                                                         | 作业列表；`--unsubmitted` `--due-within 7` `--course <id>` `--summary`（分桶统计） |
| `learn notices --unread`                                           | 公告（`--since` 日期过滤）；正文自动 HTML→纯文本                                   |
| `learn files --course <id>`                                        | 课件列表（一次请求全部）                                                           |
| `learn download <file_id> --out DIR`                               | 下载单个课件（自动补扩展名，校验字节数）                                           |
| `learn download-course --course <id> --out DIR --ext pptx --max 5` | 批量下载                                                                           |
| `learn hw-download <hw_id> --out DIR`                              | 下载作业附件                                                                       |
| `learn discussions` / `learn questionnaires --unsubmitted`         | 讨论 / 问卷                                                                        |

## 教务（info，需会话）

| 命令                                               | 说明                                          |
| -------------------------------------------------- | --------------------------------------------- |
| `info semester`                                    | 当前学期 id 与起止                            |
| `info schedule`                                    | 课表（zhjw 漫游；三路径：直连→portal→WebVPN） |
| `info grades [--semester 2026-2027-1] [--summary]` | 成绩单 + GPA（学分加权）                      |
| `info classroom --building 六教 [--week 11]`       | 空教室（每教室空闲/有课节数）                 |

## 校园生活（life）

| 命令                                          | 说明                             | 登录             |
| --------------------------------------------- | -------------------------------- | ---------------- |
| `life washer buildings`                       | 62 栋楼列表（捷利接口）          | 不需要           |
| `life washer status --find 紫荆6 --available` | 设备状态（空闲/工作中+剩余分钟） | 不需要           |
| `life elec balance`                           | 剩余电量/楼栋/房间/更新时间      | 需要（家园链）   |
| `life card balance`                           | 余额/卡号/限额/有效期            | 需要（独立 CAS） |
| `life card tx --days 7 --limit 20`            | 流水 + 汇总（消费/充值）         | 需要             |

## 校园网（net）

```bash
thu net status                # 在线状态/IP/流量（免登录）
thu net login / logout        # Phase 3 未实现
```

## 一站式

```bash
thu brief                     # 今日课程 + 作业紧迫度 + 公告 + 校园网（Agent 首选）
thu webvpn status|login|url   # WebVPN OAuth 会话管理
```

## MCP Server

```bash
thu mcp serve                 # stdio 模式，11 个只读工具
```

工具清单：`thu_brief`、`thu_auth_status`、`thu_learn_courses/homework/notices/files/discussions/questionnaires`、`thu_info_schedule/semester`、`thu_net_status`。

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

- OAuth 2.0：`/login` → `oauth.tsinghua.edu.cn/thu-oauth/auth?client_id=WEBVPN` → id login → `wengine_vpn_ticket`
- 反代 URL：`/{http|https}/<hostKey><path>`，hostKey 前缀 = `wrdvpnisthebest!` hex（`77726476706e69737468656265737421`）
- hostKey 表（thu-info-app HOST_MAP）：zhjw=`eaff4b8b…`、info=`f9f94793…`、card=`f5f4408e…`、home=`fdee4993…`、id 反代=`f9f30f88…`

### 校内系统漫游（roamWithCheckSingle 通用链）

1. 访问目标系统受保护页 → 落到 id checkSingle 表单
2. POST checkSingle（fingerPrint）→ ticket 跳转
3. follow ticket → 目标系统会话建立

各系统 CAS form hash：

- info 课表：yyfwid `287C0C6D90ABB364CD5FDF1495199962`（经 info roamingToApp）
- card：`eea30cbe…`，payload 必须带 `?/userindex`
- home（电费）：`0a993de7…`，落地 m.myhome.tsinghua.edu.cn

## 教务（zhjw.cic.tsinghua.edu.cn，GBK 编码）

| 接口                                                                     | 说明                                                                                                     |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `portal3rd.do?m=bks_yjkbSearch`                                          | 课表页；数据在内联 JS `getElementById('a节_星期')` + strHTML1 四字段（教师/性质/周次/教室）+ span 课程名 |
| `jxmh_out.do?m=bks_jxrl_all&p_start_date=&p_end_date=&jsoncallback=m`    | 课表 JSON（**网页会话报超时**，需 App 入口；页面 HTML 才稳）                                             |
| `cj.cjCjbAll.do?m=bks_cjdcx&cjdlx=zw&flag=di1`                           | 成绩单（表头定位列：课程名/学分/等级/绩点/学期）                                                         |
| `pk.classroomctrl.do?m=qyClassroomState&classroom=<GBK%XX>&weeknumber=N` | 空教室（td title「教室名 周X第N节,有课」/「空闲」）                                                      |

## 校园卡（card.tsinghua.edu.cn）

- 登录后 `GET /login/getUserInfoFromToken` → `{resultData:{loginuser}}`（需 `X-Requested-With` 头）
- `POST /business/getCardUserinfo`、`/business/querySelfTradeList`：**JSON body**（form 报服务异常）
- 响应 `{data:"<AES-128-ECB 密文>"}`：密钥 = 响应前 16 字符，PKCS7；明文 JSON
- 字段：`baseAccount.balance`（分）、`cardInfos[0].cardno/maxconsamt(单笔)/maxconstolamt(日)`；
  流水 `rows[]`：`txamt/balance`（分）、`mername`、`txname`（含「充值/圈存」=入账）
- pageSize 上限 100

## 宿舍电费（m.myhome.tsinghua.edu.cn，GBK）

- 余量页 `/weixin/weixin_student_electricity_search.aspx`：
  `…_lblele`=剩余度数、`_lbltime`、`_lbllouhao`、`_lblroom`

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
- 测试数据一律假学号/假 IP；git 历史含早期提交的真实学号（私有仓库；
  如需公开请先用 git-filter-repo 清理 #11/#9/#6 等提交）

# 退出码

| code | 含义                                       |
| ---- | ------------------------------------------ |
| 0    | 成功                                       |
| 1    | 内部错误 INTERNAL_ERROR                    |
| 2    | 参数/认证错误 INVALID_ARGS / AUTH_REQUIRED |
| 3    | AUTH_EXPIRED                               |
| 4    | NETWORK_OFF_CAMPUS                         |
| 5    | CONFIRMATION_REQUIRED                      |
| 6    | RATE_LIMITED / UPSTREAM_TIMEOUT            |
| 7    | UPSTREAM_CHANGED                           |
