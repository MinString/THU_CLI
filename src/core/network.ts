/**
 * 网络环境判断（规格 §五.3 network.mode）。
 *
 * - auto（默认）：短超时探测教务服务器能否连通，结果缓存 5 分钟
 * - campus：认定在校内，不探测
 * - webvpn：认定在校外，校内专属数据优先走 WebVPN
 *
 * 用途：把「fetch failed / ECONNREFUSED / 超时」这类网络层错误归类成
 * NETWORK_OFF_CAMPUS（exit 4，连不上校园网）或 UPSTREAM_TIMEOUT（exit 6，校园网通、上游暂时不可达），
 * 而不是笼统的 INTERNAL_ERROR。
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { getStateDir } from "./auth/session-store.js";
import { getConfigValue } from "./config.js";
import { ThuError } from "./errors.js";

export type NetworkMode = "auto" | "campus" | "webvpn";
export const NETWORK_MODES: readonly NetworkMode[] = ["auto", "campus", "webvpn"];

/** 只有校园网内才能直连的探测目标（实测：校内 200，校外被挡）。可用环境变量覆盖（测试用）。 */
const DEFAULT_PROBE_URL = "https://zhjw.cic.tsinghua.edu.cn/";
/** 「在校内」结果缓存 5 分钟（规格要求）；「不在校内」只缓存 30 秒，免得网络恢复后还长时间绕 WebVPN。 */
const PROBE_TTL_ON_MS = 5 * 60_000;
const PROBE_TTL_OFF_MS = 30_000;
const PROBE_TIMEOUT_MS = 2_000;

export function getNetworkMode(): NetworkMode {
  // 配置优先；THU_NETWORK_MODE 只在未配置时生效（测试用，避免单测去探测真实网络）
  const v = getConfigValue("network_mode") ?? process.env.THU_NETWORK_MODE;
  return v === "campus" || v === "webvpn" ? v : "auto";
}

/** 判断是否为网络层错误（DNS / 连接 / 超时），而非认证或解析失败。会沿 cause 链往下找。 */
export function isNetworkError(err: unknown): boolean {
  if (err instanceof ThuError) return false;
  const parts: string[] = [];
  let cur: unknown = err;
  for (let depth = 0; depth < 4 && cur !== undefined && cur !== null; depth++) {
    if (cur instanceof Error) {
      const code = (cur as { code?: unknown }).code;
      parts.push(cur.name, cur.message, typeof code === "string" ? code : "");
      cur = (cur as { cause?: unknown }).cause;
    } else {
      if (typeof cur === "string") parts.push(cur);
      break;
    }
  }
  return /ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|UND_ERR|fetch failed|socket hang up|TimeoutError/i.test(
    parts.join(" "),
  );
}

interface ProbeRecord {
  on_campus: boolean;
  probed_at: number;
}

function probeFile(): string {
  return path.join(getStateDir(), "cache", "network-probe.json");
}

/** 探测是否能直连校内服务。`now` 仅供测试注入。 */
export async function probeCampus(
  opts: { force?: boolean; now?: () => number } = {},
): Promise<{ on_campus: boolean; probed_at: string; cached: boolean }> {
  const now = opts.now ?? Date.now;
  if (!opts.force) {
    try {
      const rec = JSON.parse(fs.readFileSync(probeFile(), "utf8")) as Partial<ProbeRecord>;
      if (typeof rec.on_campus === "boolean" && typeof rec.probed_at === "number") {
        const age = now() - rec.probed_at;
        if (age >= 0 && age < (rec.on_campus ? PROBE_TTL_ON_MS : PROBE_TTL_OFF_MS)) {
          return {
            on_campus: rec.on_campus,
            probed_at: new Date(rec.probed_at).toISOString(),
            cached: true,
          };
        }
      }
    } catch {
      /* 没有记录 */
    }
  }

  const url = process.env.THU_CAMPUS_PROBE_URL ?? DEFAULT_PROBE_URL;
  let onCampus: boolean;
  try {
    // 只要拿到任何 HTTP 响应就算可达（状态码无所谓）
    await fetch(url, {
      method: "HEAD",
      redirect: "manual",
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    onCampus = true;
  } catch {
    onCampus = false;
  }
  const rec: ProbeRecord = { on_campus: onCampus, probed_at: now() };
  try {
    fs.mkdirSync(path.dirname(probeFile()), { recursive: true, mode: 0o700 });
    fs.writeFileSync(probeFile(), JSON.stringify(rec), { mode: 0o600 });
  } catch {
    /* 写失败不影响结果 */
  }
  return { on_campus: onCampus, probed_at: new Date(rec.probed_at).toISOString(), cached: false };
}

/** 是否认为当前在校外（campus 模式恒为 false，webvpn 模式恒为 true）。 */
export async function isOffCampus(): Promise<boolean> {
  const mode = getNetworkMode();
  if (mode === "campus") return false;
  if (mode === "webvpn") return true;
  return !(await probeCampus()).on_campus;
}

/** 把网络层错误归类成带恢复动作的 ThuError；非网络错误原样返回 null。 */
export async function classifyNetworkError(err: unknown): Promise<ThuError | null> {
  if (!isNetworkError(err)) return null;
  const message = err instanceof Error ? err.message : String(err);
  const mode = getNetworkMode();
  const offCampus = mode === "campus" ? false : !(await probeCampus({ force: true })).on_campus;
  if (offCampus) {
    return new ThuError({
      code: "NETWORK_OFF_CAMPUS",
      message: `连不上清华校内服务（${message}）。`,
      action: "CHECK_NETWORK",
      hint: "请连接校园网；在校外可先 `thu webvpn login`，再 `thu config set network_mode webvpn`。",
      cause: err,
    });
  }
  return new ThuError({
    code: "UPSTREAM_TIMEOUT",
    message: `上游服务暂时连不上（${message}）。`,
    action: "RETRY_LATER",
    hint: "校园网是通的，可能是该服务临时故障，稍后重试。",
    cause: err,
  });
}

/**
 * 只能在校园网内使用的功能（校园卡、电费、图书馆、空教室：WebVPN 暂不支持）。
 * 校外时直接给出明确提示，而不是等请求超时再报一个看不懂的网络错误。
 */
export async function requireCampus(service: string): Promise<void> {
  if (!(await isOffCampus())) return;
  throw new ThuError({
    code: "NETWORK_OFF_CAMPUS",
    message: `「${service}」需要在校园网环境下使用（当前判断不在校内）。`,
    action: "CHECK_NETWORK",
    hint:
      getNetworkMode() === "webvpn"
        ? "该功能暂不支持 WebVPN；回到校内后可 `thu config unset network_mode`。"
        : "请连接校园网后重试；若其实在校内，可 `thu net probe --force` 重新检测。",
  });
}
