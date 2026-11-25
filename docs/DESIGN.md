> **说明（2026-11-25）**：这是项目启动时的原始设计文档快照，保留作参考，**不再随实现更新**。
> 实际命令与行为以 [MANUAL.md](MANUAL.md) / [AGENT.md](../AGENT.md) 为准，开发进度以根目录 [thu_cli.md](../thu_cli.md) 的路线图为准。
> 主要出入：没有 vendor thu-info-lib（按其接口自行实现漫游链）、bin 用 tsx 运行、会话寿命约 1 小时而非 2 小时、
> 图书馆 / 电费明细 / brief / 缓存 / WebVPN 自动路由等为后续新增。

# THU-CLI 架构设计与 Phase 1 开发指导文档（Agent-First 规范）

本文档汇总清华一站式 CLI 工具（暂称 `thu`）的定位、上游接口复用策略、命令树契约、面向 AI Agent 的 I/O 协议，以及优先落地的认证模块（`auth`）与 Phase 1 核心实现骨架，可直接作为项目根目录下的 `docs/DESIGN.md` 或 AI Coding Agent 的上下文规范。

---

## 一、项目定位与核心设计铁律

对 AI Agent 而言，直接通过浏览器自动化操作清华教务、网络学堂与后勤系统耗时高、耗 Token 且极易受 DOM 变动影响。`thu-cli` 的目标是将高频校园服务封装为确定性、低延迟、管道友好的命令行工具，同时保留 MCP Server 扩展能力。

### 四条核心铁律

1. **Agent-First，兼顾人类**：检测到非 TTY 管道环境时默认输出紧凑 JSON；在人类交互终端（TTY）下默认渲染简洁人类可读文本。所有命令均支持显式传入 `--json`。
2. **严格流分离**：结构化业务数据只写入 `stdout`；调试日志、告警、进度信息严格写入 `stderr`。严禁在 `stdout` 中混入任何非 JSON 提示语。
3. **无交互与快速失败（Fail-Fast）**：除 `thu auth login` 交互通道外，任何子命令绝不允许阻塞等待 `stdin`。遇到凭证失效、验证码或校外断网，立即返回标准错误 JSON 与非零退出码。
4. **内核与外壳解耦**：认证、抓取、解析与聚合逻辑归入无头 `core` 层，CLI 与 MCP Server 仅作为两层薄外壳，确保两套入口的数据结构与行为完全一致。

---

## 二、上游接口选型与混合复用策略

### 1. 主流开源参考方案对比

| 维度             | `OneTHU` (`smartThise/OneTHU`)                              | `thu-info-lib` (`thu-info-app/packages/thu-info-lib`)                                                               | `learnX` (`thu-learn-lib`)                                                  |
| :--------------- | :---------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------- |
| **项目形态**     | 基于 **Tauri + TypeScript** 的跨端 APP 与 Agent 统一重构    | React Native 应用 Monorepo 内的独立无头协议包（原独立 `thu-info-lib` 仓库已归档）                                   | 独立纯 JS/TS 网络学堂协议库（另有无原生依赖版本 `thu-learn-lib-no-native`） |
| **业务覆盖**     | Info + 网络学堂 + 选课（NextTHUxk）+ 雨课堂；不含体育场预约 | **最契合 `info` + `life` 规划**：课表、成绩、空教室、新版校园卡（余额/流水）、宿舍电费（余量/记录）、图书馆、校园网 | **网络学堂专精**：课程、公告、课件、作业（含补交 DDL）、讨论/答疑、日历     |
| **CLI 复用成本** | 中等偏高（需评估 Tauri Rust 侧 HTTP/Cookie 耦合度）         | **极低**（天然抽离协议/登录/解析层，适合直接 vendor 到 Node/MCP）                                                   | **极低**（纯 ESM/TS，原生支持 `tough-cookie` 与设备指纹）                   |
| **维护特征**     | 迭代快，对近期页面改版响应及时                              | 社区长期维护，边界清晰，适合“零手改”同步上游                                                                        | 事实标准库，接口非常稳定                                                    |

### 2. 推荐策略：成熟无头库为底座，向 `OneTHU` 借扩展

- **底座选型（TypeScript / Node.js 22+ 或 Bun）**：
  - `learn` 模块：通过 npm 直接安装 `thu-learn-lib`。
  - `info` + `life`（校园卡、电费、图书馆）模块：通过 sparse-checkout 将 `thu-info-community/thu-info-app` 中的 `packages/thu-info-lib` 同步至 `vendor/thu-info-lib`（**原则上不手改源码**，上游修复后一键同步）。
  - `life washer` 模块：独立封装 `washer.sdevs.top` 接口。
  - `net` 模块（Phase 3）：参考 `z4yx/GoAuthing` 的 Auth4/6 协议实现。
- **向 `OneTHU` 借鉴**：
  - 当学校接口改版导致 `thu-info-lib` 局部解析失效时，参考 `OneTHU` 获取补丁思路。
  - 二期若需接入 **雨课堂** 或 **选课分析**，直接参考 `OneTHU` 的协议实现。

---

## 三、命令树结构与接口契约

采用 `thu <domain> <resource> <action> [flags]` 的动宾分离设计。`info` 聚焦教务与学术信息，`life` 聚焦校园生活、消费与后勤（包含校园卡与宿舍电费）。

### 1. 完整命令树

```text
thu
├── auth                            # 身份认证与本地会话管理
│   ├── login                       # 交互式登录（支持密码/设备指纹 / 浏览器 Cookie 兜底导入）
│   ├── status                      # 检查本地与各子系统会话存活状态（Agent 常用）
│   ├── refresh                     # 尝试使用 CAS TGC 静默续期各子系统
│   └── logout                      # 销毁本地会话文件
│
├── learn                           # 网络学堂 (learn.tsinghua.edu.cn)
│   ├── courses                     # 课程列表（--semester current | all）
│   ├── hw                          # 作业列表（--unsubmitted --due-within 7d --course <id>）
│   ├── notices                     # 课程公告（--unread --since <ISO日期>）
│   ├── files                       # 课件列表（--course <id>）
│   └── download <file_id>          # 下载课件（--out <dir>）
│
├── info                            # 教务与教学信息 (info.tsinghua.edu.cn)
│   ├── schedule                    # 课表查询（--date today | --week <n>）
│   ├── grades                      # 成绩单与 GPA 统计（--semester <term>）
│   └── classroom                   # 空教室查询（--building <楼名> --date <date> --period <节次>）
│
├── life                            # 校园生活、消费与后勤
│   ├── card                        # 校园卡管理
│   │   ├── balance                 # 查询余额、待领补助与卡状态
│   │   └── tx                      # 查询近期消费流水（--days 7 --limit 20，附带汇总统计）
│   ├── elec                        # 宿舍电费管理
│   │   ├── balance                 # 查询宿舍剩余电量、折合金额与低电量告警
│   │   └── history                 # 查询近期购电/用电记录（--limit 10）
│   ├── washer                      # 宿舍洗衣机实时状态（--building <楼号> --available）
│   └── library                     # 图书馆在借书籍、到期提醒与座位状态
│
├── net                             # 校园网认证 (auth4/6.tsinghua.edu.cn)
│   ├── status                      # 当前在线 IP、套餐流量与余额
│   ├── login                       # 校园网认证上线（写操作，需 --confirm）
│   └── logout                      # 校园网下线（写操作，需 --confirm）
│
├── config                          # 本地偏好配置（默认宿舍楼、房间号、网络模式）
│   ├── set <key> <value>
│   └── get [key]
│
└── mcp                             # Model Context Protocol 服务入口
    └── serve                       # 启动 stdio 模式 MCP Server
```

### 2. 全局参数规范

| 参数         | 类型    | 说明                                                                                 |
| :----------- | :------ | :----------------------------------------------------------------------------------- |
| `--json`     | boolean | 强制以紧凑 JSON 输出（非 TTY 时默认开启）                                            |
| `--fields`   | string  | 逗号分隔的字段白名单（如 `--fields id,title,deadline`），用于压缩 Agent 上下文 Token |
| `--limit`    | number  | 限制列表型返回结果的最大条数                                                         |
| `--no-cache` | boolean | 跳过本地短期缓存，强制请求上游最新数据                                               |
| `--dry-run`  | boolean | 写操作模拟执行，返回预估变更而不实际落库                                             |
| `--confirm`  | boolean | 写操作安全锁，未携带时拒绝执行并返回 Exit Code 5                                     |

### 3. 模块与上游映射表

| CLI 模块      | 读写属性       | 认证依赖          | 上游来源                                                                   |
| :------------ | :------------- | :---------------- | :------------------------------------------------------------------------- |
| `auth`        | 写（本地）     | 无                | `thu-learn-lib` + `vendor/thu-info-lib`（共享 `tough-cookie`）             |
| `learn`       | 只读（含下载） | CAS → Learn       | `thu-learn-lib` / 参考 `thu-learn-downloader`                              |
| `info`        | 只读           | CAS → Info        | `vendor/thu-info-lib`（`getSchedule` / `getReport` / `getClassroomState`） |
| `life card`   | 只读           | CAS → Info/Card   | `vendor/thu-info-lib`（`getCampusCardInfo` / `getCampusCardTransactions`） |
| `life elec`   | 只读           | CAS → Home/Info   | `vendor/thu-info-lib`（`getEleRemainder` / `getElePayRecord`）             |
| `life washer` | 只读           | 公开 / 轻量 Token | `washer.sdevs.top` 后端接口                                                |
| `net`         | 读 / 写        | 校园网账号        | 参考 `z4yx/GoAuthing`                                                      |

---

## 四、面向 Agent 的 I/O 协议与错误码规范

### 1. 统一 JSON 信封（Envelope）

- 时间统一使用 ISO 8601 格式（推荐带时区偏移或 UTC Z）。
- **成功响应（Exit Code 0）**：

```json
{
  "ok": true,
  "data": {},
  "meta": {
    "command": "life.elec.balance",
    "fetched_at": "2026-11-19T08:38:00+08:00",
    "cached": false
  }
}
```

- **失败响应（Exit Code 非 0）**：附带专门给 Agent 阅读的 `action` 与 `hint` 字段。

```json
{
  "ok": false,
  "error": {
    "code": "AUTH_EXPIRED",
    "message": "网络学堂会话已失效。",
    "retryable": false,
    "action": "ASK_USER_LOGIN",
    "hint": "请提示用户在终端执行 `thu auth login` 重新认证。"
  }
}
```

### 2. 典型数据模型示例

**`thu life elec balance --json`**（CLI 端预计算折合金额与低电量布尔标志）：

```json
{
  "ok": true,
  "data": {
    "remaining_kwh": 42.6,
    "estimated_yuan": 20.87,
    "low_balance_warning": false,
    "threshold_kwh": 10
  },
  "meta": {
    "command": "life.elec.balance",
    "fetched_at": "2026-11-19T08:38:00+08:00",
    "cached": false
  }
}
```

**`thu life card tx --days 3 --limit 5 --json`**（CLI 端预聚合 `summary`，避免大模型做浮点累加出错）：

```json
{
  "ok": true,
  "data": {
    "summary": {
      "total_spent_yuan": 86.4,
      "total_recharge_yuan": 100.0,
      "count": 2
    },
    "items": [
      {
        "time": "2026-11-19T07:52:14+08:00",
        "merchant": "清芬园一层早餐",
        "type": "expense",
        "amount_yuan": -8.5,
        "balance_after_yuan": 128.5
      }
    ]
  },
  "meta": { "command": "life.card.tx", "fetched_at": "2026-11-19T08:38:00+08:00", "cached": false }
}
```

### 3. 退出码与 Agent 恢复动作映射

| Exit Code | Error Code                          | `retryable` | `action` 枚举                 | 含义与 Agent 预期行为                                     |
| :-------- | :---------------------------------- | :---------- | :---------------------------- | :-------------------------------------------------------- |
| `0`       | -                                   | -           | -                             | 执行成功                                                  |
| `1`       | `INTERNAL_ERROR`                    | `false`     | `REPORT_BUG`                  | 未预期内部错误                                            |
| `2`       | `INVALID_ARGS` / `CONFIG_MISSING`   | `false`     | `FIX_ARGS` / `ASK_USER_INPUT` | 参数错误或缺少必要配置（如宿舍号）                        |
| `3`       | `AUTH_REQUIRED` / `AUTH_EXPIRED`    | `false`     | `ASK_USER_LOGIN`              | 未登录或会话过期，停止重试并提示人类运行 `thu auth login` |
| `4`       | `NETWORK_OFF_CAMPUS`                | `false`     | `CHECK_NETWORK`               | 需要校内网或开启 WebVPN                                   |
| `5`       | `CONFIRMATION_REQUIRED`             | `false`     | `ASK_USER_CONFIRM`            | 写操作缺少 `--confirm`，先向人类展示 `--dry-run` 结果     |
| `6`       | `RATE_LIMITED` / `UPSTREAM_TIMEOUT` | `true`      | `RETRY_LATER`                 | 上游限流或短暂超时，可退避重试                            |
| `7`       | `UPSTREAM_CHANGED`                  | `false`     | `REPORT_BUG`                  | 上游 HTML/JSON 解析失败，学校接口可能已改版               |

---

## 五、本地认证态管理与网络适配

### 1. XDG 分层存储布局

```text
~/.config/thu-cli/
└── config.json               # 非敏感偏好（默认宿舍、网络模式、缓存配置），权限 0644

~/.local/state/thu-cli/
├── sessions.json             # 持久化 fingerPrint 与 tough-cookie 序列化状态，权限强制 0600
└── cache/                    # 短期响应缓存，权限 0700

系统密钥环（可选，默认不落盘明文密码）
└── thu-cli:credentials       # Linux libsecret / macOS Keychain / Windows Credential Manager
```

### 2. 登录与跨进程免密复用机制

清华大学统一身份认证（`id.tsinghua.edu.cn`）对新设备敏感，认证层设计遵循三点：

1. **持久化固定 `fingerPrint`**：首次生成或由用户从受信任浏览器导入并写入 `sessions.json`，避免每次请求被视为新设备而重复触发 2FA。
2. **共享可序列化 `CookieJar`**：使用 `tough-cookie` 统一管理 Cookie，每次业务请求结束后回写最新 Cookie（如刷新的 CSRF Token 与会话 Cookie）。
3. **双通道登录**：
   - 主通道：人类在交互式 TTY 中执行 `thu auth login`（支持 `--finger-print`）。
   - 兜底通道：`thu auth login --cookie '...'`，直接导入浏览器请求头中的 Cookie，专门应对学校临时上线复杂验证码或认证改版。

### 3. 会话续期与校外 WebVPN 路由

- **续期状态机**：优先复用子系统 Cookie → 遇到 302 跳回认证页时尝试用 CAS TGC 静默换票（最多 1 次）→ 仍要求密码/2FA 时立即标记过期并抛出 Exit Code `3`。
- **网络模式（`network.mode`）**：支持 `auto`（默认，短超时探测校内连通性并缓存 5 分钟，校外尝试走 WebVPN 或快速报 Exit Code `4`）、`campus`（仅直连）、`webvpn`（强制走 WebVPN URL 转换）。

---

## 六、工程目录结构、缓存与安全规范

### 1. 推荐目录结构

```text
thu-cli/
├── package.json
├── tsconfig.json
├── scripts/
│   └── sync-vendor.sh            # 从 thu-info-app sparse-checkout 同步 packages/thu-info-lib
├── vendor/
│   └── thu-info-lib/             # 上游只读拷贝（不直接手改业务代码）
├── docs/
│   ├── DESIGN.md                 # 本文档
│   └── AGENT.md                  # 供外部 AI Agent 阅读的精简调用手册
├── src/
│   ├── core/                     # 纯业务内核（零 CLI/TTY 依赖）
│   │   ├── errors.ts             # ThuError 与退出码映射
│   │   ├── config.ts             # config.json 读写与校验（zod）
│   │   ├── cache.ts              # 短 TTL 文件缓存层
│   │   ├── auth/
│   │   │   ├── session-store.ts  # 0600 权限原子落盘与 CookieJar 还原
│   │   │   └── helper-factory.ts # 跨进程免密注入 thu-learn-lib / thu-info-lib
│   │   ├── adapters/             # 上游隔离层（学校改接口仅改此处）
│   │   │   ├── learn.adapter.ts
│   │   │   ├── info.adapter.ts
│   │   │   ├── card.adapter.ts
│   │   │   ├── elec.adapter.ts
│   │   │   ├── washer.adapter.ts
│   │   │   └── net.adapter.ts
│   │   └── services/             # 数据标准化与汇总聚合
│   ├── cli/                      # CLI 外壳（commander）
│   │   ├── index.ts
│   │   ├── output.ts             # 信封封装、TTY 检测与 --fields 裁剪
│   │   ├── prompt.ts             # 终端密码隐藏输入
│   │   └── commands/
│   │       ├── auth.cmd.ts
│   │       ├── learn.cmd.ts
│   │       ├── info.cmd.ts
│   │       ├── life.cmd.ts
│   │       ├── net.cmd.ts
│   │       └── config.cmd.ts
│   └── mcp/                      # MCP Server 外壳（Phase 2）
│       ├── server.ts
│       └── tools.ts
└── tests/
    ├── fixtures/                 # 脱敏后的上游 HTML/JSON 样本
    ├── adapters/                 # 基于 Mock 的解析单元测试
    └── cli/                      # JSON 信封、退出码与 --fields 契约测试
```

### 2. 缓存 TTL 建议

| 数据类别                       | 推荐 TTL    | 理由               |
| :----------------------------- | :---------- | :----------------- |
| 课表、课程列表                 | 12 小时     | 学期内基本不变     |
| 作业、公告、成绩               | 5 分钟      | 兼顾时效与防限流   |
| 校园卡余额/流水、宿舍电费      | 1 分钟      | 消费后可能立即复查 |
| 洗衣机状态、空教室、校园网状态 | 0（不缓存） | 强实时状态         |

### 3. 安全与测试原则

- **日志脱敏**：`stderr` 调试日志输出前自动过滤 `Cookie`、`Authorization`、`password`、完整学号与卡号。
- **写操作护栏**：所有写命令未带 `--confirm` 时拒绝执行（Exit Code `5`），支持 `--dry-run` 预览变更。
- **Fixture 驱动测试**：日常单测与 CI 跑在脱敏抓包样本 + Mock HTTP 上，避免高频请求学校服务器触发风控。

---

## 七、Phase 1 核心代码骨架（优先落地登录模块）

### 1. 上游 Vendor 同步脚本（`scripts/sync-vendor.sh`）

```bash
#!/usr/bin/env bash
set -euo pipefail

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT

git clone --depth 1 --filter=blob:none --sparse \
  https://github.com/thu-info-community/thu-info-app.git "$TMP_DIR"

git -C "$TMP_DIR" sparse-checkout set packages/thu-info-lib

rm -rf vendor/thu-info-lib
mkdir -p vendor
cp -r "$TMP_DIR/packages/thu-info-lib" vendor/thu-info-lib

git -C "$TMP_DIR" rev-parse HEAD > vendor/thu-info-lib/.upstream-commit
echo "Synced thu-info-lib at $(cat vendor/thu-info-lib/.upstream-commit)"
```

### 2. 依赖配置（`package.json`）

```json
{
  "name": "thu-cli",
  "version": "0.1.0",
  "type": "module",
  "bin": {
    "thu": "./dist/cli/index.js"
  },
  "scripts": {
    "sync:vendor": "bash scripts/sync-vendor.sh",
    "dev": "tsx src/cli/index.ts",
    "build": "tsup src/cli/index.ts --format esm --dts --clean",
    "typecheck": "tsc --noEmit",
    "test": "vitest run"
  },
  "dependencies": {
    "commander": "^13.0.0",
    "thu-learn-lib": "latest",
    "thu-info-lib": "file:./vendor/thu-info-lib",
    "tough-cookie": "^5.0.0",
    "zod": "^3.24.0"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "@types/tough-cookie": "^4.0.5",
    "tsup": "^8.3.0",
    "tsx": "^4.19.0",
    "typescript": "^5.7.0",
    "vitest": "^2.1.0"
  }
}
```

### 3. 统一错误体系（`src/core/errors.ts`）

```ts
export type ErrorCode =
  | "INVALID_ARGS"
  | "CONFIG_MISSING"
  | "AUTH_REQUIRED"
  | "AUTH_EXPIRED"
  | "NETWORK_OFF_CAMPUS"
  | "CONFIRMATION_REQUIRED"
  | "RATE_LIMITED"
  | "UPSTREAM_TIMEOUT"
  | "UPSTREAM_CHANGED"
  | "INTERNAL_ERROR";

export type AgentAction =
  | "FIX_ARGS"
  | "ASK_USER_INPUT"
  | "ASK_USER_LOGIN"
  | "CHECK_NETWORK"
  | "ASK_USER_CONFIRM"
  | "RETRY_LATER"
  | "REPORT_BUG";

const EXIT_CODE_MAP: Record<ErrorCode, number> = {
  INVALID_ARGS: 2,
  CONFIG_MISSING: 2,
  AUTH_REQUIRED: 3,
  AUTH_EXPIRED: 3,
  NETWORK_OFF_CAMPUS: 4,
  CONFIRMATION_REQUIRED: 5,
  RATE_LIMITED: 6,
  UPSTREAM_TIMEOUT: 6,
  UPSTREAM_CHANGED: 7,
  INTERNAL_ERROR: 1,
};

export interface ThuErrorOptions {
  code: ErrorCode;
  message: string;
  action: AgentAction;
  hint: string;
  retryable?: boolean;
  cause?: unknown;
}

export class ThuError extends Error {
  readonly code: ErrorCode;
  readonly exitCode: number;
  readonly action: AgentAction;
  readonly hint: string;
  readonly retryable: boolean;

  constructor(opts: ThuErrorOptions) {
    super(opts.message, { cause: opts.cause });
    this.name = "ThuError";
    this.code = opts.code;
    this.exitCode = EXIT_CODE_MAP[opts.code];
    this.action = opts.action;
    this.hint = opts.hint;
    this.retryable = opts.retryable ?? false;
  }

  toJSON() {
    return {
      ok: false as const,
      error: {
        code: this.code,
        message: this.message,
        retryable: this.retryable,
        action: this.action,
        hint: this.hint,
      },
    };
  }
}
```

### 4. JSON 信封与裁剪输出（`src/cli/output.ts`）

```ts
import { ThuError } from "../core/errors.js";

export interface OutputOptions {
  json?: boolean;
  fields?: string;
  limit?: number;
  command: string;
  cached?: boolean;
}

export function shouldOutputJson(explicitJson?: boolean): boolean {
  return Boolean(explicitJson) || !process.stdout.isTTY;
}

function pickFields<T>(data: T, fieldsCsv?: string, limit?: number): unknown {
  const fields = fieldsCsv
    ? fieldsCsv
        .split(",")
        .map((f) => f.trim())
        .filter(Boolean)
    : null;

  const projectItem = (item: unknown) => {
    if (!fields || !item || typeof item !== "object" || Array.isArray(item)) {
      return item;
    }
    const out: Record<string, unknown> = {};
    for (const key of fields) {
      if (key in (item as Record<string, unknown>)) {
        out[key] = (item as Record<string, unknown>)[key];
      }
    }
    return out;
  };

  if (Array.isArray(data)) {
    const sliced = typeof limit === "number" ? data.slice(0, limit) : data;
    return sliced.map(projectItem);
  }
  return projectItem(data);
}

export function emitSuccess<T>(
  data: T,
  opts: OutputOptions,
  humanFormatter?: (data: T) => string,
): void {
  const projected = pickFields(data, opts.fields, opts.limit);

  if (shouldOutputJson(opts.json)) {
    const envelope = {
      ok: true as const,
      data: projected,
      meta: {
        command: opts.command,
        fetched_at: new Date().toISOString(),
        cached: opts.cached ?? false,
        ...(Array.isArray(projected) ? { count: projected.length } : {}),
      },
    };
    process.stdout.write(`${JSON.stringify(envelope)}\n`);
    return;
  }

  if (humanFormatter) {
    process.stdout.write(`${humanFormatter(data)}\n`);
  } else {
    process.stdout.write(`${JSON.stringify(projected, null, 2)}\n`);
  }
}

export function emitError(err: unknown, explicitJson?: boolean): never {
  const thuErr =
    err instanceof ThuError
      ? err
      : new ThuError({
          code: "INTERNAL_ERROR",
          message: err instanceof Error ? err.message : String(err),
          action: "REPORT_BUG",
          hint: "发生未预期内部错误，请附加 --debug 重新运行或检查上游接口变化。",
          cause: err,
        });

  if (shouldOutputJson(explicitJson)) {
    process.stdout.write(`${JSON.stringify(thuErr.toJSON())}\n`);
  } else {
    process.stderr.write(`[${thuErr.code}] ${thuErr.message}\n提示: ${thuErr.hint}\n`);
  }
  process.exit(thuErr.exitCode);
}
```

### 5. 本地会话持久化（`src/core/auth/session-store.ts`）

```ts
import crypto from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { CookieJar, type SerializedCookieJar } from "tough-cookie";
import { ThuError } from "../errors.js";

export interface StoredSession {
  version: 1;
  username?: string;
  fingerPrint: string;
  fingerGenPrint?: string;
  cookieJar: SerializedCookieJar;
  updatedAt: string;
}

export function getStateDir(): string {
  const xdgState = process.env.XDG_STATE_HOME;
  return path.join(xdgState || path.join(os.homedir(), ".local", "state"), "thu-cli");
}

export function getSessionFilePath(): string {
  return path.join(getStateDir(), "sessions.json");
}

export function generateFingerPrint(): string {
  return crypto.randomBytes(16).toString("hex");
}

export async function loadSession(): Promise<StoredSession | null> {
  try {
    const raw = await fs.readFile(getSessionFilePath(), "utf-8");
    return JSON.parse(raw) as StoredSession;
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
      return null;
    }
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "本地会话文件损坏或无权限读取。",
      action: "ASK_USER_LOGIN",
      hint: "请提示用户在终端运行 `thu auth login` 重新建立本地会话。",
      cause: err,
    });
  }
}

export async function saveSession(session: StoredSession): Promise<void> {
  const dir = getStateDir();
  await fs.mkdir(dir, { recursive: true, mode: 0o700 });

  const file = getSessionFilePath();
  const tmpFile = `${file}.${process.pid}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(session, null, 2), { mode: 0o600 });
  await fs.chmod(tmpFile, 0o600);
  await fs.rename(tmpFile, file);
}

export async function clearSession(): Promise<void> {
  await fs.rm(getSessionFilePath(), { force: true });
}

export async function restoreCookieJar(session: StoredSession | null): Promise<CookieJar> {
  if (!session?.cookieJar) {
    return new CookieJar();
  }
  return CookieJar.fromJSON(session.cookieJar);
}
```

### 6. 跨进程复用桥接（`src/core/auth/helper-factory.ts`）

```ts
import { Learn2018Helper } from "thu-learn-lib";
import { CookieJar } from "tough-cookie";
import { ThuError } from "../errors.js";
import {
  generateFingerPrint,
  loadSession,
  restoreCookieJar,
  saveSession,
  type StoredSession,
} from "./session-store.js";

export async function createLearnHelperFromSession(): Promise<{
  helper: Learn2018Helper;
  cookieJar: CookieJar;
  session: StoredSession;
}> {
  const session = await loadSession();
  if (!session) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "尚未登录，本地未找到有效会话。",
      action: "ASK_USER_LOGIN",
      hint: "请提示用户在终端执行 `thu auth login` 完成统一身份认证。",
    });
  }

  const cookieJar = await restoreCookieJar(session);
  const helper = new Learn2018Helper({ cookieJar });

  return { helper, cookieJar, session };
}

export async function persistCookieJar(
  session: StoredSession,
  cookieJar: CookieJar,
): Promise<void> {
  await saveSession({
    ...session,
    cookieJar: cookieJar.serializeSync(),
    updatedAt: new Date().toISOString(),
  });
}

export async function loginLearnWithCredentials(params: {
  username: string;
  password: string;
  fingerPrint?: string;
  fingerGenPrint?: string;
}): Promise<{
  cookieJar: CookieJar;
  session: StoredSession;
}> {
  const existing = await loadSession();
  const fingerPrint = params.fingerPrint || existing?.fingerPrint || generateFingerPrint();
  const cookieJar = await restoreCookieJar(existing);

  const helper = new Learn2018Helper({
    cookieJar,
    provider: () => ({
      username: params.username,
      password: params.password,
      fingerPrint,
      fingerGenPrint: params.fingerGenPrint,
    }),
  });

  await helper.login();
  await helper.getSemesterIdList();

  const session: StoredSession = {
    version: 1,
    username: params.username,
    fingerPrint,
    fingerGenPrint: params.fingerGenPrint,
    cookieJar: cookieJar.serializeSync(),
    updatedAt: new Date().toISOString(),
  };

  await saveSession(session);
  return { cookieJar, session };
}
```

### 7. 终端隐藏密码输入（`src/cli/prompt.ts`）

```ts
import readline from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";

export async function promptText(question: string): Promise<string> {
  const rl = readline.createInterface({ input, output });
  try {
    return (await rl.question(question)).trim();
  } finally {
    rl.close();
  }
}

export async function promptSecret(question: string): Promise<string> {
  if (!input.isTTY) {
    throw new Error("非交互式终端无法输入密码，请通过 Cookie 导入方式登录。");
  }

  output.write(question);
  return new Promise((resolve, reject) => {
    const chars: string[] = [];
    const wasRaw = input.isRaw;
    input.setRawMode(true);
    input.resume();

    const onData = (buf: Buffer) => {
      const str = buf.toString("utf-8");
      for (const ch of str) {
        if (ch === "\r" || ch === "\n") {
          cleanup();
          output.write("\n");
          resolve(chars.join(""));
          return;
        }
        if (ch === "\u0003") {
          cleanup();
          output.write("\n");
          reject(new Error("用户取消登录"));
          return;
        }
        if (ch === "\u007f" || ch === "\b") {
          chars.pop();
        } else {
          chars.push(ch);
        }
      }
    };

    const cleanup = () => {
      input.off("data", onData);
      input.setRawMode(Boolean(wasRaw));
      input.pause();
    };

    input.on("data", onData);
  });
}
```

### 8. 登录子命令实现（`src/cli/commands/auth.cmd.ts`）

```ts
import { Command } from "commander";
import { CookieJar } from "tough-cookie";
import { ThuError } from "../../core/errors.js";
import {
  clearSession,
  generateFingerPrint,
  getSessionFilePath,
  loadSession,
  saveSession,
} from "../../core/auth/session-store.js";
import {
  createLearnHelperFromSession,
  loginLearnWithCredentials,
  persistCookieJar,
} from "../../core/auth/helper-factory.js";
import { emitError, emitSuccess } from "../output.js";
import { promptSecret, promptText } from "../prompt.js";

export function registerAuthCommands(program: Command): void {
  const auth = program.command("auth").description("清华统一身份认证与本地会话管理");

  auth
    .command("login")
    .description("登录并持久化本地会话（人类交互入口）")
    .option("-u, --username <id>", "学号 / 清华统一认证用户名")
    .option("--finger-print <fp>", "指定受信任的浏览器设备指纹（用于避免重复 2FA）")
    .option("--cookie <rawCookie>", "兜底方案：导入浏览器中 learn.tsinghua.edu.cn 的 Cookie 字符串")
    .addHelpText(
      "after",
      [
        "",
        "示例:",
        "  $ thu auth login",
        "  $ thu auth login --finger-print <浏览器抓到的fingerPrint>",
        "  $ thu auth login --cookie 'XSRF-TOKEN=...; JSESSIONID=...'",
      ].join("\n"),
    )
    .action(async (opts, cmd) => {
      const globalOpts = cmd.optsWithGlobals();
      try {
        if (opts.cookie) {
          const jar = new CookieJar();
          const pairs = String(opts.cookie)
            .split(";")
            .map((s) => s.trim())
            .filter(Boolean);

          for (const pair of pairs) {
            await jar.setCookie(pair, "https://learn.tsinghua.edu.cn");
          }

          const existing = await loadSession();
          const session = {
            version: 1 as const,
            username: opts.username || existing?.username,
            fingerPrint: opts.fingerPrint || existing?.fingerPrint || generateFingerPrint(),
            cookieJar: jar.serializeSync(),
            updatedAt: new Date().toISOString(),
          };
          await saveSession(session);

          const { helper, cookieJar } = await createLearnHelperFromSession();
          const semesters = await helper.getSemesterIdList();
          await persistCookieJar(session, cookieJar);

          emitSuccess(
            {
              logged_in: true,
              mode: "cookie_import",
              session_file: getSessionFilePath(),
              semesters_detected: semesters.length,
            },
            { command: "auth.login", json: globalOpts.json },
            (d) => `Cookie 导入并验证成功（检测到 ${d.semesters_detected} 个学期），会话已保存。`,
          );
          return;
        }

        if (!process.stdin.isTTY) {
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "`thu auth login` 需要人类在交互式终端中完成认证。",
            action: "ASK_USER_LOGIN",
            hint: "请不要由 Agent 自动执行登录；请提示用户手动打开终端运行 `thu auth login`。",
          });
        }

        const username = opts.username || (await promptText("学号/用户名: "));
        const password = await promptSecret("密码: ");

        const { session } = await loginLearnWithCredentials({
          username,
          password,
          fingerPrint: opts.fingerPrint,
        });

        emitSuccess(
          {
            logged_in: true,
            mode: "credentials",
            username: session.username,
            session_file: getSessionFilePath(),
          },
          { command: "auth.login", json: globalOpts.json },
          (d) => `登录成功 (${d.username})，会话已写入 ${d.session_file} (权限 0600)。`,
        );
      } catch (err) {
        emitError(err, globalOpts.json);
      }
    });

  auth
    .command("status")
    .description("检查本地认证会话是否存在且网络学堂会话仍有效")
    .option("--local-only", "仅检查本地文件，不发网络请求探活")
    .action(async (opts, cmd) => {
      const globalOpts = cmd.optsWithGlobals();
      try {
        const session = await loadSession();
        if (!session) {
          emitSuccess(
            { authenticated: false, learn: "missing", updated_at: null },
            { command: "auth.status", json: globalOpts.json },
            () => "当前未登录。请运行 `thu auth login`。",
          );
          return;
        }

        if (opts.localOnly) {
          emitSuccess(
            {
              authenticated: true,
              username: session.username ?? null,
              updated_at: session.updatedAt,
              learn: "unchecked",
            },
            { command: "auth.status", json: globalOpts.json },
            (d) => `本地存在会话 (${d.username ?? "unknown"})，最后更新于 ${d.updated_at}。`,
          );
          return;
        }

        let learnStatus: "valid" | "expired" = "valid";
        try {
          const { helper, cookieJar } = await createLearnHelperFromSession();
          await helper.getSemesterIdList();
          await persistCookieJar(session, cookieJar);
        } catch {
          learnStatus = "expired";
        }

        emitSuccess(
          {
            authenticated: learnStatus === "valid",
            username: session.username ?? null,
            updated_at: session.updatedAt,
            learn: learnStatus,
          },
          { command: "auth.status", json: globalOpts.json },
          (d) => `会话状态: learn=${d.learn} (用户: ${d.username ?? "unknown"})`,
        );
      } catch (err) {
        emitError(err, globalOpts.json);
      }
    });

  auth
    .command("logout")
    .description("清除本地保存的会话与 Cookie")
    .action(async (_opts, cmd) => {
      const globalOpts = cmd.optsWithGlobals();
      try {
        await clearSession();
        emitSuccess(
          { logged_out: true },
          { command: "auth.logout", json: globalOpts.json },
          () => "已清除本地会话。",
        );
      } catch (err) {
        emitError(err, globalOpts.json);
      }
    });
}
```

### 9. 业务 Adapter 参考骨架（`learn hw` 与 `life elec`）

#### `src/core/adapters/learn.adapter.ts`

```ts
import { Learn2018Helper, ApiError } from "thu-learn-lib";
import { ThuError } from "../errors.js";

export interface NormalizedHomework {
  id: string;
  course_id: string;
  course_name: string;
  title: string;
  deadline: string;
  submitted: boolean;
  graded: boolean;
  grade?: number | null;
  late_submission_deadline?: string | null;
}

export interface ListHomeworkParams {
  courseId?: string;
  unsubmittedOnly?: boolean;
  dueWithinDays?: number;
}

export class LearnAdapter {
  constructor(private readonly helper: Learn2018Helper) {}

  async listHomework(params: ListHomeworkParams): Promise<NormalizedHomework[]> {
    try {
      const courses = await this.helper.getCourseList();
      const targetCourses = params.courseId
        ? courses.filter((c) => c.id === params.courseId)
        : courses;

      const results = await Promise.all(
        targetCourses.map(async (course) => {
          const hwList = await this.helper.getHomeworkList(course.id);
          return hwList.map((hw): NormalizedHomework => ({
            id: hw.id,
            course_id: course.id,
            course_name: course.name,
            title: hw.title,
            deadline: new Date(hw.deadline).toISOString(),
            submitted: Boolean(hw.submitted),
            graded: Boolean(hw.graded),
            grade: hw.grade ?? null,
            late_submission_deadline: hw.lateSubmissionDeadline
              ? new Date(hw.lateSubmissionDeadline).toISOString()
              : null,
          }));
        }),
      );

      let items = results.flat();
      if (params.unsubmittedOnly) {
        items = items.filter((item) => !item.submitted);
      }
      if (typeof params.dueWithinDays === "number") {
        const now = Date.now();
        const cutoff = now + params.dueWithinDays * 24 * 60 * 60 * 1000;
        items = items.filter((item) => {
          const ddl = Date.parse(item.deadline);
          return ddl >= now && ddl <= cutoff;
        });
      }

      return items.sort((a, b) => Date.parse(a.deadline) - Date.parse(b.deadline));
    } catch (err) {
      throw this.mapError(err);
    }
  }

  private mapError(err: unknown): ThuError {
    if (err instanceof ThuError) return err;
    if (err instanceof ApiError) {
      const msg = String(err.reason ?? err.message ?? "");
      if (msg.includes("NOT_LOGGED_IN") || msg.includes("BAD_CREDENTIALS")) {
        return new ThuError({
          code: "AUTH_EXPIRED",
          message: "网络学堂会话已失效。",
          action: "ASK_USER_LOGIN",
          hint: "请提示用户在终端执行 `thu auth login` 重新认证。",
          cause: err,
        });
      }
    }
    return new ThuError({
      code: "UPSTREAM_CHANGED",
      message: `网络学堂请求失败: ${err instanceof Error ? err.message : String(err)}`,
      action: "RETRY_LATER",
      hint: "请稍后重试；若持续失败，检查校园网连通性或网络学堂接口变更。",
      retryable: true,
      cause: err,
    });
  }
}
```

#### `src/core/adapters/elec.adapter.ts`

```ts
import { InfoHelper } from "thu-info-lib";
import { ThuError } from "../errors.js";

const DEFAULT_LOW_KWH_THRESHOLD = 10;
const DEFAULT_UNIT_PRICE_YUAN = 0.49;

export interface NormalizedElecBalance {
  remaining_kwh: number;
  estimated_yuan: number;
  low_balance_warning: boolean;
  threshold_kwh: number;
}

export class ElecAdapter {
  constructor(private readonly helper: InfoHelper) {}

  async getBalance(thresholdKwh = DEFAULT_LOW_KWH_THRESHOLD): Promise<NormalizedElecBalance> {
    try {
      const rawRemainder = await this.helper.getEleRemainder();
      const kwh = typeof rawRemainder === "number" ? rawRemainder : Number(rawRemainder);

      if (Number.isNaN(kwh)) {
        throw new ThuError({
          code: "UPSTREAM_CHANGED",
          message: `电费接口返回了非数值结果: ${String(rawRemainder)}`,
          action: "REPORT_BUG",
          hint: "家园网电控接口返回格式可能已变更，请检查 vendor/thu-info-lib 上游更新。",
        });
      }

      return {
        remaining_kwh: Number(kwh.toFixed(2)),
        estimated_yuan: Number((kwh * DEFAULT_UNIT_PRICE_YUAN).toFixed(2)),
        low_balance_warning: kwh < thresholdKwh,
        threshold_kwh: thresholdKwh,
      };
    } catch (err) {
      if (err instanceof ThuError) throw err;
      const msg = err instanceof Error ? err.message : String(err);

      if (msg.toLowerCase().includes("login") || msg.includes("认证")) {
        throw new ThuError({
          code: "AUTH_EXPIRED",
          message: "Info / 家园网会话已过期，无法查询电费。",
          action: "ASK_USER_LOGIN",
          hint: "请提示用户在终端执行 `thu auth login`。",
          cause: err,
        });
      }

      throw new ThuError({
        code: "UPSTREAM_TIMEOUT",
        message: `电费查询失败: ${msg}`,
        action: "RETRY_LATER",
        hint: "请检查是否处于校内网/WebVPN 环境后重试。",
        retryable: true,
        cause: err,
      });
    }
  }
}
```

---

## 八、登录闭环验收清单与分阶段开发路线

### 1. 登录模块最小验收步骤

```bash
# 1. 交互式登录（若新设备触发 2FA，从受信任浏览器提取 fingerPrint 传入）
pnpm dev auth login

# 2. 验证会话文件权限严格为 -rw------- (0600)
ls -l ~/.local/state/thu-cli/sessions.json

# 3. 模拟 Agent 非 TTY 管道调用（应自动输出紧凑 JSON 且无需输密码）
pnpm dev auth status | cat

# 4. 模拟 Agent 误调 login（非 TTY 管道应立刻 Fail-Fast 返回 Exit Code 3）
echo "" | pnpm dev auth login; echo "exit=$?"
```

### 2. 实操踩坑预警

- **设备指纹获取**：若随机生成的 `fingerPrint` 触发二次验证，先在浏览器正常登录 `id.tsinghua.edu.cn` 并勾选“信任此设备”，从开发者工具 Network 面板复制登录请求体中的 `fingerPrint` 字段，通过 `thu auth login --finger-print <值>` 写入一次即可长期复用。
- **核对上游类型定义**：安装最新版 `thu-learn-lib` 后核对其 `.d.ts` 中 `provider` 所需字段（如 `fingerGenPrint` / `fingerGenPrint3`）。
- **打通 `thu-info-lib` 共享会话**：同步完 `vendor/thu-info-lib` 后，检查其底层 HTTP/Cookie 工具模块，将共享 `tough-cookie` 实例接入 `InfoHelper`，即可实现一次登录同时打通 Learn 与 Info/电费/校园卡。

### 3. 分阶段开发路线（Checklist）

- **Phase 1（MVP 闭环）**：
  - [ ] 完成 `errors.ts`、`output.ts`、`session-store.ts`、`auth.cmd.ts` 与 CLI 入口 `src/cli/index.ts`。
  - [ ] 跑通 `thu auth login` / `status` / `logout` 跨进程免密复用。
  - [ ] 上线首批高频只读命令：`thu learn courses` / `hw`、`thu life washer`、`thu life elec balance`。
  - [ ] 在仓库根目录编写精简版 `AGENT.md`。
- **Phase 2（教务、校园卡与 MCP）**：
  - [ ] 接入 `vendor/thu-info-lib` 上线 `thu info schedule` / `grades` / `classroom` 与 `thu life card balance` / `tx`。
  - [ ] 补全 `thu learn notices` / `files` / `download`。
  - [ ] 实现 `thu mcp serve`，基于同一套 Zod Schema 将只读 Service 暴露为 MCP Tools。
- **Phase 3（校外访问与受控写操作）**：
  - [ ] 接入 WebVPN 自动路由（`network.mode = auto`）。
  - [ ] 参考 `GoAuthing` 实现 `thu net status` / `login` / `logout`（配齐 `--dry-run` 与 `--confirm` 护栏）。
