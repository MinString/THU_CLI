import type { Command } from "commander";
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
  mapLoginError,
  persistLearnJar,
} from "../../core/auth/helper-factory.js";
import { emitError, emitSuccess } from "../output.js";
import { promptSecret, promptText } from "../prompt.js";
import { createTerminalDoubleAuthIO } from "../interactive-2fa.js";

interface AuthLoginOptions {
  username?: string;
  fingerPrint?: string;
  cookie?: string;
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

export function registerAuthCommands(program: Command): void {
  const auth = program.command("auth").description("清华统一身份认证与本地会话管理");

  auth
    .command("login")
    .description("登录并持久化本地会话（人类交互入口）")
    .option("-u, --username <id>", "学号 / 清华统一认证用户名")
    .option("--finger-print <fp>", "指定受信任的浏览器设备指纹（用于避免重复 2FA）")
    .option("--cookie <rawCookie>", "兜底：导入浏览器中 learn.tsinghua.edu.cn 的 Cookie 字符串")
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
    .action(async (opts: AuthLoginOptions, cmd) => {
      const globalOpts = cmd.optsWithGlobals() as { json?: boolean };
      try {
        if (opts.cookie) {
          const cookies = parseCookieHeader(opts.cookie);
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
          const semesters = await (async () => {
            const { helper } = await createLearnHelperFromSession();
            try {
              const list = await helper.getSemesterIdList();
              await persistLearnJar(session, helper);
              return list;
            } catch (err) {
              throw mapLoginError(err);
            }
          })();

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

        const username = opts.username ?? (await promptText("学号/用户名: "));
        const password = await promptSecret("密码: ");

        const session = await loginLearnWithCredentials({
          username,
          password,
          fingerPrint: opts.fingerPrint,
          twoFactorIO: createTerminalDoubleAuthIO(),
        });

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
