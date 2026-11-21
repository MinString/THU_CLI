import QRCode from "qrcode";
import type { Command } from "commander";
import { ThuError } from "../../core/errors.js";
import { logger } from "../../core/logger.js";
import {
  clearSession,
  generateFingerPrint,
  getSessionFilePath,
  loadSession,
  loadPasskeyFile,
  saveSession,
} from "../../core/auth/session-store.js";
import {
  createLearnHelperFromSession,
  enrollPasskeyAfterLogin,
  tryEstablishWebVpn,
  type QrLoginIo,
  loginLearnWithCredentials,
  loginLearnWithPasskey,
  loginLearnWithQrCode,
  mapLoginError,
  persistLearnJar,
} from "../../core/auth/helper-factory.js";
import { emitError, emitSuccess } from "../output.js";
import { promptSecret, promptText } from "../prompt.js";
import { createTerminalDoubleAuthIO } from "../interactive-2fa.js";
import {
  DEFAULT_BUDGET,
  canRetry,
  decideRetry,
  decrement,
  isUserCancel,
  type RetryBudget,
} from "../login-flow.js";

interface AuthLoginOptions {
  username?: string;
  fingerPrint?: string;
  cookie?: string;
  qr?: boolean;
  passkey?: boolean;
}
interface AuthStatusOptions {
  localOnly?: boolean;
}

const LEARN_HOST = "learn.tsinghua.edu.cn";

/** 把浏览器请求头形态的 Cookie 字符串解析成 vendor lib 的 jar 结构。 */
export function parseCookieHeader(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const pair of raw.split(";")) {
    const idx = pair.indexOf("=");
    const name = idx === -1 ? pair.trim() : pair.slice(0, idx).trim();
    const value = idx === -1 ? "" : pair.slice(idx + 1).trim();
    if (name) out[name] = value;
  }
  return out;
}

type LoginMethod = "password" | "qr" | "passkey";

async function promptLoginMethod(hasPasskey: boolean): Promise<LoginMethod | null> {
  const lines = [
    "选择登录方式:",
    "  1) 学号密码登录",
    "  2) 实名认证扫码登录（国家网络身份认证 APP）",
  ];
  if (hasPasskey) lines.push("  3) Passkey 无密码登录（本机已开启）");
  lines.push("  q) 取消");
  for (let i = 0; i < 3; i++) {
    const answer = (await promptText(lines.join("\n") + "\n请选择: ")).toLowerCase();
    if (answer === "q") return null;
    if (answer === "1") return "password";
    if (answer === "2") return "qr";
    if (answer === "3" && hasPasskey) return "passkey";
  }
  return null;
}

/** 终端版实名认证 IO：stderr 渲染 ASCII 二维码。 */
function createTerminalSmrzIo(): QrLoginIo {
  return {
    async renderQr(content: string): Promise<void> {
      try {
        const text = await QRCode.toString(content, { type: "terminal", small: true });
        process.stderr.write("\n" + text + "\n");
      } catch (err) {
        logger.warn(`二维码渲染失败（内容: ${content.slice(0, 60)}…）: ${String(err)}`);
      }
    },
    log(msg: string): void {
      process.stderr.write(`${msg}\n`);
    },
  };
}

export function registerAuthCommands(program: Command): void {
  const auth = program.command("auth").description("清华统一身份认证与本地会话管理");

  auth
    .command("login")
    .description("登录并持久化本地会话（人类交互入口）")
    .option("-u, --username <id>", "学号 / 清华统一认证用户名")
    .option("--finger-print <fp>", "指定受信任的浏览器设备指纹（用于避免重复 2FA）")
    .option("--cookie <rawCookie>", "兜底：导入浏览器中 learn.tsinghua.edu.cn 的 Cookie 字符串")
    .option("--qr", "实名认证扫码登录（跳过方式选择）")
    .option("--passkey", "Passkey 无密码登录（跳过方式选择）")
    .addHelpText(
      "after",
      [
        "",
        "示例:",
        "  $ thu auth login                # 交互选择：密码 / 扫码 / Passkey",
        "  $ thu auth login --qr           # 直接实名认证扫码",
        "  $ thu auth login --passkey      # 直接 Passkey 无密码登录",
        "  $ thu auth login --cookie 'XSRF-TOKEN=...; JSESSIONID=...'",
      ].join("\n"),
    )
    .action(async (opts: AuthLoginOptions, cmd) => {
      const globalOpts = cmd.optsWithGlobals() as { json?: boolean };
      try {
        if (opts.cookie) {
          await loginWithCookieImport(opts, globalOpts.json);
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

        // 显式指定方式时不做外层重试（用户已表明意图）
        const explicit = Boolean(opts.qr ?? opts.passkey);
        let outerAttempts = 0;

        for (;;) {
          const hasPasskey = (await loadPasskeyFile()) !== null;
          const method: LoginMethod | null = opts.qr
            ? "qr"
            : opts.passkey
              ? "passkey"
              : await promptLoginMethod(hasPasskey);
          if (!method) return;

          try {
            if (method === "qr") {
              const session = await loginLearnWithQrCode({ io: createTerminalSmrzIo() });
              await maybeOfferPasskeyEnroll(session);
              emitSuccess(
                { logged_in: true, mode: "smrz_qr", session_file: getSessionFilePath() },
                { command: "auth.login", json: globalOpts.json },
                () => "实名认证扫码登录成功，会话已保存。",
              );
              return;
            }

            if (method === "passkey") {
              const session = await loginLearnWithPasskey();
              emitSuccess(
                {
                  logged_in: true,
                  mode: "passkey",
                  username: session.username ?? null,
                  session_file: getSessionFilePath(),
                },
                { command: "auth.login", json: globalOpts.json },
                (d) => `Passkey 登录成功 (${d.username ?? "unknown"})，会话已保存。`,
              );
              return;
            }

            const session = await loginWithRetry(opts);
            if (session.username && session.password) {
              process.stderr.write("正在建立 WebVPN 会话…\n");
              const vpn = await tryEstablishWebVpn({
                username: session.username,
                password: session.password,
                fingerPrint: session.fingerPrint,
              });
              process.stderr.write(
                vpn.ok
                  ? "✅ WebVPN 会话已建立（可用 webvpn 反代访问校内站点）\n"
                  : `WebVPN 会话未建立（不影响主登录）: ${vpn.reason ?? "未知原因"}\n`,
              );
            }
            await maybeOfferPasskeyEnroll(session);
            emitSuccess(
              {
                logged_in: true,
                mode: "credentials",
                username: session.username ?? null,
                session_file: getSessionFilePath(),
              },
              { command: "auth.login", json: globalOpts.json },
              (d) =>
                `登录成功 (${d.username ?? "unknown"})，会话已写入 ${d.session_file} (权限 0600)。`,
            );
            return;
          } catch (err) {
            // 扫码 / Passkey / 整轮失败：退回到「选择登录方式」重来
            if (isUserCancel(err)) throw err;
            const decision = decideRetry(err);
            const retriable = decision.layer !== "abort";
            outerAttempts += 1;
            if (explicit || !retriable || outerAttempts > 2) throw err;
            process.stderr.write(
              `\n✗ ${decision.message}\n返回登录方式选择（剩余 ${String(3 - outerAttempts)} 次）\n`,
            );
          }
        }
      } catch (err) {
        emitError(err, globalOpts.json);
      }
    });

  auth
    .command("status")
    .description("检查本地认证会话是否存在且网络学堂会话仍有效")
    .option("--local-only", "仅检查本地文件，不发网络请求探活")
    .action(async (opts: AuthStatusOptions, cmd) => {
      const globalOpts = cmd.optsWithGlobals() as { json?: boolean };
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
          const { helper } = await createLearnHelperFromSession();
          await helper.getSemesterIdList();
          await persistLearnJar(session, helper);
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
      const globalOpts = cmd.optsWithGlobals() as { json?: boolean };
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

async function loginWithCookieImport(
  opts: AuthLoginOptions,
  json: boolean | undefined,
): Promise<void> {
  const cookies = parseCookieHeader(opts.cookie ?? "");
  const existing = await loadSession();
  const username = opts.username ?? existing?.username;

  const session = {
    version: 1 as const,
    ...(username ? { username } : {}),
    fingerPrint: opts.fingerPrint ?? existing?.fingerPrint ?? generateFingerPrint(),
    learnJar: { [LEARN_HOST]: cookies },
    updatedAt: new Date().toISOString(),
  };
  await saveSession(session);

  // 用导入的 Cookie 实际打一次上游验证有效性
  let semesters: string[];
  try {
    const { helper } = await createLearnHelperFromSession();
    semesters = await helper.getSemesterIdList();
    await persistLearnJar(session, helper);
  } catch (err) {
    throw mapLoginError(err);
  }

  emitSuccess(
    {
      logged_in: true,
      mode: "cookie_import",
      session_file: getSessionFilePath(),
      semesters_detected: semesters.length,
    },
    { command: "auth.login", json },
    (d) => `Cookie 导入并验证成功（检测到 ${d.semesters_detected} 个学期），会话已保存。`,
  );
}

/**
 * 密码登录 + 分层重试：
 *   密码错 → 重新输入账号密码（账号可改）
 *   验证码错/过期 → 重新选择二次认证方式（可重发）
 *   网络类 → 整轮重来
 */
async function loginWithRetry(opts: AuthLoginOptions): Promise<{
  username?: string;
  fingerPrint: string;
  password?: string;
}> {
  let budget: RetryBudget = { ...DEFAULT_BUDGET };
  let username = opts.username;

  for (;;) {
    try {
      const user = username ?? (await promptText("学号/用户名: "));
      const password = await promptSecret("密码: ");
      const session = await loginLearnWithCredentials({
        username: user,
        password,
        fingerPrint: opts.fingerPrint,
        twoFactorIO: createTerminalDoubleAuthIO(),
      });
      return {
        ...(session.username ? { username: session.username } : {}),
        fingerPrint: session.fingerPrint,
      };
    } catch (err) {
      if (isUserCancel(err)) throw err;
      const decision = decideRetry(err);
      if (decision.layer === "abort" || !canRetry(budget, decision.layer)) {
        throw err;
      }
      budget = decrement(budget, decision.layer);

      if (decision.layer === "credentials") {
        process.stderr.write(
          `\n✗ ${decision.message}\n重新输入账号密码（剩余 ${String(budget.credentials)} 次）\n`,
        );
        // 保留上次账号作为默认值，但仍允许修改
        const again = await promptText(`学号/用户名 [${username ?? ""}]: `);
        username = again.trim() === "" ? username : again.trim();
      } else if (decision.layer === "twoFactor") {
        process.stderr.write(
          `\n✗ ${decision.message}\n重新选择验证方式（剩余 ${String(budget.twoFactor)} 次）\n`,
        );
      } else {
        process.stderr.write(
          `\n✗ ${decision.message}\n重试整轮登录（剩余 ${String(budget.whole)} 次）\n`,
        );
      }
    }
  }
}

/** 登录成功后若无本机 Passkey，询问是否开启（失败不阻塞登录）。 */
async function maybeOfferPasskeyEnroll(session: {
  username?: string;
  fingerPrint: string;
}): Promise<void> {
  if (!session.username) return;
  if ((await loadPasskeyFile()) !== null) return;
  try {
    const answer = (
      await promptText("是否在本机开启 Passkey（下次可免密码登录）？[y/N]: ")
    ).toLowerCase();
    if (answer !== "y" && answer !== "yes") return;
    process.stderr.write("正在注册 Passkey…\n");
    const result = await enrollPasskeyAfterLogin({
      userId: session.username,
      fingerPrint: session.fingerPrint,
    });
    if (result.enrolled) {
      process.stderr.write(
        "✅ Passkey 已开启（~/.local/state/thu-cli/passkey.json，0600）。下次可用 `thu auth login --passkey` 免密码登录。\n",
      );
    } else {
      process.stderr.write(
        `Passkey 开启未成功（不影响本次登录）: ${result.reason ?? "未知原因"}\n`,
      );
    }
  } catch (err) {
    process.stderr.write(`Passkey 开启流程异常（不影响本次登录）: ${String(err)}` + "\n");
  }
}
