import type { Command } from "commander";
import {
  CONFIG_KEYS,
  getConfigPath,
  isConfigKey,
  loadConfig,
  saveConfig,
} from "../../core/config.js";
import { ThuError } from "../../core/errors.js";
import { emitError, emitSuccess } from "../output.js";

interface GlobalOpts {
  json?: boolean;
}

function assertKey(key: string): asserts key is (typeof CONFIG_KEYS)[number] {
  if (!isConfigKey(key)) {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: `未知配置项: ${key}`,
      action: "FIX_ARGS",
      hint: `允许的配置项: ${CONFIG_KEYS.join(", ")}`,
    });
  }
}

export function registerConfigCommands(program: Command): void {
  const config = program
    .command("config")
    .description("本地偏好配置（默认楼名、校园网账号、电量告警阈值）")
    .addHelpText(
      "after",
      [
        "",
        `配置文件: ${getConfigPath()}（不存放任何密码）`,
        "",
        "配置项:",
        "  washer_find         life washer status 的默认楼名关键词（如 紫荆6）",
        "  classroom_building  info classroom 的默认楼名（如 六教）",
        "  net_username        net login/logout 的默认校园网账号",
        "  elec_low_threshold  life elec balance 低电量告警阈值（度，默认 20）",
        "  network_mode        auto（默认，自动探测是否在校内）/ campus / webvpn",
      ].join("\n"),
    );

  config
    .command("set <key> <value>")
    .description("设置配置项")
    .action((key: string, value: string, _o, cmd: Command) => {
      const g = cmd.optsWithGlobals<GlobalOpts>();
      try {
        assertKey(key);
        if (key === "network_mode" && !["auto", "campus", "webvpn"].includes(value)) {
          throw new ThuError({
            code: "INVALID_ARGS",
            message: "network_mode 只能是 auto / campus / webvpn",
            action: "FIX_ARGS",
          });
        }
        if (key === "elec_low_threshold" && !Number.isFinite(Number(value))) {
          throw new ThuError({
            code: "INVALID_ARGS",
            message: "elec_low_threshold 必须是数字",
            action: "FIX_ARGS",
          });
        }
        const c = loadConfig();
        c[key] = value;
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
    .command("unset <key>")
    .description("删除配置项")
    .action((key: string, _o, cmd: Command) => {
      const g = cmd.optsWithGlobals<GlobalOpts>();
      try {
        assertKey(key);
        const c = loadConfig();
        const existed = key in c;
        // eslint-disable-next-line @typescript-eslint/no-dynamic-delete -- key 已经过白名单校验
        delete c[key];
        saveConfig(c);
        emitSuccess({ key, removed: existed }, { command: "config.unset", json: g.json }, () =>
          existed ? `已删除 ${key}` : `${key} 本来就未设置`,
        );
      } catch (err) {
        emitError(err, g.json);
      }
    });

  config
    .command("get [key]")
    .description("读取配置（无 key 则全部）")
    .action((key: string | undefined, _o, cmd: Command) => {
      const g = cmd.optsWithGlobals<GlobalOpts>();
      try {
        const c = loadConfig();
        if (key !== undefined) {
          assertKey(key);
          const v = c[key];
          emitSuccess(
            { key, value: v ?? null },
            { command: "config.get", json: g.json },
            () => `${key} = ${v ?? "(未设置)"}`,
          );
          return;
        }
        emitSuccess(c, { command: "config.get", json: g.json }, (d) => {
          const entries = Object.entries(d);
          return entries.length === 0
            ? "（空配置）"
            : entries.map(([k, v]) => `${k} = ${String(v)}`).join("\n");
        });
      } catch (err) {
        emitError(err, g.json);
      }
    });
}
