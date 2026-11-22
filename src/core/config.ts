/**
 * 本地非敏感偏好配置（规格 §五.1：~/.config/thu-cli/config.json）。
 * 密码等敏感信息**绝不**写入此文件。
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

export interface ThuConfig {
  /** `life washer status` 默认楼名关键词（如 紫荆6）。 */
  washer_find?: string;
  /** `info classroom` 默认楼名（如 六教）。 */
  classroom_building?: string;
  /** `net login/logout` 默认校园网账号。 */
  net_username?: string;
  /** `life elec balance` 低电量告警阈值（度，默认 20）。 */
  elec_low_threshold?: string;
  /** 网络模式：auto（默认，自动探测）/ campus / webvpn。 */
  network_mode?: string;
}

export const CONFIG_KEYS = [
  "washer_find",
  "classroom_building",
  "net_username",
  "elec_low_threshold",
  "network_mode",
] as const satisfies readonly (keyof ThuConfig)[];

export type ConfigKey = (typeof CONFIG_KEYS)[number];

export function isConfigKey(k: string): k is ConfigKey {
  return (CONFIG_KEYS as readonly string[]).includes(k);
}

export function getConfigDir(): string {
  const base = process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), ".config");
  return path.join(base, "thu-cli");
}

export function getConfigPath(): string {
  return path.join(getConfigDir(), "config.json");
}

/** 旧版本误放在 state 目录的配置（迁移用）。 */
function legacyConfigPath(): string {
  const base = process.env.XDG_STATE_HOME ?? path.join(os.homedir(), ".local", "state");
  return path.join(base, "thu-cli", "config.json");
}

function readJson(file: string): ThuConfig | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return null;
    const out: ThuConfig = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (isConfigKey(k) && typeof v === "string") out[k] = v;
    }
    return out;
  } catch {
    return null;
  }
}

export function loadConfig(): ThuConfig {
  const current = readJson(getConfigPath());
  if (current) return current;
  const legacy = readJson(legacyConfigPath());
  if (legacy) {
    saveConfig(legacy); // 一次性迁移到 XDG config 目录
    try {
      fs.rmSync(legacyConfigPath(), { force: true });
    } catch {
      /* 迁移失败不影响读取 */
    }
    return legacy;
  }
  return {};
}

export function saveConfig(c: ThuConfig): void {
  fs.mkdirSync(getConfigDir(), { recursive: true, mode: 0o700 });
  fs.writeFileSync(getConfigPath(), JSON.stringify(c, null, 2) + "\n", { mode: 0o644 });
}

export function getConfigValue(key: ConfigKey): string | undefined {
  return loadConfig()[key];
}
