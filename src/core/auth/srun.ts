/**
 * srun 校园网认证（auth4.tsinghua.edu.cn）——协议逆向自 z4yx/GoAuthing。
 *
 * 流程：
 * 1. GET /cgi-bin/get_challenge?username=<u>&ip=<ip>&double_stack=1&callback=CB
 *    → {challenge: "<token>"}（token 每次随机）
 * 2. GET /cgi-bin/srun_portal?...：
 *    - hmd5 = md5(password)，password 字段 = "{MD5}" + hmd5
 *    - info = {SRBX1} + QuirkBase64(XEncode(JSON{username,password,ip,acid,enc_ver:"srun_bx1"}, token))
 *    - chksum = sha1(token + username + token + hmd5 + token + acid + token + ip
 *                    + token + n(200) + token + type(1) + token + info)
 */

import * as crypto from "node:crypto";
import { ThuError } from "../errors.js";

export const SRUN_HOST = "https://auth4.tsinghua.edu.cn";
const CHALLENGE_URL = `${SRUN_HOST}/cgi-bin/get_challenge`;
const PORTAL_URL = `${SRUN_HOST}/cgi-bin/srun_portal`;
const ONLINE_CHECK_URL = `${SRUN_HOST}/srun_portal_pc`;

const CALLBACK = "C_a_l_l_b_a_c_k";

/** 未知类型安全字符串化。 */
const asStr = (v: unknown, fallback = ""): string =>
  typeof v === "string" ? v : typeof v === "number" ? String(v) : fallback;

/** JSONP 剥壳。 */
function extractJsonp(jsonp: string, callback: string): string {
  if (!jsonp.startsWith(callback + "(") || !jsonp.endsWith(")")) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "srun 响应不是预期 JSONP 格式。",
      action: "REPORT_BUG",
      hint: "auth4 接口可能改版。",
    });
  }
  return jsonp.slice(callback.length + 1, -1);
}

async function getJson(
  baseUrl: string,
  params: Record<string, string>,
): Promise<Record<string, unknown>> {
  const qs = new URLSearchParams({ ...params, callback: CALLBACK });
  const resp = await fetch(`${baseUrl}?${qs.toString()}`);
  const text = await resp.text();
  return JSON.parse(extractJsonp(text, CALLBACK)) as Record<string, unknown>;
}

// ---------- 编码（GoAuthing coding.go 移植） ----------

const BASE64_N = "LVoJPiCN2R8G90yg+hmFHuacZ1OWMnrsSTXkYpUq/3dlbfKwv6xztjI7DeBE45QA";

function sha1sum(input: string): string {
  return crypto.createHash("sha1").update(input).digest("hex");
}

function md5sum(input: string): string {
  return crypto.createHash("md5").update(input).digest("hex");
}

/** srun 的自定义 base64（字节序与标准 base64 不同）。 */
export function quirkBase64Encode(t: string): string {
  const a = t.length;
  const u: string[] = [];
  const r = "=";
  let ui = 0;
  for (let o = 0; o < a; o += 3) {
    const p2 = t.charCodeAt(o);
    const p1 = o + 1 < a ? t.charCodeAt(o + 1) : 0;
    const p0 = o + 2 < a ? t.charCodeAt(o + 2) : 0;
    const h = ((p2 << 16) | (p1 << 8) | p0) >>> 0;
    for (let i = 0; i < 4; i++) {
      if (o * 8 + i * 6 > a * 8) {
        u[ui] = r;
      } else {
        u[ui] = BASE64_N[(h >> (6 * (3 - i))) & 0x3f] ?? "=";
      }
      ui++;
    }
  }
  return u.join("");
}

function s2v(a: string, b: boolean): number[] {
  const c = a.length;
  const v: number[] = new Array<number>(Math.floor((c + 3) / 4)).fill(0);
  for (let i = 0; i < c; i += 4) {
    let t = 0;
    for (let j = 0; j + i < c && j < 4; j++) {
      t |= a.charCodeAt(j + i) << (j * 8);
    }
    v[i >> 2] = t >>> 0;
  }
  if (b) v.push(c);
  return v;
}

function v2s(a: number[], b: boolean): string | null {
  const d = a.length;
  let c = (d - 1) << 2;
  if (b) {
    const m = a[d - 1] ?? 0;
    if (m < c - 3 || m > c) return null;
    c = m;
  }
  const buf: string[] = [];
  for (let i = 0; i < d; i++) {
    const val = a[i] ?? 0;
    buf.push(
      String.fromCharCode(val & 0xff),
      String.fromCharCode((val >> 8) & 0xff),
      String.fromCharCode((val >> 16) & 0xff),
      String.fromCharCode((val >> 24) & 0xff),
    );
  }
  return b ? buf.join("").slice(0, c) : buf.join("");
}

/** XXTEA 变体（srun 自定义）。 */
export function xEncode(str: string, key: string): string | null {
  if (str.length === 0) return "";
  const v = s2v(str, true);
  const k = s2v(key, false);
  const n = v.length - 1;
  let z = v[n] ?? 0;
  let d = 0;
  const delta = 0x9e3779b9;
  const q = 6 + Math.floor(52 / (n + 1));
  for (let qi = q; qi > 0; qi--) {
    d = (d + delta) >>> 0;
    const e = (d >>> 2) & 3;
    for (let p = 0; p <= n; p++) {
      const yp = p === n ? (v[0] ?? 0) : (v[p + 1] ?? 0);
      // Go: m = (z>>5)^(y<<2); m += (y>>3)^(z<<4)^(d^y); m += k[...]^z; v[p] += m
      // 注意第二行是「三值 XOR 再加」；第三行是「k XOR z 再加」
      const part1 = ((z >>> 5) ^ (yp << 2)) >>> 0;
      const part2 = ((yp >>> 3) ^ ((z << 4) >>> 0) ^ (d ^ yp)) >>> 0;
      const kk = k[((p & 3) ^ e) % Math.max(k.length, 1)] ?? 0;
      const part3 = (kk ^ z) >>> 0;
      const m = (part1 + part2 + part3) >>> 0;
      v[p] = ((v[p] ?? 0) + m) >>> 0;
      z = v[p] ?? 0;
    }
  }
  return v2s(v, false);
}

// ---------- 主流程 ----------

/** 探测本机在校园网中的 IP（从在线检查页抓）。 */
export async function detectCampusIp(): Promise<string> {
  const resp = await fetch(ONLINE_CHECK_URL + "?ac_id=1");
  const text = await resp.text();
  const m = /ip\s+:\s*"([0-9.]+)"/.exec(text);
  if (!m?.[1]) {
    throw new ThuError({
      code: "NETWORK_OFF_CAMPUS",
      message: "无法从 auth4 探测本机 IP（可能不在校园网内）。",
      action: "CHECK_NETWORK",
      hint: "请确认已连接 Tsinghua-IPv4 等校园网。",
    });
  }
  return m[1];
}

export interface SrunLoginResult {
  ok: boolean;
  msg: string;
  online_ip?: string;
}

/** 构造登录参数（纯函数，可测）。 */
export function buildLoginParams(params: {
  username: string;
  password: string;
  token: string;
  ip: string;
  acId: string;
  logout?: boolean | undefined;
}): Record<string, string> {
  const { username, password, token, ip, acId } = params;
  const hmd5 = md5sum(password);

  const rawInfo: Record<string, string> = {
    username,
    password,
    ip,
    acid: acId,
    enc_ver: "srun_bx1",
  };
  const infoJson = JSON.stringify(rawInfo);
  const encoded = xEncode(infoJson, token);
  if (encoded === null) {
    throw new ThuError({ code: "INTERNAL_ERROR", message: "XEncode 失败" });
  }
  const info = "{SRBX1}" + quirkBase64Encode(encoded);

  const loginParams: Record<string, string> = {
    action: params.logout ? "logout" : "login",
    ac_id: acId,
    n: "200",
    type: "1",
    ip,
    double_stack: "1",
    username,
    info,
  };
  if (!params.logout) {
    loginParams.password = "{MD5}" + hmd5;
  }
  loginParams.chksum = params.logout
    ? sha1sum(
        token + username + token + acId + token + ip + token + "200" + token + "1" + token + info,
      )
    : sha1sum(
        token +
          username +
          token +
          hmd5 +
          token +
          acId +
          token +
          ip +
          token +
          "200" +
          token +
          "1" +
          token +
          info,
      );
  return loginParams;
}

/** 登录 / 注销。密码运行时传入（不持久化）。 */
export async function srunLoginLogout(params: {
  username: string;
  password: string;
  logout?: boolean | undefined;
  ip?: string | undefined;
  acId?: string | undefined;
}): Promise<SrunLoginResult> {
  const ip = params.ip ?? (await detectCampusIp());
  const acId = params.acId ?? "1";

  const chall = await getJson(CHALLENGE_URL, {
    username: params.username,
    ip,
    double_stack: "1",
  });
  if (chall.res !== "ok") {
    throw new ThuError({
      code: "UPSTREAM_TIMEOUT",
      message: `获取 challenge 失败: ${asStr(chall.res, "未知")}`,
      action: "RETRY_LATER",
      hint: asStr(chall.error_msg),
    });
  }
  const token = asStr(chall.challenge);
  if (!token) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "challenge 响应缺少 token 字段。",
      action: "REPORT_BUG",
    });
  }

  const loginParams = buildLoginParams({
    username: params.username,
    password: params.password,
    token,
    ip,
    acId,
    logout: params.logout,
  });
  const result = await getJson(PORTAL_URL, loginParams);
  const error = asStr(result.error);
  if (error !== "ok") {
    const ecode = asStr(result.ecode);
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: `srun 认证失败: ${error || "未知"}（ecode=${ecode}）`,
      action: "FIX_ARGS",
      hint: asStr(result.error_msg, "请检查用户名密码（校园网账号，非统一认证密码）"),
    });
  }
  return {
    ok: true,
    msg: asStr(result.succeed_msg, asStr(result.msg, "成功")),
    online_ip: ip,
  };
}
