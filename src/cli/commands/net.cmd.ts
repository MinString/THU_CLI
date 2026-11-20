import type { Command } from "commander";
import { NetAdapter } from "../../core/adapters/net.adapter.js";
import { ThuError } from "../../core/errors.js";
import { emitError, emitSuccess } from "../output.js";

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
    .command("login")
    .description("校园网认证上线（写操作，需 --confirm）")
    .option("--confirm", "确认执行")
    .option("--dry-run", "仅预览不执行")
    .action(async (_opts, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        throw new ThuError({
          code: "CONFIRMATION_REQUIRED",
          message: "校园网上线尚未实现（需 challenge + 密码哈希协议）。",
          action: "ASK_USER_CONFIRM",
          hint: "计划后续接入（参考 z4yx/GoAuthing 的 srun 协议）。当前请在浏览器完成认证。",
        });
      } catch (err) {
        emitError(err, g.json);
      }
    });
}
