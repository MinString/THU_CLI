import { ApiError, FailReason, ID_LOGIN, Learn2018Helper } from "thu-learn-lib";
import type { Fetch } from "thu-learn-lib";
import { ThuError } from "../errors.js";
import { runDoubleAuth, type DoubleAuthIO } from "./double-auth.js";
import { runSmrzLogin } from "./smrz.js";
import { enrollPasskey, loadPasskey, verifyPasskeyLogin } from "./passkey.js";
import { establishWebVpnSession } from "./webvpn.js";
import { clearCache } from "../cache.js";
import type { CookieJar } from "thu-learn-lib";
import {
  cloneJar,
  loadSessionSync,
  saveSessionSync,
  generateFingerPrint,
  loadSession,
  loadSessionForLogin,
  saveSession,
  type StateDirOptions,
  type StoredSession,
} from "./session-store.js";

/**
 * 从持久化会话还原 helper。
 * login() 内部先尝试静默恢复（CSRF 探测 / checkSingle 信任设备通道），
 * 只有两者都失效时才会要求凭证。
 */
export async function createLearnHelperFromSession(opts?: StateDirOptions): Promise<{
  helper: Learn2018Helper;
  session: StoredSession;
}> {
  const session = await loadSession(opts);
  if (!session) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "尚未登录，本地未找到有效会话。",
      action: "ASK_USER_LOGIN",
      hint: "请提示用户在终端执行 `thu auth login` 完成统一身份认证。",
    });
  }

  const helper = new Learn2018Helper({ cookieJar: cloneJar(session.learnJar) });
  trackJar(helper, session, opts);
  return { helper, session };
}

// ---------- cookie 回写 ----------
//
// 上游会在请求中轮换 cookie（learn JSESSIONID、id 会话、XSRF-TOKEN）。以前只有 `auth status`
// 回写，其它命令拿到的新 cookie 全被丢弃，下次进程又用旧 cookie → 会话很快「过期」。
// 现在：记录每个 helper 的初始快照，退出（或 MCP 每次工具调用结束）时把**变化的部分**
// 合并进磁盘上最新的会话文件——不整份覆盖，避免并发进程互相踩。

interface TrackedJar {
  helper: Learn2018Helper;
  snapshot: CookieJar;
  username: string | undefined;
  opts: StateDirOptions | undefined;
}
const tracked: TrackedJar[] = [];
let exitHookInstalled = false;

function trackJar(helper: Learn2018Helper, session: StoredSession, opts?: StateDirOptions): void {
  tracked.push({ helper, snapshot: cloneJar(session.learnJar), username: session.username, opts });
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.on("exit", () => {
      try {
        flushTrackedJars();
      } catch {
        /* 退出阶段不能抛错 */
      }
    });
  }
}

/** 计算 current 相对 snapshot 的改动（新增/修改的值，以及被删掉的名字）。 */
export function diffJar(
  snapshot: CookieJar,
  current: CookieJar,
): { set: CookieJar; removed: Record<string, string[]> } {
  const set: CookieJar = {};
  const removed: Record<string, string[]> = {};
  for (const [host, cookies] of Object.entries(current)) {
    for (const [name, value] of Object.entries(cookies)) {
      if (snapshot[host]?.[name] !== value) (set[host] ??= {})[name] = value;
    }
  }
  for (const [host, cookies] of Object.entries(snapshot)) {
    for (const name of Object.keys(cookies)) {
      if (current[host]?.[name] === undefined) (removed[host] ??= []).push(name);
    }
  }
  return { set, removed };
}

/** 把改动合并到 base（原地修改）；返回是否真的有变化。 */
export function applyJarDiff(base: CookieJar, diff: ReturnType<typeof diffJar>): boolean {
  let changed = false;
  for (const [host, cookies] of Object.entries(diff.set)) {
    for (const [name, value] of Object.entries(cookies)) {
      if (base[host]?.[name] !== value) {
        (base[host] ??= {})[name] = value;
        changed = true;
      }
    }
  }
  for (const [host, names] of Object.entries(diff.removed)) {
    for (const name of names) {
      if (base[host] && name in base[host]) {
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
        delete base[host][name];
        changed = true;
      }
    }
  }
  return changed;
}

/** 同步回写所有被跟踪 helper 的 cookie 改动（可在 process.on("exit") 中调用）。 */
export function flushTrackedJars(): void {
  const items = tracked.splice(0);
  for (const t of items) {
    const latest = loadSessionSync(t.opts);
    // 已 logout，或期间换了账号 → 这些 cookie 不再属于当前会话，丢弃
    if (!latest || latest.username !== t.username) continue;
    const diff = diffJar(t.snapshot, t.helper.getCookieJar());
    if (!applyJarDiff(latest.learnJar, diff)) continue;
    saveSessionSync({ ...latest, updatedAt: new Date().toISOString() }, t.opts);
  }
}

/** helper 的 jar 是活引用，业务请求结束后用它回写持久化会话。 */
export async function persistLearnJar(
  session: StoredSession,
  helper: Learn2018Helper,
  opts?: StateDirOptions,
): Promise<void> {
  await saveSession(
    {
      ...session,
      learnJar: structuredClone(helper.getCookieJar()),
      updatedAt: new Date().toISOString(),
    },
    opts,
  );
}

export interface LoginCredentials {
  username: string;
  password: string;
  fingerPrint?: string | undefined;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
  /** 提供后，遇到二次认证时走终端验证码/信任设备流程而不是直接报错。 */
  twoFactorIO?: DoubleAuthIO | undefined;
}

/**
 * 完整登录：优先静默（已有会话 / 信任设备 checkSingle），失败才用密码走 SM2 全流程。
 * 成功后持久化 fingerPrint + fingerGenPrint + cookie jar，此后跨进程免密复用。
 */
export async function loginLearnWithCredentials(
  params: LoginCredentials,
  opts?: StateDirOptions,
): Promise<StoredSession> {
  const existing = await loadSessionForLogin(opts);
  const fingerPrint = params.fingerPrint ?? existing?.fingerPrint ?? generateFingerPrint();
  const fingerGenPrint = params.fingerGenPrint ?? existing?.fingerGenPrint ?? generateFingerPrint();
  const fingerGenPrint3 =
    params.fingerGenPrint3 ?? existing?.fingerGenPrint3 ?? generateFingerPrint();
  const initialJar = existing ? cloneJar(existing.learnJar) : {};
  const twoFactorIO = params.twoFactorIO;

  const helper = new Learn2018Helper({
    cookieJar: initialJar,
    provider: () => ({
      username: params.username,
      password: params.password,
      fingerPrint,
      fingerGenPrint,
      fingerGenPrint3,
    }),
    ...(twoFactorIO
      ? {
          twoFactorHandler: (fetch: Fetch) =>
            runDoubleAuth({ fetch, io: twoFactorIO, fingerPrint }),
        }
      : {}),
  });

  try {
    await helper.login();
  } catch (err) {
    throw mapLoginError(err);
  }

  const session: StoredSession = {
    version: 1,
    username: params.username,
    fingerPrint,
    fingerGenPrint,
    fingerGenPrint3,
    learnJar: structuredClone(helper.getCookieJar()),
    updatedAt: new Date().toISOString(),
  };
  clearCache(); // 新登录（可能换了账号）→ 旧缓存作废
  await saveSession(session, opts);
  return session;
}

export interface QrLoginIo {
  renderQr(content: string): Promise<void>;
  log(msg: string): void;
  shouldAbort?(): boolean;
}

/** 实名认证扫码登录（国家网络身份认证 APP）。 */
export async function loginLearnWithQrCode(params: {
  io: QrLoginIo;
  opts?: StateDirOptions;
}): Promise<StoredSession> {
  const existing = await loadSessionForLogin(params.opts);
  const fingerPrint = existing?.fingerPrint ?? generateFingerPrint();
  const fingerGenPrint = existing?.fingerGenPrint ?? generateFingerPrint();
  const fingerGenPrint3 = existing?.fingerGenPrint3 ?? generateFingerPrint();
  const deviceName = `thu-cli@${process.env.HOSTNAME ?? "localhost"}`;

  const helper = new Learn2018Helper({
    cookieJar: withoutIdCookies(existing?.learnJar),
  });
  const fetch: Fetch = (url, init) => helper.fetchWithSession(url, init);

  // runSmrzLogin 内部：打开登录页（建会话 + 解析 appId/seq）→ 渲染二维码
  // → 轮询 /api/identity/check → 成功后 GET 回调 URL 建立登录态。
  await runSmrzLogin({
    fetch,
    loginPageUrl: ID_LOGIN,
    fingerPrint,
    fingerGenPrint,
    fingerGenPrint3,
    deviceName,
    renderQr: (content: string) => params.io.renderQr(content),
    log: (msg: string) => {
      params.io.log(msg);
    },
    ...(params.io.shouldAbort
      ? {
          shouldAbort: () => params.io.shouldAbort?.() ?? false,
        }
      : {}),
  });
  return completeLoginFromIdSession({
    helper,
    existingUsername: existing?.username,
    fingerPrint,
    fingerGenPrint,
    fingerGenPrint3,
    opts: params.opts,
  });
}

/**
 * id 会话已认证（扫码回调之后）→ 走 checkSingle 漫游进 learn → 落盘。
 * 修 bug（2026-11-25 实测）：以前调 `helper.login()` 不带参数，helper 又没有 provider，
 * vendor 拿不到 fingerPrint 直接抛 NO_CREDENTIAL（「no credential provided」），扫码成功也登不进去。
 */
export async function completeLoginFromIdSession(params: {
  helper: Learn2018Helper;
  existingUsername?: string | undefined;
  fingerPrint: string;
  fingerGenPrint: string;
  fingerGenPrint3: string;
  opts?: StateDirOptions | undefined;
}): Promise<StoredSession> {
  const { helper } = params;
  try {
    await helper.login(
      undefined,
      undefined,
      params.fingerPrint,
      params.fingerGenPrint,
      params.fingerGenPrint3,
    );
    await helper.getSemesterIdList(); // 探活
  } catch (err) {
    throw err instanceof ThuError ? err : mapLoginError(err);
  }

  // 扫码流程不经过用户名输入；id 会话的 TSINGHUAUSERID cookie 就是学号（实测 10 位数字，与密码登录的用户名一致）
  const username = usernameFromJar(helper.getCookieJar()) ?? params.existingUsername;
  const session: StoredSession = {
    version: 1,
    ...(username ? { username } : {}),
    fingerPrint: params.fingerPrint,
    fingerGenPrint: params.fingerGenPrint,
    fingerGenPrint3: params.fingerGenPrint3,
    learnJar: structuredClone(helper.getCookieJar()),
    updatedAt: new Date().toISOString(),
  };
  clearCache(); // 新登录（可能换了账号）→ 旧缓存作废
  await saveSession(session, params.opts);
  return session;
}

/**
 * 扫码登录要一张「全新的」id 登录页：带着仍有效的 id 会话去请求，学校只返回 checkSingle 免密页，
 * 页面里没有 SMRZAppid（2026-11-25 实测：已登录时报「可能已改版」）。所以去掉 id 域 cookie，其它域保留。
 */
export function withoutIdCookies(jar: CookieJar | undefined): CookieJar {
  const out = jar ? cloneJar(jar) : {};
  for (const host of Object.keys(out)) {
    // eslint-disable-next-line @typescript-eslint/no-dynamic-delete
    if (host === "id.tsinghua.edu.cn" || host.endsWith(".id.tsinghua.edu.cn")) delete out[host];
  }
  return out;
}

/** 从 cookie jar 里取统一认证用户名（id.tsinghua.edu.cn 的 TSINGHUAUSERID）。 */
export function usernameFromJar(jar: CookieJar): string | undefined {
  const v = jar["id.tsinghua.edu.cn"]?.TSINGHUAUSERID?.trim();
  return v && /^[A-Za-z0-9_.-]{4,32}$/.test(v) ? v : undefined;
}

/** Passkey 无密码登录（本机 passkey.json 必须已存在）。 */
export async function loginLearnWithPasskey(opts?: StateDirOptions): Promise<StoredSession> {
  const stored = await loadPasskey(opts);
  if (!stored) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "本机尚未开启 Passkey。",
      action: "ASK_USER_LOGIN",
      hint: "请先用密码（或扫码）登录一次，并在提示时选择开启 Passkey。",
    });
  }
  const existing = await loadSessionForLogin(opts);
  const fingerPrint = existing?.fingerPrint ?? generateFingerPrint();
  const fingerGenPrint = existing?.fingerGenPrint ?? generateFingerPrint();
  const fingerGenPrint3 = existing?.fingerGenPrint3 ?? generateFingerPrint();

  const helper = new Learn2018Helper({
    cookieJar: existing ? cloneJar(existing.learnJar) : {},
  });

  const username = await verifyPasskeyLogin({
    fetch: (url, init) => helper.fetchWithSession(url, init),
    stored,
    fingerPrint,
    ...(opts ? { stateDir: opts } : {}),
  });
  await helper.loginWithPasskey(username, fingerPrint, fingerGenPrint, fingerGenPrint3);
  await helper.getSemesterIdList();

  const session: StoredSession = {
    version: 1,
    username,
    fingerPrint,
    fingerGenPrint,
    fingerGenPrint3,
    learnJar: structuredClone(helper.getCookieJar()),
    updatedAt: new Date().toISOString(),
  };
  clearCache(); // 新登录（可能换了账号）→ 旧缓存作废
  await saveSession(session, opts);
  return session;
}

/** 密码/扫码登录成功后注册本机 Passkey（要求 ID 会话已认证）。 */
export async function enrollPasskeyAfterLogin(params: {
  userId: string;
  fingerPrint: string;
  opts?: StateDirOptions;
}): Promise<{ enrolled: boolean; reason?: string }> {
  const { helper } = await createLearnHelperFromSession(params.opts);
  try {
    await enrollPasskey({
      fetch: (url, init) => helper.fetchWithSession(url, init),
      userId: params.userId,
      fingerPrint: params.fingerPrint,
      ...(params.opts ? { stateDir: params.opts } : {}),
    });
    return { enrolled: true };
  } catch (err) {
    if (err instanceof ThuError) return { enrolled: false, reason: err.message };
    throw err;
  }
}

/** 把上游 ApiError 翻译成 Agent 友好的 ThuError。 */
export function mapLoginError(err: unknown): ThuError {
  if (err instanceof ApiError) {
    switch (err.reason) {
      case FailReason.DOUBLE_AUTH:
        return new ThuError({
          code: "AUTH_REQUIRED",
          message: "统一认证要求二次验证（2FA）。",
          action: "ASK_USER_LOGIN",
          hint: "请在登录流程中选择验证方式完成二次认证，或从浏览器导入 fingerPrint。",
          cause: err,
        });
      case FailReason.CAPTCHA_REQUIRED:
        return new ThuError({
          code: "AUTH_REQUIRED",
          message: "统一认证要求验证码，CLI 无法自动通过。",
          action: "ASK_USER_LOGIN",
          hint: "改用 `thu auth login --cookie '...'` 从浏览器导入 Cookie，或稍后重试。",
          cause: err,
        });
      case FailReason.BAD_CREDENTIAL:
        return new ThuError({
          code: "INVALID_ARGS",
          message: "用户名或密码错误。",
          action: "FIX_ARGS",
          hint: "请核对学号与密码后重试。",
          cause: err,
        });
      case FailReason.NO_CREDENTIAL:
        return new ThuError({
          code: "AUTH_REQUIRED",
          message: "上游要求凭证（会话与信任设备通道均不可用）。",
          action: "ASK_USER_LOGIN",
          hint: "请在终端执行 `thu auth login` 用密码建立新会话。",
          cause: err,
        });
      case FailReason.ERROR_FETCH_FROM_ID:
      case FailReason.ERROR_ROAMING:
        return new ThuError({
          code: "NETWORK_OFF_CAMPUS",
          message: "无法访问 id.tsinghua.edu.cn 或漫游失败。",
          action: "CHECK_NETWORK",
          hint: "请检查是否在校园网环境或已开启 WebVPN。",
          cause: err,
        });
      default:
        return new ThuError({
          code: "UPSTREAM_CHANGED",
          message: `上游认证流程异常: ${err.reason}`,
          action: "REPORT_BUG",
          hint: "学校认证接口可能已改版，请检查 vendor/thu-learn-lib 上游更新。",
          cause: err,
        });
    }
  }
  return new ThuError({
    code: "INTERNAL_ERROR",
    message: err instanceof Error ? err.message : String(err),
    action: "REPORT_BUG",
    hint: "发生未预期内部错误。",
    cause: err,
  });
}

/**
 * 在已有 learn 会话基础上，用同一份密码额外建立 WebVPN 会话。
 * 失败不抛错（WebVPN 是增量能力，不应阻塞主登录）。
 */
export async function tryEstablishWebVpn(params: {
  username: string;
  password: string;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
  opts?: StateDirOptions;
}): Promise<{ ok: boolean; reason?: string }> {
  const session = await loadSession(params.opts);
  const helper = new Learn2018Helper({ cookieJar: session ? cloneJar(session.learnJar) : {} });
  try {
    const result = await establishWebVpnSession({
      fetch: (url, init) => helper.fetchWithSession(url, init),
      username: params.username,
      password: params.password,
      fingerPrint: params.fingerPrint,
      fingerGenPrint: params.fingerGenPrint,
      fingerGenPrint3: params.fingerGenPrint3,
      getCookie: (host, name) => helper.getCookieJar()[host]?.[name],
    });
    if (result.established && session) {
      await saveSession(
        {
          ...session,
          learnJar: structuredClone(helper.getCookieJar()),
          updatedAt: new Date().toISOString(),
        },
        params.opts,
      );
    }
    return result.established ? { ok: true } : { ok: false, reason: "未获得 WebVPN ticket" };
  } catch (err) {
    return { ok: false, reason: err instanceof Error ? err.message : String(err) };
  }
}
