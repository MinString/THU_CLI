import type { Command } from "commander";
import { NetAdapter } from "../../core/adapters/net.adapter.js";
import { srunLoginLogout, detectCampusIp } from "../../core/auth/srun.js";
import { ThuError } from "../../core/errors.js";
import { getConfigValue } from "../../core/config.js";
import { getNetworkMode, probeCampus } from "../../core/network.js";
import { emitError, emitSuccess } from "../output.js";
import { promptSecret, promptText } from "../prompt.js";

interface GlobalOpts {
  json?: boolean;
  fields?: string;
  limit?: number;
}

export function registerNetCommands(program: Command): void {
  const net = program.command("net").description("校园网认证（auth4.tsinghua.edu.cn）");

  net
    .command("status")
    .description("当前校园网在线状态与流量")
    .action(async (_opts, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const status = await new NetAdapter().status();
        emitSuccess(status, { command: "net.status", json: g.json }, (s) =>
          s.online
            ? [
                `在线（${s.username ?? "unknown"}）`,
                `  IP: ${s.ip ?? "-"}`,
                `  在线自: ${s.online_since?.slice(0, 19).replace("T", " ") ?? "-"}`,
                `  流量: ${s.total_human}（上行 ${String(s.bytes_out)} / 下行 ${String(s.bytes_in)} 字节）`,
                `  计费: ${s.billing_name ?? "-"}`,
              ].join("\n")
            : "当前离线（未认证）。",
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  net
    .command("probe")
    .description("检测当前能否直连校内服务（network_mode=auto 时自动使用，结果缓存 5 分钟）")
    .option("--force", "忽略缓存，立刻重新探测")
    .action(async (opts: { force?: boolean }, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        const mode = getNetworkMode();
        const r = await probeCampus({ force: Boolean(opts.force) });
        emitSuccess(
          { mode, ...r },
          { command: "net.probe", json: g.json, cached: r.cached },
          (d) =>
            `网络模式: ${d.mode}\n校内服务: ${d.on_campus ? "可直连（在校园网内）" : "连不上（可能在校外）"}` +
            (d.on_campus || d.mode === "webvpn"
              ? ""
              : "\n在校外请先 `thu webvpn login`，再 `thu config set network_mode webvpn`。"),
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  net
    .command("login")
    .description("校园网认证上线（srun 协议；写操作，需 --confirm）")
    .option("--confirm", "确认执行（写操作必须携带）")
    .option("--dry-run", "仅探测 IP 与参数构造，不实际认证")
    .option("-u, --username <name>", "校园网账号（通常即学号）")
    .action(async (opts: { confirm?: boolean; dryRun?: boolean; username?: string }, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        // 护栏先于任何网络请求：非 dry-run 必须带 --confirm
        if (!opts.dryRun && !opts.confirm) {
          throw new ThuError({
            code: "CONFIRMATION_REQUIRED",
            message: "校园网上线是写操作，需携带 --confirm。",
            action: "ASK_USER_CONFIRM",
            hint: "thu net login --confirm（可加 --dry-run 预览）",
          });
        }
        // 探测 IP（同时验证在校园网内）
        const ip = await detectCampusIp();

        if (opts.dryRun) {
          emitSuccess(
            { dry_run: true, ip, note: "参数构造正常（未实际认证）" },
            { command: "net.login", json: g.json },
            () => `dry-run: IP ${ip}，协议构造 OK。去掉 --dry-run 并加 --confirm 实际登录。`,
          );
          return;
        }

        if (!process.stdin.isTTY) {
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "需要交互式终端输入校园网密码。",
            action: "ASK_USER_LOGIN",
            hint: "请由用户在终端运行。",
          });
        }

        const username =
          opts.username ??
          getConfigValue("net_username") ??
          (await promptText("校园网账号（通常是学号）: "));
        const password = await promptSecret("校园网密码: ");

        const result = await srunLoginLogout({ username, password, ip });
        emitSuccess(
          { online: true, ip: result.online_ip, msg: result.msg },
          { command: "net.login", json: g.json },
          (d) => `校园网认证成功（IP ${d.ip}）: ${d.msg}`,
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  net
    .command("logout")
    .description("校园网下线（写操作，需 --confirm）")
    .option("--confirm", "确认执行")
    .option("-u, --username <name>", "校园网账号")
    .action(async (opts: { confirm?: boolean; username?: string }, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        if (!opts.confirm) {
          throw new ThuError({
            code: "CONFIRMATION_REQUIRED",
            message: "校园网下线是写操作，需携带 --confirm。",
            action: "ASK_USER_CONFIRM",
            hint: "thu net logout --confirm",
          });
        }
        if (!process.stdin.isTTY) {
          throw new ThuError({
            code: "AUTH_REQUIRED",
            message: "需要交互式终端输入校园网密码。",
            action: "ASK_USER_LOGIN",
          });
        }
        const username =
          opts.username ?? getConfigValue("net_username") ?? (await promptText("校园网账号: "));
        const password = await promptSecret("校园网密码: ");
        const result = await srunLoginLogout({ username, password, logout: true });
        emitSuccess(
          { offline: true, ip: result.online_ip, msg: result.msg },
          { command: "net.logout", json: g.json },
          () => "校园网已下线。",
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });
}
