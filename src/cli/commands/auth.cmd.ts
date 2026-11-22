import QRCode from "qrcode";
import { Command } from "commander";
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
import { clearPasskey } from "../../core/auth/passkey.js";
import { clearCache } from "../../core/cache.js";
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
                (d) => `Passkey 登录成功 (${maskUser(d.username)})，会话已保存。`,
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
                `登录成功 (${maskUser(d.username)})，会话已写入 ${d.session_file} (权限 0600)。`,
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
              username: session.username ? maskUser(session.username) : null,
              updated_at: session.updatedAt,
              learn: "unchecked",
            },
            { command: "auth.status", json: globalOpts.json },
            (d) => `本地存在会话 (${maskUser(d.username)})，最后更新于 ${d.updated_at}。`,
          );
          return;
        }

        // 区分「会话过期」与「网络不通」——后者不该引导用户去重新登录
        let learnStatus: "valid" | "expired" | "unreachable" = "valid";
        try {
          const { helper } = await createLearnHelperFromSession();
          await helper.getSemesterIdList();
          await persistLearnJar(session, helper);
        } catch (probeErr) {
          learnStatus = isNetworkError(probeErr) ? "unreachable" : "expired";
        }

        emitSuccess(
          {
            authenticated: learnStatus === "valid",
            username: session.username ? maskUser(session.username) : null,
            updated_at: session.updatedAt,
            learn: learnStatus,
          },
          { command: "auth.status", json: globalOpts.json },
          (d) =>
            `会话状态: learn=${d.learn} (用户: ${d.username ?? "unknown"})` +
            (d.learn === "expired"
              ? "\n会话已过期，请运行 `thu auth login --passkey`（或 `thu auth login`）。"
              : d.learn === "unreachable"
                ? "\n无法连接网络学堂（网络问题，非会话过期）。"
                : ""),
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
        const cleared = clearCache();
        emitSuccess(
          { logged_out: true, cache_cleared: cleared },
          { command: "auth.logout", json: globalOpts.json },
          () => "已清除本地会话。",
        );
      } catch (err) {
        emitError(err, globalOpts.json);
      }
    });

  auth
    .command("refresh")
    .description("用现有 id 会话静默续期各子系统（learn 漫游链）")
    .action(async (_o, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        const { createLearnHelperFromSession } = await import("../../core/auth/helper-factory.js");
        const { helper } = await createLearnHelperFromSession();
        // 走一次漫游链（checkSingle）刷新 zhjw 会话
        const { roamWithCheckSingle, INFO_ROAMING_APP } =
          await import("../../core/auth/zhjw-roam.js");
        const { loadSession } = await import("../../core/auth/session-store.js");
        const session = await loadSession();
        if (!session)
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "未登录",
            action: "ASK_USER_LOGIN",
          });
        await roamWithCheckSingle({
          fetch: (u, i) => helper.fetchWithSession(u, i),
          fingerPrint: session.fingerPrint,
          fingerGenPrint: session.fingerGenPrint,
          fingerGenPrint3: session.fingerGenPrint3,
          targetUrl: INFO_ROAMING_APP,
          isSolved: (url) => url.includes("zhjw.cic.tsinghua.edu.cn") && url.includes("portal3rd"),
        });
        emitSuccess(
          { refreshed: true },
          { command: "auth.refresh", json: g.json },
          () => "各子系统会话已续期（zhjw/info 漫游 OK）。",
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  auth
    .command("passkey")
    .description("本机 Passkey 管理（status 查看 / delete 删除）")
    .addHelpText(
      "after",
      [
        "",
        "说明:",
        "  - Passkey 是本机的免密码登录凭据（文件 0600，私钥加密存储）",
        "  - 已有 Passkey 时 `thu auth login` 会提示开启选项；再次登录**不需要**重新注册，",
        "    重新注册会生成新密钥对并替换本机文件（旧凭据在学校侧仍存在，可在 id 页面管理）",
        "  - `delete` 只删除本机文件；学校侧的凭据需在统一身份认证页面手动解绑",
        "",
        "示例:",
        "  $ thu auth passkey status",
        "  $ thu auth passkey delete",
      ].join("\n"),
    )
    .addCommand(
      (() => {
        const pk = new Command("status")
          .description("查看本机 Passkey 状态")
          .action(async (_o, cmd2) => {
            const g = cmd2.optsWithGlobals() as { json?: boolean };
            try {
              const stored = await loadPasskeyFile();
              const maskUser = (u: string): string =>
                u.length > 6 ? `${u.slice(0, 4)}***${u.slice(-2)}` : "***";
              emitSuccess(
                stored
                  ? {
                      exists: true,
                      name: stored.name,
                      user: maskUser(stored.userId),
                      counter: stored.counter,
                      created_at: stored.createdAt,
                    }
                  : { exists: false },
                { command: "auth.passkey.status", json: g.json },
                (d) =>
                  d.exists
                    ? `Passkey 已开启: ${d.name}（用户 ${d.user}，签名计数 ${String(d.counter)}，创建于 ${d.created_at}）\n下次可用 \`thu auth login --passkey\` 免密码登录。\n重新登录**不需要**重新注册 Passkey；如需换新密钥可先 delete 再登录后重新开启。`
                    : "本机没有 Passkey。登录后可开启（`thu auth login` 会有提示）。",
              );
            } catch (err) {
              emitError(err, g.json);
            }
          });
        return pk;
      })(),
    )
    .command("delete")
    .description("删除本机 Passkey 文件（不影响学校侧已注册的凭据）")
    .action(async (_o, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        const stored = await loadPasskeyFile();
        if (!stored) {
          emitSuccess(
            { deleted: false, existed: false },
            { command: "auth.passkey.delete", json: g.json },
            () => "本机本来就没有 Passkey。",
          );
          return;
        }
        await clearPasskey();
        emitSuccess(
          { deleted: true, existed: true, name: stored.name },
          { command: "auth.passkey.delete", json: g.json },
          () =>
            `已删除本机 Passkey（${stored.name}）。\n注意：学校侧凭据未删除，如需彻底解绑请在统一身份认证页面操作。\n下次登录请用密码或扫码。`,
        );
      } catch (err) {
        emitError(err, g.json);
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
  clearCache(); // 新登录（可能换了账号）→ 旧缓存作废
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
/** 判断是否为网络层错误（DNS/连接/超时），而非认证失败。 */
function isNetworkError(err: unknown): boolean {
  const parts: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; depth < 3 && cur !== undefined && cur !== null; depth++) {
    if (cur instanceof Error) {
      const code = (cur as { code?: unknown }).code;
      parts.push(cur.name, cur.message, typeof code === "string" ? code : "");
      cur = (cur as { cause?: unknown }).cause;
    } else {
      parts.push(typeof cur === "string" ? cur : "");
      break;
    }
  }
  return /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|UND_ERR|fetch failed|socket hang up/i.test(
    parts.join(" "),
  );
}

/** 学号脱敏（本地输出也可能被截图/粘贴到聊天）。 */
function maskUser(u: string | null | undefined): string {
  if (!u) return "unknown";
  return u.length > 6 ? `${u.slice(0, 4)}***${u.slice(-2)}` : "***";
}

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
