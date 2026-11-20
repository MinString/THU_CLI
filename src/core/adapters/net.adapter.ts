import { ThuError } from "../errors.js";

/**
 * 校园网（srun auth4）adapter。
 *
 * 只读状态接口无需登录，直接查当前 IP 的在线信息：
 *   GET https://auth4.tsinghua.edu.cn/cgi-bin/rad_user_info?callback=x
 *   → x({ "error":"ok", "user_name":"...", "online_ip":"...", "all_bytes":N,
 *        "bytes_in":N, "bytes_out":N, "add_time":<unix>, "keepalive_time":<unix>,
 *        "billing_name":"计费", ... })
 *
 * ⚠️ 版本探测：`ServerFlag` / 字段随 srun 版本浮动，故用容错解析。
 * 写操作（login/logout）需要 challenge + 密码哈希，属于受控写操作，
 * 需 --confirm 护栏，尚未接入。
 */

export const RAD_USER_INFO = "https://auth4.tsinghua.edu.cn/cgi-bin/rad_user_info";

export interface NormalizedNetStatus {
  online: boolean;
  username: string | null;
  ip: string | null;
  online_since: string | null;
  /** 本次在线累计流量（字节） */
  total_bytes: number;
  bytes_in: number;
  bytes_out: number;
  total_human: string;
  billing_name: string | null;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let i = 0;
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024;
    i++;
  }
  return `${value.toFixed(i === 0 ? 0 : 2)} ${units[i]}`;
}

interface RadUserInfo {
  error?: string;
  user_name?: string;
  online_ip?: string;
  add_time?: number;
  all_bytes?: number;
  bytes_in?: number;
  bytes_out?: number;
  billing_name?: string;
}

/** 解析 JSONP 或裸 JSON（两种形态服务端都可能返回）。 */
export function parseRadUserInfo(text: string): RadUserInfo {
  const trimmed = text.trim();
  if (trimmed === "" || trimmed === "not_online_error") {
    return { error: "not_online_error" };
  }
  const jsonp = /^[A-Za-z_$][\w$]*\(([\s\S]*)\)$/.exec(trimmed);
  const payload = jsonp?.[1] ?? trimmed;
  try {
    return JSON.parse(payload) as RadUserInfo;
  } catch (err) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "校园网状态接口返回了无法解析的内容。",
      action: "REPORT_BUG",
      hint: "srun 接口可能改版，请检查 auth4.tsinghua.edu.cn 的 rad_user_info 响应。",
      cause: err,
    });
  }
}

export class NetAdapter {
  constructor(private readonly fetchFn: typeof globalThis.fetch = globalThis.fetch) {}

  async status(): Promise<NormalizedNetStatus> {
    let resp: Response;
    try {
      resp = await this.fetchFn(`${RAD_USER_INFO}?callback=x`, {
        headers: { Accept: "*/*" },
      });
    } catch (err) {
      throw new ThuError({
        code: "NETWORK_OFF_CAMPUS",
        message: "无法访问校园网认证服务器。",
        action: "CHECK_NETWORK",
        hint: "请确认已连接校园网（Tsinghua 等 SSID）。",
        cause: err,
      });
    }

    const data = parseRadUserInfo(await resp.text());
    if (data.error === "not_online_error") {
      return {
        online: false,
        username: null,
        ip: null,
        online_since: null,
        total_bytes: 0,
        bytes_in: 0,
        bytes_out: 0,
        total_human: "0 B",
        billing_name: null,
      };
    }
    if (data.error !== "ok") {
      throw new ThuError({
        code: "UPSTREAM_CHANGED",
        message: `校园网接口返回错误: ${data.error ?? "unknown"}`,
        action: "REPORT_BUG",
        hint: "srun 响应异常，请重试或上报。",
      });
    }

    const total = data.all_bytes ?? 0;
    return {
      online: true,
      username: data.user_name ?? null,
      ip: data.online_ip ?? null,
      online_since:
        typeof data.add_time === "number" ? new Date(data.add_time * 1000).toISOString() : null,
      total_bytes: total,
      bytes_in: data.bytes_in ?? 0,
      bytes_out: data.bytes_out ?? 0,
      total_human: formatBytes(total),
      billing_name: data.billing_name ?? null,
    };
  }
}
