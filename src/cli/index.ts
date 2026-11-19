#!/usr/bin/env node
import { Command } from "commander";
import { registerAuthCommands } from "./commands/auth.cmd.js";

const program = new Command();

program
  .name("thu")
  .description("清华一站式 Agent-First CLI")
  .version("0.1.0")
  .option("--json", "强制以紧凑 JSON 输出（非 TTY 时默认开启）")
  .option("--debug", "输出 stderr 调试日志")
  .enablePositionalOptions();

registerAuthCommands(program);

program.parseAsync(process.argv).catch((err: unknown) => {
  process.stderr.write(`[thu:fatal] ${err instanceof Error ? err.stack : String(err)}\n`);
  process.exit(1);
});
