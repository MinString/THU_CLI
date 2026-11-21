import { sm2 } from "sm-crypto";
import * as cheerio from "cheerio";
import type { Fetch } from "thu-learn-lib";
import { ThuError } from "../errors.js";

/**
 * WebVPN（webvpn.tsinghua.edu.cn）会话建立。
 *
 * 链路（实测 2026-11）：
 *   GET  webvpn/login                 → 302 oauth.tsinghua.edu.cn/thu-oauth/auth?client_id=WEBVPN
 *   GET  oauth/auth                   → 302 id.tsinghua.edu.cn/...?/thu-oauth/callback?sig=…
 *   POST id login/check (i_user/i_pass/SM2)  → 302 → thu-oauth/callback → webvpn/login?oauth_login=true&code=…
 *   GET  webvpn/login?oauth_login=true&code=… → Set-Cookie: wengine_vpn_ticket（WebVPN 会话）
 *
 * ⚠️ 与 learn 的 id 会话**不共享**：WebVPN 有自己的 OAuth 会话上下文（sig），
 * 因此必须重新提交一次账号密码；这里复用用户登录时已输入的密码，不额外打扰。
 *
 * URL 转换：`https://webvpn.tsinghua.edu.cn/https/<hostKey><path>`
 * 其中 hostKey 由学校前端 JS 生成（THU 的编码含固定前缀 77726476706e69737468656265737421）。
 */

export const WEBVPN_HOST = "https://webvpn.tsinghua.edu.cn";

export interface WebVpnSession {
  /** WebVPN 的 ticket cookie 值。 */
  ticket: string | null;
  /** 是否已建立会话。 */
  established: boolean;
}

/** 读取 id 登录页上的 SM2 公钥与表单 action。 */
export function parseIdLoginPage(html: string): { publicKey: string; action: string } {
  const $ = cheerio.load(html);
  const publicKey = $("#sm2publicKey").text().trim();
  const action = $("form")
    .filter((_i, el) => $(el).find("input[name='i_user']").length > 0)
    .attr("action");
  return { publicKey, action: action ?? "/do/off/ui/auth/login/check" };
}

/** 构造 id 登录表单（与 learn 登录同构，额外带 singleLogin）。 */
export function buildIdLoginForm(params: {
  username: string;
  password: string;
  publicKey: string;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
}): FormData {
  const form = new FormData();
  form.append("i_user", params.username);
  form.append("i_pass", `04${sm2.doEncrypt(params.password, params.publicKey)}`);
  form.append("singleLogin", "on");
  form.append("fingerPrint", params.fingerPrint);
  form.append("fingerGenPrint", params.fingerGenPrint ?? "");
  form.append("fingerGenPrint3", params.fingerGenPrint3 ?? "");
  form.append("i_captcha", "");
  return form;
}

/**
 * 用账号密码建立 WebVPN 会话。
 * 成功后 `fetch` 的 cookie jar 里会有 `wengine_vpn_ticket`，可访问 `/https/…` 反代路径。
 */
export async function establishWebVpnSession(params: {
  fetch: Fetch;
  username: string;
  password: string;
  fingerPrint: string;
  fingerGenPrint?: string | undefined;
  fingerGenPrint3?: string | undefined;
  getCookie?: (host: string, name: string) => string | null | undefined;
}): Promise<WebVpnSession> {
  const { fetch } = params;

  // 1. 进入 webvpn 登录 → 跟随到 id 登录页
  const entry = await fetch(`${WEBVPN_HOST}/login`);
  const html = await entry.text();
  if (!html.includes("i_user")) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "WebVPN 登录链路异常（未落到统一身份认证页面）。",
      action: "REPORT_BUG",
      hint: "学校可能调整了 WebVPN 的 OAuth 流程，请检查 webvpn.tsinghua.edu.cn/login。",
    });
  }

  const { publicKey, action } = parseIdLoginPage(html);
  if (!publicKey) {
    throw new ThuError({
      code: "UPSTREAM_CHANGED",
      message: "WebVPN 登录页缺少 SM2 公钥。",
      action: "REPORT_BUG",
      hint: "认证页可能改版。",
    });
  }

  // 2. 提交 id 登录（跟随 OAuth 回调 → 最终回到 webvpn）
  const postUrl = action.startsWith("http")
    ? action
    : `https://id.tsinghua.edu.cn${action.startsWith("/") ? "" : "/"}${action}`;
  const resp = await fetch(postUrl, {
    method: "POST",
    body: buildIdLoginForm({
      username: params.username,
      password: params.password,
      publicKey,
      fingerPrint: params.fingerPrint,
      fingerGenPrint: params.fingerGenPrint,
      fingerGenPrint3: params.fingerGenPrint3,
    }),
    redirect: "follow",
  });
  const finalHtml = await resp.text();
  if (finalHtml.includes("二次认证")) {
    throw new ThuError({
      code: "AUTH_REQUIRED",
      message: "WebVPN 登录需要二次认证。",
      action: "ASK_USER_LOGIN",
      hint: "请在浏览器完成一次 WebVPN 登录（信任设备后），或稍后重试。",
    });
  }
  // id 登录页在凭据错误时会多次调用 $("#c_note").show()（与 learn 登录一致的判定）
  if (finalHtml.split('$("#c_note").show();').length - 1 > 3) {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: "WebVPN 登录失败：账号或密码错误。",
      action: "FIX_ARGS",
      hint: "请核对密码后重试。",
    });
  }

  // 3. 确认拿到 ticket
  const ticket = params.getCookie?.("webvpn.tsinghua.edu.cn", "wengine_vpn_ticket") ?? null;
  return { ticket, established: Boolean(ticket) };
}

/**
 * 把校内 URL 转成 WebVPN 反代 URL。
 * 注意：hostKey 由学校前端生成，这里只支持**已知映射**（保守策略，见 knownHostKeys）。
 */
export const KNOWN_HOST_KEYS: Record<string, string> = {
  // 实测自学校前端；未收录的站点请先用浏览器打开一次，或扩展此表。
  "zhjw.cic.tsinghua.edu.cn": "77726476706e69737468656265737421f9e44d233b2d6a1e7e0d8d",
};

export function toWebVpnUrl(originUrl: string): string {
  let url: URL;
  try {
    url = new URL(originUrl);
  } catch (err) {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: `无效 URL: ${originUrl}`,
      action: "FIX_ARGS",
      hint: "请传入完整的 https:// 地址。",
      cause: err,
    });
  }
  const key = KNOWN_HOST_KEYS[url.hostname];
  if (!key) {
    throw new ThuError({
      code: "INVALID_ARGS",
      message: `尚未收录 ${url.hostname} 的 WebVPN hostKey。`,
      action: "REPORT_BUG",
      hint: "可在 src/core/auth/webvpn.ts 的 KNOWN_HOST_KEYS 中补充（从浏览器地址栏复制）。",
    });
  }
  const scheme = url.protocol === "https:" ? "https" : "http";
  return `${WEBVPN_HOST}/${scheme}/${key}${url.pathname}${url.search}`;
}
