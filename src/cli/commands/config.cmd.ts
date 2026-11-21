import type { Command } from "commander";
import * as fs from "node:fs";
import { emitError, emitSuccess } from "../output.js";

interface GlobalOpts {
  json?: boolean;
}

const CONFIG_DIR = `${process.env.XDG_STATE_HOME ?? `${process.env.HOME}/.local/state`}/thu-cli`;
const CONFIG_FILE = `${CONFIG_DIR}/config.json`;

interface ThuConfig {
  /** 默认洗衣机楼名关键词（用于 --find）。 */
  washer_find?: string;
  /** 默认空教室楼名。 */
  classroom_building?: string;
  /** 校园网用户名（密码绝不持久化）。 */
  net_username?: string;
}

function loadConfig(): ThuConfig {
  try {
    return JSON.parse(fs.readFileSync(CONFIG_FILE, "utf8")) as ThuConfig;
  } catch {
    return {};
  }
}

function saveConfig(c: ThuConfig): void {
  fs.mkdirSync(CONFIG_DIR, { recursive: true, mode: 0o700 });
  fs.writeFileSync(CONFIG_FILE, JSON.stringify(c, null, 2), { mode: 0o600 });
}

export function registerConfigCommands(program: Command): void {
  const config = program.command("config").description("本地偏好配置（默认楼名、网络账号）");

  config
    .command("set <key> <value>")
    .description("设置配置项（washer_find / classroom_building / net_username）")
    .action(async (key: string, value: string, _o, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const allowed: (keyof ThuConfig)[] = ["washer_find", "classroom_building", "net_username"];
        if (!allowed.includes(key as keyof ThuConfig)) {
          emitError(new Error(`未知配置项: ${key}（允许: ${allowed.join(", ")}）`), g.json);
          return;
        }
        const c = loadConfig();
        (c as Record<string, string>)[key] = value;
        saveConfig(c);
        emitSuccess(
          { key, value },
          { command: "config.set", json: g.json },
          () => `${key} = ${value}`,
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  config
    .command("get [key]")
    .description("读取配置（无 key 则全部）")
    .action(async (key: string | undefined, _o, cmd) => {
      const g = cmd.optsWithGlobals() as GlobalOpts;
      try {
        const c = loadConfig();
        if (key) {
          const v = (c as Record<string, string | undefined>)[key];
          emitSuccess(
            { key, value: v ?? null },
            { command: "config.get", json: g.json },
            () => `${key} = ${v ?? "(未设置)"}`,
          );
        } else {
          emitSuccess(c, { command: "config.get", json: g.json }, (d) =>
            Object.keys(d).length === 0
              ? "（空配置）"
              : Object.entries(d)
                  .map(([k, v]) => `${k} = ${v}`)
                  .join("\n"),
          );
        }
      } catch (err) {
        emitError(err, g.json);
      }
    });
}
