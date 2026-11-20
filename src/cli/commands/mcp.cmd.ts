import type { Command } from "commander";
import { ThuError } from "../../core/errors.js";
import { emitError } from "../output.js";

export function registerMcpCommands(program: Command): void {
  const mcp = program.command("mcp").description("Model Context Protocol 服务入口");

  mcp
    .command("serve")
    .description("以 stdio 模式启动 MCP Server（供 Agent 调用）")
    .action(async (_opts, cmd) => {
      const g = cmd.optsWithGlobals() as { json?: boolean };
      try {
        if (process.stdin.isTTY && process.stdout.isTTY) {
          // stdio MCP 要求非交互；TTY 下提示但继续（便于本地调试）
          process.stderr.write("[thu:mcp] 提示：当前是 TTY，MCP 通常由客户端以管道方式启动。\n");
        }
        const { serveStdio } = await import("../../mcp/server.js");
        await serveStdio();
      } catch (err) {
        const thuErr =
          err instanceof ThuError
            ? err
            : new ThuError({
                code: "INTERNAL_ERROR",
                message: err instanceof Error ? err.message : String(err),
                hint: "MCP server 启动失败。",
                cause: err,
              });
        process.stderr.write(`[thu:mcp] ${thuErr.message}\n`);
        emitError(thuErr, g.json);
      }
    });
}
