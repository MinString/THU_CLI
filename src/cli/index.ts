#!/usr/bin/env node
import { Command } from "commander";
import { setCacheBypass } from "../core/cache.js";
import { PendingExit } from "./output.js";
import { registerAuthCommands } from "./commands/auth.cmd.js";
import { registerLearnCommands } from "./commands/learn.cmd.js";
import { registerInfoCommands } from "./commands/info.cmd.js";
import { registerNetCommands } from "./commands/net.cmd.js";
import { registerMcpCommands } from "./commands/mcp.cmd.js";
import { registerWebVpnCommands } from "./commands/webvpn.cmd.js";
import { registerBriefCommand } from "./commands/brief.cmd.js";
import { registerLifeCommands } from "./commands/life.cmd.js";
import { registerConfigCommands } from "./commands/config.cmd.js";

const program = new Command();

program
  .name("thu")
  .description("清华一站式 Agent-First CLI")
  .version("0.1.0")
  .option("--json", "强制以紧凑 JSON 输出（非 TTY 时默认开启）")
  .option("--fields <csv>", "字段白名单（压缩 Agent 上下文）")
  .option("--limit <n>", "限制列表条数", (v: string) => Number.parseInt(v, 10))
  .option("--debug", "输出 stderr 调试日志")
  .option("--no-cache", "跳过本地短期缓存，强制请求上游")
  .hook("preAction", (thisCommand) => {
    const opts = thisCommand.optsWithGlobals<{ cache?: boolean }>();
    setCacheBypass(opts.cache === false);
  });

registerAuthCommands(program);
registerLearnCommands(program);
registerInfoCommands(program);
registerNetCommands(program);
registerMcpCommands(program);
registerWebVpnCommands(program);
registerBriefCommand(program);
registerLifeCommands(program);
registerConfigCommands(program);

program.parseAsync(process.argv).catch((err: unknown) => {
  if (err instanceof PendingExit) return; // emitError 正在异步收尾
  process.stderr.write(`[thu:fatal] ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
