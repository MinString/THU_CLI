import { ApiError, FailReason, Learn2018Helper } from "thu-learn-lib";
import { ThuError } from "../errors.js";
import { runDoubleAuth, type DoubleAuthIO } from "./double-auth.js";
import {
  cloneJar,
  generateFingerPrint,
  loadSession,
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
  return { helper, session };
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
  const existing = await loadSession(opts);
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
          twoFactorHandler: (fetch: Parameters<typeof runDoubleAuth>[0]["fetch"]) =>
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
  await saveSession(session, opts);
  return session;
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
          hint: "请在浏览器登录 id.tsinghua.edu.cn 并信任此设备，把 fingerPrint 传给 `thu auth login --finger-print`。",
          cause: err,
        });
      case FailReason.CAPTCHA_REQUIRED:
        return new ThuError({
          code: "AUTH_REQUIRED",
          message: "统一认证要求验证码，CLI 无法自动通过。",
          action: "ASK_USER_LOGIN",
          hint: "改用 `thu auth login --cookie '...'` 从浏览器导入 Cookie。",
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
