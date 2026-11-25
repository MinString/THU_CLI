# Phase 1 代码骨架（原 thu_cli.md 第七节）

> 这是项目启动时规格文档里的参考骨架，已从 `thu_cli.md` 移出单独存放。实际实现与此有出入
> （例如没有 vendor thu-info-lib、bin 用 tsx 运行），以 `src/` 与 `docs/MANUAL.md` 为准。

## 原文：Phase 1 核心代码骨架（优先落地登录模块）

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
