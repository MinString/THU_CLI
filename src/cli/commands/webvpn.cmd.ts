import type { Command } from "commander";
import { loadSession } from "../../core/auth/session-store.js";
import { persistLearnJar, tryEstablishWebVpn } from "../../core/auth/helper-factory.js";
import {
  ensureWebVpnSession,
  fetchPortalScheduleHtmlViaWebVpn,
  fetchScheduleViaWebVpn,
  fromWebVpnUrl,
  probeWebVpnSession,
  toWebVpnUrl,
} from "../../core/auth/webvpn.js";
import { InfoAdapter } from "../../core/adapters/info.adapter.js";
import { Learn2018Helper } from "thu-learn-lib";
import { extractPortalCells } from "../../core/auth/zhjw-roam.js";
import { ThuError } from "../../core/errors.js";
import { emitError, emitSuccess } from "../output.js";
import { promptSecret, promptText } from "../prompt.js";

export function registerWebVpnCommands(program: Command): void {
  const wv = program.command("webvpn").description("WebVPN 校外访问（OAuth 会话）");

  wv.command("status")
    .description("检查 WebVPN 会话是否有效（联网探活）")
    .action(async (_o, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        const session = await loadSession();
        const ticket = session?.learnJar["webvpn.tsinghua.edu.cn"]?.wengine_vpn_ticket;
        // 有 ticket 再联网探活：过期的 ticket 也会留在本地
        let valid = false;
        if (ticket) {
          const helper = new Learn2018Helper({ cookieJar: structuredClone(session.learnJar) });
          valid = await probeWebVpnSession((u, i) => helper.fetchWithSession(u, i));
        }
        emitSuccess(
          { established: valid, ticket_present: Boolean(ticket) },
          { command: "webvpn.status", json: g.json },
          (d) =>
            d.established
              ? "WebVPN 会话有效。"
              : d.ticket_present
                ? "WebVPN 会话已过期（运行 `thu webvpn login` 重新建立）。"
                : "WebVPN 会话未建立（运行 `thu webvpn login`）。",
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  wv.command("login")
    .description("建立 WebVPN 会话：信任设备时免密（checkSingle），否则输入密码（OAuth）")
    .option("-u, --username <id>", "学号")
    .option("--password", "跳过免密尝试，直接用密码登录")
    .action(async (opts: { username?: string; password?: boolean }, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        const session = await loadSession();
        if (!session?.fingerPrint) {
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "请先 `thu auth login` 建立本机会话（需要 fingerPrint）。",
            action: "ASK_USER_LOGIN",
            hint: "WebVPN 复用登录时的设备指纹。",
          });
        }

        // 1. 免密：本机已被信任时，WebVPN 的 OAuth 走 checkSingle 就够了（Passkey / 扫码用户也适用）
        let method: "trusted_device" | "password" = "trusted_device";
        let silentError: unknown = null;
        if (!opts.password) {
          const helper = new Learn2018Helper({ cookieJar: structuredClone(session.learnJar) });
          try {
            await ensureWebVpnSession({
              fetch: (u, i) => helper.fetchWithSession(u, i),
              device: session,
            });
            await persistLearnJar(session, helper);
          } catch (err) {
            // 只有「设备未被信任、落到密码表单」才值得改用密码；网络类问题输密码也没用
            if (!(err instanceof ThuError && err.code.startsWith("AUTH"))) throw err;
            silentError = err;
          }
        }

        // 2. 密码：设备未被信任（或指定了 --password）
        if (opts.password || silentError) {
          method = "password";
          if (!process.stdin.isTTY) {
            throw new ThuError({
              code: "AUTH_REQUIRED",
              message: "免密建立 WebVPN 失败，需要在交互式终端输入密码（`thu webvpn login`）。",
              action: "ASK_USER_LOGIN",
              hint: "请由用户手动执行；先 `thu auth login` 信任本设备，之后可免密。",
            });
          }
          const username = opts.username ?? session.username ?? (await promptText("学号/用户名: "));
          const password = await promptSecret("密码: ");
          const result = await tryEstablishWebVpn({
            username,
            password,
            fingerPrint: session.fingerPrint,
            fingerGenPrint: session.fingerGenPrint,
            fingerGenPrint3: session.fingerGenPrint3,
          });
          if (!result.ok) {
            throw new ThuError({
              code: "UPSTREAM_TIMEOUT",
              message: `WebVPN 会话未建立: ${result.reason ?? "未知原因"}`,
              action: "RETRY_LATER",
              hint: "请检查密码与网络后重试。",
            });
          }
        }

        // 整条链验证：漫游到教务抓一页课表（有数据 = 教务会话也建立成功）
        const after = await loadSession();
        let scheduleOk = false;
        if (after) {
          try {
            const helper = new Learn2018Helper({ cookieJar: structuredClone(after.learnJar) });
            const range = await new InfoAdapter(helper).scheduleRange();
            const text = await fetchScheduleViaWebVpn({
              device: after,
              fetch: (u, i) => helper.fetchWithSession(u, i),
              semesterStart: range.start,
              semesterEnd: range.end,
            });
            scheduleOk = text.trim().startsWith("m(") && text.includes("nq");
          } catch {
            scheduleOk = false;
          }
          // 免密会话里 jxmh JSON 拿不到（只认 App 入口），改看 portal3rd 课表页有没有格子
          if (!scheduleOk) {
            try {
              const helper = new Learn2018Helper({ cookieJar: structuredClone(after.learnJar) });
              const html = await fetchPortalScheduleHtmlViaWebVpn({
                device: after,
                fetch: (u, i) => helper.fetchWithSession(u, i),
              });
              scheduleOk = extractPortalCells(html).length > 0;
            } catch {
              scheduleOk = false;
            }
          }
        }

        emitSuccess(
          { established: true, method, schedule_verified: scheduleOk },
          { command: "webvpn.login", json: g.json },
          () =>
            scheduleOk
              ? "WebVPN 会话已建立，教务课表链路验证通过 ✅（可运行 thu info schedule）"
              : "WebVPN 会话已建立（教务链路暂未验证通过，可稍后重试 thu info schedule）",
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  wv.command("url")
    .description("校内 URL ⇄ WebVPN 反代地址（传入反代地址则还原成原始地址）")
    .argument("<url>", "校内地址（如 https://zhjw.cic.tsinghua.edu.cn/...）或 webvpn 反代地址")
    .action((url: string, _o, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        const original = url.includes("webvpn.tsinghua.edu.cn") ? fromWebVpnUrl(url) : null;
        if (url.includes("webvpn.tsinghua.edu.cn") && !original) {
          throw new ThuError({
            code: "INVALID_ARGS",
            message: `无法解析的 WebVPN 地址: ${url}`,
            action: "FIX_ARGS",
          });
        }
        const data = original
          ? { url: original, direction: "from_webvpn" as const }
          : { url: toWebVpnUrl(url), direction: "to_webvpn" as const };
        emitSuccess(data, { command: "webvpn.url", json: g.json }, (d) => d.url);
      } catch (err) {
        emitError(err, g.json);
      }
    });
}
